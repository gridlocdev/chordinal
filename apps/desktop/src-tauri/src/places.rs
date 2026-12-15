//! Where the app's folders are. A headless run's are all inside its own profile, so it can't reach the real settings,
//! Documents, iCloud Drive or plugins: the real ones aren't even looked up for it.

use std::path::{Path, PathBuf};

const NAME: &str = "Chordinal";

/// Where this run keeps and finds its files.
#[derive(Clone, Debug, PartialEq)]
pub struct Places {
    /// Settings, recent projects, downloaded SoundFonts and unsaved work.
    pub data: PathBuf,
    /// Where Chordinal's own folder and the save dialogs start: iCloud Drive on a Mac that has it, else Documents.
    pub parent: PathBuf,
    /// That folder's name in the window.
    pub parent_label: &'static str,
    /// The folders VST3 plugins are installed in: everyone's, then this user's.
    pub plugins: Vec<PathBuf>,
    /// The folder made for this run alone, removed at the end of it.
    pub temporary: Option<PathBuf>,
}

/// What the system says about its folders, for an ordinary run.
pub struct System {
    pub config: PathBuf,
    pub home: PathBuf,
    pub documents: PathBuf,
    pub mac: bool,
}

/// iCloud Drive's root in a home folder (macOS).
fn icloud_drive(home: &Path) -> PathBuf {
    home.join("Library/Mobile Documents/com~apple~CloudDocs")
}

impl Places {
    pub fn of_system(system: &System) -> Self {
        let icloud = icloud_drive(&system.home);
        let (parent, parent_label) = if system.mac && icloud.is_dir() {
            (icloud, "iCloud Drive")
        } else {
            (system.documents.clone(), "Documents")
        };
        let plugins = if system.mac {
            let folder = "Library/Audio/Plug-Ins/VST3";
            vec![Path::new("/").join(folder), system.home.join(folder)]
        } else {
            Vec::new()
        };
        Self { data: system.config.join(NAME), parent, parent_label, plugins, temporary: None }
    }

    /// A headless run's own folders: `data`, `documents` and `plugins` in its profile.
    pub fn headless(profile: Option<&str>) -> Self {
        let temporary = profile
            .is_none()
            .then(|| std::env::temp_dir().join(format!("chordinal-headless-{}", std::process::id())));
        let root = temporary.clone().or(profile.map(PathBuf::from)).unwrap_or_default();
        Self {
            data: root.join("data"),
            parent: root.join("documents"),
            parent_label: "Documents",
            plugins: vec![root.join("plugins")],
            temporary,
        }
    }

    /// Chordinal's own folder, where new projects go.
    pub fn library(&self) -> PathBuf {
        self.parent.join(NAME)
    }

    pub fn library_name(&self) -> String {
        format!("{}/{NAME}", self.parent_label)
    }
}

/// What the command line asks for.
#[derive(Debug, Default, PartialEq)]
pub struct Arguments {
    /// For automated checks: no window on the screen, no Dock icon, no sound, no dialog.
    pub headless: bool,
    pub profile: Option<String>,
    /// Reloads the window whenever the page is built again.
    pub dev: bool,
    /// A headless run records a beep its page makes (debug builds only).
    pub pretend_microphone: bool,
    /// Project folders and MIDI files to open.
    pub files: Vec<PathBuf>,
}

impl Arguments {
    pub fn parse(args: impl IntoIterator<Item = String>) -> Self {
        let mut found = Self::default();
        for arg in args {
            match arg.as_str() {
                "--headless" => found.headless = true,
                "--dev" => found.dev = true,
                "--pretend-microphone" => found.pretend_microphone = true,
                other => {
                    if let Some(profile) = other.strip_prefix("--profile=") {
                        found.profile = Some(profile.into());
                    } else if !other.starts_with('-') && Path::new(other).is_absolute() {
                        found.files.push(other.into());
                    }
                }
            }
        }
        found
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;

    fn system(home: &Path, mac: bool) -> System {
        System { config: home.join("config"), home: home.into(), documents: home.join("Documents"), mac }
    }

    #[test]
    fn new_projects_go_to_icloud_drive_on_a_mac_that_has_it_and_to_documents_elsewhere() {
        let home = temp_dir();
        let documents = home.path().join("Documents");
        let places = |mac| Places::of_system(&system(home.path(), mac));
        assert_eq!((places(true).parent, places(true).parent_label), (documents.clone(), "Documents"));
        std::fs::create_dir_all(icloud_drive(home.path())).unwrap();
        assert_eq!(places(true).library(), icloud_drive(home.path()).join("Chordinal"));
        assert_eq!(places(true).library_name(), "iCloud Drive/Chordinal");
        assert_eq!(places(false).parent, documents);
    }

    #[test]
    fn the_data_folder_is_the_one_every_version_has_used() {
        let home = temp_dir();
        assert_eq!(Places::of_system(&system(home.path(), true)).data, home.path().join("config/Chordinal"));
    }

    #[test]
    fn a_headless_run_keeps_everything_in_its_profile() {
        let places = Places::headless(Some("/profile"));
        assert!(places.data.starts_with("/profile") && places.parent.starts_with("/profile"));
        assert!(places.plugins.iter().all(|f| f.starts_with("/profile")));
        assert_eq!(places.temporary, None);
        let own = Places::headless(None);
        let temporary = own.temporary.clone().unwrap();
        assert!(temporary.starts_with(std::env::temp_dir()));
        assert!(own.data.starts_with(&temporary) && own.parent.starts_with(&temporary));
        assert!(own.plugins.iter().all(|f| f.starts_with(&temporary)));
    }

    #[cfg(unix)]
    #[test]
    fn reads_the_command_line() {
        let args = ["--headless", "--profile=/p", "/a/Song", "b.mid", "-psn_0_1", "/c/d.mid", "--dev"];
        let found = Arguments::parse(args.map(String::from));
        assert!(found.headless && found.dev);
        assert_eq!(found.profile.as_deref(), Some("/p"));
        assert_eq!(found.files, [PathBuf::from("/a/Song"), PathBuf::from("/c/d.mid")]);
        assert_eq!(Arguments::parse([]), Arguments::default());
    }
}
