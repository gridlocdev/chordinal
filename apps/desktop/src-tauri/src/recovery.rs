//! Work that isn't saved yet, kept in the data folder's `recovery/` while the page works on it: the project as it stands,
//! the audio files of a project that has no folder, and the recording under way. When the page's process ends, the app
//! crashes or the Mac goes down, the page gets it back at the next start. Closing the window the usual way, once its
//! question is answered, removes it.

use serde::Serialize;
use serde_json::Value;
use std::fs::{self, File, OpenOptions};
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::files::write_atomic;
use crate::lock;
use crate::projects::Audio;

/// How often the page may be given the same work without keeping any itself. Work that ends the page every time is then set
/// aside, so the app starts.
const OFFERS: u32 = 3;

#[derive(Default)]
struct State {
    /// The recording's audio, open while it runs.
    take: Option<File>,
    offers: u32,
    /// Nothing is kept any more: the window is on its way out.
    over: bool,
}

pub struct Recovery {
    folder: PathBuf,
    /// Held while this run may use the folder: a second copy of the app has no recovery of its own.
    lock: Option<File>,
    state: Mutex<State>,
}

/// What was left of the last run.
#[derive(Debug, PartialEq, Serialize)]
pub struct Left {
    /// The project: its folder (or ""), its version there, its text.
    project: Value,
    /// The files of a project with no folder: "samples" or "audio", and the name of each.
    files: Vec<(&'static str, String)>,
    /// The recording that was under way.
    take: Option<Value>,
}

impl Left {
    /// The folder the project is saved in, if it has one.
    pub fn folder(&self) -> Option<&str> {
        self.project["dir"].as_str().filter(|dir| !dir.is_empty())
    }
}

fn remove(path: &Path) -> io::Result<()> {
    let gone = if path.is_dir() { fs::remove_dir_all(path) } else { fs::remove_file(path) };
    match gone {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn read_json(file: &Path) -> Option<Value> {
    serde_json::from_slice(&fs::read(file).ok()?).ok()
}

impl Recovery {
    pub fn open(data: &Path) -> Self {
        let lock_file = OpenOptions::new().create(true).append(true).open(data.join("recovery.lock"));
        let lock = lock_file.ok().filter(|file| file.try_lock().is_ok());
        if lock.is_none() {
            eprintln!("Another copy of the app is running: unsaved work in this one can't be recovered.");
        }
        Self { folder: data.join("recovery"), lock, state: Mutex::default() }
    }

    fn file(&self, name: &str) -> PathBuf {
        self.folder.join(name)
    }

    /// Does something with the folder, if this run has it.
    fn with(&self, work: impl FnOnce(&mut State) -> io::Result<()>) -> io::Result<()> {
        if self.lock.is_none() {
            return Ok(());
        }
        let mut state = lock(&self.state);
        if state.over { Ok(()) } else { work(&mut state) }
    }

    /// Keeps the project as it stands.
    pub fn save(&self, project: &[u8]) -> io::Result<()> {
        self.with(|state| {
            state.offers = 0;
            write_atomic(&self.file("project.json"), project)
        })
    }

    /// The project has no unsaved changes any more. Its files stay, for an undo that brings them back into use.
    pub fn drop_project(&self) -> io::Result<()> {
        self.with(|_| remove(&self.file("project.json")))
    }

    /// Keeps an audio file of a project that has no folder.
    pub fn keep_file(&self, kind: Audio, name: &str, bytes: &[u8]) -> io::Result<()> {
        self.with(|_| write_atomic(&self.kept(kind, name)?, bytes))
    }

    fn folder_of(&self, kind: Audio) -> io::Result<PathBuf> {
        match kind {
            Audio::Samples => Ok(self.file("samples")),
            Audio::Tracks => Ok(self.file("audio")),
            Audio::Takes => Err(io::ErrorKind::InvalidInput.into()),
        }
    }

    fn kept(&self, kind: Audio, name: &str) -> io::Result<PathBuf> {
        if !kind.allows(name) {
            return Err(io::ErrorKind::InvalidInput.into());
        }
        Ok(self.folder_of(kind)?.join(name))
    }

    /// The project has those files in its own folder now, or another one took its place.
    pub fn forget_files(&self, kind: Audio) -> io::Result<()> {
        self.with(|_| remove(&self.folder_of(kind)?))
    }

    pub fn read_file(&self, kind: Audio, name: &str) -> io::Result<Vec<u8>> {
        fs::read(self.kept(kind, name)?)
    }

    /// A recording starts: `about` is what the page needs to make something of it later.
    pub fn start_take(&self, about: &[u8]) -> io::Result<()> {
        self.with(|state| {
            remove(&self.file("take.json"))?;
            fs::create_dir_all(&self.folder)?;
            state.take = Some(File::create(self.file("take.f32"))?);
            write_atomic(&self.file("take.json"), about)
        })
    }

    /// More of the recording, as the page sends it.
    pub fn add_to_take(&self, bytes: &[u8]) -> io::Result<()> {
        self.with(|state| state.take.as_mut().map_or(Ok(()), |file| file.write_all(bytes)))
    }

    /// The recording is in the project, or was given up.
    pub fn end_take(&self) -> io::Result<()> {
        self.with(|state| {
            state.take = None;
            remove(&self.file("take.json")).and_then(|()| remove(&self.file("take.f32")))
        })
    }

    pub fn read_take(&self) -> io::Result<Vec<u8>> {
        fs::read(self.file("take.f32"))
    }

    /// What the last page left unsaved, for a page that starts.
    pub fn left(&self) -> Option<Left> {
        self.lock.as_ref()?;
        let mut state = lock(&self.state);
        state.take = None;
        let Some(project) = read_json(&self.file("project.json")) else {
            let _ = self.clear_folder();
            return None;
        };
        state.offers += 1;
        if state.offers > OFFERS {
            let now = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis());
            let aside = self.folder.with_file_name(format!("recovery.bad-{now}"));
            eprintln!("The unsaved work could not be opened; kept it as {}", aside.display());
            let _ = fs::rename(&self.folder, aside);
            state.offers = 0;
            return None;
        }
        let names = |folder: &'static str, kind: Audio| {
            let entries = fs::read_dir(self.file(folder)).into_iter().flatten().flatten();
            let names = entries.map(|e| e.file_name().to_string_lossy().into_owned());
            names.filter(move |name| kind.allows(name)).map(move |name| (folder, name))
        };
        let mut files: Vec<_> =
            names("samples", Audio::Samples).chain(names("audio", Audio::Tracks)).collect();
        files.sort();
        Some(Left { project, files, take: read_json(&self.file("take.json")) })
    }

    fn clear_folder(&self) -> io::Result<()> {
        remove(&self.folder)
    }

    /// Nothing is unsaved any more: the user saved it or said it may go.
    pub fn clear(&self) -> io::Result<()> {
        self.with(|state| {
            state.take = None;
            self.clear_folder()
        })
    }

    /// The same, at the end: what the page still sends is not kept.
    pub fn finish(&self) -> io::Result<()> {
        let cleared = self.clear();
        lock(&self.state).over = true;
        cleared
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use serde_json::json;

    const PROJECT: &[u8] = br#"{"dir":"","version":null,"text":"{}"}"#;

    fn project() -> Value {
        serde_json::from_slice(PROJECT).unwrap()
    }

    #[test]
    fn what_was_not_saved_comes_back_in_the_next_run() {
        let temp = temp_dir();
        {
            let recovery = Recovery::open(temp.path());
            assert_eq!(recovery.left(), None);
            recovery.save(PROJECT).unwrap();
            recovery.keep_file(Audio::Tracks, "Take.wav", b"abc").unwrap();
            recovery.keep_file(Audio::Samples, "Kick.wav", b"d").unwrap();
            recovery.start_take(br#"{"kind":"audio"}"#).unwrap();
            recovery.add_to_take(b"one").unwrap();
            recovery.add_to_take(b"two").unwrap();
        }
        let next = Recovery::open(temp.path());
        let files = vec![("audio", "Take.wav".into()), ("samples", "Kick.wav".into())];
        assert_eq!(
            next.left(),
            Some(Left { project: project(), files, take: Some(json!({"kind": "audio"})) })
        );
        assert_eq!(next.read_take().unwrap(), b"onetwo");
        assert_eq!(next.read_file(Audio::Tracks, "Take.wav").unwrap(), b"abc");
        next.end_take().unwrap();
        assert_eq!(next.left().unwrap().take, None);
        next.clear().unwrap();
        assert_eq!(next.left(), None);
        assert_eq!(temp.names("."), ["recovery.lock"]);
    }

    #[test]
    fn files_outlast_a_project_without_changes_until_another_takes_its_place() {
        let temp = temp_dir();
        let recovery = Recovery::open(temp.path());
        recovery.keep_file(Audio::Tracks, "Take.wav", b"abc").unwrap();
        recovery.save(PROJECT).unwrap();
        recovery.drop_project().unwrap();
        recovery.save(PROJECT).unwrap();
        assert_eq!(recovery.left().unwrap().files.len(), 1);
        recovery.forget_files(Audio::Samples).unwrap();
        assert_eq!(recovery.left().unwrap().files.len(), 1);
        recovery.forget_files(Audio::Tracks).unwrap();
        assert_eq!(recovery.left().unwrap().files.len(), 0);
        // With no project they belong to, they go.
        recovery.keep_file(Audio::Tracks, "Take.wav", b"abc").unwrap();
        recovery.drop_project().unwrap();
        assert_eq!(recovery.left(), None);
        assert!(recovery.read_file(Audio::Tracks, "Take.wav").is_err());
    }

    #[test]
    fn work_that_ends_the_page_every_time_is_set_aside() {
        let temp = temp_dir();
        let recovery = Recovery::open(temp.path());
        recovery.save(PROJECT).unwrap();
        for _ in 0..OFFERS {
            assert!(recovery.left().is_some());
        }
        assert_eq!(recovery.left(), None);
        assert!(temp.names(".").iter().any(|n| n.starts_with("recovery.bad-")));
        recovery.save(PROJECT).unwrap();
        for _ in 0..9 {
            assert!(recovery.left().is_some());
            recovery.save(PROJECT).unwrap();
        }
    }

    #[test]
    fn a_second_copy_of_the_app_leaves_the_folder_alone() {
        let temp = temp_dir();
        let first = Recovery::open(temp.path());
        first.save(PROJECT).unwrap();
        let second = Recovery::open(temp.path());
        assert_eq!(second.left(), None);
        second.save(b"{}").unwrap();
        second.clear().unwrap();
        assert_eq!(first.left().unwrap().project, project());
    }

    #[test]
    fn what_the_page_sends_after_the_end_is_not_kept() {
        let temp = temp_dir();
        let recovery = Recovery::open(temp.path());
        recovery.save(PROJECT).unwrap();
        recovery.finish().unwrap();
        recovery.save(PROJECT).unwrap();
        assert_eq!(temp.names("."), ["recovery.lock"]);
    }

    #[test]
    fn names_stay_in_the_folder() {
        let temp = temp_dir();
        let recovery = Recovery::open(temp.path());
        assert!(recovery.keep_file(Audio::Tracks, "../x.wav", b"").is_err());
        assert!(recovery.keep_file(Audio::Takes, "x.wav", b"").is_err());
        assert!(recovery.read_file(Audio::Samples, "../../x.wav").is_err());
    }
}
