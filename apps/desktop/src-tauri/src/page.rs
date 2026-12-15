//! The app's own address, `chordinal://localhost/`: the built page, and the SoundFonts at `/soundfonts/<path>`. Nothing
//! else on the disk can be read through it, and nothing but the app's window can read it.

use percent_encoding::percent_decode_str;
use std::path::{Path, PathBuf};
use tauri::AppHandle;
use tauri::Manager;
use tauri::http::{Request, Response, StatusCode, header};

use crate::Desktop;
use crate::files::within;

pub const SCHEME: &str = "chordinal";
/// The same address as the web view knows it on Windows.
const WINDOWS_HOST: &str = "chordinal.localhost";

pub fn url() -> tauri::Url {
    tauri::Url::parse(&format!("{SCHEME}://localhost/")).expect("a fixed address")
}

/// Whether an address is one of the app's own.
pub fn is_own(url: &tauri::Url) -> bool {
    url.scheme() == SCHEME || (cfg!(windows) && url.host_str() == Some(WINDOWS_HOST))
}

/// Where the app's own files are.
pub struct Resources {
    /// The built page (apps/web/dist).
    pub web: PathBuf,
    /// The folder holding README.md and docs/.
    pub docs: PathBuf,
    /// The SoundFont folders, searched in order: the ones that came with the app, then the one for downloads (the last).
    pub soundfonts: Vec<PathBuf>,
    /// The chordinal-vst-host program.
    pub vst_host: PathBuf,
}

impl Resources {
    /// Released, the app has its own; otherwise they are the checkout's.
    pub fn find(app: &AppHandle, data: &Path) -> tauri::Result<Self> {
        if cfg!(feature = "packaged") {
            let own = app.path().resource_dir()?;
            let programs = std::env::current_exe()?;
            return Ok(Self {
                web: own.join("web"),
                soundfonts: vec![own.join("soundfonts"), data.join("soundfonts")],
                vst_host: programs.with_file_name("chordinal-vst-host"),
                docs: own,
            });
        }
        let repo =
            Path::new(env!("CARGO_MANIFEST_DIR")).ancestors().nth(3).expect("the checkout").to_path_buf();
        Ok(Self {
            web: repo.join("apps/web/dist"),
            soundfonts: vec![repo.join("soundfonts")],
            vst_host: repo.join("apps/vst-host/build/release/chordinal-vst-host"),
            docs: repo,
        })
    }

    /// Where a path of the page's address is on the disk.
    fn file(&self, path: &str) -> Option<PathBuf> {
        let path = percent_decode_str(path).decode_utf8().ok()?;
        let path = path.trim_start_matches('/');
        if let Some(sound) = path.strip_prefix("soundfonts/") {
            return self.soundfonts.iter().filter_map(|f| within(f, sound)).find(|f| f.is_file());
        }
        within(&self.web, if path.is_empty() { "index.html" } else { path })
    }

    /// A page of the docs: Markdown inside the docs' folder, and nothing else.
    pub fn doc(&self, rel: &str) -> Option<PathBuf> {
        within(&self.docs, rel).filter(|file| file.extension().is_some_and(|e| e == "md"))
    }
}

fn mime_type(file: &Path) -> &'static str {
    match file.extension().and_then(|e| e.to_str()) {
        Some("html") => "text/html",
        Some("js") => "text/javascript",
        Some("css") => "text/css",
        Some("json" | "map") => "application/json",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("woff2") => "font/woff2",
        _ => "application/octet-stream",
    }
}

pub fn answer(app: &AppHandle, request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    reply(&app.state::<Desktop>().resources, request.uri().path())
}

fn reply(resources: &Resources, path: &str) -> Response<Vec<u8>> {
    let found = resources.file(path).and_then(|file| Some((std::fs::read(&file).ok()?, mime_type(&file))));
    let (status, kind, body) = match found {
        Some((bytes, kind)) => (StatusCode::OK, kind, bytes),
        None => (StatusCode::NOT_FOUND, "text/plain", b"not found".to_vec()),
    };
    Response::builder()
        .status(status)
        .header(header::CONTENT_TYPE, kind)
        .header(header::CONTENT_LENGTH, body.len())
        .header(header::CACHE_CONTROL, "no-cache")
        .body(body)
        .expect("a well-formed answer")
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;

    #[test]
    fn serves_the_page_and_the_soundfonts_and_nothing_else() {
        let temp = temp_dir();
        temp.file("web/index.html", "page");
        temp.file("web/a b.js", "code");
        temp.file("own/GU/a.sf2", "own");
        temp.file("more/GU/a.sf2", "other");
        temp.file("more/MS/b.sf2", "more");
        temp.file("docs/x.md", "");
        temp.file("secret", "x");
        let at = |rel: &str| temp.path().join(rel);
        let resources = Resources {
            web: at("web"),
            docs: at("."),
            soundfonts: vec![at("own"), at("more")],
            vst_host: PathBuf::new(),
        };
        let get = |path: &str| {
            let reply = reply(&resources, path);
            let kind = reply.headers()["content-type"].to_str().unwrap().to_string();
            (reply.status().as_u16(), kind, String::from_utf8(reply.into_body()).unwrap())
        };
        assert_eq!(get("/"), (200, "text/html".into(), "page".into()));
        assert_eq!(get("/a%20b.js"), (200, "text/javascript".into(), "code".into()));
        assert_eq!(get("/soundfonts/GU/a.sf2").2, "own", "the ones that came with the app win");
        assert_eq!(get("/soundfonts/MS/b.sf2"), (200, "application/octet-stream".into(), "more".into()));
        for gone in
            ["/nope", "/../secret", "/%2e%2e/secret", "/soundfonts/../../secret", "/soundfonts/", "/%E0"]
        {
            assert_eq!(get(gone).0, 404, "{gone}");
        }
        assert!(resources.doc("docs/x.md").is_some());
        assert!(resources.doc("secret").is_none() && resources.doc("../x.md").is_none());
    }

    #[test]
    fn only_the_apps_own_address_is_its_own() {
        assert!(is_own(&url()));
        for other in ["https://example.com/", "file:///etc/hosts", "http://localhost/", "tauri://localhost/"]
        {
            assert!(!is_own(&tauri::Url::parse(other).unwrap()), "{other}");
        }
    }
}
