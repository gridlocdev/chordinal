//! VST3 plugins (PRD §19): finds the plugins installed on this Mac and runs each one the page opens in its own
//! chordinal-vst-host process (apps/vst-host), so a plugin that crashes takes only that process with it. The page builds
//! and reads the frames itself (packages/playback/src/plugin.ts); this side only checks which requests it may send, keeps
//! each helper's replies in order and passes on the notices it sends between them.

use serde_json::Value;
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use crate::lock;

// The requests the page may send (wire.h's In); `QUIT` is ours.
const PAGE_REQUESTS: std::ops::RangeInclusive<u32> = 1..=7;
const QUIT: u32 = 8;
const READY: u32 = 100;
pub const ERROR: u32 = 199;
const NOTICES: std::ops::RangeInclusive<u32> = 110..=113;

const GONE: &str = "the plugin stopped";
/// How long a plugin may take to say what it is while the plugins are looked for.
const SCAN_LIMIT: Duration = Duration::from_secs(30);
/// How long a helper may take to quit.
const QUIT_LIMIT: Duration = Duration::from_secs(2);

/// A frame from a helper: its type and body.
#[derive(Debug, PartialEq)]
pub struct Frame {
    pub kind: u32,
    pub body: Vec<u8>,
}

impl Frame {
    fn error(why: &str) -> Self {
        Self { kind: ERROR, body: why.into() }
    }
}

fn read_frame(from: &mut impl Read) -> Option<Frame> {
    let mut head = [0; 8];
    from.read_exact(&mut head).ok()?;
    let [a, b, c, d, e, f, g, h] = head;
    let (kind, size) = (u32::from_le_bytes([a, b, c, d]), u32::from_le_bytes([e, f, g, h]));
    // Read as it comes: a length that isn't true must not reserve it all.
    let mut body = Vec::new();
    let read = from.take(size.into()).read_to_end(&mut body).ok()?;
    (read == size as usize).then_some(Frame { kind, body })
}

/// What a helper's replies wait on, in the order of the requests.
#[derive(Default)]
struct Waiting {
    replies: VecDeque<Sender<Frame>>,
    failed: Option<String>,
}

impl Waiting {
    fn fail(&mut self, why: &str) {
        let why = self.failed.get_or_insert_with(|| why.into()).clone();
        for reply in self.replies.drain(..) {
            let _ = reply.send(Frame::error(&why));
        }
    }
}

struct Helper {
    process: Mutex<Child>,
    /// None once it has been asked to quit. Its lock also keeps the requests in the order of their replies.
    input: Mutex<Option<ChildStdin>>,
    waiting: Mutex<Waiting>,
}

impl Helper {
    /// Sends a request; its reply comes on the receiver.
    fn send(&self, kind: u32, body: &[u8]) -> Result<Receiver<Frame>, String> {
        let (reply, replied) = channel();
        let mut input = lock(&self.input);
        {
            let mut waiting = lock(&self.waiting);
            if let Some(why) = &waiting.failed {
                return Err(why.clone());
            }
            waiting.replies.push_back(reply);
        }
        let size = u32::try_from(body.len()).map_err(|_| "too much for a plugin")?;
        let mut frame = Vec::with_capacity(8 + body.len());
        frame.extend(kind.to_le_bytes());
        frame.extend(size.to_le_bytes());
        frame.extend(body);
        let sent = input.as_mut().map(|pipe| pipe.write_all(&frame).and_then(|()| pipe.flush()));
        if !matches!(sent, Some(Ok(()))) {
            lock(&self.waiting).fail(GONE);
        }
        Ok(replied)
    }

    /// Asks it to quit, and stops it if it hasn't in two seconds.
    fn quit(self: &Arc<Self>) -> std::thread::JoinHandle<()> {
        lock(&self.waiting).fail("the plugin was closed");
        let helper = Arc::clone(self);
        std::thread::spawn(move || {
            let asked = Instant::now();
            // A helper stuck in its plugin doesn't read what it is sent, so this waits apart from the limit.
            let pipe = Arc::clone(&helper);
            std::thread::spawn(move || {
                if let Some(mut input) = lock(&pipe.input).take() {
                    let _ = input.write_all(&[QUIT.to_le_bytes(), 0_u32.to_le_bytes()].concat());
                }
            });
            while asked.elapsed() < QUIT_LIMIT {
                if !matches!(lock(&helper.process).try_wait(), Ok(None)) {
                    return;
                }
                std::thread::sleep(Duration::from_millis(20));
            }
            let mut process = lock(&helper.process);
            let _ = process.kill();
            let _ = process.wait();
        })
    }
}

type Notice = dyn Fn(&str, u32, &[u8]) + Send + Sync;

pub struct Plugins {
    program: PathBuf,
    folders: Vec<PathBuf>,
    helpers: Arc<Mutex<HashMap<String, Arc<Helper>>>>,
    /// Told of a helper's notices (a setting moved in the plugin's window, its state changed, its window closed, a note key
    /// typed in it) and of one that stopped.
    notice: Arc<Notice>,
}

impl Plugins {
    /// `program` is the chordinal-vst-host binary.
    pub fn new(
        program: PathBuf,
        folders: Vec<PathBuf>,
        notice: impl Fn(&str, u32, &[u8]) + Send + Sync + 'static,
    ) -> Self {
        Self { program, folders, helpers: Arc::default(), notice: Arc::new(notice) }
    }

    /// Every plugin in the plugin folders. Each bundle is listed by its own helper, so one that crashes is only skipped.
    pub fn scan(&self) -> Vec<Value> {
        let entries = self.folders.iter().filter_map(|f| std::fs::read_dir(f).ok()).flatten().flatten();
        let mut bundles: Vec<PathBuf> =
            entries.map(|e| e.path()).filter(|p| p.extension().is_some_and(|e| e == "vst3")).collect();
        bundles.sort();
        std::thread::scope(|all| {
            let lists: Vec<_> = bundles.iter().map(|bundle| all.spawn(|| self.list(bundle))).collect();
            lists.into_iter().filter_map(|list| list.join().ok()).flatten().collect()
        })
    }

    fn list(&self, bundle: &Path) -> Vec<Value> {
        let Some(out) = run_for(Command::new(&self.program).arg("scan").arg(bundle), SCAN_LIMIT) else {
            return Vec::new();
        };
        let mut found: Vec<Value> = serde_json::from_slice(&out).unwrap_or_default();
        for plugin in found.iter_mut().filter_map(Value::as_object_mut) {
            plugin.insert("bundle".into(), bundle.to_string_lossy().into());
        }
        found.retain(Value::is_object);
        found
    }

    /// Starts a helper for one plugin under `id`, replacing any already there; returns what it says of itself.
    pub fn open(&self, id: &str, bundle: &str, class: &str, rate: f64, block: f64) -> Result<String, String> {
        self.close(id);
        let file = Path::new(bundle);
        let known = file.parent().is_some_and(|folder| self.folders.iter().any(|f| f == folder));
        if file.extension().is_none_or(|e| e != "vst3") || !known {
            return Err("not a plugin in the plugin folders".into());
        }
        let mut process = Command::new(&self.program)
            .args(["serve", bundle, class, &format!("{rate:.0}"), &format!("{block:.0}")])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("{}: {e}", self.program.display()))?;
        let mut output = process.stdout.take().ok_or(GONE)?;
        let (first, started) = channel();
        let helper = Arc::new(Helper {
            input: Mutex::new(process.stdin.take()),
            process: Mutex::new(process),
            waiting: Mutex::default(),
        });
        if let Some(other) = lock(&self.helpers).insert(id.into(), Arc::clone(&helper)) {
            other.quit();
        }
        let (helpers, notice, id) = (Arc::clone(&self.helpers), Arc::clone(&self.notice), id.to_string());
        let reading = Arc::clone(&helper);
        std::thread::spawn(move || {
            let mut first = Some(first);
            while let Some(frame) = read_frame(&mut output) {
                // A plugin can say a setting moved while it starts, before `READY`.
                if NOTICES.contains(&frame.kind) {
                    notice(&id, frame.kind, &frame.body);
                } else if let Some(first) = first.take() {
                    let _ = first.send(frame);
                } else if let Some(reply) = lock(&reading.waiting).replies.pop_front() {
                    let _ = reply.send(frame);
                }
            }
            lock(&reading.waiting).fail(GONE);
            let was_open = {
                let mut helpers = lock(&helpers);
                let ours = helpers.get(&id).is_some_and(|h| Arc::ptr_eq(h, &reading));
                ours.then(|| helpers.remove(&id)).is_some()
            };
            if was_open {
                notice(&id, ERROR, &[]);
                // Its output has ended; whatever is left of it goes too.
                reading.quit();
            }
        });
        let ready = started.recv().map_err(|_| GONE)?;
        let text = String::from_utf8_lossy(&ready.body).into_owned();
        match ready.kind {
            READY => Ok(text),
            _ if text.is_empty() => Err("the plugin did not start".into()),
            _ => Err(text),
        }
    }

    /// Sends a request to `id`'s helper; the reply comes on the receiver.
    pub fn call(&self, id: &str, kind: u32, body: &[u8]) -> Result<Receiver<Frame>, String> {
        let helper = lock(&self.helpers).get(id).cloned().ok_or("no such plugin")?;
        if !PAGE_REQUESTS.contains(&kind) {
            return Err("not a request".into());
        }
        helper.send(kind, body)
    }

    pub fn close(&self, id: &str) {
        if let Some(helper) = lock(&self.helpers).remove(id) {
            helper.quit();
        }
    }

    /// Stops every helper: the page is new, or the app is quitting, which waits for what this returns.
    pub fn close_all(&self) -> Vec<std::thread::JoinHandle<()>> {
        let all: Vec<_> = lock(&self.helpers).drain().collect();
        all.iter().map(|(_, helper)| helper.quit()).collect()
    }
}

/// A program's output, or None when it fails or takes longer than `limit`.
fn run_for(command: &mut Command, limit: Duration) -> Option<Vec<u8>> {
    let mut process =
        command.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::null()).spawn().ok()?;
    let mut output = process.stdout.take()?;
    let reading = std::thread::spawn(move || {
        let mut out = Vec::new();
        output.read_to_end(&mut out).map(|_| out)
    });
    let started = Instant::now();
    let status = loop {
        match process.try_wait() {
            Ok(Some(status)) => break status,
            Ok(None) if started.elapsed() < limit => std::thread::sleep(Duration::from_millis(10)),
            _ => {
                let _ = process.kill();
                let _ = process.wait();
                return None;
            }
        }
    };
    let out = reading.join().ok()?.ok()?;
    status.success().then_some(out)
}

#[cfg(all(test, unix))]
mod tests {
    use super::*;
    use crate::testing::{TempDir, temp_dir};
    use std::os::unix::fs::PermissionsExt;

    /// Stands in for chordinal-vst-host: says it is ready, then answers each request with its own body, and a
    /// request of type 7 with a notice first. Type 6 makes it crash, type 5 makes it hang.
    const FAKE: &str = r#"#!/usr/bin/env python3
import json, os, struct, sys, time
mode, bundle = sys.argv[1], sys.argv[2]
name = os.path.basename(bundle)
if mode == "scan":
    if "Broken" in name: os._exit(3)
    print(json.dumps([{"id": "1", "name": name, "instrument": True}])); sys.exit()
out, inp = sys.stdout.buffer, sys.stdin.buffer
def send(kind, body=b""): out.write(struct.pack("<II", kind, len(body)) + body); out.flush()
if "Broken" in name: send(199, b"it is broken"); sys.exit()
send(110, b"early"); send(100, " ".join(sys.argv[3:]).encode())
while True:
    head = inp.read(8)
    if len(head) < 8: break
    kind, size = struct.unpack("<II", head); body = inp.read(size)
    if kind == 8: break
    if kind == 6: os._exit(1)
    if kind == 5: time.sleep(60)
    if kind == 7: send(113, b"down KeyA")
    send(101, body)
"#;

    type Notices = Arc<Mutex<Vec<(String, u32, Vec<u8>)>>>;

    fn plugins(temp: &TempDir) -> (Plugins, Notices) {
        let program = temp.file("helper", FAKE);
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        for name in ["Synth.vst3", "Broken.vst3", "notes.txt"] {
            temp.file(&format!("plugins/{name}"), "");
        }
        let told = Notices::default();
        let tell = Arc::clone(&told);
        let notice =
            move |id: &str, kind: u32, body: &[u8]| lock(&tell).push((id.into(), kind, body.to_vec()));
        let folders = vec![temp.path().join("none"), temp.path().join("plugins")];
        (Plugins::new(program, folders, notice), told)
    }

    fn bundle(temp: &TempDir, name: &str) -> String {
        temp.path().join("plugins").join(name).to_string_lossy().into_owned()
    }

    fn reply(plugins: &Plugins, kind: u32, body: &[u8]) -> Frame {
        plugins.call("t", kind, body).unwrap().recv().unwrap()
    }

    #[test]
    fn looks_for_plugins_and_skips_one_that_crashes() {
        let temp = temp_dir();
        let (plugins, _) = plugins(&temp);
        let found = plugins.scan();
        assert_eq!(found.len(), 1);
        assert_eq!(found[0]["name"], "Synth.vst3");
        assert_eq!(found[0]["bundle"], bundle(&temp, "Synth.vst3").as_str());
    }

    #[test]
    fn opens_one_answers_in_order_and_passes_notices_on() {
        let temp = temp_dir();
        let (plugins, told) = plugins(&temp);
        let said = plugins.open("t", &bundle(&temp, "Synth.vst3"), "c", 47999.6, 4800.0).unwrap();
        assert_eq!(said, "c 48000 4800");
        let sent: Vec<_> = (0..20_u8).map(|n| plugins.call("t", 1, &[n; 9000]).unwrap()).collect();
        for (n, reply) in sent.iter().enumerate() {
            assert_eq!(reply.recv().unwrap().body, [n as u8; 9000]);
        }
        assert_eq!(reply(&plugins, 7, b"x"), Frame { kind: 101, body: b"x".into() });
        let notices = [("t".into(), 110, b"early".to_vec()), ("t".into(), 113, b"down KeyA".to_vec())];
        assert_eq!(*lock(&told), notices);
        assert_eq!(plugins.call("t", 8, b"").unwrap_err(), "not a request");
        assert_eq!(plugins.call("u", 1, b"").unwrap_err(), "no such plugin");
        plugins.close("t");
        assert_eq!(plugins.call("t", 1, b"").unwrap_err(), "no such plugin");
    }

    #[test]
    fn opens_only_plugins_in_the_plugin_folders() {
        let temp = temp_dir();
        let (plugins, _) = plugins(&temp);
        temp.file("other/Synth.vst3", "");
        let other = temp.path().join("other/Synth.vst3").to_string_lossy().into_owned();
        for bundle in
            [other, bundle(&temp, "notes.txt"), bundle(&temp, "deep/Synth.vst3"), "Synth.vst3".into()]
        {
            let refused = plugins.open("t", &bundle, "c", 1.0, 1.0).unwrap_err();
            assert_eq!(refused, "not a plugin in the plugin folders", "{bundle}");
        }
        let broken = plugins.open("t", &bundle(&temp, "Broken.vst3"), "c", 1.0, 1.0);
        assert_eq!(broken.unwrap_err(), "it is broken");
    }

    #[test]
    fn one_that_crashes_fails_its_requests_and_can_be_opened_again() {
        let temp = temp_dir();
        let (plugins, told) = plugins(&temp);
        let synth = bundle(&temp, "Synth.vst3");
        plugins.open("t", &synth, "c", 1.0, 1.0).unwrap();
        let (crash, after) = (plugins.call("t", 6, b"").unwrap(), plugins.call("t", 1, b"x"));
        assert_eq!(crash.recv().unwrap(), Frame::error(GONE));
        if let Ok(after) = after {
            assert_eq!(after.recv().unwrap(), Frame::error(GONE));
        }
        for _ in 0..200 {
            if lock(&told).last().is_some_and(|n| n.1 == ERROR) {
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
        assert_eq!(lock(&told).last(), Some(&("t".into(), ERROR, Vec::new())));
        plugins.open("t", &synth, "c", 1.0, 1.0).unwrap();
        assert_eq!(reply(&plugins, 1, b"y").body, b"y");
    }

    #[test]
    fn one_that_hangs_is_stopped() {
        let temp = temp_dir();
        let (plugins, _) = plugins(&temp);
        plugins.open("t", &bundle(&temp, "Synth.vst3"), "c", 1.0, 1.0).unwrap();
        let hung = plugins.call("t", 5, b"").unwrap();
        let helper = lock(&plugins.helpers)["t"].clone();
        for quitting in plugins.close_all() {
            quitting.join().unwrap();
        }
        assert_eq!(hung.recv().unwrap(), Frame::error("the plugin was closed"));
        assert!(lock(&helper.process).try_wait().unwrap().is_some(), "the helper is gone");
    }
}
