//! The app's one window (PRD §3.1).

use serde_json::json;
use std::sync::atomic::Ordering;
use std::time::{Duration, SystemTime};
#[cfg(target_os = "macos")]
use tauri::LogicalPosition;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{Color, NewWindowResponse, PageLoadEvent, PermissionKind, PermissionResponse};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

use crate::{Desktop, page, reload, tell_page};

const LABEL: &str = "main";
const SIZE: (f64, f64) = (1280.0, 800.0);
const MIN_SIZE: (f64, f64) = (800.0, 500.0);
/// Where the traffic lights go (`mac::place_lights`): their middle on the middle of the page's 52 px top row (`e2e/desktop.spec.ts` measures
/// it).
#[cfg(target_os = "macos")]
const LIGHTS: (f64, f64) = (18.0, 28.0);
/// The page's background, so the window never flashes white.
const BACKGROUND: Color = Color(0x18, 0x18, 0x1c, 0xff);

pub fn main(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(LABEL)
}

/// The usual size, or what the screen has room for.
fn size(app: &AppHandle) -> (f64, f64) {
    let Ok(Some(screen)) = app.primary_monitor() else { return SIZE };
    let room = screen.work_area().size.to_logical::<f64>(screen.scale_factor());
    (SIZE.0.min(room.width).max(MIN_SIZE.0), SIZE.1.min(room.height).max(MIN_SIZE.1))
}

/// The app's own page may record audio, and nothing else: no camera, no screen. A headless run may not even do that.
fn may_use(headless: bool, what: &PermissionKind) -> PermissionResponse {
    if matches!(what, PermissionKind::Microphone) && !headless {
        PermissionResponse::Allow
    } else {
        PermissionResponse::Deny
    }
}

/// Makes the window. It stays hidden until the page has loaded.
pub fn create(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    let desktop = app.state::<Desktop>();
    let headless = desktop.screen.headless.is_some();
    // On macOS the window has no title bar: the page's top row holds the traffic lights (PRD §5.8). Other systems keep
    // their own frame.
    let host = json!({ "chrome": if cfg!(target_os = "macos") { "unified" } else { "native" } });
    let links = app.clone();
    let (width, height) = size(app);

    let mut builder = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::CustomProtocol(page::url()))
        .title("Chordinal")
        .inner_size(width, height)
        .min_inner_size(MIN_SIZE.0, MIN_SIZE.1)
        .center()
        .visible(false)
        .background_color(BACKGROUND)
        .initialization_script(include_str!("bridge.js").replace("__HOST__", &host.to_string()))
        // What plays goes on while the window is hidden (`mac::keep_awake` does the rest on macOS).
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_permission_request(move |_, what| may_use(headless, &what))
        // Files are dropped on the page, which reads them itself.
        .disable_drag_drop_handler()
        // Every page in the window is the app's own.
        .on_navigation(page::is_own)
        // Web links open in the browser, never in the app's window; nothing else is opened.
        .on_new_window(move |url, _| {
            if matches!(url.scheme(), "http" | "https") {
                links.state::<Desktop>().screen.open_link(&links, url.as_str());
            }
            NewWindowResponse::Deny
        })
        .on_document_title_changed(|window, title| {
            let _ = window.set_title(&title);
            #[cfg(target_os = "macos")]
            let _ = crate::mac::place_lights(&window, LIGHTS);
        })
        .on_page_load(|window, load| match load.event() {
            PageLoadEvent::Started => window.state::<Desktop>().page_there.store(false, Ordering::SeqCst),
            PageLoadEvent::Finished => on_loaded(&window),
        });
    if headless {
        // The page stores nothing itself: everything goes over the bridge to the data folder.
        builder = builder
            .focused(false)
            .incognito(true)
            .initialization_script(include_str!("../../../../e2e/quiet.js"))
            .initialization_script(
                include_str!("headless.js").replace("__BEEPS__", &desktop.pretend_microphone.to_string()),
            );
    }
    #[cfg(target_os = "macos")]
    {
        builder = builder
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(LogicalPosition::new(LIGHTS.0, LIGHTS.1))
            .accept_first_mouse(false);
    }
    builder.build()
}

/// The page has loaded.
fn on_loaded(window: &WebviewWindow) {
    let desktop = window.state::<Desktop>();
    let headless = desktop.screen.headless.is_some();
    desktop.page_there.store(true, Ordering::SeqCst);
    #[cfg(debug_assertions)]
    if headless {
        crate::checks::listen(window.app_handle());
    }
    #[cfg(target_os = "macos")]
    {
        if headless && let Err(e) = crate::mac::mute(window) {
            eprintln!("The page could not be muted: {e}");
        }
        if let Err(e) = crate::mac::keep_awake(window) {
            eprintln!("The page may run late while it is hidden: {e}");
        }
    }
    if headless || window.is_visible().unwrap_or(false) {
        return;
    }
    if let Err(e) = window.show().and_then(|()| window.set_focus()) {
        eprintln!("Could not show the window: {e}");
    }
}

/// Shows the window, wherever it went.
pub fn bring_forward(app: &AppHandle) {
    let Some(window) = main(app) else { return };
    if app.state::<Desktop>().screen.headless.is_some() {
        return;
    }
    if let Err(e) = window.unminimize().and_then(|()| window.show()).and_then(|()| window.set_focus()) {
        eprintln!("Could not show the window: {e}");
    }
}

/// Full screen hides the traffic lights, so the page gives back the room it kept for them, and they are put back in
/// their place after it.
pub fn resized(window: &WebviewWindow) {
    let desktop = window.state::<Desktop>();
    let Ok(now) = window.is_fullscreen() else { return };
    if desktop.full_screen.swap(now, Ordering::SeqCst) != now {
        tell_page(window, "fullScreen", &json!(now));
        #[cfg(target_os = "macos")]
        let _ = crate::mac::place_lights(window, LIGHTS);
    }
}

pub fn toggle_maximized(window: &WebviewWindow) -> tauri::Result<()> {
    if window.is_maximized()? { window.unmaximize() } else { window.maximize() }
}

/// What the system's own title bar does on a double-click.
pub fn title_bar_double_click(window: &WebviewWindow) -> tauri::Result<()> {
    if window.is_fullscreen()? {
        return Ok(());
    }
    #[cfg(target_os = "macos")]
    match crate::mac::title_bar_action() {
        crate::mac::TitleBarAction::Minimize => return window.minimize(),
        crate::mac::TitleBarAction::Nothing => return Ok(()),
        crate::mac::TitleBarAction::Zoom => {}
    }
    toggle_maximized(window)
}

/// Loads the page again after its process ended. On a very busy Mac the process may not even start: a plain reload does
/// nothing then, since no page was loaded yet, and the window, which waits for the page, would never show.
#[cfg(target_os = "macos")]
pub fn load_again(webview: &tauri::Webview) {
    let webview = webview.clone();
    std::thread::spawn(move || {
        // Not at once, so a process that keeps ending doesn't keep the Mac busy.
        std::thread::sleep(Duration::from_millis(500));
        if let Err(e) = webview.navigate(page::url()) {
            eprintln!("Could not load the page again: {e}");
        }
    });
}

/// `--dev`: the page is built again on every change; the window reloads once that settles.
pub fn reload_on_build(app: &AppHandle) {
    let app = app.clone();
    let web = app.state::<Desktop>().resources.web.clone();
    let newest = move || -> Option<SystemTime> {
        let files = std::fs::read_dir(&web).ok()?.flatten();
        files.filter_map(|f| f.metadata().ok()?.modified().ok()).max()
    };
    std::thread::spawn(move || {
        let (mut loaded, mut last) = (newest(), newest());
        loop {
            std::thread::sleep(Duration::from_millis(200));
            let now = newest();
            if now.is_some() && now == last && now != loaded {
                loaded = now;
                reload(&app);
            }
            last = now;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_microphone_may_be_used_and_never_by_a_headless_run() {
        let allowed = |headless, what| matches!(may_use(headless, &what), PermissionResponse::Allow);
        assert!(allowed(false, PermissionKind::Microphone));
        assert!(!allowed(false, PermissionKind::Camera));
        assert!(!allowed(false, PermissionKind::Geolocation));
        assert!(!allowed(true, PermissionKind::Microphone));
    }
}
