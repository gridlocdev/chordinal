//! The SoundFont libraries: which are installed, and downloading one, with its license. GeneralUser GS and
//! MuseScore_General come as they're published, FluidR3_GM (the original, MIT) out of Ubuntu's package, read as it streams
//! in.

use std::fs::{self, File};
use std::io::{self, Read};
use std::path::{Path, PathBuf};

/// Where a library's files come from.
enum Source {
    /// Published as files: the address and name of each.
    Files(&'static [(&'static str, &'static str)]),
    /// Inside a .deb: its address, and the files to take out of it (path in the package, file name).
    Deb(&'static str, &'static [(&'static str, &'static str)]),
}

struct Library {
    id: &'static str,
    folder: &'static str,
    /// The file the page plays.
    sound: &'static str,
    source: Source,
}

const LIBRARIES: [Library; 3] = [
    Library {
        id: "generaluser",
        folder: "GeneralUser-GS",
        sound: "GeneralUser-GS.sf2",
        source: Source::Files(&[
            (
                "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/GeneralUser-GS.sf2",
                "GeneralUser-GS.sf2",
            ),
            (
                "https://raw.githubusercontent.com/mrbumpy409/GeneralUser-GS/main/documentation/LICENSE.txt",
                "LICENSE.txt",
            ),
        ]),
    },
    Library {
        id: "fluidr3",
        folder: "FluidR3_GM",
        sound: "FluidR3_GM.sf2",
        source: Source::Deb(
            "http://archive.ubuntu.com/ubuntu/pool/universe/f/fluid-soundfont/fluid-soundfont-gm_3.1-5.3_all.deb",
            &[
                ("./usr/share/sounds/sf2/FluidR3_GM.sf2", "FluidR3_GM.sf2"),
                ("./usr/share/doc/fluid-soundfont-gm/copyright", "COPYING"),
            ],
        ),
    },
    Library {
        id: "musescore",
        folder: "MuseScore_General",
        sound: "MuseScore_General.sf2",
        source: Source::Files(&[
            (
                "https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General.sf2",
                "MuseScore_General.sf2",
            ),
            (
                "https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/MuseScore_General_License.md",
                "MuseScore_General_License.md",
            ),
            ("https://ftp.osuosl.org/pub/musescore/soundfont/MuseScore_General/VERSION", "VERSION"),
        ]),
    },
];

/// The ids of the libraries whose sounds are in one of `folders`.
pub fn installed(folders: &[PathBuf]) -> Vec<&'static str> {
    let there = |l: &&Library| folders.iter().any(|f| f.join(l.folder).join(l.sound).is_file());
    LIBRARIES.iter().filter(there).map(|l| l.id).collect()
}

/// An answer to a download: its bytes as they come, and how many there are when the server says.
pub struct Answer {
    pub body: Box<dyn Read + Send>,
    pub size: Option<u64>,
}

/// Asks the web for `url`.
pub fn fetch(url: &str) -> Result<Answer, String> {
    let answer = ureq::get(url).call().map_err(|e| format!("{url}: {e}"))?;
    let body = answer.into_body();
    Ok(Answer { size: body.content_length(), body: Box::new(body.into_reader()) })
}

/// Counts a download's bytes, and tells of the biggest file's.
struct Counted<'a> {
    from: Box<dyn Read + Send>,
    loaded: u64,
    total: u64,
    tell: &'a mut dyn FnMut(u64, u64),
}

impl Read for Counted<'_> {
    fn read(&mut self, into: &mut [u8]) -> io::Result<usize> {
        let n = self.from.read(into)?;
        self.loaded += n as u64;
        if self.total > 1_000_000 && n > 0 {
            (self.tell)(self.loaded, self.total);
        }
        Ok(n)
    }
}

/// Downloads library `id` into its folder in `root`. Files go to a temporary folder first, so a download cut short
/// leaves nothing behind that looks installed.
pub fn download(
    id: &str,
    root: &Path,
    fetch: impl Fn(&str) -> Result<Answer, String>,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<(), String> {
    let library = LIBRARIES.iter().find(|l| l.id == id).ok_or_else(|| format!("no library {id}"))?;
    let folder = root.join(library.folder);
    let temp = root.join(format!("{}.download", library.folder));
    let done = fill(library, &temp, &fetch, progress)
        .and_then(|()| remove(&folder).and_then(|()| fs::rename(&temp, &folder)).map_err(|e| e.to_string()));
    if done.is_err() {
        let _ = remove(&temp);
    }
    done
}

fn remove(folder: &Path) -> io::Result<()> {
    match fs::remove_dir_all(folder) {
        Err(e) if e.kind() != io::ErrorKind::NotFound => Err(e),
        _ => Ok(()),
    }
}

fn fill(
    library: &Library,
    temp: &Path,
    fetch: &impl Fn(&str) -> Result<Answer, String>,
    progress: &mut dyn FnMut(u64, u64),
) -> Result<(), String> {
    remove(temp).and_then(|()| fs::create_dir_all(temp)).map_err(|e| e.to_string())?;
    let mut open = |url: &str, take: &mut dyn FnMut(&mut dyn Read) -> io::Result<()>| {
        let answer = fetch(url)?;
        let total = answer.size.unwrap_or(0);
        let mut body = Counted { from: answer.body, loaded: 0, total, tell: progress };
        take(&mut body).map_err(|e| format!("{url}: {e}"))?;
        if body.loaded < total && matches!(library.source, Source::Files(_)) {
            return Err(format!("{url}: the download ended early"));
        }
        Ok(())
    };
    match library.source {
        Source::Files(files) => {
            for (url, name) in files {
                open(url, &mut |body| io::copy(body, &mut File::create(temp.join(name))?).map(|_| ()))?;
            }
            Ok(())
        }
        Source::Deb(url, take) => open(url, &mut |body| from_deb(body, take, temp)),
    }
}

fn wrong(message: impl Into<String>) -> io::Error {
    io::Error::other(message.into())
}

/// A field of a header, as text: up to its first zero byte, without spaces around it.
fn field(header: &[u8]) -> String {
    let end = header.iter().position(|b| *b == 0).unwrap_or(header.len());
    String::from_utf8_lossy(&header[..end]).trim().to_string()
}

/// Fills `into` as far as the stream goes; the number of bytes read.
fn read_up_to(from: &mut dyn Read, into: &mut [u8]) -> io::Result<usize> {
    let mut filled = 0;
    while filled < into.len() {
        match from.read(&mut into[filled..])? {
            0 => break,
            n => filled += n,
        }
    }
    Ok(filled)
}

/// Copies exactly `size` bytes, or fails.
fn copy(from: &mut dyn Read, size: u64, to: &mut dyn io::Write) -> io::Result<()> {
    if io::copy(&mut from.take(size), to)? < size {
        return Err(wrong("the download ended early"));
    }
    Ok(())
}

/// The files `take` names, out of a .deb's data.tar.zst, into `folder`.
fn from_deb(body: &mut dyn Read, take: &[(&str, &str)], folder: &Path) -> io::Result<()> {
    let mut magic = [0; 8];
    if read_up_to(body, &mut magic)? < 8 || &magic != b"!<arch>\n" {
        return Err(wrong("not a .deb"));
    }
    loop {
        let mut header = [0; 60];
        if read_up_to(body, &mut header)? < 60 {
            return Err(wrong("no data.tar.zst in the package"));
        }
        let name = field(&header[..16]);
        let size: u64 = field(&header[48..58]).parse().map_err(|_| wrong("not a .deb"))?;
        if name.trim_end_matches('/') == "data.tar.zst" {
            let mut packed = body.take(size);
            let mut tar =
                ruzstd::decoding::StreamingDecoder::new(&mut packed).map_err(|e| wrong(e.to_string()))?;
            return untar(&mut tar, take, folder);
        }
        copy(body, size + (size & 1), &mut io::sink())?;
    }
}

fn untar(tar: &mut dyn Read, take: &[(&str, &str)], folder: &Path) -> io::Result<()> {
    let mut want = take.to_vec();
    while !want.is_empty() {
        let mut header = [0; 512];
        if read_up_to(tar, &mut header)? < 512 || header[0] == 0 {
            let missing: Vec<_> = want.iter().map(|(path, _)| *path).collect();
            return Err(wrong(format!("not in the package: {}", missing.join(", "))));
        }
        let name = field(&header[..100]);
        let size = u64::from_str_radix(&field(&header[124..136]), 8).unwrap_or(0);
        let padding = size.next_multiple_of(512) - size;
        if let Some(at) = want.iter().position(|(path, _)| *path == name) {
            let (_, file) = want.remove(at);
            copy(tar, size, &mut File::create(folder.join(file))?)?;
        } else {
            copy(tar, size, &mut io::sink())?;
        }
        copy(tar, padding, &mut io::sink())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::temp_dir;
    use std::cell::RefCell;

    fn answer(bytes: Vec<u8>) -> Answer {
        Answer { size: Some(bytes.len() as u64), body: Box::new(io::Cursor::new(bytes)) }
    }

    /// The page's catalog of libraries names the same files.
    #[test]
    fn the_libraries_are_the_ones_in_the_pages_catalog() {
        let catalog =
            concat!(env!("CARGO_MANIFEST_DIR"), "/../../../packages/audio/src/soundfont-catalog-data.ts");
        let catalog = fs::read_to_string(catalog).unwrap();
        let urls: Vec<_> =
            catalog.split("url: \"").skip(1).map(|rest| rest.split('"').next().unwrap()).collect();
        let ours: Vec<_> = LIBRARIES.iter().map(|l| format!("soundfonts/{}/{}", l.folder, l.sound)).collect();
        assert_eq!(urls, ours);
        for library in &LIBRARIES {
            assert!(catalog.contains(&format!("{{ id: \"{}\"", library.id)), "{}", library.id);
        }
    }

    #[test]
    fn a_library_published_as_files_lands_whole_with_its_license() {
        let temp = temp_dir();
        assert_eq!(installed(&[temp.path().into()]), [""; 0]);
        temp.file("GeneralUser-GS/old", "");
        temp.file("GeneralUser-GS.download/half", "");
        let told = RefCell::new(Vec::new());
        let get = |url: &str| Ok(answer(vec![7; if url.ends_with(".sf2") { 1_500_000 } else { 10 }]));
        download("generaluser", temp.path(), get, &mut |n, of| told.borrow_mut().push((n, of))).unwrap();
        assert_eq!(temp.names("."), ["GeneralUser-GS"]);
        assert_eq!(temp.names("GeneralUser-GS"), ["GeneralUser-GS.sf2", "LICENSE.txt"]);
        assert_eq!(installed(&[temp.path().join("none"), temp.path().into()]), ["generaluser"]);
        let told = told.into_inner();
        assert_eq!(told.last(), Some(&(1_500_000, 1_500_000)), "the big file's bytes, and not the license's");
    }

    #[test]
    fn a_download_cut_short_leaves_what_was_there() {
        let temp = temp_dir();
        temp.file("GeneralUser-GS/GeneralUser-GS.sf2", "old");
        let short = |_: &str| Ok(Answer { size: Some(100), body: Box::new(io::Cursor::new(vec![0; 40])) });
        let refused = |url: &str| Err(format!("{url}: 503"));
        assert!(
            download("generaluser", temp.path(), short, &mut |_, _| ()).unwrap_err().contains("ended early")
        );
        assert!(download("generaluser", temp.path(), refused, &mut |_, _| ()).unwrap_err().ends_with("503"));
        assert_eq!(temp.names("."), ["GeneralUser-GS"]);
        assert_eq!(fs::read(temp.path().join("GeneralUser-GS/GeneralUser-GS.sf2")).unwrap(), b"old");
        assert_eq!(download("nope", temp.path(), refused, &mut |_, _| ()).unwrap_err(), "no library nope");
    }

    /// A tar file holding `files`.
    fn tar(files: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = Vec::new();
        for (name, bytes) in files {
            let mut header = [0; 512];
            header[..name.len()].copy_from_slice(name.as_bytes());
            header[124..135].copy_from_slice(format!("{:011o}", bytes.len()).as_bytes());
            out.extend(header);
            out.extend(*bytes);
            out.resize(out.len().next_multiple_of(512), 0);
        }
        out.resize(out.len() + 1024, 0);
        out
    }

    fn deb(members: &[(&str, &[u8])]) -> Vec<u8> {
        let mut out = b"!<arch>\n".to_vec();
        for (name, bytes) in members {
            out.extend(format!("{name:<16}{:<32}{:<10}`\n", "", bytes.len()).as_bytes());
            out.extend(*bytes);
            out.resize(out.len().next_multiple_of(2), 0);
        }
        out
    }

    #[test]
    fn a_library_in_a_package_is_taken_out_of_it() {
        let temp = temp_dir();
        let sound = [1, 2, 3].repeat(700);
        let packed = |files: &[(&str, &[u8])]| {
            ruzstd::encoding::compress_to_vec(
                tar(files).as_slice(),
                ruzstd::encoding::CompressionLevel::Fastest,
            )
        };
        let whole = packed(&[
            ("./usr/share/doc/fluid-soundfont-gm/changelog", b"no"),
            ("./usr/share/doc/fluid-soundfont-gm/copyright", b"MIT"),
            ("./usr/share/sounds/sf2/FluidR3_GM.sf2", &sound),
        ]);
        let package =
            deb(&[("debian-binary", b"2.0"), ("control.tar.zst", b"odd"), ("data.tar.zst", &whole)]);
        download("fluidr3", temp.path(), |_| Ok(answer(package.clone())), &mut |_, _| ()).unwrap();
        assert_eq!(temp.names("FluidR3_GM"), ["COPYING", "FluidR3_GM.sf2"]);
        assert_eq!(fs::read(temp.path().join("FluidR3_GM/FluidR3_GM.sf2")).unwrap(), sound);
        assert_eq!(fs::read(temp.path().join("FluidR3_GM/COPYING")).unwrap(), b"MIT");

        let fails = |package: Vec<u8>| {
            download("fluidr3", temp.path(), |_| Ok(answer(package.clone())), &mut |_, _| ()).unwrap_err()
        };
        assert!(fails(b"<html>".to_vec()).ends_with("not a .deb"));
        assert!(fails(deb(&[("control.tar.zst", b"x")])).ends_with("no data.tar.zst in the package"));
        let without = packed(&[("./other", b"x")]);
        assert!(fails(deb(&[("data.tar.zst", &without)])).contains("not in the package: ./usr/share/sounds"));
        assert_eq!(temp.names("."), ["FluidR3_GM"], "what was there stays");
    }
}
