//! Files written whole, and paths kept inside a folder.

use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
#[cfg(windows)]
use std::time::Duration;

/// A name no other write in this or another process is using.
fn unique() -> String {
    static COUNT: AtomicU64 = AtomicU64::new(0);
    format!("{}-{}", std::process::id(), COUNT.fetch_add(1, Ordering::Relaxed))
}

/// Windows refuses to replace a file that another rename, a reader or a virus scanner has open. The lock lasts
/// milliseconds, so the swap is tried again for up to about a second.
fn swap_in(temp: &Path, file: &Path) -> io::Result<()> {
    #[cfg(windows)]
    for _ in 0..20 {
        match fs::rename(temp, file) {
            Err(e) if e.kind() == io::ErrorKind::PermissionDenied || e.raw_os_error() == Some(32) => {
                std::thread::sleep(Duration::from_millis(50));
            }
            done => return done,
        }
    }
    fs::rename(temp, file)
}

/// Writes a file whole or not at all: to a temporary file beside it, then swapped in, so a crash never leaves half a
/// file.
pub fn write_atomic(file: &Path, bytes: &[u8]) -> io::Result<()> {
    let folder = file.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let name = file.file_name().ok_or(io::ErrorKind::InvalidInput)?.to_string_lossy();
    fs::create_dir_all(folder)?;
    let temp = folder.join(format!("{name}.{}.tmp", unique()));
    let written = (|| {
        let mut handle = OpenOptions::new().write(true).create_new(true).open(&temp)?;
        handle.write_all(bytes)?;
        handle.sync_all()?;
        drop(handle);
        swap_in(&temp, file)
    })();
    if written.is_err() {
        let _ = fs::remove_file(&temp);
    }
    written
}

/// An absolute path without `.` and `..`, as the text of it reads; None when it isn't absolute.
pub fn resolve(path: &str) -> Option<PathBuf> {
    let path = Path::new(path);
    if !path.is_absolute() {
        return None;
    }
    let mut resolved = PathBuf::new();
    for part in path.components() {
        match part {
            Component::CurDir => {}
            Component::ParentDir => {
                resolved.pop();
            }
            part => resolved.push(part),
        }
    }
    Some(resolved)
}

/// The file at `rel` inside `base`, or None when `rel` would leave it.
pub fn within(base: &Path, rel: &str) -> Option<PathBuf> {
    let mut file = base.to_path_buf();
    for part in Path::new(rel).components() {
        match part {
            Component::Normal(name) => file.push(name),
            Component::CurDir => {}
            _ => return None,
        }
    }
    (file != base).then_some(file)
}

/// The last part of a path, as a file's name: never a folder to go up or down into.
pub fn base_name(name: &str) -> String {
    Path::new(name).file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;

    #[test]
    fn writes_a_file_whole_making_its_folder_and_leaves_nothing_beside_it() {
        let temp = temp_dir();
        let file = temp.path().join("a/b/project.json");
        write_atomic(&file, b"one").unwrap();
        write_atomic(&file, b"two").unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"two");
        assert_eq!(temp.names("a/b"), ["project.json"]);
    }

    #[test]
    fn a_write_that_fails_leaves_what_was_there() {
        let temp = temp_dir();
        temp.file("taken/inside", "x");
        assert!(write_atomic(&temp.path().join("taken"), b"one").is_err());
        assert_eq!(temp.names("."), ["taken"]);
        assert_eq!(temp.names("taken"), ["inside"]);
    }

    #[test]
    fn writes_at_the_same_time_each_land_whole() {
        let temp = temp_dir();
        let file = temp.path().join("f");
        std::thread::scope(|s| {
            for n in 0..8_u8 {
                let file = &file;
                s.spawn(move || write_atomic(file, &[n; 5000]).unwrap());
            }
        });
        let left = fs::read(&file).unwrap();
        assert!(left.len() == 5000 && left.iter().all(|b| *b == left[0]));
        assert_eq!(temp.names("."), ["f"]);
    }

    #[cfg(unix)]
    #[test]
    fn paths_stay_where_they_belong() {
        assert_eq!(resolve("/a/./b/../c"), Some("/a/c".into()));
        assert_eq!(resolve("a/b"), None);
        let base = Path::new("/base");
        assert_eq!(within(base, "docs/x.md"), Some("/base/docs/x.md".into()));
        for outside in ["../x", "docs/../../x", "/etc/passwd", "", "."] {
            assert_eq!(within(base, outside), None, "{outside}");
        }
        assert_eq!(base_name("../../a/b.wav"), "b.wav");
        assert_eq!(base_name(".."), "");
    }
}
