//! Everything the app can put on the screen besides its window: dialogs, the Finder and other apps. A headless run must
//! never show any of them, so in one every call is kept for the check to read and answered as if cancelled, unless the
//! check queued an answer.

use serde::Serialize;
use serde_json::{Value, json};
use std::collections::VecDeque;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, WebviewWindow};
#[cfg(not(target_os = "macos"))]
use tauri_plugin_dialog::FileDialogBuilder;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

use crate::lock;

pub struct OpenRequest {
    pub title: String,
    pub button: Option<String>,
    /// Where it starts; the last folder used when there is none.
    pub folder: Option<PathBuf>,
    pub extensions: Vec<String>,
    /// Takes a folder as well as a file. Windows and Linux have no dialog for both, so there it takes a folder.
    pub folders: bool,
}

pub struct SaveRequest {
    pub title: String,
    pub button: Option<String>,
    pub folder: PathBuf,
    pub name: String,
}

/// What a headless run would have shown, and what it is told to answer.
#[derive(Default)]
pub struct Headless {
    prompts: Mutex<Vec<Prompt>>,
    saves: Mutex<VecDeque<PathBuf>>,
    opens: Mutex<VecDeque<PathBuf>>,
}

#[derive(Clone, Serialize)]
pub struct Prompt {
    kind: &'static str,
    what: Value,
}

impl Headless {
    pub fn keep(&self, kind: &'static str, what: Value) {
        lock(&self.prompts).push(Prompt { kind, what });
    }

    #[cfg(debug_assertions)]
    pub fn prompts(&self) -> Vec<Prompt> {
        lock(&self.prompts).clone()
    }

    #[cfg(debug_assertions)]
    pub fn answer(&self, save: bool, file: PathBuf) {
        lock(if save { &self.saves } else { &self.opens }).push_back(file);
    }
}

/// The app's way to the screen.
pub struct Screen {
    /// None in an ordinary run.
    pub headless: Option<Headless>,
}

impl Screen {
    /// Asks for something to open. Waits for the answer, so never on the main thread.
    pub fn open(&self, window: &WebviewWindow, request: OpenRequest) -> Option<PathBuf> {
        if let Some(headless) = &self.headless {
            headless.keep(
                "openDialog",
                json!({ "title": request.title, "folder": request.folder, "folders": request.folders }),
            );
            return lock(&headless.opens).pop_front();
        }
        #[cfg(target_os = "macos")]
        return crate::mac_panels::open(window, request);
        #[cfg(not(target_os = "macos"))]
        {
            let mut dialog = other(window, &request.title);
            if let Some(folder) = request.folder {
                dialog = dialog.set_directory(folder);
            }
            let picked = if request.folders {
                dialog.blocking_pick_folder()
            } else {
                let extensions: Vec<&str> = request.extensions.iter().map(String::as_str).collect();
                dialog.add_filter(&request.title, &extensions).blocking_pick_file()
            };
            picked?.into_path().ok()
        }
    }

    /// Asks where to save a file, or for a new folder. Waits for the answer, so never on the main thread.
    pub fn save(&self, window: &WebviewWindow, request: SaveRequest) -> Option<PathBuf> {
        if let Some(headless) = &self.headless {
            let path = request.folder.join(&request.name);
            headless.keep("saveDialog", json!({ "title": request.title, "defaultPath": path }));
            return lock(&headless.saves).pop_front();
        }
        #[cfg(target_os = "macos")]
        return crate::mac_panels::save(window, request);
        #[cfg(not(target_os = "macos"))]
        {
            let dialog =
                other(window, &request.title).set_directory(request.folder).set_file_name(request.name);
            dialog.blocking_save_file()?.into_path().ok()
        }
    }

    /// Asks whether the page may go with its unsaved changes; true when it may. Waits, so never on the main thread.
    pub fn ask_to_close(&self, window: &WebviewWindow) -> bool {
        const QUESTION: &str = "Close without saving?";
        if let Some(headless) = &self.headless {
            headless.keep("askToClose", json!({ "message": QUESTION }));
            return true;
        }
        window
            .dialog()
            .message("The project has changes that are not saved.")
            .title(QUESTION)
            .kind(MessageDialogKind::Warning)
            .parent(window)
            // The first answer is the one Enter gives.
            .buttons(MessageDialogButtons::OkCancelCustom("Cancel".into(), "Close Without Saving".into()))
            .blocking_show_with_result()
            == tauri_plugin_dialog::MessageDialogResult::Custom("Close Without Saving".into())
    }

    /// Opens a file in its own app.
    pub fn open_path(&self, app: &AppHandle, file: &Path) {
        self.leave("openPath", json!(file), || app.opener().open_path(file.to_string_lossy(), None::<&str>));
    }

    pub fn open_link(&self, app: &AppHandle, url: &str) {
        self.leave("openExternal", json!(url), || app.opener().open_url(url, None::<&str>));
    }

    pub fn show_in_folder(&self, app: &AppHandle, file: &Path) {
        self.leave("showInFolder", json!(file), || app.opener().reveal_item_in_dir(file));
    }

    fn leave(
        &self,
        kind: &'static str,
        what: Value,
        go: impl FnOnce() -> Result<(), tauri_plugin_opener::Error>,
    ) {
        if let Some(headless) = &self.headless {
            headless.keep(kind, what);
        } else if let Err(e) = go() {
            eprintln!("could not open {what}: {e}");
        }
    }
}

#[cfg(not(target_os = "macos"))]
fn other(window: &WebviewWindow, title: &str) -> FileDialogBuilder<tauri::Wry> {
    window.dialog().file().set_title(title).set_parent(window)
}
