//! Chordinal's desktop app (PRD §3.1): one window running the built page from `chordinal://localhost/`. The page reaches
//! the disk, the menus, the plugins and the MIDI keyboards only through `chordinalNative` (bridge.js), which calls the
//! commands below.
//!
//! Closing the window or quitting while something isn't saved (§4.7): the page asks its own question, in the window
//! ("Save changes to …?"), saves if told to, then tells this side to close.
//!
//! A project folder handed over when Chordinal starts (on the command line, or by the Finder) opens instead of the last
//! project; one handed over while it runs opens like Open Recent, after the unsaved-changes question. A MIDI file
//! handed over the same way (Open With in the Finder) opens as a new project, as File → Import MIDI File does.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

#[cfg(debug_assertions)]
mod checks;
mod dialogs;
mod files;
#[cfg(target_os = "macos")]
mod mac;
#[cfg(target_os = "macos")]
mod mac_menu;
#[cfg(target_os = "macos")]
mod mac_panels;
mod menu;
mod midi;
mod page;
mod places;
mod plugins;
mod projects;
mod recovery;
mod settings;
mod soundfonts;
#[cfg(test)]
mod testing;
mod window;

use serde::de::DeserializeOwned;
use serde_json::{Value, json};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError, RwLock, RwLockReadGuard};
use std::time::{Duration, Instant};
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::menu::ContextMenu;
use tauri::{AppHandle, Manager, RunEvent, State, WebviewWindow, WindowEvent};

use dialogs::{OpenRequest, SaveRequest, Screen};
use page::Resources;
use places::{Arguments, Places, System};
use plugins::Plugins;
use projects::{Audio, Folder, Projects, Recent, Stored};
use recovery::{Left, Recovery};
use settings::Settings;

/// How long the page may take to say it heard that the window should close. One that doesn't answer, with nothing
/// unsaved, is closed anyway.
const CLOSE_WAIT: Duration = Duration::from_secs(2);
/// How long files being written may take to finish before the app ends.
const WRITE_WAIT: Duration = Duration::from_secs(10);
/// How long the web view may take to put the page's last storage writes on disk. They are lost if the app ends first.
const STORAGE_WAIT: Duration = Duration::from_secs(1);

pub struct Desktop {
    pub screen: Screen,
    /// A headless run records a beep its page makes (headless.js). It never has the real microphone.
    pub pretend_microphone: bool,
    pub places: Places,
    pub resources: Resources,
    settings: Settings,
    projects: Projects,
    recovery: Recovery,
    plugins: Plugins,
    pub midi: Arc<midi::Inputs>,
    menus: menu::Menus,
    /// The folder picked for a set of files: the page writes into it and nowhere else.
    chosen_folder: Mutex<Option<PathBuf>>,
    /// Held by each command that writes a file, so the app doesn't end halfway through one.
    writing: RwLock<()>,
    /// The page has something that isn't saved, as it last said.
    dirty: AtomicBool,
    /// A page is loaded and its process runs.
    pub page_there: AtomicBool,
    /// How many times the page was asked to close, and the last of those it heard.
    asked: AtomicU32,
    heard: AtomicU32,
    /// The user said that what the page before this one hadn't saved may go.
    forget: AtomicBool,
    /// The window is on its way out.
    closing: AtomicBool,
    pub full_screen: AtomicBool,
}

impl Desktop {
    fn write_files(&self) -> RwLockReadGuard<'_, ()> {
        self.writing.read().unwrap_or_else(PoisonError::into_inner)
    }
}

/// Files handed over from outside, until the page asks for them.
#[derive(Default)]
struct Handed(Mutex<HandedFiles>);

#[derive(Default)]
struct HandedFiles {
    waiting: Vec<PathBuf>,
    /// The page has asked: what comes now is told to it at once.
    asked: bool,
}

/// A lock that another thread's panic doesn't poison for good.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

fn text<E: std::fmt::Display>(error: E) -> String {
    error.to_string()
}

/// Calls a function of the page's `__chordinalHost` (bridge.js) with a list of arguments, or one.
pub fn tell_page(window: &WebviewWindow, event: &str, args: &Value) {
    let args = if args.is_array() { format!("...{args}") } else { args.to_string() };
    if let Err(e) = window.eval(format!("__chordinalHost.{event}({args})")) {
        eprintln!("The page could not be told {event}: {e}");
    }
}

/// A call with bytes: a line of JSON with the other arguments, then the bytes (bridge.js).
fn with_bytes<'a, T: DeserializeOwned>(request: &'a Request) -> Result<(T, &'a [u8]), String> {
    let InvokeBody::Raw(body) = request.body() else { return Err("The call has no bytes.".into()) };
    let end = body.iter().position(|b| *b == b'\n').ok_or("The call has no arguments.")?;
    Ok((serde_json::from_slice(&body[..end]).map_err(text)?, &body[end + 1..]))
}

// ── Settings and SoundFonts ──

#[tauri::command(async)]
fn load_settings(desktop: State<Desktop>) -> Value {
    desktop.settings.load().unwrap_or_else(|e| {
        eprintln!("could not read the settings: {e}");
        json!({})
    })
}

#[tauri::command(async)]
fn save_settings(desktop: State<Desktop>, all: &str) {
    let _writing = desktop.write_files();
    if let Err(e) = desktop.settings.write(all) {
        eprintln!("could not save the settings: {e}");
    }
}

#[tauri::command(async)]
fn installed_soundfonts(desktop: State<Desktop>) -> Vec<&'static str> {
    soundfonts::installed(&desktop.resources.soundfonts)
}

/// Downloads a library, telling the page of it every percent or so.
#[tauri::command(async)]
async fn download_soundfont(window: WebviewWindow, id: String) -> Result<(), String> {
    let download = move || {
        let desktop = window.state::<Desktop>();
        let folder = desktop.resources.soundfonts.last().ok_or("no folder for SoundFonts")?;
        let mut told = None;
        soundfonts::download(&id, folder, soundfonts::fetch, &mut |loaded, total| {
            let percent = 100 * loaded / total;
            if told.replace(percent) != Some(percent) {
                tell_page(&window, "soundfontProgress", &json!([id, loaded, total]));
            }
        })
    };
    tauri::async_runtime::spawn_blocking(download).await.map_err(text)?
}

// ── Menus ──

#[tauri::command]
fn set_menu_bar(app: AppHandle, desktop: State<Desktop>, menus: Vec<menu::PageItem>) {
    desktop.menus.set_page(menus);
    show_menu_bar(&app);
}

/// A text field got or lost the focus.
#[tauri::command]
fn set_typing(app: AppHandle, desktop: State<Desktop>, on: bool) {
    desktop.menus.set_typing(on);
    show_menu_bar(&app);
}

/// Builds the menu bar again if it has changed. One that is open is left until it closes.
pub fn show_menu_bar(app: &AppHandle) {
    #[cfg(target_os = "macos")]
    if mac_menu::is_open() {
        return;
    }
    let Some(menus) = app.state::<Desktop>().menus.changed() else { return };
    if let Err(e) = menu::build(app, &menus).and_then(|bar| app.set_menu(bar)) {
        eprintln!("The menu bar could not be built: {e}");
    }
    #[cfg(target_os = "macos")]
    mac_menu::hide_shown_keys(&menus);
}

/// Opens a right-click menu at the pointer. A headless run only builds it, for the check to pick an item of.
#[tauri::command]
fn open_menu(app: AppHandle, window: WebviewWindow, desktop: State<Desktop>, items: Vec<menu::PageItem>) {
    let items = desktop.menus.set_popup(items);
    let shown = menu::build(&app, &items).and_then(|menu| match desktop.screen.headless {
        None => menu.popup(window.as_ref().window()),
        Some(_) => Ok(()),
    });
    if let Err(e) = shown {
        eprintln!("The menu could not be shown: {e}");
    }
}

/// A menu item was picked: the app's own, a text field's edit, or a command for the page.
pub fn run_menu_item(app: &AppHandle, id: &str) {
    let Some(window) = window::main(app) else { return };
    let done = match id {
        menu::QUIT | menu::CLOSE => {
            ask_to_close(app);
            Ok(())
        }
        menu::FULL_SCREEN => toggle_full_screen(window),
        menu::RELOAD => {
            reload(app);
            Ok(())
        }
        menu::MINIMIZE => window.minimize(),
        menu::MAXIMIZE => window::toggle_maximized(&window),
        menu::DEV_TOOLS => {
            if window.is_devtools_open() {
                window.close_devtools();
            } else {
                window.open_devtools();
            }
            Ok(())
        }
        id => {
            // The system flips the tick of the item picked. Only the page knows whether it should be there.
            if let Some(item) = menu::checkbox(app, id) {
                let _ = item.is_checked().and_then(|on| item.set_checked(!on));
            }
            match app.state::<Desktop>().menus.edit(id) {
                Some(edit) => edit_text(&window, edit),
                None => {
                    tell_page(&window, "pick", &json!(id));
                    Ok(())
                }
            }
        }
    };
    if let Err(e) = done {
        eprintln!("{id} failed: {e}");
    }
}

#[cfg(target_os = "macos")]
fn edit_text(window: &WebviewWindow, edit: menu::Edit) -> tauri::Result<()> {
    mac::edit(window, edit)
}

#[cfg(not(target_os = "macos"))]
fn edit_text(window: &WebviewWindow, edit: menu::Edit) -> tauri::Result<()> {
    let command = match edit {
        menu::Edit::Undo => "undo",
        menu::Edit::Redo => "redo",
        menu::Edit::Cut => "cut",
        menu::Edit::Copy => "copy",
        menu::Edit::Paste => "paste",
        menu::Edit::SelectAll => "selectAll",
    };
    window.eval(format!("document.execCommand('{command}')"))
}

// ── Files and other apps ──

/// A doc of the app opens in its own app.
#[tauri::command(async)]
fn open_doc(app: AppHandle, desktop: State<Desktop>, rel: &str) {
    if let Some(file) = desktop.resources.doc(rel) {
        desktop.screen.open_path(&app, &file);
    }
}

/// A file's name and bytes: a line with the name as JSON, then the bytes (bridge.js).
fn named_bytes(file: &Path) -> Result<Vec<u8>, String> {
    let mut answer = json!(files::base_name(&file.to_string_lossy())).to_string().into_bytes();
    answer.push(b'\n');
    answer.extend(std::fs::read(file).map_err(|e| format!("{}: {e}", file.display()))?);
    Ok(answer)
}

/// Waits for a dialog on a thread of its own, so however long it takes, it holds nothing else up.
async fn apart<T: Send + 'static>(work: impl FnOnce() -> T + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(text)
}

/// A file to import: picked by the user, read here, handed to the page. Nothing when cancelled.
#[tauri::command(async)]
async fn open_file(
    window: WebviewWindow,
    title: String,
    extensions: Vec<String>,
) -> Result<Response, String> {
    let picked = apart(move || {
        let request = OpenRequest { title, button: None, folder: None, extensions, folders: false };
        window.state::<Desktop>().screen.open(&window, request)
    });
    Ok(Response::new(picked.await?.map(|file| named_bytes(&file)).transpose()?.unwrap_or_default()))
}

fn path_text(path: Option<PathBuf>) -> String {
    path.map(|p| p.to_string_lossy().into_owned()).unwrap_or_default()
}

/// An exported file goes where the user picks: the path, or "" when cancelled.
#[tauri::command(async)]
async fn save_file(window: WebviewWindow, request: Request<'_>) -> Result<String, String> {
    let (name, bytes): (String, _) = with_bytes(&request)?;
    let bytes = bytes.to_vec();
    apart(move || {
        let desktop = window.state::<Desktop>();
        let (folder, name) = (desktop.places.parent.clone(), files::base_name(&name));
        let picked =
            desktop.screen.save(&window, SaveRequest { title: "Save".into(), button: None, folder, name });
        if let Some(file) = &picked {
            let _writing = desktop.write_files();
            std::fs::write(file, bytes).map_err(|e| format!("{}: {e}", file.display()))?;
        }
        Ok(path_text(picked))
    })
    .await?
}

/// Stems go in a new folder the user names; the page then writes its files into that folder and nowhere else.
#[tauri::command(async)]
async fn choose_folder(window: WebviewWindow, name: String) -> Result<String, String> {
    apart(move || {
        let desktop = window.state::<Desktop>();
        let request = SaveRequest {
            title: "Export each track into a new folder".into(),
            button: Some("Export".into()),
            folder: desktop.places.parent.clone(),
            name: files::base_name(&name),
        };
        let picked = desktop.screen.save(&window, request);
        if let Some(folder) = &picked {
            std::fs::create_dir_all(folder).map_err(|e| format!("{}: {e}", folder.display()))?;
            *lock(&desktop.chosen_folder) = Some(folder.clone());
        }
        Ok(path_text(picked))
    })
    .await?
}

#[tauri::command(async)]
fn write_in_folder(desktop: State<Desktop>, request: Request<'_>) -> Result<String, String> {
    let (name, bytes): (String, _) = with_bytes(&request)?;
    let folder = lock(&desktop.chosen_folder).clone().ok_or("no folder chosen")?;
    let file = folder.join(files::base_name(&name));
    let _writing = desktop.write_files();
    std::fs::write(&file, bytes).map_err(|e| format!("{}: {e}", file.display()))?;
    Ok(path_text(Some(file)))
}

// ── Projects ──

#[tauri::command(async)]
fn recent_projects(desktop: State<Desktop>) -> Vec<Recent> {
    desktop.projects.recent()
}

#[tauri::command(async)]
fn forget_project(desktop: State<Desktop>, dir: &str) {
    desktop.projects.forget(dir);
}

#[tauri::command(async)]
fn clear_recent_projects(desktop: State<Desktop>) {
    desktop.projects.clear();
}

#[tauri::command(async)]
fn project_exists(desktop: State<Desktop>, dir: &str) -> bool {
    desktop.projects.exists(dir)
}

#[tauri::command(async)]
fn read_project(desktop: State<Desktop>, dir: &str) -> Result<Stored, String> {
    desktop.projects.read(dir)
}

#[tauri::command(async)]
fn write_project(
    desktop: State<Desktop>,
    dir: &str,
    text: &str,
    expected: Option<&str>,
) -> Result<String, String> {
    let _writing = desktop.write_files();
    desktop.projects.write(dir, text, expected)
}

#[tauri::command(async)]
fn project_used(desktop: State<Desktop>, dir: &str) -> Result<(), String> {
    desktop.projects.used(dir)
}

fn audio_folder(name: &str) -> Result<Audio, String> {
    Audio::named(name).ok_or_else(|| format!("no folder {name} in a project"))
}

#[tauri::command(async)]
fn project_audio(desktop: State<Desktop>, dir: &str, folder: &str) -> Result<Vec<String>, String> {
    desktop.projects.audio_files(dir, audio_folder(folder)?)
}

#[tauri::command(async)]
fn read_project_audio(
    desktop: State<Desktop>,
    dir: &str,
    folder: &str,
    file: &str,
) -> Result<Response, String> {
    desktop.projects.read_audio(dir, audio_folder(folder)?, file).map(Response::new)
}

#[tauri::command(async)]
fn write_project_audio(desktop: State<Desktop>, request: Request<'_>) -> Result<(), String> {
    let ((dir, folder, file), bytes): ((String, String, String), _) = with_bytes(&request)?;
    let _writing = desktop.write_files();
    desktop.projects.write_audio(&dir, audio_folder(&folder)?, &file, bytes)
}

/// The projects in Chordinal's own folder.
#[tauri::command(async)]
fn library(desktop: State<Desktop>) -> Vec<Folder> {
    desktop.projects.list_in(&desktop.places.library())
}

#[tauri::command(async)]
fn library_name(desktop: State<Desktop>) -> String {
    desktop.places.library_name()
}

#[tauri::command(async)]
fn reveal_project(app: AppHandle, desktop: State<Desktop>, dir: &str) -> Result<(), String> {
    desktop.screen.show_in_folder(&app, &desktop.projects.file_to_show(dir)?);
    Ok(())
}

/// Open…: a project folder, or its project.json.
#[tauri::command(async)]
async fn pick_project(window: WebviewWindow) -> Result<String, String> {
    apart(move || {
        let desktop = window.state::<Desktop>();
        let request = OpenRequest {
            title: "Open a project".into(),
            button: Some("Open".into()),
            folder: Some(desktop.places.library()),
            extensions: vec!["json".into()],
            folders: true,
        };
        let picked = desktop.screen.open(&window, request);
        picked.map(|p| desktop.projects.grant(&p)).unwrap_or_default()
    })
    .await
}

/// Save As…: a new folder, named after the project, in Chordinal's own folder unless the user picks somewhere else.
#[tauri::command(async)]
async fn pick_new_project(window: WebviewWindow, name: String) -> Result<String, String> {
    apart(move || {
        let desktop = window.state::<Desktop>();
        let folder = desktop.places.library();
        let _ = std::fs::create_dir_all(&folder);
        let name = Some(files::base_name(&name)).filter(|n| !n.is_empty()).unwrap_or("Untitled".into());
        let request =
            SaveRequest { title: "Save the project".into(), button: Some("Save".into()), folder, name };
        let picked = desktop.screen.save(&window, request);
        picked.map(|p| desktop.projects.grant(&p)).unwrap_or_default()
    })
    .await
}

// ── Files handed over ──

/// A MIDI file, by its name; anything else handed over is a project folder or its project.json.
fn is_midi_file(file: &Path) -> bool {
    let extension = file.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    matches!(extension.as_str(), "mid" | "midi" | "smf")
}

/// Takes the last of the waiting files that is (or isn't) a MIDI file, and forgets the others of its kind.
fn take_handed(handed: &Handed, midi: bool) -> Option<PathBuf> {
    let mut files = lock(&handed.0);
    let (taken, left) = std::mem::take(&mut files.waiting).into_iter().partition(|f| is_midi_file(f) == midi);
    files.waiting = left;
    files.asked = true;
    let mut taken: Vec<PathBuf> = taken;
    taken.pop()
}

/// The MIDI file handed over, read, once. The page asks for it before the folder.
#[tauri::command(async)]
fn handed_midi(handed: State<Handed>) -> Result<Response, String> {
    let file = take_handed(&handed, true);
    Ok(Response::new(file.map(|f| named_bytes(&f)).transpose()?.unwrap_or_default()))
}

/// The folder handed over, granted, once.
#[tauri::command(async)]
fn handed_project(desktop: State<Desktop>, handed: State<Handed>) -> String {
    take_handed(&handed, false).map(|f| desktop.projects.grant(&f)).unwrap_or_default()
}

/// Files were opened from outside: kept until the page asks, or told to a page that has.
pub fn hand_over(app: &AppHandle, files: Vec<PathBuf>) {
    let asked = {
        let handed = app.state::<Handed>();
        let mut handed = lock(&handed.0);
        handed.waiting.extend(files);
        handed.asked && !handed.waiting.is_empty()
    };
    if asked && let Some(window) = window::main(app) {
        window::bring_forward(app);
        tell_page(&window, "handedOver", &Value::Null);
    }
}

// ── Plugins and MIDI ──

#[tauri::command(async)]
async fn scan_plugins(app: AppHandle) -> Result<Vec<Value>, String> {
    apart(move || app.state::<Desktop>().plugins.scan()).await
}

#[tauri::command(async)]
async fn open_plugin(
    app: AppHandle,
    id: String,
    bundle: String,
    class_id: String,
    rate: f64,
    block: f64,
) -> Result<String, String> {
    apart(move || app.state::<Desktop>().plugins.open(&id, &bundle, &class_id, rate, block)).await?
}

/// Sends a plugin a request; answers with its reply, the frame's type before its body.
#[tauri::command(async)]
async fn call_plugin(app: AppHandle, request: Request<'_>) -> Result<Response, String> {
    let ((id, kind), body): ((String, u32), _) = with_bytes(&request)?;
    // Sent here, so requests go out in the order they came.
    let reply = app.state::<Desktop>().plugins.call(&id, kind, body)?;
    let frame = apart(move || reply.recv()).await?.map_err(|_| "the plugin stopped")?;
    let mut answer = frame.kind.to_le_bytes().to_vec();
    answer.extend(frame.body);
    Ok(Response::new(answer))
}

#[tauri::command(async)]
fn close_plugin(desktop: State<Desktop>, id: &str) {
    desktop.plugins.close(id);
}

#[tauri::command(async)]
fn midi_inputs(desktop: State<Desktop>) -> Vec<String> {
    desktop.midi.names()
}

/// A message from a MIDI keyboard.
pub fn play_midi(app: &AppHandle, message: [u8; 3]) {
    if let Some(window) = window::main(app) {
        tell_page(&window, "midi", &json!(message));
    }
}

pub fn midi_inputs_changed(app: &AppHandle) {
    if let Some(window) = window::main(app) {
        tell_page(&window, "midiInputs", &json!([app.state::<Desktop>().midi.names()]));
    }
}

// ── Unsaved work ──

/// What the last page left unsaved; the folder it belongs to may be reached again.
#[tauri::command(async)]
fn unsaved_work(desktop: State<Desktop>) -> Option<(Left, Option<String>)> {
    if desktop.forget.swap(false, Ordering::SeqCst)
        && let Err(e) = desktop.recovery.clear()
    {
        eprintln!("could not remove the unsaved work: {e}");
    }
    let left = desktop.recovery.left()?;
    let folder = left.folder().map(|dir| desktop.projects.grant(Path::new(dir)));
    Some((left, folder))
}

#[tauri::command(async)]
fn keep_unsaved(desktop: State<Desktop>, request: Request<'_>) -> Result<(), String> {
    let ((), project): ((), _) = with_bytes(&request)?;
    let _writing = desktop.write_files();
    desktop.recovery.save(project).map_err(text)
}

#[tauri::command(async)]
fn drop_unsaved(desktop: State<Desktop>) -> Result<(), String> {
    desktop.recovery.drop_project().map_err(text)
}

#[tauri::command(async)]
fn keep_unsaved_file(desktop: State<Desktop>, request: Request<'_>) -> Result<(), String> {
    let ((folder, name), bytes): ((String, String), _) = with_bytes(&request)?;
    let _writing = desktop.write_files();
    desktop.recovery.keep_file(audio_folder(&folder)?, &name, bytes).map_err(text)
}

#[tauri::command(async)]
fn read_unsaved_file(desktop: State<Desktop>, folder: &str, name: &str) -> Result<Response, String> {
    desktop.recovery.read_file(audio_folder(folder)?, name).map(Response::new).map_err(text)
}

#[tauri::command(async)]
fn forget_unsaved_files(desktop: State<Desktop>, folder: &str) -> Result<(), String> {
    desktop.recovery.forget_files(audio_folder(folder)?).map_err(text)
}

#[tauri::command(async)]
fn start_take(desktop: State<Desktop>, about: &str) -> Result<(), String> {
    desktop.recovery.start_take(about.as_bytes()).map_err(text)
}

#[tauri::command(async)]
fn add_to_take(desktop: State<Desktop>, request: Request<'_>) -> Result<(), String> {
    let ((), bytes): ((), _) = with_bytes(&request)?;
    desktop.recovery.add_to_take(bytes).map_err(text)
}

#[tauri::command(async)]
fn end_take(desktop: State<Desktop>) -> Result<(), String> {
    desktop.recovery.end_take().map_err(text)
}

#[tauri::command(async)]
fn read_unsaved_take(desktop: State<Desktop>) -> Result<Response, String> {
    desktop.recovery.read_take().map(Response::new).map_err(text)
}

// ── The window ──

#[tauri::command]
fn set_dirty(window: WebviewWindow, desktop: State<Desktop>, on: bool) -> Result<(), String> {
    desktop.dirty.store(on, Ordering::SeqCst);
    #[cfg(target_os = "macos")]
    mac::set_document_edited(&window, on).map_err(text)?;
    #[cfg(not(target_os = "macos"))]
    let _ = window;
    Ok(())
}

#[tauri::command]
fn drag_window(window: WebviewWindow, desktop: State<Desktop>) -> Result<(), String> {
    if let Some(headless) = &desktop.screen.headless {
        headless.keep("titleBar", json!("drag"));
        return Ok(());
    }
    window.start_dragging().map_err(text)
}

#[tauri::command]
fn title_bar_double_click(window: WebviewWindow, desktop: State<Desktop>) -> Result<(), String> {
    if let Some(headless) = &desktop.screen.headless {
        headless.keep("titleBar", json!("double-click"));
        return Ok(());
    }
    window::title_bar_double_click(&window).map_err(text)
}

#[tauri::command]
fn toggle_full_screen_key(window: WebviewWindow) -> Result<(), String> {
    toggle_full_screen(window).map_err(text)
}

/// A headless run only says so: full screen would show the window.
fn toggle_full_screen(window: WebviewWindow) -> tauri::Result<()> {
    let on = window.is_fullscreen()?;
    if let Some(headless) = &window.state::<Desktop>().screen.headless {
        headless.keep("fullScreen", json!(!on));
        return Ok(());
    }
    window.set_fullscreen(!on)
}

/// The page heard that the window should close, and is asking about what isn't saved.
#[tauri::command]
fn close_heard(desktop: State<Desktop>, ask: u32) {
    desktop.heard.fetch_max(ask, Ordering::SeqCst);
}

/// The page has saved what the user wanted saved, so the window may go, and its unsaved work with it.
#[tauri::command]
fn close_window(window: WebviewWindow) {
    finish(&window, true);
}

/// The window should close: the close button, Quit, the Dock, logging out. The page finishes a recording, asks about
/// unsaved changes and answers with `close_window`; or the user stays.
pub fn ask_to_close(app: &AppHandle) {
    let Some(window) = window::main(app) else { return app.exit(0) };
    let desktop = app.state::<Desktop>();
    if desktop.closing.load(Ordering::SeqCst) {
        return;
    }
    if !desktop.page_there.load(Ordering::SeqCst) {
        // No page to ask: what it had is kept for the next start.
        return finish(&window, false);
    }
    let ask = desktop.asked.fetch_add(1, Ordering::SeqCst) + 1;
    tell_page(&window, "closing", &json!(ask));
    std::thread::spawn(move || {
        std::thread::sleep(CLOSE_WAIT);
        let desktop = window.state::<Desktop>();
        // A page at work on something long hasn't heard yet. With something unsaved, it is waited for.
        if desktop.heard.load(Ordering::SeqCst) < ask && !desktop.dirty.load(Ordering::SeqCst) {
            finish(&window, false);
        }
    });
}

/// Closes the window for good, once every file is written, and the app with it. `settled`: nothing is unsaved any more.
fn finish(window: &WebviewWindow, settled: bool) {
    if window.state::<Desktop>().closing.swap(true, Ordering::SeqCst) {
        return;
    }
    let window = window.clone();
    std::thread::spawn(move || {
        // The user is done; only the files aren't.
        let _ = window.hide();
        let hidden = Instant::now();
        let desktop = window.state::<Desktop>();
        let quitting = desktop.plugins.close_all();
        while desktop.writing.try_write().is_err() && hidden.elapsed() < WRITE_WAIT {
            std::thread::sleep(Duration::from_millis(5));
        }
        if settled && let Err(e) = desktop.recovery.finish() {
            eprintln!("could not remove the unsaved work: {e}");
        }
        for helper in quitting {
            let _ = helper.join();
        }
        std::thread::sleep(STORAGE_WAIT.saturating_sub(hidden.elapsed()));
        let _ = window.destroy();
    });
}

/// Loads the page again, once the user says what isn't saved may go.
pub fn reload(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || {
        let Some(window) = window::main(&app) else { return };
        let desktop = app.state::<Desktop>();
        if desktop.dirty.load(Ordering::SeqCst) && !desktop.screen.ask_to_close(&window) {
            return;
        }
        desktop.forget.store(true, Ordering::SeqCst);
        new_page(&desktop);
        if let Err(e) = window.navigate(page::url()) {
            eprintln!("Could not load the page again: {e}");
        }
    });
}

/// The page there was is gone, and another will start.
fn new_page(desktop: &Desktop) {
    desktop.page_there.store(false, Ordering::SeqCst);
    desktop.plugins.close_all();
    lock(&desktop.chosen_folder).take();
}

fn on_window_event(window: &WebviewWindow, event: &WindowEvent) {
    match event {
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            ask_to_close(window.app_handle());
        }
        WindowEvent::Resized(_) => window::resized(window),
        _ => {}
    }
}

// ── Starting ──

fn places(app: &AppHandle, arguments: &Arguments) -> tauri::Result<Places> {
    if arguments.headless {
        return Ok(Places::headless(arguments.profile.as_deref()));
    }
    let paths = app.path();
    let home = paths.home_dir()?;
    Ok(Places::of_system(&System {
        config: paths.config_dir()?,
        documents: paths.document_dir().unwrap_or_else(|_| home.clone()),
        home,
        mac: cfg!(target_os = "macos"),
    }))
}

fn setup(app: &AppHandle, arguments: &Arguments) -> Result<(), Box<dyn std::error::Error>> {
    let places = places(app, arguments)?;
    std::fs::create_dir_all(&places.data)?;
    let resources = Resources::find(app, &places.data)?;
    let for_notices = app.clone();
    let notice = move |id: &str, kind: u32, body: &[u8]| {
        if let Some(window) = window::main(&for_notices) {
            tell_page(&window, "pluginNotice", &json!([id, kind, body]));
        }
    };
    app.manage(Desktop {
        screen: Screen { headless: arguments.headless.then(dialogs::Headless::default) },
        pretend_microphone: cfg!(debug_assertions) && arguments.headless && arguments.pretend_microphone,
        settings: Settings::new(&places.data),
        projects: Projects::load(&places.data),
        recovery: Recovery::open(&places.data),
        plugins: Plugins::new(resources.vst_host.clone(), places.plugins.clone(), notice),
        midi: Arc::default(),
        menus: menu::Menus::default(),
        chosen_folder: Mutex::default(),
        writing: RwLock::default(),
        dirty: AtomicBool::default(),
        page_there: AtomicBool::default(),
        asked: AtomicU32::default(),
        heard: AtomicU32::default(),
        forget: AtomicBool::default(),
        closing: AtomicBool::default(),
        full_screen: AtomicBool::default(),
        places,
        resources,
    });
    #[cfg(target_os = "macos")]
    {
        mac::spell_as_a_browser_does();
        mac::save_before_terminating(app);
        mac_menu::follow(app);
    }
    show_menu_bar(app);
    let window = window::create(app)?;
    let for_events = window.clone();
    window.on_window_event(move |event| on_window_event(&for_events, event));
    if !arguments.headless {
        #[cfg(target_os = "macos")]
        mac::ask_for_microphone();
        let (playing, changing) = (app.clone(), app.clone());
        midi::listen(
            Arc::clone(&app.state::<Desktop>().midi),
            |_| true,
            move || midi_inputs_changed(&changing),
            move |message| play_midi(&playing, message),
        );
    }
    if arguments.dev {
        window::reload_on_build(app);
    }
    Ok(())
}

/// A headless run that hits a bug says so on stderr and exits with code 1, on whatever thread it happens, so the check
/// fails. Aborting instead would make the system show its crash report.
fn exit_on_panic() {
    let print = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |panic| {
        print(panic);
        std::process::exit(1);
    }));
}

fn main() {
    let arguments = Arguments::parse(std::env::args_os().skip(1).filter_map(|a| a.into_string().ok()));
    if arguments.headless {
        exit_on_panic();
    }
    let handed = HandedFiles { waiting: arguments.files.clone(), asked: false };

    let mut builder = tauri::Builder::default()
        .manage(Handed(Mutex::new(handed)))
        .plugin(tauri_plugin_dialog::init())
        // Its own click handler would take every link and call a command the page may not: `on_new_window` opens them.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        // The app builds its own menu bar; until the page sends its part, it has only the standard one.
        .enable_macos_default_menu(false);
    // A copy built for development runs beside the installed one. A check never meets the owner's running copy.
    if !arguments.headless && !cfg!(debug_assertions) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            window::bring_forward(app);
            hand_over(app, Arguments::parse(args.into_iter().skip(1)).files);
        }));
    }
    // A page whose process ended can't save any more. What it hadn't saved comes back with the next page (recovery.rs).
    #[cfg(target_os = "macos")]
    {
        builder = builder.on_web_content_process_terminate(|webview| {
            let desktop = webview.state::<Desktop>();
            new_page(&desktop);
            if !desktop.closing.load(Ordering::SeqCst) {
                window::load_again(webview);
            }
        });
    }
    builder
        .register_asynchronous_uri_scheme_protocol(page::SCHEME, |context, request, responder| {
            let app = context.app_handle().clone();
            tauri::async_runtime::spawn_blocking(move || responder.respond(page::answer(&app, &request)));
        })
        .invoke_handler(tauri::generate_handler![
            load_settings,
            save_settings,
            installed_soundfonts,
            download_soundfont,
            set_menu_bar,
            set_typing,
            open_menu,
            open_doc,
            open_file,
            save_file,
            choose_folder,
            write_in_folder,
            recent_projects,
            forget_project,
            clear_recent_projects,
            project_exists,
            read_project,
            write_project,
            project_used,
            project_audio,
            read_project_audio,
            write_project_audio,
            library,
            library_name,
            reveal_project,
            pick_project,
            pick_new_project,
            handed_midi,
            handed_project,
            scan_plugins,
            open_plugin,
            call_plugin,
            close_plugin,
            midi_inputs,
            unsaved_work,
            keep_unsaved,
            drop_unsaved,
            keep_unsaved_file,
            read_unsaved_file,
            forget_unsaved_files,
            start_take,
            add_to_take,
            end_take,
            read_unsaved_take,
            set_dirty,
            drag_window,
            title_bar_double_click,
            toggle_full_screen_key,
            close_heard,
            close_window,
        ])
        .on_menu_event(|app, event| run_menu_item(app, event.id().as_ref()))
        .setup(move |app| {
            #[cfg(target_os = "macos")]
            if arguments.headless {
                app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
            }
            setup(app.handle(), &arguments)
        })
        .build(tauri::generate_context!())
        .expect("Chordinal could not start")
        .run(|app, event| match event {
            #[cfg(target_os = "macos")]
            RunEvent::Opened { urls } => {
                hand_over(app, urls.iter().filter_map(|url| url.to_file_path().ok()).collect());
            }
            #[cfg(target_os = "macos")]
            RunEvent::Reopen { .. } => window::bring_forward(app),
            RunEvent::Exit => {
                if let Some(folder) = &app.state::<Desktop>().places.temporary {
                    let _ = std::fs::remove_dir_all(folder);
                }
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_midi_file_and_the_last_folder_handed_over_are_each_taken_once() {
        let files = ["/a/one.mid", "/a/Song", "/a/TWO.MIDI", "/a/Other/project.json"].map(PathBuf::from);
        let handed = Handed(Mutex::new(HandedFiles { waiting: files.into(), asked: false }));
        assert_eq!(take_handed(&handed, true), Some("/a/TWO.MIDI".into()));
        assert!(lock(&handed.0).asked, "what comes now is told to the page");
        assert_eq!(take_handed(&handed, true), None);
        assert_eq!(take_handed(&handed, false), Some("/a/Other/project.json".into()));
        assert!(lock(&handed.0).waiting.is_empty());
    }
}
