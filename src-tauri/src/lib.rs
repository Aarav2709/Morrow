// morrow's native side: the window, the vault on disk, sync, the assistant's network calls and updates.
// the interface reaches it only through the commands below, the same calls the electron versions answered
// a phone leaves out the window, tray and keychain parts, which leaves a few helpers unused there
#![cfg_attr(mobile, allow(dead_code, unused_mut))]

#[cfg(desktop)]
mod acp;
mod ai;
mod archive;
mod background;
mod cloud;
#[cfg(target_os = "android")]
mod device;
mod mcp;
mod native;
mod paths;
mod search;
mod spell;
mod sync;
#[cfg(desktop)]
mod tray;
mod updates;
mod vault;

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::{
    AppHandle, Emitter, Manager, Runtime, WebviewUrl, WebviewWindow, WebviewWindowBuilder,
};
use tauri_plugin_clipboard_manager::ClipboardExt;
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;
use tauri_plugin_opener::OpenerExt;

const KEEP_BACKUPS: usize = 20;
const MAX_BACKUP_BYTES: usize = 512 * 1024 * 1024;
const MAX_PASTED_IMAGE_BYTES: usize = 25 * 1024 * 1024;
const FILE_SCHEME: &str = "morrow-file";

// the window's first colours, before the interface says which theme it uses
const LIGHT: tauri::window::Color = tauri::window::Color(0xf8, 0xf8, 0xf7, 0xff);
const DARK: tauri::window::Color = tauri::window::Color(0x20, 0x20, 0x20, 0xff);

static READY_TO_CLOSE: AtomicBool = AtomicBool::new(false);

// a file of a vault the system asked morrow to open, until the interface takes it: the vault and the path in it
static OPENED: Mutex<Option<(String, String)>> = Mutex::new(None);

type Res<T> = Result<T, String>;

fn platform() -> &'static str {
    // the names node used, which the interface already knows
    match std::env::consts::OS {
        "macos" => "darwin",
        "windows" => "win32",
        other => other,
    }
}

fn main_window<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.get_webview_window("main")
}

fn to_window<R: Runtime>(app: &AppHandle<R>, event: &str, payload: impl serde::Serialize + Clone) {
    let _ = app.emit_to("main", event, payload);
}

fn command<R: Runtime>(app: &AppHandle<R>, id: &str) {
    to_window(app, "morrow:command", id.to_string());
}

fn bring_forward<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = main_window(app) {
        #[cfg(desktop)]
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

// the sites shown in a page's frames, websites and youtube videos, which may load in the window
fn framed_sites() -> &'static std::sync::Mutex<std::collections::HashSet<String>> {
    static SITES: std::sync::OnceLock<std::sync::Mutex<std::collections::HashSet<String>>> =
        std::sync::OnceLock::new();
    SITES.get_or_init(|| {
        std::sync::Mutex::new(std::collections::HashSet::from([
            "https://www.youtube-nocookie.com".to_string(),
        ]))
    })
}

fn site_of(url: &str) -> Option<String> {
    let parsed = url::Url::parse(url).ok()?;
    (parsed.scheme() == "https").then(|| parsed.origin().ascii_serialization())
}

fn framed(url: &str) -> bool {
    site_of(url).is_some_and(|site| {
        framed_sites()
            .lock()
            .unwrap_or_else(|poison| poison.into_inner())
            .contains(&site)
    })
}

// a website about to be shown in a page's frame. its frames are sandboxed, they can't move the window
#[tauri::command]
fn allow_frame(url: String) -> bool {
    let Some(site) = site_of(&url) else {
        return false;
    };
    framed_sites()
        .lock()
        .unwrap_or_else(|poison| poison.into_inner())
        .insert(site);
    true
}

// whether a website lets itself be shown inside another page. many say no with x-frame-options or the
// frame-ancestors of their content security policy, and a frame of one shows only an error, so the page shows
// a card that opens it in the browser instead. a site that can't be reached is tried in the frame anyway
#[tauri::command]
async fn frame_allowed(url: String) -> bool {
    if site_of(&url).is_none() {
        return false;
    }
    let Ok(client) = reqwest::Client::builder()
        .user_agent(concat!(
            "Mozilla/5.0 (compatible; Morrow/",
            env!("CARGO_PKG_VERSION"),
            ")"
        ))
        .timeout(std::time::Duration::from_secs(8))
        .build()
    else {
        return true;
    };
    let Ok(response) = client.get(&url).header("accept", "text/html").send().await else {
        return true;
    };
    let headers = response.headers();
    let refused_by_options = headers
        .get_all("x-frame-options")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .any(|value| {
            let value = value.trim().to_ascii_lowercase();
            value == "deny" || value == "sameorigin"
        });
    let refused_by_policy = headers
        .get_all("content-security-policy")
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|directive| {
            let directive = directive.trim().to_ascii_lowercase();
            directive
                .strip_prefix("frame-ancestors")
                .map(|sources| sources.trim().to_string())
        })
        .any(|sources| !sources.split_whitespace().any(|source| source == "*"));
    !(refused_by_options || refused_by_policy)
}

// the quick capture box, made the first time and kept hidden between notes. it shows the same app as the
// main window, which sees it is the box and draws only that
#[cfg(desktop)]
fn open_capture<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window("capture") {
        let _ = window.center();
        let _ = window.show();
        let _ = window.set_focus();
        let _ = window.emit("morrow:capture-open", ());
        return;
    }
    let script = format!(
        "{} Object.defineProperty(window, '__MORROW_CAPTURE__', {{ value: true }});",
        info_script()
    );
    let built = WebviewWindowBuilder::new(app, "capture", WebviewUrl::App("index.html".into()))
        .title("Quick capture")
        .inner_size(560.0, 196.0)
        .resizable(false)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .center()
        .visible(false)
        .initialization_script(script)
        .disable_drag_drop_handler();
    // the same web view as the main window's, which windows only shares when it was started the same way
    #[cfg(windows)]
    let built = built.additional_browser_args(&native::browser_args());
    let built = built.build();
    let window = match built {
        Ok(window) => window,
        Err(error) => {
            eprintln!("the quick capture box could not open: {error}");
            return;
        }
    };
    {
        let dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
        let _ = window.set_background_color(Some(if dark { DARK } else { LIGHT }));
        let _ = window.show();
        let _ = window.set_focus();
        // clicking away puts it back out of sight, the way the system's own boxes go
        let handle = window.clone();
        window.on_window_event(move |event| {
            if let tauri::WindowEvent::Focused(false) = event {
                let _ = handle.hide();
            }
        });
    }
}

#[cfg(not(desktop))]
fn open_capture<R: Runtime>(_app: &AppHandle<R>) {}

// the quick capture box opened from inside morrow, the same as its shortcut from anywhere. async, a window
// made while a command holds the main thread would wait on it forever on windows
#[tauri::command]
async fn capture_open<R: Runtime>(app: AppHandle<R>) {
    open_capture(&app);
}

// a note from the quick capture box goes to today's note, which the main window writes
#[tauri::command]
fn capture_submit<R: Runtime>(app: AppHandle<R>, text: String) {
    to_window(&app, "morrow:capture-text", text);
    if let Some(window) = app.get_webview_window("capture") {
        let _ = window.hide();
    }
}

#[tauri::command]
fn capture_hide<R: Runtime>(app: AppHandle<R>) {
    if let Some(window) = app.get_webview_window("capture") {
        let _ = window.hide();
    }
}

#[derive(serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct BackgroundSettings {
    // morrow opens when the computer starts
    launch_at_startup: bool,
    start_minimized: bool,
    #[serde(default)]
    keep_running: bool,
    quick_capture: bool,
    capture_shortcut: String,
    // quick capture is on but the system did not give morrow its keys
    #[serde(default)]
    capture_failed: bool,
}

// has the system pass on the keys of quick capture whichever app is open, or stop to. it says no when another
// app already has them, which only shows here: pressing them then does nothing in morrow
#[cfg(desktop)]
fn listen_for_capture<R: Runtime>(
    app: &AppHandle<R>,
    before: &background::Background,
    now: &background::Background,
) -> bool {
    use tauri_plugin_global_shortcut::GlobalShortcutExt;
    let shortcuts = app.global_shortcut();
    let wanted = now.quick_capture && !now.capture_shortcut.is_empty();
    for keys in [&before.capture_shortcut, &now.capture_shortcut] {
        if (!wanted || *keys != now.capture_shortcut) && shortcuts.is_registered(keys.as_str()) {
            let _ = shortcuts.unregister(keys.as_str());
        }
    }
    !wanted
        || shortcuts.is_registered(now.capture_shortcut.as_str())
        || shortcuts.register(now.capture_shortcut.as_str()).is_ok()
}

#[tauri::command]
fn background_settings<R: Runtime>(app: AppHandle<R>) -> BackgroundSettings {
    let saved = background::read();
    #[cfg(desktop)]
    let (launch_at_startup, capture_failed) = {
        use tauri_plugin_autostart::ManagerExt;
        (
            app.autolaunch().is_enabled().unwrap_or(false),
            // tried again, the app that had the keys may be closed by now
            !listen_for_capture(&app, &saved, &saved),
        )
    };
    #[cfg(not(desktop))]
    let (launch_at_startup, capture_failed) = {
        let _ = &app;
        (false, false)
    };
    BackgroundSettings {
        launch_at_startup,
        start_minimized: saved.start_minimized,
        keep_running: saved.keep_running,
        quick_capture: saved.quick_capture,
        capture_shortcut: saved.capture_shortcut,
        capture_failed,
    }
}

#[tauri::command]
fn set_background_settings<R: Runtime>(
    app: AppHandle<R>,
    settings: BackgroundSettings,
) -> Res<BackgroundSettings> {
    let now = background::Background {
        start_minimized: settings.start_minimized,
        keep_running: settings.keep_running,
        quick_capture: settings.quick_capture,
        capture_shortcut: settings.capture_shortcut,
    };
    #[cfg(desktop)]
    let before = background::read();
    background::write(&now)?;
    #[cfg(desktop)]
    {
        use tauri_plugin_autostart::ManagerExt;
        let launcher = app.autolaunch();
        if settings.launch_at_startup != launcher.is_enabled().unwrap_or(false) {
            if settings.launch_at_startup {
                launcher.enable().map_err(|error| error.to_string())?;
            } else {
                launcher.disable().map_err(|error| error.to_string())?;
            }
        }
        listen_for_capture(&app, &before, &now);
        tray::show(&app, now.keep_running).map_err(|error| error.to_string())?;
    }
    Ok(background_settings(app))
}

// the words of the tray icon's menu, in the language the interface is in
#[cfg(desktop)]
#[tauri::command]
fn tray_labels<R: Runtime>(app: AppHandle<R>, labels: tray::Labels) -> Res<()> {
    tray::set_labels(&app, labels).map_err(|error| error.to_string())
}

// ends morrow from inside it, when closing the window only puts it away
#[cfg(desktop)]
#[tauri::command]
fn quit<R: Runtime>(app: AppHandle<R>) {
    tray::quit(&app);
}

// addresses handed to the system: web pages to the browser, mailto: to the mail app and tel: to the call app
fn is_external_url(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    ["http://", "https://", "mailto:", "tel:"]
        .iter()
        .any(|scheme| lower.starts_with(scheme))
}

// blocking work, files above all, runs off the threads that answer the interface
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Res<T> {
    tauri::async_runtime::spawn_blocking(work)
        .await
        .map_err(|error| error.to_string())
}

// the markdown file among the arguments morrow was started with, which is how windows and linux open one
#[cfg(desktop)]
fn file_in(args: impl Iterator<Item = String>, cwd: &Path) -> Option<PathBuf> {
    args.filter(|arg| !arg.starts_with('-'))
        .map(|arg| cwd.join(arg))
        .find(|path| {
            path.extension()
                .is_some_and(|kind| kind.eq_ignore_ascii_case("md"))
                && path.is_file()
        })
        .and_then(|path| dunce::canonicalize(path).ok())
}

// a file of a vault opens in the window that is there. any other gets a morrow of its own, which reads only it
#[cfg(desktop)]
fn open_given<R: Runtime>(app: &AppHandle<R>, file: &Path) {
    if let Some(place) = vault::vault_of(file) {
        if let Ok(mut opened) = OPENED.lock() {
            *opened = Some(place);
        }
        to_window(app, "morrow:opened", ());
        bring_forward(app);
    } else if let Ok(program) = std::env::current_exe() {
        let _ = std::process::Command::new(program).arg(file).spawn();
    }
}

#[tauri::command]
fn take_opened() -> Option<Value> {
    let (vault, path) = OPENED.lock().ok()?.take()?;
    Some(json!({ "vault": vault, "path": path }))
}

// ---- the app

#[tauri::command]
fn close_ready<R: Runtime>(app: AppHandle<R>) {
    READY_TO_CLOSE.store(true, Ordering::SeqCst);
    if let Some(window) = main_window(&app) {
        let _ = window.close();
    }
}

#[tauri::command]
fn set_theme<R: Runtime>(window: WebviewWindow<R>, theme: String, color: Option<String>) {
    // the page's own colour when it sends one, a colour theme changes it
    let page = color.filter(|hex| {
        hex.len() == 7 && hex.starts_with('#') && hex[1..].chars().all(|c| c.is_ascii_hexdigit())
    });
    let background = page
        .as_deref()
        .and_then(|hex| {
            let channel = |at: usize| u8::from_str_radix(&hex[at..at + 2], 16).ok();
            Some(tauri::window::Color(
                channel(1)?,
                channel(3)?,
                channel(5)?,
                0xff,
            ))
        })
        .unwrap_or(if theme == "dark" { DARK } else { LIGHT });
    let _ = window.set_background_color(Some(background));
    #[cfg(target_os = "android")]
    {
        let dark = theme == "dark";
        // the colour of the page itself, so the strips beside the notch and behind the status bar read as
        // part of it
        let hex = page.unwrap_or_else(|| if dark { "#191919" } else { "#ffffff" }.to_string());
        device::set_theme(window.app_handle(), dark, hex);
    }
}

#[derive(serde::Serialize)]
struct SpellLanguages {
    chosen: Vec<String>,
    system: Vec<String>,
    // the system checks in all its languages by itself and there is nothing to pick, as on macos
    automatic: bool,
    // morrow checks the page's words itself, with a dictionary fetched for each language, as on windows
    own: bool,
}

#[tauri::command]
fn spell_languages() -> SpellLanguages {
    SpellLanguages {
        chosen: native::chosen_spell_languages(),
        system: native::system_spell_languages(),
        automatic: !cfg!(any(target_os = "linux", windows)),
        own: cfg!(windows),
    }
}

// true when the languages only apply once morrow opens again
#[tauri::command]
fn set_spell_languages<R: Runtime>(
    window: WebviewWindow<R>,
    languages: Vec<String>,
) -> Result<bool, String> {
    spell::forget_failures();
    native::set_spell_languages(&window, &languages)
}

// the words of a page no language picked for spelling knows, on windows where the web view can't check
// several languages
#[tauri::command]
async fn spell_check(words: Vec<String>) -> spell::Checked {
    spell::check(words).await
}

#[tauri::command]
async fn spell_suggest(word: String) -> Vec<String> {
    spell::suggest(word).await
}

#[tauri::command]
fn spell_add(word: String) -> Res<()> {
    spell::add_word(&word)
}

#[tauri::command]
fn set_zoom<R: Runtime>(window: WebviewWindow<R>, factor: f64) {
    let _ = window.set_zoom(factor.clamp(0.3, 5.0));
}

#[tauri::command]
fn open_external<R: Runtime>(app: AppHandle<R>, url: String) {
    if is_external_url(&url) {
        let _ = app.opener().open_url(url, None::<&str>);
    }
}

#[tauri::command]
fn copy_text<R: Runtime>(app: AppHandle<R>, text: String) -> bool {
    app.clipboard().write_text(text).is_ok()
}

#[tauri::command]
async fn paste_here<R: Runtime>(window: WebviewWindow<R>) -> Res<()> {
    native::paste(&window).await
}

const CLIPBOARD_MEDIA: &[&str] = &[
    "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "mp3", "wav", "ogg", "m4a", "flac",
    "mp4", "webm", "mov", "m4v", "pdf",
];

// pictures, sound, video and pdfs copied in the file manager, by path
#[tauri::command]
fn clipboard_files() -> Vec<String> {
    native::clipboard_files()
        .into_iter()
        .filter(|path| {
            Path::new(path)
                .extension()
                .and_then(|ext| ext.to_str())
                .is_some_and(|ext| CLIPBOARD_MEDIA.contains(&ext.to_ascii_lowercase().as_str()))
        })
        .collect()
}

// one of those files, read only while it is still on the clipboard, so the page can't read any other file
#[tauri::command]
fn read_clipboard_file(path: String) -> Res<Response> {
    if !clipboard_files().contains(&path) {
        return Err("Not on the clipboard.".into());
    }
    let size = std::fs::metadata(&path)
        .map_err(|error| error.to_string())?
        .len();
    if size > 100 * 1024 * 1024 {
        return Err("Too large.".into());
    }
    Ok(Response::new(
        std::fs::read(&path).map_err(|error| error.to_string())?,
    ))
}

// text and html together, so pictures copied with the words reach other apps too. this comes just after
// the web view wrote its own copy, and on windows the clipboard can still be held by it for a moment, so a
// write that fails is tried again rather than leaving the copy without its pictures
#[tauri::command]
async fn copy_rich<R: Runtime>(app: AppHandle<R>, text: String, html: String) -> bool {
    for _ in 0..12 {
        if app
            .clipboard()
            .write_html(html.clone(), Some(text.clone()))
            .is_ok()
        {
            return true;
        }
        tokio::time::sleep(std::time::Duration::from_millis(40)).await;
    }
    false
}

// a calendar subscribed to by its address, such as the secret .ics link google calendar or outlook give.
// fetched here rather than in the page, which those servers refuse. webcal:// is the same as https://
#[tauri::command]
async fn fetch_calendar(url: String) -> Res<String> {
    let lower = url.to_ascii_lowercase();
    let url = if lower.starts_with("webcal://") {
        format!("https://{}", &url["webcal://".len()..])
    } else if lower.starts_with("https://") || lower.starts_with("http://") {
        url
    } else {
        return Err("Not allowed.".into());
    };
    let client = reqwest::Client::builder()
        .user_agent(concat!("Morrow/", env!("CARGO_PKG_VERSION")))
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(&url)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("The calendar answered {}.", response.status()));
    }
    if response.content_length().unwrap_or(0) > 8 * 1024 * 1024 {
        return Err("Too large.".into());
    }
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    if bytes.len() > 8 * 1024 * 1024 {
        return Err("Too large.".into());
    }
    let text = String::from_utf8_lossy(&bytes).into_owned();
    if !text.trim_start().starts_with("BEGIN:VCALENDAR") {
        return Err("Not a calendar.".into());
    }
    Ok(text)
}

// a picture another app put on the clipboard as a file on this computer, the way word, outlook and
// libreoffice copy the pictures among words. read only when the clipboard's html names that very file, so
// the page can't read any other one
#[tauri::command]
fn read_pasted_picture(src: String) -> Res<Response> {
    #[cfg(mobile)]
    {
        let _ = src;
        Err("Not available on this phone.".into())
    }
    #[cfg(desktop)]
    read_pasted_file(&src)
}

#[cfg(desktop)]
fn read_pasted_file(src: &str) -> Res<Response> {
    let src = src.to_string();
    let html = arboard::Clipboard::new()
        .and_then(|mut clipboard| clipboard.get().html())
        .map_err(|error| error.to_string())?;
    if !html.contains(&src) && !html.contains(&src.replace('&', "&amp;")) {
        return Err("Not on the clipboard.".into());
    }
    let path = url::Url::parse(&src)
        .ok()
        .filter(|url| url.scheme() == "file")
        .and_then(|url| url.to_file_path().ok())
        .ok_or_else(|| "Not a file.".to_string())?;
    let picture = path
        .extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            [
                "png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif", "tif", "tiff",
            ]
            .contains(&ext.to_ascii_lowercase().as_str())
        });
    if !picture {
        return Err("Not a picture.".into());
    }
    let size = std::fs::metadata(&path)
        .map_err(|error| error.to_string())?
        .len();
    if size as usize > MAX_PASTED_IMAGE_BYTES {
        return Err("Too large.".into());
    }
    Ok(Response::new(
        std::fs::read(&path).map_err(|error| error.to_string())?,
    ))
}

// the start of a web page, for the title and description a bookmark or a link mention shows and the icon its site
// names, with the address it came from in the end. asked for when a link is turned into one, and for the icons of
// a page's links unless websites wait for a click in settings
#[derive(serde::Serialize)]
struct PageHead {
    url: String,
    html: String,
}

#[tauri::command]
async fn fetch_page_head(url: String) -> Res<PageHead> {
    let lower = url.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return Err("Not allowed.".into());
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!(
            "Mozilla/5.0 (compatible; Morrow/",
            env!("CARGO_PKG_VERSION"),
            ")"
        ))
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())?;
    let mut response = client
        .get(&url)
        .header("accept", "text/html")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let html = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .is_some_and(|value| value.contains("html"));
    if !response.status().is_success() || !html {
        return Err("Not a page.".into());
    }
    let url = response.url().to_string();
    // the head is near the top, the rest of a long page is never read
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > 512 * 1024 {
            break;
        }
    }
    Ok(PageHead {
        url,
        html: String::from_utf8_lossy(&bytes).into_owned(),
    })
}

// a button's webhook step, sent only when the button is clicked. json goes as json, anything else as text,
// and the answer is never read past its status
#[tauri::command]
async fn post_webhook(url: String, body: String) -> Res<u16> {
    if !webhook_allowed(&url) {
        return Err("Not allowed.".into());
    }
    if body.len() > 256 * 1024 {
        return Err("Too long.".into());
    }
    let json = serde_json::from_str::<serde_json::Value>(&body).is_ok();
    let client = reqwest::Client::builder()
        .user_agent(concat!("Morrow/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(15))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .post(&url)
        .header(
            "content-type",
            if json {
                "application/json"
            } else {
                "text/plain; charset=utf-8"
            },
        )
        .body(body)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let status = response.status();
    if !status.is_success() {
        return Err(format!("The server answered {}.", status.as_u16()));
    }
    Ok(status.as_u16())
}

fn webhook_allowed(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("https://") || lower.starts_with("http://")) && url.len() <= 2000
}

// what a picture is, told by its first bytes, for servers that send an icon as plain bytes or as text
fn picture_type(bytes: &[u8]) -> Option<&'static str> {
    match bytes {
        [0x89, b'P', b'N', b'G', ..] => Some("image/png"),
        [0xff, 0xd8, 0xff, ..] => Some("image/jpeg"),
        [b'G', b'I', b'F', b'8', ..] => Some("image/gif"),
        [b'R', b'I', b'F', b'F', _, _, _, _, b'W', b'E', b'B', b'P', ..] => Some("image/webp"),
        [0, 0, 1, 0, ..] => Some("image/x-icon"),
        _ => None,
    }
}

// fetched here rather than in the page, which most image hosts would refuse
#[tauri::command]
async fn fetch_image(url: String) -> Res<Response> {
    if !url.to_ascii_lowercase().starts_with("http://")
        && !url.to_ascii_lowercase().starts_with("https://")
    {
        return Err("Not allowed.".into());
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("Morrow/", env!("CARGO_PKG_VERSION")))
        .connect_timeout(std::time::Duration::from_secs(10))
        .read_timeout(std::time::Duration::from_secs(30))
        .build()
        .map_err(|error| error.to_string())?;
    let mut response = client
        .get(&url)
        .send()
        .await
        .map_err(|error| error.to_string())?;
    let named = response
        .headers()
        .get("content-type")
        .and_then(|value| value.to_str().ok())
        .unwrap_or_default()
        .split(';')
        .next()
        .unwrap_or_default()
        .trim()
        .to_ascii_lowercase();
    if !response.status().is_success() {
        return Err("Not a picture.".into());
    }
    if response.content_length().unwrap_or(0) as usize > MAX_PASTED_IMAGE_BYTES {
        return Err("Too large.".into());
    }
    let picture = named.starts_with("image/");
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|error| error.to_string())? {
        bytes.extend_from_slice(&chunk);
        if bytes.len() > MAX_PASTED_IMAGE_BYTES {
            return Err("Too large.".into());
        }
        // anything that turns out to be something else is not read to its end
        if !picture && bytes.len() >= 16 && picture_type(&bytes).is_none() {
            return Err("Not a picture.".into());
        }
    }
    let kind = if picture {
        named
    } else {
        picture_type(&bytes).ok_or("Not a picture.")?.to_string()
    };
    // the type goes first, on a line of its own, then the bytes
    let mut body = format!("{kind}\n").into_bytes();
    body.extend_from_slice(&bytes);
    Ok(Response::new(body))
}

// one answer of openstreetmap's search for an address
#[derive(serde::Serialize, Debug, PartialEq)]
struct PlaceMatch {
    label: String,
    lat: f64,
    lng: f64,
}

// openstreetmap's search for an address, five answers at most, in the language morrow is shown in
fn place_search_url(query: &str, language: &str) -> Option<String> {
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 300 {
        return None;
    }
    let mut url = url::Url::parse("https://nominatim.openstreetmap.org/search").ok()?;
    {
        let mut pairs = url.query_pairs_mut();
        pairs
            .append_pair("format", "jsonv2")
            .append_pair("limit", "5")
            .append_pair("q", query);
        if !language.is_empty()
            && language.len() <= 16
            && language
                .chars()
                .all(|c| c.is_ascii_alphanumeric() || c == '-')
        {
            pairs.append_pair("accept-language", language);
        }
    }
    Some(url.into())
}

// the answers of that search, any without a usable point left out
fn place_matches(json: &Value) -> Vec<PlaceMatch> {
    let coordinate = |value: Option<&Value>, limit: f64| {
        let number = match value? {
            Value::String(text) => text.trim().parse::<f64>().ok()?,
            Value::Number(number) => number.as_f64()?,
            _ => return None,
        };
        (number.is_finite() && number.abs() <= limit).then_some(number)
    };
    json.as_array()
        .map(|items| {
            items
                .iter()
                .filter_map(|item| {
                    let label = item.get("display_name")?.as_str()?.trim();
                    if label.is_empty() {
                        return None;
                    }
                    Some(PlaceMatch {
                        label: label.to_string(),
                        lat: coordinate(item.get("lat"), 90.0)?,
                        lng: coordinate(item.get("lon"), 180.0)?,
                    })
                })
                .take(5)
                .collect()
        })
        .unwrap_or_default()
}

// an address looked up on openstreetmap, only ever when someone clicks to search for it. nothing but what they
// typed and the language goes, and searches wait a second between them the way openstreetmap asks
#[tauri::command]
async fn look_up_place(query: String, language: String) -> Res<Vec<PlaceMatch>> {
    static LAST: std::sync::OnceLock<tokio::sync::Mutex<Option<std::time::Instant>>> =
        std::sync::OnceLock::new();
    let url =
        place_search_url(&query, &language).ok_or_else(|| "Nothing to look up.".to_string())?;
    {
        let mut last = LAST
            .get_or_init(|| tokio::sync::Mutex::new(None))
            .lock()
            .await;
        if let Some(previous) = *last {
            let wait = std::time::Duration::from_secs(1).saturating_sub(previous.elapsed());
            tokio::time::sleep(wait).await;
        }
        *last = Some(std::time::Instant::now());
    }
    let client = reqwest::Client::builder()
        .user_agent(concat!("Morrow/", env!("CARGO_PKG_VERSION")))
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|error| error.to_string())?;
    let response = client
        .get(&url)
        .header("accept", "application/json")
        .send()
        .await
        .map_err(|error| error.to_string())?;
    if !response.status().is_success() {
        return Err(format!("OpenStreetMap answered {}.", response.status()));
    }
    let bytes = response.bytes().await.map_err(|error| error.to_string())?;
    if bytes.len() > 1024 * 1024 {
        return Err("Too large.".into());
    }
    let json: Value = serde_json::from_slice(&bytes).map_err(|error| error.to_string())?;
    Ok(place_matches(&json))
}

#[tauri::command]
fn show_data_folder<R: Runtime>(app: AppHandle<R>) {
    let _ = app
        .opener()
        .open_path(paths::data_dir().to_string_lossy(), None::<&str>);
}

fn backups_dir() -> PathBuf {
    paths::data_dir().join("Backups")
}

#[tauri::command]
fn show_backups<R: Runtime>(app: AppHandle<R>) {
    let _ = std::fs::create_dir_all(backups_dir());
    let _ = app
        .opener()
        .open_path(backups_dir().to_string_lossy(), None::<&str>);
}

// writes to a temporary file first so a crash never leaves a half written backup, keeps the last twenty
#[tauri::command]
async fn write_backup(json: String) -> Value {
    if json.len() > MAX_BACKUP_BYTES {
        return json!({ "ok": false, "error": "Invalid backup data." });
    }
    let result = blocking(move || -> std::io::Result<PathBuf> {
        let dir = backups_dir();
        std::fs::create_dir_all(&dir)?;
        let stamp = native::iso_stamp();
        let target = dir.join(format!("morrow-backup-{stamp}.json"));
        paths::write_atomic_plain(&target, json.as_bytes())?;
        let mut names: Vec<String> = std::fs::read_dir(&dir)?
            .flatten()
            .map(|entry| entry.file_name().to_string_lossy().into_owned())
            .filter(|name| name.starts_with("morrow-backup-") && name.ends_with(".json"))
            .collect();
        names.sort();
        let extra = names.len().saturating_sub(KEEP_BACKUPS);
        for old in &names[..extra] {
            let _ = std::fs::remove_file(dir.join(old));
        }
        Ok(target)
    })
    .await;
    match result {
        Ok(Ok(path)) => json!({ "ok": true, "path": path.to_string_lossy() }),
        Ok(Err(error)) => json!({ "ok": false, "error": error.to_string() }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

// a reminder from the app, shown by the system
#[tauri::command]
fn notify<R: Runtime>(app: AppHandle<R>, title: String, body: String) {
    let title: String = title.chars().take(200).collect();
    let body: String = body.chars().take(500).collect();
    let _ = app.notification().builder().title(title).body(body).show();
}

// asks where to save, starting in documents with the name given
async fn ask_save_path<R: Runtime>(
    app: &AppHandle<R>,
    title: &str,
    name: &str,
    filter: Option<(&str, &str)>,
) -> Option<PathBuf> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title(title)
        .set_directory(paths::documents_dir())
        .set_file_name(name);
    if let Some((label, extension)) = filter {
        dialog = dialog.add_filter(label, &[extension]);
    }
    #[cfg(desktop)]
    if let Some(window) = main_window(app) {
        dialog = dialog.set_parent(&window);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.save_file(move |path| {
        let _ = send.send(path.and_then(|path| path.into_path().ok()));
    });
    receive.await.ok().flatten()
}

// the bytes of a file the page sends. a computer sends them as they are, android's web view only passes
// json, where they come as a list of numbers or an object numbered from 0, which made every file saved on a
// phone, a shared pdf among them, fail as invalid
fn body_bytes(request: &Request<'_>) -> Option<Vec<u8>> {
    match request.body() {
        InvokeBody::Raw(data) => Some(data.clone()),
        InvokeBody::Json(value) => json_bytes(value),
    }
}

fn json_bytes(value: &Value) -> Option<Vec<u8>> {
    let byte = |item: &Value| item.as_u64().filter(|n| *n <= 255).map(|n| n as u8);
    match value {
        Value::Array(items) => items.iter().map(byte).collect(),
        Value::Object(map) => {
            let mut bytes = vec![0u8; map.len()];
            for (key, item) in map {
                let index: usize = key.parse().ok()?;
                *bytes.get_mut(index)? = byte(item)?;
            }
            Some(bytes)
        }
        _ => None,
    }
}

// what can be imported, and the files picked last. only those can be read from outside the vault
const IMPORTABLE: [&str; 9] = [
    "md", "markdown", "mdown", "txt", "html", "htm", "csv", "pdf", "zip",
];
static IMPORTS: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

fn picked_import(path: &str) -> Res<PathBuf> {
    IMPORTS
        .lock()
        .ok()
        .and_then(|picked| {
            picked
                .iter()
                .find(|file| file.to_string_lossy() == path)
                .cloned()
        })
        .ok_or_else(|| "Not a file picked to import.".into())
}

// asks which files to import and gives their names and sizes. nothing of them is read yet
#[tauri::command]
async fn import_pick<R: Runtime>(app: AppHandle<R>, title: String, label: String) -> Vec<Value> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title(title)
        .add_filter(label, &IMPORTABLE);
    #[cfg(desktop)]
    if let Some(window) = main_window(&app) {
        dialog = dialog.set_parent(&window);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.pick_files(move |paths| {
        let _ = send.send(paths);
    });
    let picked: Vec<PathBuf> = receive
        .await
        .ok()
        .flatten()
        .into_iter()
        .flatten()
        .filter_map(|path| path.into_path().ok())
        .collect();
    let files = picked
        .iter()
        .map(|path| {
            json!({
                "path": path.to_string_lossy(),
                "name": path.file_name().map(|name| name.to_string_lossy()),
                "size": std::fs::metadata(path).map(|info| info.len()).unwrap_or(0),
            })
        })
        .collect();
    if let Ok(mut imports) = IMPORTS.lock() {
        *imports = picked;
    }
    files
}

#[tauri::command]
async fn import_read(path: String) -> Res<Response> {
    let file = picked_import(&path)?;
    blocking(move || std::fs::read(file))
        .await?
        .map(Response::new)
        .map_err(|error| error.to_string())
}

// zips picked to import, read where they are rather than into memory: what is in them, then each file
#[tauri::command]
async fn archive_open(paths: Vec<String>) -> Res<Vec<Value>> {
    let files = paths
        .iter()
        .map(|path| picked_import(path))
        .collect::<Res<Vec<PathBuf>>>()?;
    blocking(move || archive::open(&files)).await?
}

#[tauri::command]
async fn archive_read(indexes: Vec<usize>) -> Res<Response> {
    blocking(move || archive::read(&indexes))
        .await?
        .map(Response::new)
}

// a file copied from the zip into the vault. a large one says how far it is every few megabytes
#[tauri::command]
async fn archive_save<R: Runtime>(app: AppHandle<R>, index: usize, path: String) -> Res<bool> {
    const STEP: u64 = 8 * 1024 * 1024;
    let told = std::cell::Cell::new(0);
    blocking(move || {
        archive::save(index, &path, |done| {
            if done >= told.get() + STEP {
                told.set(done);
                to_window(&app, "archive:progress", json!([index, done]));
            }
        })
    })
    .await?
}

// lets go of the zip, taking what was copied from it out of the vault again unless the import went through
#[tauri::command]
async fn archive_close(keep: bool) -> Res<()> {
    blocking(move || archive::close(keep)).await.map(|_| ())
}

// a file the interface made, such as an export or a backup, saved where the person picks
#[tauri::command]
async fn save_file<R: Runtime>(app: AppHandle<R>, request: Request<'_>) -> Res<Value> {
    let name = header(&request, "name").unwrap_or_else(|| "Untitled".into());
    let Some(data) = body_bytes(&request) else {
        return Err("Invalid file data.".into());
    };
    let extension = Path::new(&name)
        .extension()
        .map(|ext| ext.to_string_lossy().into_owned());
    let filter = extension.as_deref().map(|ext| (ext, ext));
    let Some(path) = ask_save_path(&app, "Save", &name, filter).await else {
        return Ok(json!({ "ok": false, "error": null }));
    };
    let target = path.clone();
    match blocking(move || std::fs::write(&target, data)).await? {
        Ok(()) => Ok(json!({ "ok": true, "path": path.to_string_lossy() })),
        Err(error) => Ok(json!({ "ok": false, "error": error.to_string() })),
    }
}

// prints the page as it looks, with print styles hiding the rest of the app, and saves it where asked
#[tauri::command]
async fn export_pdf<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    name: String,
) -> Value {
    // without a way to print straight to a file, the system's print dialog saves it instead
    if !native::PRINTS_TO_FILE {
        #[cfg(desktop)]
        return match window.print() {
            Ok(()) => json!({ "ok": false, "error": null }),
            Err(error) => json!({ "ok": false, "error": error.to_string() }),
        };
        #[cfg(mobile)]
        return json!({ "ok": false, "error": "Saving as PDF is not available on this device yet." });
    }
    let base = paths::safe_file_name(&name, "Page");
    let Some(path) = ask_save_path(
        &app,
        "Export as PDF",
        &format!("{base}.pdf"),
        Some(("PDF", "pdf")),
    )
    .await
    else {
        return json!({ "ok": false, "error": null });
    };
    // paper is white whatever the theme
    let _ = window.set_background_color(Some(tauri::window::Color(255, 255, 255, 255)));
    let result = native::print_to_pdf(&window, &path).await;
    match result {
        Ok(()) => json!({ "ok": true, "path": path.to_string_lossy() }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

// a picture of part of the window, such as a whole canvas fitted into view, saved where the person picks
#[tauri::command]
async fn export_png<R: Runtime>(
    app: AppHandle<R>,
    window: WebviewWindow<R>,
    name: String,
    area: Value,
) -> Value {
    let numbers: Vec<f64> = ["x", "y", "width", "height"]
        .iter()
        .filter_map(|key| area[key].as_f64())
        .collect();
    if numbers.len() != 4 || numbers.iter().any(|value| !value.is_finite()) {
        return json!({ "ok": false, "error": "Nothing to save." });
    }
    let viewport = area["viewportWidth"].as_f64().unwrap_or(0.0);
    let png = match native::capture(
        &window,
        [numbers[0], numbers[1], numbers[2], numbers[3]],
        viewport,
    )
    .await
    {
        Ok(png) => png,
        Err(error) => return json!({ "ok": false, "error": error }),
    };
    let base = paths::safe_file_name(&name, "Canvas");
    let Some(path) = ask_save_path(
        &app,
        "Save as image",
        &format!("{base}.png"),
        Some(("PNG", "png")),
    )
    .await
    else {
        return json!({ "ok": false, "error": null });
    };
    match std::fs::write(&path, png) {
        Ok(()) => json!({ "ok": true, "path": path.to_string_lossy() }),
        Err(error) => json!({ "ok": false, "error": error.to_string() }),
    }
}

// ---- the vault

fn header(request: &Request<'_>, name: &str) -> Option<String> {
    let value = request.headers().get(name)?.to_str().ok()?;
    percent_encoding::percent_decode_str(value)
        .decode_utf8()
        .ok()
        .map(|text| text.into_owned())
}

#[tauri::command]
async fn vault_state() -> Res<Value> {
    blocking(vault::state).await
}

#[cfg(desktop)]
#[tauri::command]
async fn vault_choose<R: Runtime>(app: AppHandle<R>, start: Option<String>) -> Option<String> {
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Choose a folder for your notes")
        .set_directory(vault::chooser_start(start));
    if let Some(window) = main_window(&app) {
        dialog = dialog.set_parent(&window);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |path| {
        let _ = send.send(path.and_then(|path| path.into_path().ok()));
    });
    receive
        .await
        .ok()
        .flatten()
        .map(|path| path.to_string_lossy().into_owned())
}

// what another app shared with morrow on android, nothing anywhere else
#[cfg(target_os = "android")]
#[tauri::command]
async fn take_shared<R: Runtime>(app: AppHandle<R>) -> Value {
    let shared = device::take_shared(&app).await;
    json!({ "text": shared.text, "files": shared.files })
}

#[cfg(not(target_os = "android"))]
#[tauri::command]
fn take_shared() -> Value {
    json!({ "text": null, "files": [] })
}

// a file shared from another app, read once from where the phone copied it and then let go. only files in
// that one folder of morrow's cache can be read this way
#[tauri::command]
fn read_shared_file<R: Runtime>(app: AppHandle<R>, path: String) -> Res<Response> {
    let folder = app
        .path()
        .app_cache_dir()
        .map_err(|error| error.to_string())?
        .join("shared");
    let file = Path::new(&path);
    let inside = file.parent().is_some_and(|parent| {
        parent.canonicalize().ok() == folder.canonicalize().ok() && folder.exists()
    });
    if !inside || !file.is_file() {
        return Err("Not a shared file.".into());
    }
    let bytes = std::fs::read(file).map_err(|error| error.to_string())?;
    let _ = std::fs::remove_file(file);
    Ok(Response::new(bytes))
}

// on android a folder that is already on the phone can be opened, once morrow may read files outside its own
// storage. the person is asked for that here, the first time a folder is opened
#[cfg(target_os = "android")]
#[tauri::command]
async fn vault_choose<R: Runtime>(app: AppHandle<R>, start: Option<String>) -> Res<Option<String>> {
    let _ = start;
    if !device::storage_access(&app, true).await? {
        return Err("Morrow needs access to all files to open a folder on this phone.".into());
    }
    device::pick_folder(&app).await
}

#[cfg(all(mobile, not(target_os = "android")))]
#[tauri::command]
async fn vault_choose(_start: Option<String>) -> Option<String> {
    None
}

#[tauri::command]
async fn vault_cloud() -> Res<Value> {
    blocking(|| cloud::status(vault::current())).await
}

#[tauri::command]
async fn vault_copy_into(dir: String) -> Res<Value> {
    blocking(move || vault::copy_into(&dir)).await
}

// where new vaults go. on a phone that is its documents folder, where a file manager and a computer can reach
// them, once morrow is allowed files outside its own storage. it asks, and keeps to its own storage if not
async fn vaults_folder<R: Runtime>(app: &AppHandle<R>) -> PathBuf {
    #[cfg(target_os = "android")]
    if device::storage_access(app, true).await.unwrap_or(false) {
        if let Some(documents) = device::documents_folder(app).await {
            return documents;
        }
    }
    let _ = app;
    paths::documents_dir()
}

// the same place to show before a vault is made. a phone only knows it once it was asked for access
#[tauri::command]
fn vault_new_place() -> Option<String> {
    (!cfg!(mobile)).then(|| paths::documents_dir().to_string_lossy().into_owned())
}

#[tauri::command]
async fn vault_create_default<R: Runtime>(app: AppHandle<R>) -> Res<String> {
    let folder = vaults_folder(&app).await;
    blocking(move || vault::create_default_in(&folder)).await?
}

// a vault with a name of its own, in the folder picked for it or where new vaults go
#[tauri::command]
async fn vault_create<R: Runtime>(
    app: AppHandle<R>,
    name: String,
    parent: Option<String>,
) -> Res<String> {
    let folder = match parent {
        Some(parent) => PathBuf::from(parent),
        None => vaults_folder(&app).await,
    };
    blocking(move || vault::create(&name, &folder)).await?
}

#[tauri::command]
async fn vault_select(dir: String) -> Res<Value> {
    blocking(move || vault::select(&dir)).await
}

#[tauri::command]
async fn vault_forget(dir: String) -> Res<()> {
    blocking(move || vault::forget(&dir)).await?
}

#[tauri::command]
async fn vault_reorder(order: Vec<String>) -> Res<()> {
    blocking(move || vault::reorder(&order)).await?
}

// the file this morrow was started for, when it is in no vault
struct SingleFile(Option<PathBuf>);

#[tauri::command]
async fn vault_open<R: Runtime>(
    app: AppHandle<R>,
    single: tauri::State<'_, SingleFile>,
) -> Res<Value> {
    let folder = single
        .0
        .as_ref()
        .and_then(|file| file.parent())
        .map(|dir| dir.to_string_lossy().into_owned());
    blocking(move || {
        if let Some(folder) = folder {
            let handle = app.clone();
            vault::open(&folder, move |changes| {
                to_window(&handle, "vault:changes", changes)
            })?;
            return Ok(json!({ "ok": true, "root": folder, "file": vault::single_name() }));
        }
        let state = vault::state();
        let Some(current) = state["current"].as_str().map(String::from) else {
            return Ok(json!({ "ok": false, "root": null }));
        };
        let handle = app.clone();
        vault::open(&current, move |changes| {
            to_window(&handle, "vault:changes", changes)
        })?;
        Ok(json!({ "ok": true, "root": current }))
    })
    .await?
}

#[tauri::command]
fn vault_close() {
    vault::close();
}

#[tauri::command]
async fn vault_scan() -> Res<Value> {
    blocking(vault::scan).await?
}

#[tauri::command]
async fn vault_apply(ops: Value) -> Res<Vec<Value>> {
    blocking(move || vault::apply(ops)).await
}

#[tauri::command]
async fn vault_read_text(path: String) -> Res<Option<String>> {
    blocking(move || vault::read_text(&path)).await?
}

#[tauri::command]
async fn vault_read_bytes(path: String) -> Res<Response> {
    blocking(move || vault::read_bytes(&path))
        .await?
        .map(Response::new)
        .ok_or_else(|| "missing".into())
}

#[tauri::command]
async fn vault_create_file(request: Request<'_>) -> Res<()> {
    let path = header(&request, "path").ok_or("Invalid path.")?;
    let Some(data) = body_bytes(&request) else {
        return Err("Invalid file data.".into());
    };
    blocking(move || vault::create_file(&path, &data)).await?
}

#[tauri::command]
async fn vault_replace_file(request: Request<'_>) -> Res<()> {
    let path = header(&request, "path").ok_or("Invalid path.")?;
    let Some(data) = body_bytes(&request) else {
        return Err("Invalid file data.".into());
    };
    blocking(move || vault::replace_file(&path, &data)).await?
}

#[tauri::command]
async fn vault_exists(path: String) -> Res<bool> {
    blocking(move || vault::path_exists(&path)).await?
}

#[tauri::command]
async fn vault_list(path: String) -> Res<Vec<Value>> {
    blocking(move || vault::list(&path)).await?
}

#[tauri::command]
async fn vault_reveal<R: Runtime>(app: AppHandle<R>, path: Option<String>) -> Res<()> {
    let target = match path.filter(|path| !path.is_empty()) {
        Some(path) => vault::resolve(&path)?,
        None => vault::current().ok_or("No vault is open.")?,
    };
    // a phone has no file manager to reveal a file in, the folder opens in the one it has
    #[cfg(target_os = "android")]
    return device::open_folder(&app, &target).await;
    #[cfg(not(target_os = "android"))]
    app.opener()
        .reveal_item_in_dir(target)
        .map_err(|error| error.to_string())
}

#[tauri::command]
fn vault_open_file<R: Runtime>(app: AppHandle<R>, path: String) -> bool {
    open_or_reveal(&app, vault::file_action(&path))
}

fn open_or_reveal<R: Runtime>(app: &AppHandle<R>, action: Option<vault::LinkAction>) -> bool {
    match action {
        Some(vault::LinkAction::Open(path)) => app
            .opener()
            .open_path(path.to_string_lossy(), None::<&str>)
            .is_ok(),
        Some(vault::LinkAction::Reveal(path)) => app.opener().reveal_item_in_dir(path).is_ok(),
        None => false,
    }
}

#[tauri::command]
fn vault_open_link<R: Runtime>(app: AppHandle<R>, href: String, page_path: Option<String>) -> bool {
    open_or_reveal(&app, vault::local_link(&href, page_path.as_deref()))
}

// a picture the way it is seen. a photo taken with the phone on its side only says so, its pixels lie down
fn upright_picture(bytes: &[u8]) -> Option<image::RgbaImage> {
    use image::ImageDecoder;
    let mut decoder = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .ok()?
        .into_decoder()
        .ok()?;
    let turned = decoder.orientation().ok();
    let mut picture = image::DynamicImage::from_decoder(decoder).ok()?;
    if let Some(turned) = turned {
        picture.apply_orientation(turned);
    }
    Some(picture.into_rgba8())
}

fn vault_picture(path: &str) -> Option<image::RgbaImage> {
    if !vault::openable(path) {
        return None;
    }
    upright_picture(&vault::read_bytes(path)?)
}

// puts a picture from the vault on the clipboard
#[tauri::command]
async fn vault_copy_image<R: Runtime>(app: AppHandle<R>, path: String) -> Res<bool> {
    let Some(rgba) = blocking(move || vault_picture(&path)).await? else {
        return Ok(false);
    };
    let (width, height) = rgba.dimensions();
    let image = tauri::image::Image::new_owned(rgba.into_raw(), width, height);
    Ok(app.clipboard().write_image(&image).is_ok())
}

// whether the picture on the clipboard is still this one of the vault. pasted, it is then that file again and not
// a second one with the same picture in it
#[tauri::command]
async fn vault_image_copied<R: Runtime>(app: AppHandle<R>, path: String) -> Res<bool> {
    blocking(move || {
        let Ok(copied) = app.clipboard().read_image() else {
            return false;
        };
        vault_picture(&path).is_some_and(|picture| {
            picture.dimensions() == (copied.width(), copied.height())
                && same_pixels(&picture, copied.rgba())
        })
    })
    .await
}

// a clipboard can give colours back a shade off, the more so the more they are seen through
fn same_pixels(one: &[u8], other: &[u8]) -> bool {
    let weight = |pixel: &[u8], at: usize| i32::from(pixel[at]) * i32::from(pixel[3]);
    one.len() == other.len()
        && one
            .chunks_exact(4)
            .zip(other.chunks_exact(4))
            .all(|(a, b)| {
                a[3].abs_diff(b[3]) <= 3
                    && (0..3).all(|at| (weight(a, at) - weight(b, at)).abs() <= 3 * 255)
            })
}

#[tauri::command]
async fn vault_manifest() -> Res<serde_json::Map<String, Value>> {
    blocking(vault::manifest).await?
}

// which of these paths sync leaves alone, by this vault's .morrowignore or the one another computer sent
#[tauri::command]
async fn vault_sync_ignored(other: String, paths: Vec<String>) -> Res<Vec<String>> {
    blocking(move || Ok(vault::sync_ignored_paths(&other, paths))).await?
}

#[tauri::command]
async fn vault_identity() -> Res<Value> {
    blocking(vault::identity).await?
}

#[tauri::command]
async fn vault_rename(name: String) -> Res<Value> {
    blocking(move || vault::rename(&name)).await?
}

#[tauri::command]
async fn vault_set_icon(icon: Option<String>) -> Res<Value> {
    blocking(move || vault::set_icon(icon.as_deref())).await?
}

#[tauri::command]
async fn vault_read_synced(path: String) -> Res<Option<String>> {
    blocking(move || vault::synced_file_base64(&path)).await
}

#[tauri::command]
async fn vault_write_synced(path: String, data: String, expect: Option<String>) -> Res<Value> {
    blocking(move || vault::write_synced(&path, &data, expect)).await?
}

#[tauri::command]
async fn vault_prepare_copy(dir: String, vault_id: String) -> Res<Value> {
    blocking(move || vault::prepare_copy(&dir, &vault_id)).await
}

#[tauri::command]
async fn vault_sync_base(peer_id: String) -> Res<Value> {
    blocking(move || vault::read_sync_base(&peer_id)).await
}

#[tauri::command]
async fn vault_save_sync_base(peer_id: String, files: Value) -> Res<()> {
    blocking(move || vault::write_sync_base(&peer_id, files)).await?
}

// ---- sync

#[tauri::command]
async fn sync_status() -> Res<Value> {
    blocking(sync::status).await
}

#[tauri::command]
async fn sync_enable<R: Runtime>(app: AppHandle<R>, enabled: bool) -> Res<()> {
    if enabled {
        allow_local_network(&app).await;
    }
    blocking(move || sync::set_enabled(enabled)).await
}

// a phone asks to reach the other devices on its network before syncing with them
#[allow(unused_variables)]
async fn allow_local_network<R: Runtime>(app: &AppHandle<R>) {
    #[cfg(target_os = "android")]
    sync::LOCAL_NETWORK_ALLOWED.store(device::local_network(app, true).await, Ordering::Relaxed);
}

#[tauri::command]
async fn sync_name(name: String) -> Res<()> {
    blocking(move || sync::set_name(&name)).await
}

#[tauri::command]
async fn sync_start_pairing<R: Runtime>(app: AppHandle<R>) -> Res<String> {
    allow_local_network(&app).await;
    blocking(sync::start_pairing).await
}

#[tauri::command]
async fn sync_stop_pairing() -> Res<()> {
    blocking(sync::stop_pairing).await
}

#[tauri::command]
async fn sync_pair<R: Runtime>(app: AppHandle<R>, target: Value, code: String) -> Value {
    allow_local_network(&app).await;
    sync::pair(target, code).await
}

#[tauri::command]
async fn sync_forget(id: String) -> Res<()> {
    blocking(move || sync::forget(&id)).await
}

#[tauri::command]
async fn sync_request(peer_id: String, payload: Value) -> Res<Value> {
    sync::request(peer_id, payload).await
}

#[tauri::command]
async fn sync_mark(peer_id: String) -> Res<()> {
    blocking(move || sync::mark(&peer_id)).await
}

// ---- updates, the assistant and mcp

#[tauri::command]
async fn update_check() -> Value {
    match updates::check().await {
        Ok(update) => json!({ "ok": true, "update": update }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
async fn update_download<R: Runtime>(app: AppHandle<R>) -> Value {
    match updates::download(move |share| to_window(&app, "update:progress", share)).await {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
async fn update_install<R: Runtime>(app: AppHandle<R>) -> Value {
    match updates::install(&app) {
        Ok(()) => json!({ "ok": true }),
        Err(error) => json!({ "ok": false, "error": error }),
    }
}

#[tauri::command]
async fn ai_settings() -> Res<Value> {
    blocking(ai::settings).await
}

#[tauri::command]
async fn ai_configure(patch: Value) -> Res<Value> {
    blocking(move || ai::configure(patch)).await?
}

#[tauri::command]
async fn ai_models() -> Value {
    ai::models().await
}

#[tauri::command]
async fn ai_turn(request: Value) -> Value {
    ai::turn(request).await
}

#[tauri::command]
async fn ai_search(request: Value) -> Value {
    ai::web_search(request).await
}

#[tauri::command]
fn ai_cancel(id: String) {
    ai::cancel(&id);
}

#[tauri::command]
fn mcp_launch<R: Runtime>(app: AppHandle<R>) -> Value {
    mcp::launch(&app)
}

#[tauri::command]
fn mcp_set_enabled(enabled: bool) -> bool {
    mcp::set_enabled(enabled)
}

#[tauri::command]
fn mcp_is_enabled() -> bool {
    mcp::is_enabled()
}

// ---- agent client protocol (acp) local cli agents

#[cfg(desktop)]
fn acp_hooks<R: Runtime>(app: &AppHandle<R>) -> std::sync::Arc<acp::HostHooks> {
    let emit_handle = app.clone();
    let notify_handle = app.clone();
    let mcp_info = mcp::launch(app);
    let mcp_command = if mcp_info["available"].as_bool() == Some(true) {
        Some((
            mcp_info["command"].as_str().unwrap_or("node").to_string(),
            mcp_info["script"].as_str().unwrap_or("").to_string(),
        ))
    } else {
        None
    };
    std::sync::Arc::new(acp::HostHooks {
        emit: Box::new(move |payload| to_window(&emit_handle, "acp:event", payload)),
        notify_if_unfocused: Box::new(move |title, body| {
            let focused = main_window(&notify_handle)
                .and_then(|w| w.is_focused().ok())
                .unwrap_or(false);
            if !focused {
                let t: String = title.chars().take(200).collect();
                let b: String = body.chars().take(500).collect();
                let _ = notify_handle
                    .notification()
                    .builder()
                    .title(t)
                    .body(b)
                    .show();
            }
        }),
        mcp_command,
    })
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_settings() -> Res<Value> {
    blocking(acp::settings).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_settings() -> Res<Value> {
    Err("ACP agents are only supported on desktop.".into())
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_configure(patch: Value) -> Res<Value> {
    blocking(move || acp::configure(patch)).await?
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_configure(_patch: Value) -> Res<Value> {
    Err("ACP agents are only supported on desktop.".into())
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_detect_node() -> Res<Option<String>> {
    blocking(acp::detect_node).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_detect_node() -> Option<String> {
    None
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_pick_directory<R: Runtime>(
    app: AppHandle<R>,
    start: Option<String>,
) -> Option<String> {
    let initial = start
        .filter(|s| !s.trim().is_empty())
        .map(PathBuf::from)
        .filter(|p| p.is_dir())
        .or_else(vault::current)
        .unwrap_or_else(paths::documents_dir);
    let mut dialog = app
        .dialog()
        .file()
        .set_title("Choose working directory for agent")
        .set_directory(initial);
    if let Some(window) = main_window(&app) {
        dialog = dialog.set_parent(&window);
    }
    let (send, receive) = tokio::sync::oneshot::channel();
    dialog.pick_folder(move |path| {
        let _ = send.send(path.and_then(|p| p.into_path().ok()));
    });
    receive
        .await
        .ok()
        .flatten()
        .map(|p| p.to_string_lossy().into_owned())
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_pick_directory(_start: Option<String>) -> Option<String> {
    None
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_start_session<R: Runtime>(app: AppHandle<R>, request: Value) -> Value {
    acp::start_or_load_session(
        acp::StartSessionParams {
            client_session_id: request["clientSessionId"]
                .as_str()
                .unwrap_or("")
                .to_string(),
            agent_id: request["agentId"].as_str().unwrap_or("").to_string(),
            existing_agent_session_id: None,
            cwd_override: request["cwd"].as_str().map(String::from),
            mcp_enabled: request["mcpEnabled"].as_bool().unwrap_or(false),
            auto_allow: request["autoAllowPermissions"].as_bool().unwrap_or(false),
            system_notifications: request["systemNotifications"].as_bool().unwrap_or(true),
        },
        acp_hooks(&app),
    )
    .await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_start_session(_request: Value) -> Value {
    json!({ "ok": false, "error": "ACP agents are only supported on desktop." })
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_load_session<R: Runtime>(app: AppHandle<R>, request: Value) -> Value {
    acp::start_or_load_session(
        acp::StartSessionParams {
            client_session_id: request["clientSessionId"]
                .as_str()
                .unwrap_or("")
                .to_string(),
            agent_id: request["agentId"].as_str().unwrap_or("").to_string(),
            existing_agent_session_id: request["agentSessionId"].as_str().map(String::from),
            cwd_override: request["cwd"].as_str().map(String::from),
            mcp_enabled: request["mcpEnabled"].as_bool().unwrap_or(false),
            auto_allow: request["autoAllowPermissions"].as_bool().unwrap_or(false),
            system_notifications: request["systemNotifications"].as_bool().unwrap_or(true),
        },
        acp_hooks(&app),
    )
    .await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_load_session(_request: Value) -> Value {
    json!({ "ok": false, "error": "ACP agents are only supported on desktop." })
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_close_session(client_session_id: String) {
    acp::close_session(&client_session_id).await;
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_close_session(_client_session_id: String) {}

#[cfg(desktop)]
#[tauri::command]
async fn acp_prompt(request: Value) -> Value {
    let client_session_id = request["clientSessionId"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let prompt = request["prompt"].as_array().cloned().unwrap_or_default();
    let auto_allow = request["autoAllowPermissions"].as_bool().unwrap_or(false);
    let system_notifications = request["systemNotifications"].as_bool().unwrap_or(true);
    acp::prompt(client_session_id, prompt, auto_allow, system_notifications).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_prompt(_request: Value) -> Value {
    json!({ "ok": false, "error": "ACP agents are only supported on desktop." })
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_cancel(client_session_id: String) {
    acp::cancel(&client_session_id).await;
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_cancel(_client_session_id: String) {}

#[cfg(desktop)]
#[tauri::command]
async fn acp_set_mode(client_session_id: String, mode_id: String) -> Value {
    acp::set_mode(&client_session_id, &mode_id).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_set_mode(_client_session_id: String, _mode_id: String) -> Value {
    json!({ "ok": false, "error": "ACP agents are only supported on desktop." })
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_set_model(client_session_id: String, model_id: String) -> Value {
    acp::set_model(&client_session_id, &model_id).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_set_model(_client_session_id: String, _model_id: String) -> Value {
    json!({ "ok": false, "error": "ACP agents are only supported on desktop." })
}

#[cfg(desktop)]
#[tauri::command]
async fn acp_set_config(client_session_id: String, config_id: String, value: String) -> Value {
    acp::set_config(&client_session_id, &config_id, &value).await
}

#[cfg(not(desktop))]
#[tauri::command]
async fn acp_set_config(_client_session_id: String, _config_id: String, _value: String) -> Value {
    json!({ "ok": false, "error": "ACP agents are only supported on desktop." })
}

#[cfg(desktop)]
#[tauri::command]
fn acp_respond_permission(request_id: String, option_id: Option<String>) {
    acp::respond_permission(&request_id, option_id);
}

#[cfg(not(desktop))]
#[tauri::command]
fn acp_respond_permission(_request_id: String, _option_id: Option<String>) {}

// ---- files in the vault and on the computer, for pictures, sound and video in pages

fn not_found() -> tauri::http::Response<Vec<u8>> {
    tauri::http::Response::builder()
        .status(404)
        .body(b"Not found".to_vec())
        .expect("valid response")
}

// pictures, sound and video a page links to elsewhere on the computer play from where they are, without a
// copy in the vault. only those kinds of file are ever served this way
fn local_media_path(value: &str) -> Option<PathBuf> {
    // the address drops the leading slash, a windows path keeps its drive, C:/folder/file
    let bytes = value.as_bytes();
    let windows_drive =
        bytes.len() > 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' && bytes[2] == b'/';
    let file = if windows_drive {
        PathBuf::from(value)
    } else {
        PathBuf::from(format!("/{value}"))
    };
    let extension = file.extension()?.to_string_lossy().to_ascii_lowercase();
    let media = [
        "png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg", "mp3", "m4a", "wav", "ogg",
        "oga", "flac", "aac", "opus", "weba", "mp4", "m4v", "webm", "mov", "ogv",
    ];
    (file.is_absolute() && media.contains(&extension.as_str())).then(|| paths::normalize(&file))
}

// addresses look like morrow-file://localhost/vault/<path> or /local/<path>. windows has no custom schemes in
// its webview, there they arrive as http://morrow-file.localhost/vault/<path>
fn serve_file(request: &tauri::http::Request<Vec<u8>>) -> tauri::http::Response<Vec<u8>> {
    let raw_path = request.uri().path().trim_start_matches('/');
    let Some((kind, rest)) = raw_path.split_once('/') else {
        return not_found();
    };
    let Ok(relative) = percent_encoding::percent_decode_str(rest).decode_utf8() else {
        return not_found();
    };
    let file = match kind {
        "vault" => vault::file_path(&relative),
        "local" => local_media_path(&relative),
        _ => None,
    };
    let Some(file) = file.filter(|file| file.is_file()) else {
        return not_found();
    };
    let Ok(info) = std::fs::metadata(&file) else {
        return not_found();
    };
    if info.len() > vault::MAX_FILE_BYTES {
        return not_found();
    }
    let size = info.len();
    let mime = mime_guess::from_path(&file)
        .first_or_octet_stream()
        .to_string();
    let mut builder = tauri::http::Response::builder()
        .header("Content-Type", &mime)
        .header("Accept-Ranges", "bytes")
        .header("X-Content-Type-Options", "nosniff")
        .header("Access-Control-Allow-Origin", "*");
    // svg images can carry scripts, they are only ever shown as images, pdfs open in the built in viewer
    if mime != "application/pdf" {
        builder = builder.header(
            "Content-Security-Policy",
            "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
        );
    }
    // sound and video ask for a part at a time, so long files start at once and can be skipped through
    let range = request
        .headers()
        .get("range")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.strip_prefix("bytes="))
        .and_then(|value| {
            let (start, end) = value.split_once('-')?;
            let start: u64 = start.parse().ok()?;
            let end: u64 = if end.is_empty() {
                (start + 4 * 1024 * 1024).min(size) - 1
            } else {
                end.parse().ok()?
            };
            (start <= end && end < size).then_some((start, end))
        });
    if let Some((start, end)) = range {
        use std::io::{Read, Seek, SeekFrom};
        let mut data = vec![0u8; (end - start + 1) as usize];
        let read = std::fs::File::open(&file).and_then(|mut handle| {
            handle
                .seek(SeekFrom::Start(start))
                .and_then(|_| handle.read_exact(&mut data))
        });
        if read.is_err() {
            return not_found();
        }
        return builder
            .status(206)
            .header("Content-Range", format!("bytes {start}-{end}/{size}"))
            .header("Content-Length", data.len().to_string())
            .body(data)
            .unwrap_or_else(|_| not_found());
    }
    match std::fs::read(&file) {
        Ok(data) => builder
            .status(200)
            .body(data)
            .unwrap_or_else(|_| not_found()),
        Err(_) => not_found(),
    }
}

// ---- the window

fn info_script() -> String {
    let info = json!({
        "version": env!("CARGO_PKG_VERSION"),
        "dataPath": paths::data_dir().to_string_lossy(),
        "platform": platform(),
        "capturesWindow": native::CAPTURES,
        "intelOnAppleSilicon": updates::intel_on_apple_silicon(),
    });
    format!("Object.defineProperty(window, '__MORROW_INFO__', {{ value: Object.freeze({info}) }});")
}

// closes the window without ending morrow. what was written is saved, as the computer may be turned off next
#[cfg(desktop)]
fn put_away<R: Runtime>(app: &AppHandle<R>) {
    command(app, "app.putAway");
    let Some(window) = main_window(app) else {
        return;
    };
    // hiding a full screen window on a mac leaves a black screen behind, so it goes back to its size first
    #[cfg(target_os = "macos")]
    if window.is_fullscreen().unwrap_or(false) {
        let _ = window.set_fullscreen(false);
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(900)).await;
            let _ = window.hide();
        });
        return;
    }
    let _ = window.hide();
}

// started with the computer and asked to stay out of the way
#[cfg(desktop)]
fn starts_quietly() -> bool {
    background::launched_at_login() && background::read().start_minimized
}

// morrow started quietly waits in the tray when it is kept there and in the taskbar otherwise
#[cfg(desktop)]
fn show_first<R: Runtime>(
    app: &AppHandle<R>,
    window: &WebviewWindow<R>,
    quiet: bool,
) -> tauri::Result<()> {
    if quiet {
        if tray::shown(app) {
            return Ok(());
        }
        let _ = window.minimize();
    }
    window.show()
}

fn create_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    let handle = app.clone();
    let file = app
        .try_state::<SingleFile>()
        .and_then(|single| single.0.clone());
    let title = file
        .as_deref()
        .and_then(Path::file_stem)
        .map_or("Morrow".into(), |name| name.to_string_lossy().into_owned());
    let (width, height) = if file.is_some() {
        (920.0, 780.0)
    } else {
        (1280.0, 820.0)
    };
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
        .title(title)
        .inner_size(width, height)
        .min_inner_size(520.0, 420.0)
        .visible(false)
        .initialization_script(info_script())
        .disable_drag_drop_handler()
        // links to the web open in the browser, the window only ever shows morrow itself. the web view also
        // asks here for the frames of websites shown in a page, those the page asked for are let through
        .on_navigation(move |url| {
            let internal = matches!(url.scheme(), "tauri" | "morrow-file")
                || url
                    .host_str()
                    .is_some_and(|host| host.ends_with(".localhost") || host == "localhost");
            if !internal && framed(url.as_str()) {
                return true;
            }
            if !internal && is_external_url(url.as_str()) {
                let _ = handle.opener().open_url(url.as_str(), None::<&str>);
            }
            internal
        });
    // a web view takes the keys as it is made, even in a window no one sees, so one that starts out of sight
    // leaves them with whatever is being typed in
    #[cfg(desktop)]
    let hidden = cfg!(debug_assertions) && std::env::var("MORROW_HIDDEN").as_deref() == Ok("1");
    #[cfg(desktop)]
    let quiet = hidden || starts_quietly();
    #[cfg(desktop)]
    let builder = builder
        .decorations(cfg!(target_os = "macos"))
        .focused(!quiet);
    #[cfg(windows)]
    let builder = builder.additional_browser_args(&native::browser_args());
    #[cfg(windows)]
    // the web view's settings are only written before it starts, another morrow may be running with them
    if let (None, Ok(profile)) = (&file, app.path().app_local_data_dir()) {
        native::prepare_spelling(&profile);
    }
    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        .traffic_light_position(tauri::LogicalPosition::new(16.0, 21.0));
    let window = builder.build()?;
    let dark = matches!(window.theme(), Ok(tauri::Theme::Dark));
    let _ = window.set_background_color(Some(if dark { DARK } else { LIGHT }));
    native::setup_webview(&window);
    // the window shows at once in the colour of the app rather than after the page's first paint, so opening
    // morrow never looks like nothing happened
    #[cfg(desktop)]
    if !hidden {
        show_first(app, &window, quiet)?;
    }
    #[cfg(not(desktop))]
    window.show()?;
    let closing = app.clone();
    window.on_window_event(move |event| {
        // the quick capture box is a window as well, hidden since it was last used. left on its own it would keep
        // morrow running with nothing to open, and starting morrow again would only find that one
        #[cfg(desktop)]
        if matches!(event, tauri::WindowEvent::Destroyed) {
            closing.exit(0);
            return;
        }
        // the interface writes pending edits and a backup before the window closes, for five seconds at most
        if let tauri::WindowEvent::CloseRequested { api, .. } = event {
            if READY_TO_CLOSE.load(Ordering::SeqCst) {
                vault::close();
                return;
            }
            api.prevent_close();
            #[cfg(desktop)]
            if tray::keeps_running(&closing) {
                put_away(&closing);
                return;
            }
            command(&closing, "app.prepareToClose");
            let later = closing.clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(5)).await;
                READY_TO_CLOSE.store(true, Ordering::SeqCst);
                if let Some(window) = main_window(&later) {
                    let _ = window.close();
                }
            });
        }
    });
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let mut builder = tauri::Builder::default();
    #[cfg(desktop)]
    let single = {
        paths::init_data_dir(None);
        let cwd = std::env::current_dir().unwrap_or_default();
        let given = file_in(std::env::args().skip(1), &cwd);
        match given.as_deref().map(vault::vault_of) {
            Some(Some(place)) => {
                if let Ok(mut opened) = OPENED.lock() {
                    *opened = Some(place);
                }
                None
            }
            _ => given,
        }
    };
    #[cfg(mobile)]
    let single: Option<PathBuf> = None;
    if let Some(file) = &single {
        vault::open_single(file);
    }
    let alone = single.is_some();
    #[cfg(desktop)]
    if !alone {
        builder = builder
            .plugin(tauri_plugin_single_instance::init(
                |app, args, cwd| match file_in(args.into_iter().skip(1), Path::new(&cwd)) {
                    Some(file) => open_given(app, &file),
                    None => bring_forward(app),
                },
            ))
            .plugin(
                tauri_plugin_window_state::Builder::default()
                    .with_state_flags(
                        tauri_plugin_window_state::StateFlags::all()
                            - tauri_plugin_window_state::StateFlags::VISIBLE,
                    )
                    .with_denylist(&["capture"])
                    .build(),
            );
    }
    builder
        .manage(SingleFile(single))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_notification::init())
        .register_asynchronous_uri_scheme_protocol(FILE_SCHEME, |_context, request, responder| {
            std::thread::spawn(move || responder.respond(serve_file(&request)));
        })
        .setup(move |app| {
            paths::init_data_dir(app.path().app_config_dir().ok());
            // a phone keeps vaults in the app's own storage, synced with a computer over the network
            #[cfg(mobile)]
            paths::set_documents_dir(app.path().app_data_dir().ok().map(|dir| dir.join("Vaults")));
            #[cfg(target_os = "android")]
            {
                app.handle().plugin(device::init())?;
                // a phone calls itself localhost, its own name is what the other computer should show
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    if let Some(name) = device::name(&handle).await {
                        sync::set_default_name(&name);
                    }
                    // sync turned on before android asked about the local network asks now
                    if sync::status()["enabled"].as_bool() == Some(true) {
                        allow_local_network(&handle).await;
                    }
                });
            }
            if !alone {
                let handle = app.handle().clone();
                sync::init(move |event| to_window(&handle, "sync:event", event));
            }
            #[cfg(desktop)]
            {
                use tauri_plugin_global_shortcut::ShortcutState;
                // quick capture from any app: a small box for a note comes up over whatever is open, the main
                // window stays where it is
                let shortcuts = tauri_plugin_global_shortcut::Builder::new()
                    .with_handler(|app, _shortcut, event| {
                        if event.state == ShortcutState::Pressed {
                            // made off the event loop, which the new window needs free
                            let app = app.clone();
                            tauri::async_runtime::spawn(async move { open_capture(&app) });
                        }
                    })
                    .build();
                app.handle().plugin(shortcuts)?;
                if !alone {
                    let saved = background::read();
                    listen_for_capture(app.handle(), &saved, &saved);
                    if let Err(error) = tray::show(app.handle(), saved.keep_running) {
                        eprintln!("the tray icon could not be shown: {error}");
                    }
                }
                app.handle().plugin(tauri_plugin_autostart::init(
                    tauri_plugin_autostart::MacosLauncher::LaunchAgent,
                    Some(vec![background::AUTOSTART_ARG]),
                ))?;
            }
            create_window(app.handle())?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            close_ready,
            set_theme,
            set_zoom,
            spell_languages,
            set_spell_languages,
            spell_check,
            spell_suggest,
            spell_add,
            open_external,
            copy_text,
            copy_rich,
            paste_here,
            clipboard_files,
            read_clipboard_file,
            read_pasted_picture,
            fetch_calendar,
            fetch_image,
            fetch_page_head,
            look_up_place,
            post_webhook,
            allow_frame,
            frame_allowed,
            capture_submit,
            capture_open,
            capture_hide,
            background_settings,
            set_background_settings,
            #[cfg(desktop)]
            tray_labels,
            #[cfg(desktop)]
            quit,
            show_data_folder,
            show_backups,
            write_backup,
            notify,
            import_pick,
            import_read,
            archive_open,
            archive_read,
            archive_save,
            archive_close,
            save_file,
            export_pdf,
            export_png,
            vault_state,
            vault_choose,
            vault_cloud,
            vault_copy_into,
            vault_create_default,
            vault_create,
            vault_new_place,
            vault_select,
            vault_forget,
            vault_reorder,
            take_shared,
            read_shared_file,
            take_opened,
            vault_open,
            vault_close,
            vault_scan,
            vault_apply,
            vault_read_text,
            vault_read_bytes,
            vault_create_file,
            vault_replace_file,
            vault_exists,
            vault_list,
            vault_reveal,
            vault_open_file,
            vault_open_link,
            vault_copy_image,
            vault_image_copied,
            vault_manifest,
            vault_sync_ignored,
            vault_identity,
            vault_rename,
            vault_set_icon,
            vault_read_synced,
            vault_write_synced,
            vault_prepare_copy,
            vault_sync_base,
            vault_save_sync_base,
            sync_status,
            sync_enable,
            sync_name,
            sync_start_pairing,
            sync_stop_pairing,
            sync_pair,
            sync_forget,
            sync_request,
            sync_mark,
            update_check,
            update_download,
            update_install,
            ai_settings,
            ai_configure,
            ai_models,
            ai_turn,
            ai_search,
            ai_cancel,
            mcp_launch,
            mcp_set_enabled,
            mcp_is_enabled,
            acp_settings,
            acp_configure,
            acp_detect_node,
            acp_pick_directory,
            acp_start_session,
            acp_load_session,
            acp_close_session,
            acp_prompt,
            acp_cancel,
            acp_set_mode,
            acp_set_model,
            acp_set_config,
            acp_respond_permission,
        ])
        .build(tauri::generate_context!())
        .expect("Morrow could not start")
        .run(|_app, event| {
            // a mac hands files to the morrow that is running rather than as arguments
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Opened { urls } = &event {
                for file in urls.iter().filter_map(|url| url.to_file_path().ok()) {
                    open_given(_app, &file);
                }
            }
            // its icon in the dock brings back a window that was put away
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = &event {
                bring_forward(_app);
            }
            if let tauri::RunEvent::Exit = event {
                #[cfg(desktop)]
                acp::kill_all();
                sync::close();
                // an import cut off by closing the window leaves nothing half done
                archive::close(false);
                vault::close();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn copies_a_photo_the_way_it_is_seen() {
        // red over blue, in a photo that says it has to be turned a quarter to the right
        let pixels = image::RgbImage::from_raw(
            16,
            8,
            [[250u8, 10, 10]; 64]
                .concat()
                .into_iter()
                .chain([[10u8, 10, 250]; 64].concat())
                .collect(),
        )
        .unwrap();
        let mut jpeg = Vec::new();
        image::codecs::jpeg::JpegEncoder::new_with_quality(&mut jpeg, 100)
            .encode_image(&pixels)
            .unwrap();
        assert_eq!(upright_picture(&jpeg).unwrap().dimensions(), (16, 8));
        let exif: &[u8] = &[
            0xff, 0xe1, 0x00, 0x22, b'E', b'x', b'i', b'f', 0, 0, b'I', b'I', 42, 0, 8, 0, 0, 0, 1,
            0, 0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0,
        ];
        let turned = [&jpeg[..2], exif, &jpeg[2..]].concat();
        let seen = upright_picture(&turned).unwrap();
        assert_eq!(seen.dimensions(), (8, 16));
        // what was the top is on the right now, red
        assert!(seen.get_pixel(7, 8)[0] > 200 && seen.get_pixel(0, 8)[2] > 200);
        assert!(upright_picture(b"not a picture").is_none());
    }

    #[test]
    fn knows_a_picture_that_was_copied_here() {
        let picture = [10, 20, 30, 255, 200, 100, 50, 128, 9, 9, 9, 0];
        // a shade off, and any colour at all where nothing of it is seen
        assert!(same_pixels(
            &picture,
            &[11, 19, 30, 255, 203, 97, 52, 129, 80, 0, 255, 0]
        ));
        assert!(!same_pixels(
            &picture,
            &[10, 20, 60, 255, 200, 100, 50, 128, 9, 9, 9, 0]
        ));
        assert!(!same_pixels(
            &picture,
            &[10, 20, 30, 255, 200, 100, 50, 40, 9, 9, 9, 0]
        ));
        assert!(!same_pixels(&picture, &picture[..8]));
    }

    #[test]
    fn looks_up_a_place_with_only_what_was_typed() {
        let url = place_search_url(" Rua Augusta 10, Lisboa ", "pt").unwrap();
        assert!(url.starts_with("https://nominatim.openstreetmap.org/search?"));
        assert!(url.contains("format=jsonv2"));
        assert!(url.contains("limit=5"));
        assert!(url.contains("q=Rua+Augusta+10%2C+Lisboa"));
        assert!(url.contains("accept-language=pt"));
        // a language that is not a language tag is left out rather than sent
        assert!(!place_search_url("Lisboa", "pt&x=1")
            .unwrap()
            .contains("accept-language"));
        assert_eq!(place_search_url("   ", "en"), None);
        assert_eq!(place_search_url(&"a".repeat(301), "en"), None);
    }

    #[test]
    #[cfg(desktop)]
    fn finds_the_markdown_file_it_was_started_for() {
        let dir = std::env::temp_dir().join(format!("morrow-given-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        std::fs::write(dir.join("Read me.MD"), "x").unwrap();
        std::fs::write(dir.join("photo.png"), "x").unwrap();
        let find = |args: &[&str]| file_in(args.iter().map(|arg| arg.to_string()), &dir);
        assert_eq!(
            find(&["--autostart", "photo.png", "Read me.MD"]),
            dunce::canonicalize(dir.join("Read me.MD")).ok()
        );
        assert_eq!(find(&["Gone.md"]), None);
        assert_eq!(find(&["--autostart"]), None);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn tells_a_picture_by_its_first_bytes() {
        assert_eq!(picture_type(b"\x89PNG\r\n\x1a\n...."), Some("image/png"));
        assert_eq!(picture_type(&[0, 0, 1, 0, 2, 0]), Some("image/x-icon"));
        assert_eq!(picture_type(b"RIFF\x10\0\0\0WEBPVP8 "), Some("image/webp"));
        assert_eq!(picture_type(b"RIFF\x10\0\0\0WAVEfmt "), None);
        assert_eq!(picture_type(b"<!doctype html>"), None);
        assert_eq!(picture_type(b""), None);
    }

    #[test]
    fn reads_the_places_openstreetmap_found() {
        let json = json!([
            { "display_name": "Rua Augusta, Lisboa", "lat": "38.7101", "lon": "-9.1368" },
            { "display_name": "Nowhere", "lat": "91", "lon": "0" },
            { "display_name": "", "lat": "1", "lon": "1" },
            { "display_name": "No point" },
            { "display_name": "Numbers", "lat": 1.5, "lon": 2.5 }
        ]);
        assert_eq!(
            place_matches(&json),
            vec![
                PlaceMatch {
                    label: "Rua Augusta, Lisboa".into(),
                    lat: 38.7101,
                    lng: -9.1368
                },
                PlaceMatch {
                    label: "Numbers".into(),
                    lat: 1.5,
                    lng: 2.5
                }
            ]
        );
        assert!(place_matches(&json!({ "error": "nope" })).is_empty());
    }

    #[test]
    fn hands_only_web_mail_and_call_addresses_to_the_system() {
        assert!(is_external_url("https://example.com"));
        assert!(is_external_url("MAILTO:ada@example.com"));
        assert!(is_external_url("tel:+442079460000"));
        assert!(!is_external_url("file:///etc/passwd"));
        assert!(!is_external_url("javascript:alert(1)"));
        assert!(!is_external_url("C:/Windows/system32/calc.exe"));
    }

    #[test]
    fn webhooks_go_only_to_web_addresses() {
        assert!(webhook_allowed("https://hooks.example.com/abc"));
        assert!(webhook_allowed("HTTP://localhost:8080/hook"));
        assert!(!webhook_allowed("file:///etc/passwd"));
        assert!(!webhook_allowed("javascript:alert(1)"));
        assert!(!webhook_allowed(&format!(
            "https://example.com/{}",
            "a".repeat(2000)
        )));
    }

    #[test]
    fn reads_file_bytes_android_sends_as_json() {
        assert_eq!(json_bytes(&json!([37, 80, 68, 70])), Some(b"%PDF".to_vec()));
        assert_eq!(json_bytes(&json!({"1": 80, "0": 37})), Some(b"%P".to_vec()));
        assert_eq!(json_bytes(&json!([300])), None);
        assert_eq!(json_bytes(&json!({"0": 1, "5": 2})), None);
        assert_eq!(json_bytes(&json!("text")), None);
    }

    #[test]
    fn serves_local_media_in_parts() {
        let dir = std::env::temp_dir().join(format!("morrow-serve-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let file = dir.join("clip.mp4");
        std::fs::write(&file, (0u8..=255).collect::<Vec<_>>()).unwrap();
        // the way the interface writes a path into an address: forward slashes on every system, C:/folder
        // on windows, and no slash at the start
        let address = |file: &Path| {
            file.to_string_lossy()
                .replace('\\', "/")
                .trim_start_matches('/')
                .to_string()
        };
        let path = address(&file);
        let request = |range: Option<&str>| {
            let mut builder = tauri::http::Request::builder()
                .uri(format!("morrow-file://localhost/local/{path}"));
            if let Some(range) = range {
                builder = builder.header("range", range);
            }
            serve_file(&builder.body(Vec::new()).unwrap())
        };
        let whole = request(None);
        assert_eq!(whole.status(), 200);
        assert_eq!(whole.body().len(), 256);
        assert_eq!(whole.headers()["content-type"], "video/mp4");
        let part = request(Some("bytes=10-19"));
        assert_eq!(part.status(), 206);
        assert_eq!(part.body(), &(10u8..20).collect::<Vec<_>>());
        assert_eq!(part.headers()["content-range"], "bytes 10-19/256");
        let open_ended = request(Some("bytes=250-"));
        assert_eq!(open_ended.body().len(), 6);
        // only media is served from outside the vault
        let text = dir.join("secret.txt");
        std::fs::write(&text, "no").unwrap();
        let other = tauri::http::Request::builder()
            .uri(format!("morrow-file://localhost/local/{}", address(&text)))
            .body(Vec::new())
            .unwrap();
        assert_eq!(serve_file(&other).status(), 404);
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
