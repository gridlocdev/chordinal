//! What only macOS needs, where Tauri has no call for it.

use objc2::ffi::class_replaceMethod;
use objc2::runtime::{AnyClass, AnyObject, Imp, Sel};
use objc2::{MainThreadMarker, msg_send, sel};
use objc2_app_kit::NSApplication;
use objc2_foundation::{NSDictionary, NSNumber, NSString, NSUserDefaults, ns_string};
use std::sync::OnceLock;
use tauri::AppHandle;

use crate::menu::Edit;

static APP: OnceLock<AppHandle> = OnceLock::new();

/// Quit from the Dock, logging out and shutting down all send `terminate:`, which would end the app before the page
/// has asked about unsaved changes. It goes through the app's own Quit instead.
pub fn save_before_terminating(app: &AppHandle) {
    extern "C-unwind" fn terminate(_app: &AnyObject, _command: Sel, _sender: *mut AnyObject) {
        if let Some(app) = APP.get() {
            crate::ask_to_close(app);
        }
    }
    let Some(main_thread) = MainThreadMarker::new() else { return };
    if APP.set(app.clone()).is_err() {
        return;
    }
    let shared = NSApplication::sharedApplication(main_thread);
    let class: &AnyClass = AsRef::<AnyObject>::as_ref(&*shared).class();
    // SAFETY: `terminate:` takes the sender and returns nothing (`v@:@`), as the function above does. The class is
    // the one the window library made for this app.
    unsafe {
        let imp: Imp =
            std::mem::transmute::<extern "C-unwind" fn(&AnyObject, Sel, *mut AnyObject), Imp>(terminate);
        class_replaceMethod(std::ptr::from_ref(class).cast_mut(), sel!(terminate:), imp, c"v@:@".as_ptr());
    }
}

/// Quits as the Dock does, for the checks.
#[cfg(debug_assertions)]
pub fn terminate() {
    if let Some(main_thread) = MainThreadMarker::new() {
        NSApplication::sharedApplication(main_thread).terminate(None);
    }
}

/// Mutes the page of a headless run, on top of `e2e/quiet.js`. WebKit has no public call for it, so this asks first
/// whether it is there.
pub fn mute(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    /// `_WKMediaAudioMuted`.
    const AUDIO: isize = 1;
    window.with_webview(|webview| {
        // SAFETY: Tauri hands over its WKWebView on the main thread. `_setPageMuted:` takes an NSInteger of flags.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            if msg_send![view, respondsToSelector: sel!(_setPageMuted:)] {
                let _: () = msg_send![view, _setPageMuted: AUDIO];
            }
        }
    })
}

/// Text fields underline misspelled words and change nothing by themselves, as in a browser. The web view would
/// otherwise follow the system's keyboard settings: no underlines, but straight quotes and words changed while typing.
/// These are defaults for this run, so a choice made in the Edit or right-click menu still wins.
pub fn spell_as_a_browser_does() {
    let on = [ns_string!("WebContinuousSpellCheckingEnabled")];
    let off = [
        ns_string!("WebAutomaticSpellingCorrectionEnabled"),
        ns_string!("WebAutomaticQuoteSubstitutionEnabled"),
        ns_string!("WebAutomaticDashSubstitutionEnabled"),
        ns_string!("WebAutomaticTextReplacementEnabled"),
    ];
    let names: Vec<&NSString> = on.iter().chain(&off).copied().collect();
    let values: Vec<_> = names.iter().map(|name| NSNumber::new_bool(on.contains(name))).collect();
    let defaults = NSDictionary::from_retained_objects(&names, &values);
    // SAFETY: every value is a number, which a defaults domain may hold.
    unsafe {
        let _: () = msg_send![&*NSUserDefaults::standardUserDefaults(), registerDefaults: &*defaults];
    }
}

/// What a double-click on a title bar does on this Mac (System Settings > Desktop & Dock).
#[derive(Debug, PartialEq)]
pub enum TitleBarAction {
    Zoom,
    Minimize,
    Nothing,
}

pub fn title_bar_action() -> TitleBarAction {
    let action = NSUserDefaults::standardUserDefaults().stringForKey(ns_string!("AppleActionOnDoubleClick"));
    match action.map(|a| a.to_string()).as_deref() {
        Some("Minimize") => TitleBarAction::Minimize,
        Some("None") => TitleBarAction::Nothing,
        _ => TitleBarAction::Zoom,
    }
}

/// Keeps the page at full speed while its window is hidden, minimised or covered, as the Electron versions did. WebKit
/// would run its timers late, and move its process below everything else the computer does, where a busy Mac leaves
/// music, an export or a recording waiting for seconds. Call it each time a page has loaded.
pub fn keep_awake(window: &tauri::WebviewWindow) -> tauri::Result<()> {
    window.with_webview(|webview| {
        let Some(main_thread) = MainThreadMarker::new() else { return };
        // SAFETY: Tauri hands over its WKWebView on the main thread. Each call takes the types passed here, and the
        // settings without a public call are asked for first.
        unsafe {
            let view = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
            let settings = view.configuration().preferences();
            if msg_send![&settings, respondsToSelector: sel!(_setHiddenPageDOMTimerThrottlingEnabled:)] {
                let _: () = msg_send![&settings, _setHiddenPageDOMTimerThrottlingEnabled: false];
            }
            if msg_send![&settings, respondsToSelector: sel!(_setAppNapEnabled:)] {
                let _: () = msg_send![&settings, _setAppNapEnabled: false];
            }
            // WebKit keeps a page's process at full priority while a script the app called is running, so this calls one
            // that never ends. It runs beside the page's own scripts, which can't see it. (The setting WebKit's own
            // tests use for this, `_setThrottleStateForTesting:`, is undone within a second.)
            let world = objc2_web_kit::WKContentWorld::defaultClientWorld(main_thread);
            view.callAsyncJavaScript_arguments_inFrame_inContentWorld_completionHandler(
                ns_string!("await (globalThis.awake ??= new Promise(() => {}))"),
                None,
                None,
                &world,
                None,
            );
        }
    })
}

/// Puts the traffic lights at `x`, with `y` the height above their lower edge, as Tauri's `traffic_light_position` does
/// when the window opens. AppKit moves them back to its own place whenever the window's title changes.
pub fn place_lights(window: &tauri::WebviewWindow, (x, y): (f64, f64)) -> tauri::Result<()> {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let target = window.clone();
    window.run_on_main_thread(move || {
        let Ok(pointer) = target.ns_window() else { return };
        // SAFETY: Tauri's window is an NSWindow that lives as long as `target`, and this is the main thread.
        let native = unsafe { &*pointer.cast::<NSWindow>() };
        // In full screen they are in the menu bar's strip, which AppKit lays out.
        if target.is_fullscreen().unwrap_or(false) {
            return;
        }
        let kinds =
            [NSWindowButton::CloseButton, NSWindowButton::MiniaturizeButton, NSWindowButton::ZoomButton];
        let buttons: Vec<_> = kinds.iter().filter_map(|kind| native.standardWindowButton(*kind)).collect();
        let [close, minimize, ..] = buttons.as_slice() else { return };
        // SAFETY: the buttons and the bar around them belong to the window above.
        let bar = unsafe { close.superview().and_then(|view| view.superview()) };
        let Some(bar) = bar else { return };
        let mut frame = bar.frame();
        frame.size.height = close.frame().size.height + y;
        frame.origin.y = native.frame().size.height - frame.size.height;
        bar.setFrame(frame);
        let step = minimize.frame().origin.x - close.frame().origin.x;
        let mut left = x;
        for button in &buttons {
            let mut origin = button.frame().origin;
            origin.x = left;
            button.setFrameOrigin(origin);
            left += step;
        }
    })
}

/// Whether the close button has the dot of a document with unsaved changes.
pub fn set_document_edited(window: &tauri::WebviewWindow, on: bool) -> tauri::Result<()> {
    let target = window.clone();
    window.run_on_main_thread(move || {
        if let Ok(pointer) = target.ns_window() {
            // SAFETY: Tauri's window is an NSWindow that lives as long as `target`, and this is the main thread.
            unsafe { &*pointer.cast::<objc2_app_kit::NSWindow>() }.setDocumentEdited(on);
        }
    })
}

/// Asks once whether the app may use the microphone; the answer is remembered in System Settings. Never called in a
/// headless run.
pub fn ask_for_microphone() {
    #[link(name = "AVFoundation", kind = "framework")]
    unsafe extern "C" {}
    let Some(devices) = AnyClass::get(c"AVCaptureDevice") else { return };
    let answered = block2::RcBlock::new(|_allowed: objc2::runtime::Bool| {});
    // SAFETY: the method takes a media type, `soun` for audio, and a block that takes the answer.
    unsafe {
        let _: () =
            msg_send![devices, requestAccessForMediaType: ns_string!("soun"), completionHandler: &*answered];
    }
}

/// Does a text field's own edit, as the Edit menu of any Mac app does: the part of the window with the focus is asked,
/// then whatever holds it.
pub fn edit(window: &tauri::WebviewWindow, edit: Edit) -> tauri::Result<()> {
    window.with_webview(move |webview| {
        let command = match edit {
            Edit::Undo => sel!(undo:),
            Edit::Redo => sel!(redo:),
            Edit::Cut => sel!(cut:),
            Edit::Copy => sel!(copy:),
            Edit::Paste => sel!(paste:),
            Edit::SelectAll => sel!(selectAll:),
        };
        // SAFETY: Tauri hands over its WKWebView on the main thread. The standard edits take their sender.
        unsafe {
            let view = &*webview.inner().cast::<AnyObject>();
            let _: bool = msg_send![view, tryToPerform: command, with: std::ptr::null::<AnyObject>()];
        }
    })
}
