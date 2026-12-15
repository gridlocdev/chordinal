//! The system's open and save panels, as sheets on the window. Tauri's dialogs can't offer files and folders in one panel
//! (Open… takes a project's folder or its project.json), nor name the button.

use block2::RcBlock;
use objc2::rc::Retained;
use objc2::runtime::AnyObject;
use objc2::{MainThreadMarker, msg_send};
use objc2_app_kit::{NSModalResponse, NSModalResponseOK, NSOpenPanel, NSSavePanel, NSWindow};
use objc2_foundation::{NSArray, NSString, NSURL};
use objc2_uniform_type_identifiers::UTType;
use std::path::PathBuf;
use std::sync::mpsc::{Sender, channel};
use tauri::WebviewWindow;

use crate::dialogs::{OpenRequest, SaveRequest};

/// Asks for something to open; waits for the answer, so never called on the main thread.
pub fn open(window: &WebviewWindow, request: OpenRequest) -> Option<PathBuf> {
    ask(window, move |main_thread| {
        let panel = NSOpenPanel::openPanel(main_thread);
        panel.setCanChooseFiles(true);
        panel.setCanChooseDirectories(request.folders);
        panel.setAllowsMultipleSelection(false);
        let save = Retained::into_super(panel);
        dress(&save, &request.title, request.button.as_deref(), request.folder.as_deref());
        let types: Vec<_> = request
            .extensions
            .iter()
            .filter_map(|e| UTType::typeWithFilenameExtension(&NSString::from_str(e)))
            .collect();
        save.setAllowedContentTypes(&NSArray::from_retained_slice(&types));
        save
    })
}

/// Asks where to save a file, or for a new folder; waits for the answer.
pub fn save(window: &WebviewWindow, request: SaveRequest) -> Option<PathBuf> {
    ask(window, move |main_thread| {
        let panel = NSSavePanel::savePanel(main_thread);
        dress(&panel, &request.title, request.button.as_deref(), Some(&request.folder));
        panel.setNameFieldStringValue(&NSString::from_str(&request.name));
        panel.setCanCreateDirectories(true);
        panel
    })
}

fn dress(panel: &NSSavePanel, title: &str, button: Option<&str>, folder: Option<&std::path::Path>) {
    panel.setTitle(Some(&NSString::from_str(title)));
    if let Some(button) = button {
        panel.setPrompt(Some(&NSString::from_str(button)));
    }
    if let Some(folder) = folder {
        let path = NSString::from_str(&folder.to_string_lossy());
        panel.setDirectoryURL(Some(&NSURL::fileURLWithPath_isDirectory(&path, true)));
    }
}

fn ask(
    window: &WebviewWindow,
    make: impl FnOnce(MainThreadMarker) -> Retained<NSSavePanel> + Send + 'static,
) -> Option<PathBuf> {
    let (answer, answered) = channel::<Option<PathBuf>>();
    let target = window.clone();
    let asked = window.run_on_main_thread(move || {
        let (Some(main_thread), Ok(pointer)) = (MainThreadMarker::new(), target.ns_window()) else { return };
        // SAFETY: Tauri's window is an NSWindow that lives as long as `target`, and this is the main thread.
        let native = unsafe { &*pointer.cast::<NSWindow>() };
        show(&make(main_thread), native, answer);
    });
    asked.ok()?;
    answered.recv().ok().flatten()
}

fn show(panel: &Retained<NSSavePanel>, window: &NSWindow, answer: Sender<Option<PathBuf>>) {
    let picked = panel.clone();
    let done = RcBlock::new(move |response: NSModalResponse| {
        let url = (response == NSModalResponseOK).then(|| picked.URL()).flatten();
        let path = url.and_then(|url| url.path()).map(|path| PathBuf::from(path.to_string()));
        let _ = answer.send(path);
    });
    panel.beginSheetModalForWindow_completionHandler(window, &done);
    // An app in the background would leave the sheet behind the other windows.
    let view: &AnyObject = window.as_ref();
    // SAFETY: the window takes a sender, which may be nil.
    let _: () = unsafe { msg_send![view, makeKeyAndOrderFront: std::ptr::null::<AnyObject>()] };
}
