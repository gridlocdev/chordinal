//! Chordinal's projects (PRD §4): folders anywhere on disk, each holding project.json and, beside it, the recorded takes
//! in takes/, the samplers' audio files in samples/ and the audio tracks' files in audio/. The window may read and write
//! only a folder the user picked in this run (Open…, Save As…) or one in Open Recent, which is kept here, newest first,
//! in `recent.json`. A folder is named by its absolute path; a project.json picked instead of its folder names that
//! folder.

use serde::Serialize;
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::files::{resolve, write_atomic};
use crate::lock;

const RECENT_LIMIT: usize = 10;

/// What's on disk, and its version token for the next write.
#[derive(Debug, PartialEq, Serialize)]
pub struct Stored {
    pub text: String,
    pub version: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Folder {
    pub path: String,
    pub name: String,
}

#[derive(Debug, PartialEq, Serialize)]
pub struct Recent {
    pub path: String,
    pub name: String,
    pub exists: bool,
}

/// A folder of audio files in a project.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Audio {
    Takes,
    Samples,
    Tracks,
}

impl Audio {
    pub fn named(folder: &str) -> Option<Self> {
        Some(match folder {
            "takes" => Self::Takes,
            "samples" => Self::Samples,
            "audio" => Self::Tracks,
            _ => return None,
        })
    }

    fn folder(self) -> &'static str {
        match self {
            Self::Takes => "takes",
            Self::Samples => "samples",
            Self::Tracks => "audio",
        }
    }

    /// Whether a file may be kept in it: never a path, only the names the app gives its files.
    pub fn allows(self, file: &str) -> bool {
        let word = |c: char| c.is_ascii_alphanumeric() || c == '_';
        let Some((stem, extension)) = file.rsplit_once('.') else { return false };
        match self {
            Self::Takes => {
                extension == "wav" && !stem.is_empty() && stem.chars().all(|c| word(c) || c == '-')
            }
            Self::Samples | Self::Tracks => {
                let sound = ["wav", "aif", "aiff", "mp3"].iter().any(|e| extension.eq_ignore_ascii_case(e));
                sound
                    && stem.starts_with(word)
                    && stem.chars().all(|c| word(c) || matches!(c, ' ' | '.' | '-'))
            }
        }
    }
}

/// A project.json's version token: a hash of its bytes, so any change on disk (another app, a sync) shows.
fn version_of(text: &[u8]) -> String {
    Sha256::digest(text).iter().take(8).map(|b| format!("{b:02x}")).collect()
}

/// The folder a picked path names: the folder itself, or the folder of a project.json.
fn folder_of(picked: &Path) -> PathBuf {
    let picked = resolve(&picked.to_string_lossy()).unwrap_or_else(|| picked.into());
    match picked.parent() {
        Some(folder) if picked.file_name().is_some_and(|n| n == "project.json") => folder.into(),
        _ => picked,
    }
}

fn name_of(folder: &Path) -> String {
    folder.file_name().unwrap_or_default().to_string_lossy().into_owned()
}

fn path_text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// What went wrong, with the file it was about.
fn failed(file: &Path, e: &std::io::Error) -> String {
    format!("{}: {e}", file.display())
}

pub struct Projects {
    list_file: PathBuf,
    recent: Mutex<Vec<PathBuf>>,
    granted: Mutex<HashSet<PathBuf>>,
    /// One write of a project.json at a time, so the check for a change on disk and the swap can't interleave with
    /// another save's.
    writing: Mutex<()>,
}

impl Projects {
    /// Reads Open Recent. A first run, or a list that could not be read, has none.
    pub fn load(data: &Path) -> Self {
        let list_file = data.join("recent.json");
        let list: Vec<serde_json::Value> =
            fs::read(&list_file).ok().and_then(|text| serde_json::from_slice(&text).ok()).unwrap_or_default();
        let recent = list.iter().filter_map(|x| x.as_str()).map(PathBuf::from).filter(|p| p.is_absolute());
        Self {
            recent: Mutex::new(recent.take(RECENT_LIMIT).collect()),
            list_file,
            granted: Mutex::default(),
            writing: Mutex::default(),
        }
    }

    /// Changes Open Recent and keeps it.
    fn change_recent(&self, change: impl FnOnce(&mut Vec<PathBuf>)) {
        let mut recent = lock(&self.recent);
        change(&mut recent);
        recent.truncate(RECENT_LIMIT);
        let list: Vec<String> = recent.iter().map(|p| path_text(p)).collect();
        let kept = serde_json::to_vec(&list)
            .map_err(std::io::Error::from)
            .and_then(|text| write_atomic(&self.list_file, &text));
        if let Err(e) = kept {
            eprintln!("could not keep the recent projects: {e}");
        }
    }

    fn to_top(&self, folder: &Path) {
        self.change_recent(|recent| {
            recent.retain(|x| x != folder);
            recent.insert(0, folder.into());
        });
    }

    /// The folder `dir` names, or an error when the window may not reach it.
    fn reach(&self, dir: &str) -> Result<PathBuf, String> {
        let folder = resolve(dir).unwrap_or_else(|| dir.into());
        if lock(&self.granted).contains(&folder) || lock(&self.recent).contains(&folder) {
            return Ok(folder);
        }
        Err(format!("{} isn't a project this app opened", name_of(&folder)))
    }

    /// A folder the user picked: the window may reach it.
    pub fn grant(&self, picked: &Path) -> String {
        let folder = folder_of(picked);
        let path = path_text(&folder);
        lock(&self.granted).insert(folder);
        path
    }

    /// The projects directly inside a folder (Chordinal's own); the window may open each.
    pub fn list_in(&self, parent: &Path) -> Vec<Folder> {
        let Ok(entries) = fs::read_dir(parent) else { return Vec::new() };
        let mut found = Vec::new();
        for entry in entries.flatten() {
            let folder = entry.path();
            if !entry.file_type().is_ok_and(|t| t.is_dir()) || !folder.join("project.json").exists() {
                continue;
            }
            found.push(Folder { path: path_text(&folder), name: name_of(&folder) });
            lock(&self.granted).insert(folder);
        }
        found.sort_by(|a, b| a.name.cmp(&b.name));
        found
    }

    /// A project opened or saved goes to the top of Open Recent.
    pub fn used(&self, dir: &str) -> Result<(), String> {
        let folder = self.reach(dir)?;
        self.to_top(&folder);
        Ok(())
    }

    /// Open Recent, newest first.
    pub fn recent(&self) -> Vec<Recent> {
        let recent = lock(&self.recent).clone();
        let entry = |p: &PathBuf| Recent {
            path: path_text(p),
            name: name_of(p),
            exists: p.join("project.json").exists(),
        };
        recent.iter().map(entry).collect()
    }

    pub fn forget(&self, dir: &str) {
        let folder = resolve(dir).unwrap_or_else(|| dir.into());
        self.change_recent(|recent| recent.retain(|x| *x != folder));
    }

    pub fn clear(&self) {
        self.change_recent(Vec::clear);
    }

    pub fn exists(&self, dir: &str) -> bool {
        self.reach(dir).is_ok_and(|folder| folder.join("project.json").exists())
    }

    pub fn read(&self, dir: &str) -> Result<Stored, String> {
        let file = self.reach(dir)?.join("project.json");
        let bytes = fs::read(&file).map_err(|e| failed(&file, &e))?;
        let version = version_of(&bytes);
        Ok(Stored { text: String::from_utf8_lossy(&bytes).into_owned(), version })
    }

    /// Writes project.json and returns its new version. With `expected` (the version read or last written), a file that
    /// changed on disk since is left as it is and the write fails with an error starting CONFLICT; None writes
    /// regardless (a new folder, or one the user agreed to replace).
    pub fn write(&self, dir: &str, text: &str, expected: Option<&str>) -> Result<String, String> {
        let folder = self.reach(dir)?;
        let file = folder.join("project.json");
        {
            let _one_at_a_time = lock(&self.writing);
            if let Some(expected) = expected
                && let Ok(now) = fs::read(&file)
                && version_of(&now) != expected
                && now != text.as_bytes()
            {
                return Err(format!("CONFLICT: {} changed on disk since it was opened", name_of(&folder)));
            }
            write_atomic(&file, text.as_bytes()).map_err(|e| failed(&file, &e))?;
        }
        self.to_top(&folder);
        Ok(version_of(text.as_bytes()))
    }

    /// The files in one of a project's folders of audio.
    pub fn audio_files(&self, dir: &str, kind: Audio) -> Result<Vec<String>, String> {
        let Ok(entries) = fs::read_dir(self.reach(dir)?.join(kind.folder())) else { return Ok(Vec::new()) };
        let names = entries.flatten().map(|e| e.file_name().to_string_lossy().into_owned());
        let mut names: Vec<_> = names.filter(|name| kind.allows(name)).collect();
        names.sort();
        Ok(names)
    }

    fn audio_file(&self, dir: &str, kind: Audio, file: &str) -> Result<PathBuf, String> {
        if !kind.allows(file) {
            let what = if kind == Audio::Takes { "take" } else { "sample" };
            return Err(format!("not a {what}: {file}"));
        }
        Ok(self.reach(dir)?.join(kind.folder()).join(file))
    }

    pub fn read_audio(&self, dir: &str, kind: Audio, file: &str) -> Result<Vec<u8>, String> {
        let file = self.audio_file(dir, kind, file)?;
        fs::read(&file).map_err(|e| failed(&file, &e))
    }

    pub fn write_audio(&self, dir: &str, kind: Audio, file: &str, bytes: &[u8]) -> Result<(), String> {
        let file = self.audio_file(dir, kind, file)?;
        write_atomic(&file, bytes).map_err(|e| failed(&file, &e))
    }

    /// The file a Finder reveal shows.
    pub fn file_to_show(&self, dir: &str) -> Result<PathBuf, String> {
        Ok(self.reach(dir)?.join("project.json"))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;

    fn text(path: &Path) -> &str {
        path.to_str().unwrap()
    }

    #[test]
    fn reaches_only_folders_that_were_picked_or_are_recent() {
        let temp = temp_dir();
        let song = temp.path().join("Song");
        temp.file("Song/project.json", "{}");
        let projects = Projects::load(&temp.path().join("data"));
        assert_eq!(projects.read(text(&song)).unwrap_err(), "Song isn't a project this app opened");
        assert!(!projects.exists(text(&song)));
        assert!(projects.write(text(&song), "x", None).is_err());
        assert!(projects.audio_files(text(&song), Audio::Takes).is_err());
        assert!(projects.read("Song").is_err());
        // A project.json picked instead of its folder names the folder.
        assert_eq!(projects.grant(&song.join("project.json")), text(&song));
        assert!(projects.exists(text(&song)));
        assert_eq!(projects.read(&format!("{}/../Song", text(&song))).unwrap().text, "{}");
        assert_eq!(projects.file_to_show(text(&song)).unwrap(), song.join("project.json"));
    }

    #[test]
    fn keeps_the_last_ten_projects_newest_first_across_runs() {
        let temp = temp_dir();
        let data = temp.path().join("data");
        let projects = Projects::load(&data);
        for n in 0..12 {
            let folder = temp.path().join(format!("S{n}"));
            projects.grant(&folder);
            projects.used(text(&folder)).unwrap();
        }
        temp.file("S5/project.json", "{}");
        projects.used(text(&temp.path().join("S5"))).unwrap();
        let recent = Projects::load(&data).recent();
        let names: Vec<_> = recent.iter().map(|r| r.name.as_str()).collect();
        assert_eq!(names, ["S5", "S11", "S10", "S9", "S8", "S7", "S6", "S4", "S3", "S2"]);
        assert_eq!(recent.iter().map(|r| r.exists).filter(|e| *e).count(), 1);
        // One in the list can be opened in the next run without being picked again.
        let next = Projects::load(&data);
        assert!(next.exists(text(&temp.path().join("S5"))));
        next.forget(text(&temp.path().join("S5")));
        assert_eq!(next.recent()[0].name, "S11");
        next.clear();
        assert_eq!(Projects::load(&data).recent(), []);
    }

    #[test]
    fn a_list_that_is_damaged_or_holds_other_things_is_no_problem() {
        let temp = temp_dir();
        temp.file("recent.json", "{nope");
        assert_eq!(Projects::load(temp.path()).recent(), []);
        let song = temp.path().join("Song");
        temp.file("recent.json", serde_json::json!([3, "relative", text(&song), null]).to_string());
        assert_eq!(Projects::load(temp.path()).recent().len(), 1);
    }

    #[test]
    fn a_write_over_a_file_that_changed_on_disk_is_refused() {
        let temp = temp_dir();
        let projects = Projects::load(&temp.path().join("data"));
        let dir = projects.grant(&temp.path().join("Song"));
        let first = projects.write(&dir, "one", None).unwrap();
        assert_eq!(first, "7692c3ad3540bb80", "the first 16 digits of the SHA-256 of its text");
        assert_eq!(projects.read(&dir).unwrap(), Stored { text: "one".into(), version: first.clone() });
        let second = projects.write(&dir, "two", Some(&first)).unwrap();
        temp.file("Song/project.json", "theirs");
        let refused = projects.write(&dir, "three", Some(&second)).unwrap_err();
        assert_eq!(refused, "CONFLICT: Song changed on disk since it was opened");
        assert_eq!(projects.read(&dir).unwrap().text, "theirs");
        // The same text there already is no conflict, nor is a file that went away.
        projects.write(&dir, "theirs", Some(&second)).unwrap();
        fs::remove_file(temp.path().join("Song/project.json")).unwrap();
        projects.write(&dir, "three", Some(&second)).unwrap();
        projects.write(&dir, "four", None).unwrap();
        assert_eq!(projects.recent()[0].name, "Song");
        assert_eq!(temp.names("Song"), ["project.json"]);
    }

    #[test]
    fn lists_the_projects_in_a_folder_and_lets_them_be_opened() {
        let temp = temp_dir();
        temp.file("All/B/project.json", "{}");
        temp.file("All/A/project.json", "{}");
        temp.file("All/Empty/x", "");
        temp.file("All/file", "");
        let projects = Projects::load(&temp.path().join("data"));
        let found = projects.list_in(&temp.path().join("All"));
        assert_eq!(found.iter().map(|f| f.name.as_str()).collect::<Vec<_>>(), ["A", "B"]);
        assert!(projects.exists(&found[0].path));
        assert_eq!(projects.list_in(&temp.path().join("None")), []);
    }

    #[test]
    fn audio_files_have_plain_names_in_their_own_folders() {
        let temp = temp_dir();
        let projects = Projects::load(&temp.path().join("data"));
        let dir = projects.grant(&temp.path().join("Song"));
        assert_eq!(projects.audio_files(&dir, Audio::Takes).unwrap(), [""; 0]);
        projects.write_audio(&dir, Audio::Takes, "take-1.wav", b"t").unwrap();
        projects.write_audio(&dir, Audio::Tracks, "Take 2.wav", b"a").unwrap();
        projects.write_audio(&dir, Audio::Samples, "Kick (no).wav", b"s").unwrap_err();
        projects.write_audio(&dir, Audio::Samples, "Kick.AIFF", b"s").unwrap();
        temp.file("Song/samples/notes.txt", "");
        assert_eq!(projects.audio_files(&dir, Audio::Samples).unwrap(), ["Kick.AIFF"]);
        assert_eq!(projects.read_audio(&dir, Audio::Tracks, "Take 2.wav").unwrap(), b"a");
        assert_eq!(projects.read_audio(&dir, Audio::Takes, "../x.wav").unwrap_err(), "not a take: ../x.wav");
        assert_eq!(projects.read_audio(&dir, Audio::Tracks, "a/b.wav").unwrap_err(), "not a sample: a/b.wav");
        for (kind, name, allowed) in [
            (Audio::Takes, "take 1.wav", false),
            (Audio::Takes, "take.mp3", false),
            (Audio::Takes, ".wav", false),
            (Audio::Samples, "a.mp3", true),
            (Audio::Samples, ".hidden.wav", false),
            (Audio::Samples, "..wav", false),
            (Audio::Samples, "a.ogg", false),
        ] {
            assert_eq!(kind.allows(name), allowed, "{name}");
        }
    }
}
