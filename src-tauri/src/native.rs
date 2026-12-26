// what each system's webview does its own way: printing a page to pdf, a picture of the window, spelling
use std::path::Path;
use std::sync::{Arc, Mutex};
use tauri::{Runtime, WebviewWindow};
use tokio::sync::oneshot;

pub type Res<T> = Result<T, String>;

// linux and windows print a page straight into a pdf file, the other systems go through the print dialog
pub const PRINTS_TO_FILE: bool = cfg!(any(target_os = "linux", windows));
// and those two can take a picture of the window
pub const CAPTURES: bool = cfg!(any(target_os = "linux", windows));

// 2026-11-10T08-41-00-123Z, the moment as a backup's name, sorting in time order
pub fn iso_stamp() -> String {
    let ms = crate::paths::now_ms();
    let (secs, millis) = (ms / 1000, ms % 1000);
    let days = (secs / 86_400) as i64;
    let rest = secs % 86_400;
    // days since 1970 to a calendar date, howard hinnant's method
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!(
        "{year:04}-{month:02}-{day:02}T{:02}-{:02}-{:02}-{millis:03}Z",
        rest / 3600,
        rest / 60 % 60,
        rest % 60
    )
}

// a channel whose sender can be handed to callbacks that may be called more than once. only linux and
// windows print and take pictures themselves, so macos has no use for this or for crop_png below
#[cfg_attr(not(any(target_os = "linux", windows)), allow(dead_code))]
fn once<T: Send + 'static>() -> (impl Fn(T) + Clone + Send + 'static, oneshot::Receiver<T>) {
    let (send, receive) = oneshot::channel();
    let slot = Arc::new(Mutex::new(Some(send)));
    let fire = move |value: T| {
        if let Some(send) = slot.lock().ok().and_then(|mut slot| slot.take()) {
            let _ = send.send(value);
        }
    };
    (fire, receive)
}

// the part of a picture of the whole window that the page asked for. the page measures in its own pixels,
// which zooming and the screen's scale make larger or smaller, so it says how wide it is in those
#[cfg_attr(not(any(target_os = "linux", windows)), allow(dead_code))]
pub fn crop_png(png: &[u8], area: [f64; 4], viewport_width: f64) -> Res<Vec<u8>> {
    let image = image::load_from_memory(png).map_err(|error| error.to_string())?;
    let scale = if viewport_width > 0.0 {
        f64::from(image.width()) / viewport_width
    } else {
        1.0
    };
    let [x, y, width, height] = area.map(|value| (value * scale).round().max(0.0) as u32);
    let x = x.min(image.width().saturating_sub(1));
    let y = y.min(image.height().saturating_sub(1));
    let width = width.min(image.width() - x).max(1);
    let height = height.min(image.height() - y).max(1);
    let mut out = std::io::Cursor::new(Vec::new());
    image
        .crop_imm(x, y, width, height)
        .write_to(&mut out, image::ImageFormat::Png)
        .map_err(|error| error.to_string())?;
    Ok(out.into_inner())
}

// the languages picked for spelling in settings, kept beside morrow's other files. none picked means the
// languages the system is set to
const SPELL_FILE: &str = "spell-languages.json";

fn valid_language(code: &str) -> bool {
    !code.is_empty()
        && code.len() <= 16
        && code
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_')
}

pub fn chosen_spell_languages() -> Vec<String> {
    std::fs::read_to_string(crate::paths::data_dir().join(SPELL_FILE))
        .ok()
        .and_then(|text| serde_json::from_str::<Vec<String>>(&text).ok())
        .unwrap_or_default()
        .into_iter()
        .filter(|code| valid_language(code))
        .take(8)
        .collect()
}

fn save_spell_languages(languages: &[String]) -> Res<()> {
    let clean: Vec<&String> = languages
        .iter()
        .filter(|code| valid_language(code))
        .take(8)
        .collect();
    let text = serde_json::to_string(&clean).map_err(|error| error.to_string())?;
    std::fs::write(crate::paths::data_dir().join(SPELL_FILE), text)
        .map_err(|error| error.to_string())
}

// the languages spelling uses on this system: the ones picked, or the system's own
pub fn spell_languages() -> Vec<String> {
    let chosen = chosen_spell_languages();
    if chosen.is_empty() {
        system_spell_languages()
    } else {
        chosen
    }
}

#[cfg(target_os = "linux")]
pub fn system_spell_languages() -> Vec<String> {
    let mut languages: Vec<String> = ["LC_ALL", "LC_MESSAGES", "LANG", "LANGUAGE"]
        .iter()
        .filter_map(|name| std::env::var(name).ok())
        .flat_map(|value| value.split(':').map(String::from).collect::<Vec<_>>())
        .map(|value| {
            value
                .split('.')
                .next()
                .unwrap_or_default()
                .replace('_', "-")
        })
        .filter(|value| !value.is_empty() && value != "C" && value != "POSIX")
        .collect();
    languages.dedup();
    if languages.is_empty() {
        languages.push("en-US".into());
    }
    languages.truncate(3);
    languages
}

#[cfg(windows)]
pub fn system_spell_languages() -> Vec<String> {
    windows_languages()
}

// macos and phones check spelling in every language the system has, by themselves
#[cfg(not(any(target_os = "linux", windows)))]
pub fn system_spell_languages() -> Vec<String> {
    Vec::new()
}

// keeps the picked languages. linux checks in them at once. on windows morrow checks pages itself in them at
// once too, the small text fields the web view checks take them the next time morrow opens. true when a
// restart is needed
pub fn set_spell_languages<R: Runtime>(
    window: &WebviewWindow<R>,
    languages: &[String],
) -> Res<bool> {
    save_spell_languages(languages)?;
    #[cfg(target_os = "linux")]
    {
        let languages = spell_languages();
        let _ = window.with_webview(move |webview| {
            use webkit2gtk::{WebContextExt, WebViewExt};
            if let Some(context) = webview.inner().context() {
                let codes: Vec<String> = languages
                    .iter()
                    .map(|code| code.replace('-', "_"))
                    .collect();
                let refs: Vec<&str> = codes.iter().map(String::as_str).collect();
                context.set_spell_checking_languages(&refs);
            }
        });
        Ok(false)
    }
    #[cfg(windows)]
    {
        let _ = window;
        Ok(false)
    }
    #[cfg(not(any(target_os = "linux", windows)))]
    {
        let _ = window;
        Ok(false)
    }
}

// webview2 keeps the languages it checks spelling in with its profile, set once when the profile was first
// made, and --accept-lang only counts for a new one. so a profile made while windows had one language kept
// checking only that one. the profile's preferences are written with the languages before it starts, the
// same keys edge's language settings write
#[cfg(windows)]
pub fn prepare_spelling(profile_dir: &Path) {
    let languages = spell_languages();
    if languages.is_empty() {
        return;
    }
    let file = profile_dir
        .join("EBWebView")
        .join("Default")
        .join("Preferences");
    let mut preferences: serde_json::Value = std::fs::read_to_string(&file)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .filter(serde_json::Value::is_object)
        .unwrap_or_else(|| serde_json::json!({}));
    let root = preferences.as_object_mut().expect("an object");
    let section = |root: &mut serde_json::Map<String, serde_json::Value>, name: &str| {
        let entry = root
            .entry(name.to_string())
            .or_insert_with(|| serde_json::json!({}));
        if !entry.is_object() {
            *entry = serde_json::json!({});
        }
        entry.as_object_mut().expect("an object").clone()
    };
    let mut spellcheck = section(root, "spellcheck");
    spellcheck.insert("dictionaries".into(), serde_json::json!(languages));
    spellcheck.insert("dictionary".into(), serde_json::json!(""));
    root.insert("spellcheck".into(), serde_json::Value::Object(spellcheck));
    let mut browser = section(root, "browser");
    browser.insert("enable_spellchecking".into(), serde_json::json!(true));
    root.insert("browser".into(), serde_json::Value::Object(browser));
    let mut intl = section(root, "intl");
    intl.insert(
        "accept_languages".into(),
        serde_json::json!(languages.join(",")),
    );
    intl.insert(
        "selected_languages".into(),
        serde_json::json!(languages.join(",")),
    );
    root.insert("intl".into(), serde_json::Value::Object(intl));
    if let Some(parent) = file.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string(&preferences) {
        let _ = std::fs::write(&file, text);
    }
}

#[cfg(target_os = "linux")]
pub fn setup_webview<R: Runtime>(window: &WebviewWindow<R>) {
    let _ = window.with_webview(|webview| {
        use webkit2gtk::{WebContextExt, WebViewExt};
        let Some(context) = webview.inner().context() else {
            return;
        };
        // webkitgtk leaves spelling off, it is checked in the languages picked in settings, or the ones
        // this computer is set to
        let languages: Vec<String> = spell_languages()
            .iter()
            .map(|code| code.replace('-', "_"))
            .collect();
        let refs: Vec<&str> = languages.iter().map(String::as_str).collect();
        context.set_spell_checking_languages(&refs);
        context.set_spell_checking_enabled(true);
        // drawing on the graphics card keeps scrolling and typing smooth in long pages
        if let Some(settings) = webkit2gtk::WebViewExt::settings(&webview.inner()) {
            use webkit2gtk::SettingsExt;
            settings
                .set_hardware_acceleration_policy(webkit2gtk::HardwareAccelerationPolicy::Always);
            settings.set_enable_smooth_scrolling(true);
        }
    });
}

#[cfg(target_os = "linux")]
pub async fn print_to_pdf<R: Runtime>(window: &WebviewWindow<R>, path: &Path) -> Res<()> {
    let uri = url::Url::from_file_path(path)
        .map_err(|_| "Invalid path.".to_string())?
        .to_string();
    let (done, receive) = once::<Res<()>>();
    window
        .with_webview(move |webview| {
            use webkit2gtk::{PrintOperation, PrintOperationExt};
            let operation = PrintOperation::new(&webview.inner());
            let settings = gtk::PrintSettings::new();
            settings.set_printer("Print to File");
            settings.set("output-uri", Some(&uri));
            settings.set("output-file-format", Some("pdf"));
            let page = gtk::PageSetup::new();
            page.set_paper_size(&gtk::PaperSize::new(Some(gtk::PAPER_NAME_A4)));
            for set in [
                gtk::PageSetup::set_top_margin,
                gtk::PageSetup::set_bottom_margin,
                gtk::PageSetup::set_left_margin,
                gtk::PageSetup::set_right_margin,
            ] {
                set(&page, 0.6, gtk::Unit::Inch);
            }
            operation.set_print_settings(&settings);
            operation.set_page_setup(&page);
            let finished = done.clone();
            operation.connect_finished(move |_| finished(Ok(())));
            let failed = done.clone();
            operation.connect_failed(move |_, error| failed(Err(error.to_string())));
            operation.print();
        })
        .map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())?
}

#[cfg(target_os = "linux")]
pub async fn capture<R: Runtime>(
    window: &WebviewWindow<R>,
    area: [f64; 4],
    viewport_width: f64,
) -> Res<Vec<u8>> {
    let (done, receive) = once::<Res<Vec<u8>>>();
    window
        .with_webview(move |webview| {
            use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
            webview.inner().snapshot(
                SnapshotRegion::Visible,
                SnapshotOptions::NONE,
                None::<&gtk::gio::Cancellable>,
                move |result| {
                    let png = result
                        .map_err(|error| error.to_string())
                        .and_then(|surface| {
                            let mut bytes = Vec::new();
                            cairo::ImageSurface::try_from(surface)
                                .map_err(|_| "The picture could not be made.".to_string())?
                                .write_to_png(&mut bytes)
                                .map_err(|error| error.to_string())?;
                            Ok(bytes)
                        });
                    done(png);
                },
            );
        })
        .map_err(|error| error.to_string())?;
    let png = receive.await.map_err(|error| error.to_string())??;
    crop_png(&png, area, viewport_width)
}

// home and end never reach the page on windows, the web view takes them as keys of its own before the page
// sees them. they are caught here as they go down and handed to the page, which moves the cursor itself
#[cfg(windows)]
pub fn setup_webview<R: Runtime>(window: &WebviewWindow<R>) {
    use tauri::Emitter;
    use webview2_com::AcceleratorKeyPressedEventHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::{
        COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN, COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN,
    };
    use windows::Win32::UI::Input::KeyboardAndMouse::{
        GetKeyState, VK_CONTROL, VK_END, VK_HOME, VK_MENU, VK_SHIFT,
    };
    let target = window.clone();
    let _ = window.with_webview(move |webview| {
        let controller = webview.controller();
        let handler = AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
            let Some(args) = args else {
                return Ok(());
            };
            let mut kind = COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN;
            let mut key = 0u32;
            unsafe {
                args.KeyEventKind(&mut kind)?;
                args.VirtualKey(&mut key)?;
            }
            let down = kind == COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN
                || kind == COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN;
            let held = |code: u16| unsafe { GetKeyState(code as i32) } < 0;
            if key != VK_HOME.0 as u32 && key != VK_END.0 as u32 || held(VK_MENU.0) {
                return Ok(());
            }
            unsafe { args.SetHandled(true)? };
            if down {
                let _ = target.emit_to(
                    target.label(),
                    "morrow:line-key",
                    serde_json::json!({
                        "key": if key == VK_HOME.0 as u32 { "Home" } else { "End" },
                        "shift": held(VK_SHIFT.0),
                        "ctrl": held(VK_CONTROL.0),
                    }),
                );
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = unsafe { controller.add_AcceleratorKeyPressed(&handler, &mut token) };
    });
}

// webview2 checks spelling only in the language windows shows itself in. the electron app checked the
// first three of the languages windows is set up for, so writing in english, spanish and portuguese at
// once was fine. the web view takes the same list as its languages, which spelling follows
#[cfg(windows)]
pub fn browser_args() -> String {
    // wry's own arguments, which giving any replaces
    let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection");
    let languages = spell_languages();
    if !languages.is_empty() {
        args.push_str(" --accept-lang=");
        args.push_str(&languages.join(","));
    }
    args
}

#[cfg(windows)]
fn windows_languages() -> Vec<String> {
    use windows::Win32::Globalization::{GetUserPreferredUILanguages, MUI_LANGUAGE_NAME};
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_MULTI_SZ};
    use windows_core::{w, PWSTR};
    let split = |buffer: &[u16]| -> Vec<String> {
        buffer
            .split(|unit| *unit == 0)
            .filter(|part| !part.is_empty())
            .map(String::from_utf16_lossy)
            .collect()
    };
    // the list in settings, languages and regions, in the order picked there
    let mut languages = unsafe {
        let mut size = 0u32;
        let key = w!("Control Panel\\International\\User Profile");
        let value = w!("Languages");
        let found = RegGetValueW(
            HKEY_CURRENT_USER,
            key,
            value,
            RRF_RT_REG_MULTI_SZ,
            None,
            None,
            Some(&mut size),
        );
        if found.is_ok() && size > 0 {
            let mut buffer = vec![0u16; size as usize / 2 + 1];
            let read = RegGetValueW(
                HKEY_CURRENT_USER,
                key,
                value,
                RRF_RT_REG_MULTI_SZ,
                None,
                Some(buffer.as_mut_ptr().cast()),
                Some(&mut size),
            );
            if read.is_ok() {
                split(&buffer)
            } else {
                Vec::new()
            }
        } else {
            Vec::new()
        }
    };
    if languages.is_empty() {
        unsafe {
            let (mut count, mut size) = (0u32, 0u32);
            if GetUserPreferredUILanguages(MUI_LANGUAGE_NAME, &mut count, None, &mut size).is_ok() {
                let mut buffer = vec![0u16; size as usize];
                if GetUserPreferredUILanguages(
                    MUI_LANGUAGE_NAME,
                    &mut count,
                    Some(PWSTR(buffer.as_mut_ptr())),
                    &mut size,
                )
                .is_ok()
                {
                    languages = split(&buffer);
                }
            }
        }
    }
    languages.retain(|code| code.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'));
    languages.dedup();
    languages.truncate(3);
    languages
}

// asks chromium for something only its developer tools offer, and gives back its answer as json
#[cfg(windows)]
async fn devtools<R: Runtime>(
    window: &WebviewWindow<R>,
    method: &'static str,
    params: serde_json::Value,
) -> Res<String> {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows_core::HSTRING;
    let params = params.to_string();
    let (done, receive) = once::<Res<String>>();
    window
        .with_webview(move |webview| {
            let result = (|| -> windows_core::Result<()> {
                let core = unsafe { webview.controller().CoreWebView2()? };
                let finished = done.clone();
                let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(
                    move |result, json| {
                        finished(
                            result
                                .map(|()| json)
                                .map_err(|error| error.message().to_string()),
                        );
                        Ok(())
                    },
                ));
                unsafe {
                    core.CallDevToolsProtocolMethod(
                        &HSTRING::from(method),
                        &HSTRING::from(params.as_str()),
                        &handler,
                    )
                }
            })();
            if let Err(error) = result {
                done(Err(error.message().to_string()));
            }
        })
        .map_err(|error| error.to_string())?;
    receive.await.map_err(|error| error.to_string())?
}

// a paste where the cursor is, the way ctrl+v makes one. a page may not read the clipboard by itself, so the menu
// of a right click asks for it here
#[cfg(windows)]
pub async fn paste<R: Runtime>(window: &WebviewWindow<R>) -> Res<()> {
    let key = serde_json::json!({
        "type": "rawKeyDown",
        "key": "Unidentified",
        "commands": ["Paste"],
    });
    devtools(window, "Input.dispatchKeyEvent", key)
        .await
        .map(|_| ())
}

#[cfg(target_os = "linux")]
pub async fn paste<R: Runtime>(window: &WebviewWindow<R>) -> Res<()> {
    window
        .with_webview(|webview| {
            use webkit2gtk::WebViewExt;
            webview.inner().execute_editing_command("Paste");
        })
        .map_err(|error| error.to_string())
}

#[cfg(windows)]
pub async fn print_to_pdf<R: Runtime>(window: &WebviewWindow<R>, path: &Path) -> Res<()> {
    use base64::Engine;
    // chromium's own printing, which also writes the page's headings as the pdf's bookmarks. a4 in inches,
    // with the same margins as before, and backgrounds such as table headers
    let params = serde_json::json!({
        "paperWidth": 8.27,
        "paperHeight": 11.69,
        "marginTop": 0.6,
        "marginBottom": 0.6,
        "marginLeft": 0.6,
        "marginRight": 0.6,
        "printBackground": true,
        "displayHeaderFooter": false,
        "generateDocumentOutline": true,
        "generateTaggedPDF": true,
    });
    let json = devtools(window, "Page.printToPDF", params).await?;
    let reply: serde_json::Value =
        serde_json::from_str(&json).map_err(|error| error.to_string())?;
    let data = reply["data"]
        .as_str()
        .ok_or_else(|| "The PDF could not be saved.".to_string())?;
    let bytes = base64::engine::general_purpose::STANDARD
        .decode(data)
        .map_err(|error| error.to_string())?;
    std::fs::write(path, bytes).map_err(|error| error.to_string())
}

#[cfg(windows)]
pub async fn capture<R: Runtime>(
    window: &WebviewWindow<R>,
    area: [f64; 4],
    viewport_width: f64,
) -> Res<Vec<u8>> {
    use webview2_com::CapturePreviewCompletedHandler;
    use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG;
    use windows::Win32::System::Com::{IStream, STATFLAG_NONAME, STATSTG, STREAM_SEEK_SET};
    use windows::Win32::UI::Shell::SHCreateMemStream;
    let (done, receive) = once::<Res<Vec<u8>>>();
    window
        .with_webview(move |webview| {
            let result = (|| -> windows_core::Result<()> {
                let core = unsafe { webview.controller().CoreWebView2()? };
                let stream: IStream = unsafe { SHCreateMemStream(None) }
                    .ok_or_else(windows_core::Error::from_thread)?;
                let reading = stream.clone();
                let finished = done.clone();
                let handler = CapturePreviewCompletedHandler::create(Box::new(move |result| {
                    let bytes = result.and_then(|()| unsafe {
                        let mut stat = STATSTG::default();
                        reading.Stat(&mut stat, STATFLAG_NONAME)?;
                        reading.Seek(0, STREAM_SEEK_SET, None)?;
                        let mut data = vec![0u8; stat.cbSize as usize];
                        let mut read = 0u32;
                        reading
                            .Read(data.as_mut_ptr().cast(), data.len() as u32, Some(&mut read))
                            .ok()?;
                        data.truncate(read as usize);
                        Ok(data)
                    });
                    finished(bytes.map_err(|error| error.message().to_string()));
                    Ok(())
                }));
                unsafe {
                    core.CapturePreview(
                        COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                        &stream,
                        &handler,
                    )
                }
            })();
            if let Err(error) = result {
                done(Err(error.message().to_string()));
            }
        })
        .map_err(|error| error.to_string())?;
    let png = receive.await.map_err(|error| error.to_string())??;
    crop_png(&png, area, viewport_width)
}

// macos, android and ios: the system's own print dialog, which saves as pdf too
#[cfg(not(any(target_os = "linux", windows)))]
pub fn setup_webview<R: Runtime>(_window: &WebviewWindow<R>) {}

// there the web view asks the person itself when a page wants to paste
#[cfg(not(any(target_os = "linux", windows)))]
pub async fn paste<R: Runtime>(_window: &WebviewWindow<R>) -> Res<()> {
    Err("Pasting from a menu is not available on this system.".into())
}

#[cfg(not(any(target_os = "linux", windows)))]
pub async fn print_to_pdf<R: Runtime>(_window: &WebviewWindow<R>, _path: &Path) -> Res<()> {
    Err("Printing to a file is not available on this system.".into())
}

#[cfg(not(any(target_os = "linux", windows)))]
pub async fn capture<R: Runtime>(
    _window: &WebviewWindow<R>,
    _area: [f64; 4],
    _viewport_width: f64,
) -> Res<Vec<u8>> {
    Err("Saving a picture of the canvas is not available on this system yet.".into())
}

// files copied in the file manager, which the web view on windows hands the page as a name only
#[cfg(windows)]
pub fn clipboard_files() -> Vec<String> {
    use windows::Win32::System::DataExchange::{CloseClipboard, GetClipboardData, OpenClipboard};
    use windows::Win32::UI::Shell::{DragQueryFileW, HDROP};
    const CF_HDROP: u32 = 15;
    let mut paths = Vec::new();
    unsafe {
        if OpenClipboard(None).is_err() {
            return paths;
        }
        if let Ok(handle) = GetClipboardData(CF_HDROP) {
            let drop = HDROP(handle.0);
            let count = DragQueryFileW(drop, u32::MAX, None);
            for index in 0..count.min(20) {
                let length = DragQueryFileW(drop, index, None) as usize;
                let mut buffer = vec![0u16; length + 1];
                let written = DragQueryFileW(drop, index, Some(&mut buffer)) as usize;
                paths.push(String::from_utf16_lossy(
                    &buffer[..written.min(buffer.len())],
                ));
            }
        }
        let _ = CloseClipboard();
    }
    paths
}

// other systems give the page the copied files, or their paths as text
#[cfg(not(windows))]
pub fn clipboard_files() -> Vec<String> {
    Vec::new()
}

#[cfg(test)]
mod tests {
    #[test]
    fn stamps_sort_in_time_order() {
        let stamp = super::iso_stamp();
        assert_eq!(stamp.len(), "2026-11-10T08-41-00-123Z".len());
        assert!(stamp.starts_with("20"));
    }
}
