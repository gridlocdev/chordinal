//! The app's settings, `save.json` in its data folder. The page hands over all of them on every change; each write goes
//! to a temporary file that is then swapped in, and writes run one at a time. A file that can't be read as settings is
//! kept beside it as `save.json.bad-<time>`, not overwritten by the next change.

use serde_json::{Map, Value};
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};

use crate::files::write_atomic;
use crate::lock;

pub struct Settings {
    file: PathBuf,
    writing: Mutex<()>,
}

fn millis() -> u128 {
    SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_millis())
}

impl Settings {
    pub fn new(data: &Path) -> Self {
        Self { file: data.join("save.json"), writing: Mutex::default() }
    }

    /// The settings, or an empty object on a first run or after setting a bad file aside.
    pub fn load(&self) -> std::io::Result<Value> {
        let _one_at_a_time = lock(&self.writing);
        let text = match std::fs::read(&self.file) {
            Ok(text) => text,
            Err(e) if e.kind() == ErrorKind::NotFound => return Ok(Value::Object(Map::new())),
            Err(e) => return Err(e),
        };
        if let Ok(all @ Value::Object(_)) = serde_json::from_slice(&text) {
            return Ok(all);
        }
        let aside = self.file.with_file_name(format!("save.json.bad-{}", millis()));
        std::fs::rename(&self.file, &aside)?;
        eprintln!("the settings could not be read; kept them as {}", aside.display());
        Ok(Value::Object(Map::new()))
    }

    pub fn write(&self, all: &str) -> std::io::Result<()> {
        if !matches!(serde_json::from_str(all), Ok(Value::Object(_))) {
            return Err(std::io::Error::new(ErrorKind::InvalidInput, "not settings"));
        }
        let _one_at_a_time = lock(&self.writing);
        write_atomic(&self.file, all.as_bytes())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use serde_json::json;

    #[test]
    fn settings_come_back_as_written_and_a_first_run_has_none() {
        let temp = temp_dir();
        let settings = Settings::new(&temp.path().join("data"));
        assert_eq!(settings.load().unwrap(), json!({}));
        settings.write(r#"{"b":1,"a":{"x":[1.5]}}"#).unwrap();
        assert_eq!(settings.load().unwrap(), json!({"b": 1, "a": {"x": [1.5]}}));
        assert_eq!(temp.names("data"), ["save.json"]);
    }

    #[test]
    fn a_file_that_is_not_settings_is_kept_aside() {
        for bad in ["{\"half\":", "[1]", "null", ""] {
            let temp = temp_dir();
            temp.file("save.json", bad);
            let settings = Settings::new(temp.path());
            assert_eq!(settings.load().unwrap(), json!({}));
            let names = temp.names(".");
            assert!(names.len() == 1 && names[0].starts_with("save.json.bad-"), "{names:?}");
            assert_eq!(std::fs::read_to_string(temp.path().join(&names[0])).unwrap(), bad);
        }
    }

    #[test]
    fn only_settings_are_written() {
        let temp = temp_dir();
        let settings = Settings::new(temp.path());
        settings.write(r#"{"a":1}"#).unwrap();
        assert!(settings.write("[]").is_err() && settings.write("{").is_err());
        assert_eq!(settings.load().unwrap(), json!({"a": 1}));
    }
}
