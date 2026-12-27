// morrow kept running once its window is closed. closing then only puts the window away, so quick capture,
// reminders and sync go on, and the icon in the system tray brings it back or quits
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Runtime};

const ID: &str = "morrow";

static QUITTING: AtomicBool = AtomicBool::new(false);
static LABELS: Mutex<Option<Labels>> = Mutex::new(None);

// the words of the icon's menu, which the interface sends in the language it is in
#[derive(serde::Deserialize, Clone)]
pub struct Labels {
    open: String,
    capture: String,
    quit: String,
}

fn labels() -> Labels {
    let sent = LABELS.lock().ok().and_then(|labels| labels.clone());
    sent.unwrap_or_else(|| Labels {
        open: "Open Morrow".into(),
        capture: "Quick capture".into(),
        quit: "Quit Morrow".into(),
    })
}

fn menu<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<Menu<R>> {
    let words = labels();
    let item = |id: &str, label: &str| {
        MenuItem::with_id(app, id, label.replace('&', "&&"), true, None::<&str>)
    };
    Menu::with_items(
        app,
        &[
            &item("open", &words.open)?,
            &item("capture", &words.capture)?,
            &PredefinedMenuItem::separator(app)?,
            &item("quit", &words.quit)?,
        ],
    )
}

pub fn set_labels<R: Runtime>(app: &AppHandle<R>, words: Labels) -> tauri::Result<()> {
    if let Ok(mut labels) = LABELS.lock() {
        *labels = Some(words);
    }
    match app.tray_by_id(ID) {
        Some(icon) => icon.set_menu(Some(menu(app)?)),
        None => Ok(()),
    }
}

// a linux desktop may have no library for tray icons, and asking for one without it would end morrow
#[cfg(target_os = "linux")]
fn available() -> bool {
    ["libayatana-appindicator3.so.1", "libappindicator3.so.1"]
        .iter()
        .any(|name| unsafe { libloading::Library::new(name) }.is_ok())
}

#[cfg(not(target_os = "linux"))]
fn available() -> bool {
    true
}

pub fn shown<R: Runtime>(app: &AppHandle<R>) -> bool {
    app.tray_by_id(ID).is_some()
}

// puts the icon in the tray while morrow is kept running, and takes it away once it is not
pub fn show<R: Runtime>(app: &AppHandle<R>, wanted: bool) -> tauri::Result<()> {
    if !wanted {
        app.remove_tray_by_id(ID);
        return Ok(());
    }
    if shown(app) || !available() {
        return Ok(());
    }
    // a click opens the menu on a mac, everywhere else it opens morrow and the other button the menu
    let menu_on_click = cfg!(target_os = "macos");
    let mut icon = TrayIconBuilder::with_id(ID)
        .menu(&menu(app)?)
        .tooltip("Morrow")
        .show_menu_on_left_click(menu_on_click)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => crate::bring_forward(app),
            "capture" => {
                // the first time makes a window, which would wait forever on the thread this runs on
                let app = app.clone();
                tauri::async_runtime::spawn(async move { crate::open_capture(&app) });
            }
            "quit" => quit(app),
            _ => {}
        })
        .on_tray_icon_event(move |icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                if !menu_on_click {
                    crate::bring_forward(icon.app_handle());
                }
            }
        });
    if let Some(image) = app.default_window_icon() {
        icon = icon.icon(image.clone());
    }
    icon.build(app).map(|_| ())
}

// whether closing the window only puts it away. a single file open in a window of its own has no tray
pub fn keeps_running<R: Runtime>(app: &AppHandle<R>) -> bool {
    use tauri::Manager;
    let alone = app
        .try_state::<crate::SingleFile>()
        .is_some_and(|single| single.0.is_some());
    !alone && !QUITTING.load(Ordering::SeqCst) && crate::background::read().keep_running
}

// ends morrow itself, once the window has saved what was written the way it does when it closes
pub fn quit<R: Runtime>(app: &AppHandle<R>) {
    QUITTING.store(true, Ordering::SeqCst);
    match crate::main_window(app) {
        Some(window) => {
            let _ = window.close();
        }
        None => app.exit(0),
    }
}
