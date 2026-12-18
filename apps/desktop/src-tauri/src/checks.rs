//! How automated checks drive a headless run (debug builds only): each line on stdin is a request,
//! `{"id":1,"op":"eval","arg":"1+1"}`, and each line on stdout its answer, `{"id":1,"value":2}`.

use serde_json::{Value, json};
use std::io::{BufRead, Write, stdin, stdout};
use std::sync::Once;
use tauri::{AppHandle, Manager};

use crate::{Desktop, hand_over, menu, midi, midi_inputs_changed, play_midi, run_menu_item, window};

fn answer(id: &Value, result: Result<Value, String>) {
    let line = match result {
        Ok(value) => json!({ "id": id, "value": value }),
        Err(error) => json!({ "id": id, "error": error }),
    };
    let mut out = stdout().lock();
    let _ = writeln!(out, "{line}").and_then(|()| out.flush());
}

/// Reads requests until stdin closes, which ends the run, so a check that dies leaves no app behind. Called when the
/// page has loaded: the web view drops the answers to scripts it is sent before that.
pub fn listen(app: &AppHandle) {
    static STARTED: Once = Once::new();
    STARTED.call_once(|| spawn_listener(app.clone()));
}

fn spawn_listener(app: AppHandle) {
    std::thread::spawn(move || {
        for line in stdin().lock().lines().map_while(Result::ok) {
            let request: Value = serde_json::from_str(&line).unwrap_or_default();
            let id = request["id"].clone();
            let arg = request["arg"].as_str().unwrap_or_default().to_string();
            match request["op"].as_str() {
                Some("eval") => evaluate(&app, id, &arg),
                #[cfg(target_os = "macos")]
                Some("snapshot") => snapshot(&app, id, arg.into()),
                #[cfg(target_os = "macos")]
                Some("mouse") => mouse(&app, id, &arg),
                #[cfg(target_os = "macos")]
                Some("key") => key(&app, id, &arg),
                #[cfg(target_os = "macos")]
                Some("terminate") => {
                    let _ = app.run_on_main_thread(crate::mac::terminate);
                    answer(&id, Ok(Value::Null));
                }
                Some(op) => answer(&id, native(&app, op, &arg)),
                None => answer(&id, Err("No op.".into())),
            }
        }
        app.exit(0);
    });
}

fn evaluate(app: &AppHandle, id: Value, script: &str) {
    let Some(window) = window::main(app) else { return answer(&id, Err("No window.".into())) };
    let reply_id = id.clone();
    let sent = window.eval_with_callback(script, move |json| {
        answer(&reply_id, Ok(serde_json::from_str(&json).unwrap_or_default()));
    });
    if let Err(e) = sent {
        answer(&id, Err(e.to_string()));
    }
}

fn native(app: &AppHandle, op: &str, arg: &str) -> Result<Value, String> {
    let desktop = app.state::<Desktop>();
    let failed = |e: tauri::Error| e.to_string();
    let headless = desktop.screen.headless.as_ref().ok_or("Not a headless run.")?;
    match op {
        // As a click does: the system flips the tick, then the app hears about it.
        "click" => {
            if let Some(item) = menu::checkbox(app, arg) {
                item.set_checked(!item.is_checked().map_err(failed)?).map_err(failed)?;
            }
            run_menu_item(app, arg);
            return Ok(Value::Null);
        }
        // A bug, on the app's main thread.
        "panic" => {
            let message = arg.to_string();
            app.run_on_main_thread(move || panic!("{message}")).map_err(failed)?;
            return Ok(Value::Null);
        }
        "places" => {
            let (places, resources) = (&desktop.places, &desktop.resources);
            let mut all = vec![&places.data, &places.parent];
            all.extend(&places.plugins);
            return Ok(json!({ "own": all, "web": resources.web, "soundfonts": resources.soundfonts }));
        }
        "prompts" => return Ok(json!(headless.prompts())),
        "answerSave" | "answerOpen" => {
            headless.answer(op == "answerSave", arg.into());
            return Ok(Value::Null);
        }
        "handOver" => {
            hand_over(app, vec![arg.into()]);
            return Ok(Value::Null);
        }
        // A key pressed on a MIDI keyboard that isn't there: "144,60,100".
        "midi" => {
            let bytes: Vec<u8> = arg.split(',').filter_map(|b| b.parse().ok()).collect();
            play_midi(app, midi::playable(&bytes).ok_or("Not a message the page plays.")?);
            return Ok(Value::Null);
        }
        "midiInputs" => {
            desktop.midi.set(serde_json::from_str(arg).map_err(|e| e.to_string())?);
            midi_inputs_changed(app);
            return Ok(Value::Null);
        }
        _ => {}
    }
    let window = window::main(app).ok_or("No window.")?;
    match op {
        "window" => {
            let scale = window.scale_factor().map_err(failed)?;
            let size = window.inner_size().map_err(failed)?.to_logical::<f64>(scale);
            Ok(json!({
                "title": window.title().map_err(failed)?,
                "visible": window.is_visible().map_err(failed)?,
                "width": size.width, "height": size.height,
                "frame": frame(&window),
            }))
        }
        "close" => {
            window.close().map_err(failed)?;
            Ok(Value::Null)
        }
        #[cfg(target_os = "macos")]
        "menu" => on_main_thread(app, crate::mac_menu::bar),
        #[cfg(target_os = "macos")]
        "menuOpens" | "menuCloses" => {
            let open = op == "menuOpens";
            on_main_thread(app, move || {
                crate::mac_menu::pretend(open);
                Value::Null
            })
        }
        // What an open menu does to the main thread: it waits for events in a mode of its own.
        #[cfg(target_os = "macos")]
        "track" => {
            let seconds: f64 = arg.parse().unwrap_or(1.0);
            app.run_on_main_thread(move || track(seconds)).map_err(failed)?;
            Ok(Value::Null)
        }
        // The process of the page, to see how the system treats it.
        #[cfg(target_os = "macos")]
        "pageProcess" => {
            let (answer, answered) = std::sync::mpsc::channel();
            let asked = window.with_webview(move |webview| {
                // SAFETY: Tauri hands over its WKWebView on the main thread; the property is a pid_t.
                let pid: i32 = unsafe {
                    objc2::msg_send![
                        &*webview.inner().cast::<objc2::runtime::AnyObject>(),
                        _webProcessIdentifier
                    ]
                };
                let _ = answer.send(pid);
            });
            asked.map_err(failed)?;
            answered.recv().map(Value::from).map_err(|e| e.to_string())
        }
        #[cfg(target_os = "macos")]
        "crash" => window.with_webview(end_page).map(|()| Value::Null).map_err(failed),
        _ => Err(format!("Unknown op {op}.")),
    }
}

#[cfg(target_os = "macos")]
fn on_main_thread(app: &AppHandle, work: impl FnOnce() -> Value + Send + 'static) -> Result<Value, String> {
    let (answer, answered) = std::sync::mpsc::channel();
    let asked = app.run_on_main_thread(move || {
        let _ = answer.send(work());
    });
    asked.map_err(|e| e.to_string())?;
    answered.recv().map_err(|e| e.to_string())
}

/// What the window's own frame shows: how far down the middle of the close button is and where it starts, and whether it
/// has the dot of unsaved changes.
#[cfg(target_os = "macos")]
fn frame(window: &tauri::WebviewWindow) -> Value {
    use objc2_app_kit::{NSWindow, NSWindowButton};
    let target = window.clone();
    let found = on_main_thread(window.app_handle(), move || {
        // SAFETY: Tauri's window is an NSWindow that lives as long as `target`, and this is the main thread.
        let found = target.ns_window().ok().and_then(|pointer| unsafe {
            let native = &*pointer.cast::<NSWindow>();
            let button = native.standardWindowButton(NSWindowButton::CloseButton)?;
            let place = button.convertRect_toView(button.bounds(), None);
            let middle = native.frame().size.height - place.origin.y - place.size.height / 2.0;
            Some(json!({ "middle": middle, "left": place.origin.x, "edited": native.isDocumentEdited() }))
        });
        found.into()
    });
    found.unwrap_or_default()
}

#[cfg(not(target_os = "macos"))]
fn frame(_window: &tauri::WebviewWindow) -> Value {
    Value::Null
}

#[cfg(target_os = "macos")]
fn track(seconds: f64) {
    use objc2::{class, msg_send, runtime::AnyObject};
    use objc2_foundation::ns_string;
    // SAFETY: the run loop and the date are the system's own, and both calls take what they are given here.
    unsafe {
        let until: *mut AnyObject = msg_send![class!(NSDate), dateWithTimeIntervalSinceNow: seconds];
        let here: *mut AnyObject = msg_send![class!(NSRunLoop), currentRunLoop];
        loop {
            let left: f64 = msg_send![until, timeIntervalSinceNow];
            let ran: bool =
                msg_send![here, runMode: ns_string!("NSEventTrackingRunLoopMode"), beforeDate: until];
            if left <= 0.0 || !ran {
                break;
            }
        }
    }
}

/// Ends the page's process, as the system may on a busy Mac.
#[cfg(target_os = "macos")]
pub fn end_page(webview: tauri::webview::PlatformWebview) {
    // SAFETY: Tauri hands over its WKWebView on the main thread, and the process is this view's own.
    let pid: i32 = unsafe {
        let view = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
        objc2::msg_send![view, _webProcessIdentifier]
    };
    // 0 and below would reach other processes.
    if pid > 1 {
        let _ = std::process::Command::new("/bin/kill").args(["-9", &pid.to_string()]).status();
    }
}

/// Presses a key with ⌘ held, the way the system hands one to the app: the page first, then the menu bar.
#[cfg(target_os = "macos")]
fn key(app: &AppHandle, id: Value, arg: &str) {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType, NSResponder};
    use objc2_foundation::{NSPoint, NSString};
    let Some((code, letter)) = arg.split_once(',').and_then(|(c, l)| Some((c.parse().ok()?, l.to_string())))
    else {
        return answer(&id, Err("No key.".into()));
    };
    let Some(window) = window::main(app) else { return answer(&id, Err("No window.".into())) };
    let reply_id = id.clone();
    let asked = window.with_webview(move |webview| {
        // SAFETY: Tauri hands over its WKWebView on the main thread, inside its window.
        let view = unsafe { &*webview.inner().cast::<objc2_web_kit::WKWebView>() };
        let Some(native) = view.window() else { return answer(&reply_id, Err("No window.".into())) };
        let responder: &NSResponder = view;
        native.makeFirstResponder(Some(responder));
        let text = NSString::from_str(&letter);
        let event = NSEvent::keyEventWithType_location_modifierFlags_timestamp_windowNumber_context_characters_charactersIgnoringModifiers_isARepeat_keyCode(
            NSEventType::KeyDown, NSPoint::ZERO, NSEventModifierFlags::Command, 0.0, native.windowNumber(), None, &text, &text, false, code,
        );
        let taken = event.map(|event| native.performKeyEquivalent(&event));
        answer(&reply_id, Ok(json!(taken)));
    });
    if let Err(e) = asked {
        answer(&id, Err(e.to_string()));
    }
}

/// Clicks the page at "x,y" as the mouse does. A script's click isn't a user's, so it can't open a link.
#[cfg(target_os = "macos")]
fn mouse(app: &AppHandle, id: Value, arg: &str) {
    use objc2_app_kit::{NSEvent, NSEventModifierFlags, NSEventType, NSResponder};
    use objc2_foundation::NSPoint;
    let place = arg.split_once(',').and_then(|(x, y)| Some((x.parse::<f64>().ok()?, y.parse::<f64>().ok()?)));
    let (Some(window), Some((x, y))) = (window::main(app), place) else {
        return answer(&id, Err("No window or place.".into()));
    };
    let reply_id = id.clone();
    let asked = window.with_webview(move |webview| {
        // SAFETY: Tauri hands over its WKWebView on the main thread, inside its window.
        let view = unsafe { &*webview.inner().cast::<objc2_web_kit::WKWebView>() };
        let at = view.convertPoint_toView(NSPoint::new(x, y), None);
        let number = view.window().map_or(0, |w| w.windowNumber());
        for kind in [NSEventType::LeftMouseDown, NSEventType::LeftMouseUp] {
            let event = NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                kind, at, NSEventModifierFlags::empty(), 0.0, number, None, 0, 1, 1.0,
            );
            let Some(event) = event else { return answer(&reply_id, Err("No event.".into())) };
            let responder: &NSResponder = view;
            if kind == NSEventType::LeftMouseDown { responder.mouseDown(&event) } else { responder.mouseUp(&event) }
        }
        answer(&reply_id, Ok(Value::Null));
    });
    if let Err(e) = asked {
        answer(&id, Err(e.to_string()));
    }
}

/// Saves a PNG of the page, which the web view can draw without the window being on the screen.
#[cfg(target_os = "macos")]
fn snapshot(app: &AppHandle, id: Value, file: std::path::PathBuf) {
    use block2::RcBlock;
    use objc2_app_kit::{NSBitmapImageFileType, NSBitmapImageRep, NSImage};
    use objc2_foundation::{NSDictionary, NSError};
    let Some(window) = window::main(app) else { return answer(&id, Err("No window.".into())) };
    let reply_id = id.clone();
    let asked = window.with_webview(move |webview| {
        let done = RcBlock::new(move |image: *mut NSImage, _error: *mut NSError| {
            // SAFETY: WebKit passes an image or null, valid during this call, on the main thread.
            let png = unsafe { image.as_ref() }
                .and_then(|image| image.TIFFRepresentation())
                .and_then(|tiff| NSBitmapImageRep::imageRepWithData(&tiff))
                .and_then(|rep| unsafe {
                    rep.representationUsingType_properties(NSBitmapImageFileType::PNG, &NSDictionary::new())
                });
            let saved = png.ok_or("No picture.".to_string()).and_then(|png| {
                std::fs::write(&file, png.to_vec()).map(|()| Value::Null).map_err(|e| e.to_string())
            });
            answer(&reply_id, saved);
        });
        // SAFETY: Tauri hands over its WKWebView on the main thread.
        unsafe {
            let view = &*webview.inner().cast::<objc2_web_kit::WKWebView>();
            view.takeSnapshotWithConfiguration_completionHandler(None, &done);
        }
    });
    if let Err(e) = asked {
        answer(&id, Err(e.to_string()));
    }
}
