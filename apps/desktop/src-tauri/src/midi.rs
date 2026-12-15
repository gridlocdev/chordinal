//! MIDI keyboards, which the system's web view has no way to reach: every input there is, including ones plugged in
//! later, played into the page. A headless run never looks for any.

use midir::{Ignore, MidiInput, MidiInputConnection};
use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::lock;

/// How often newly plugged in and removed keyboards are looked for.
const LOOK_EVERY: Duration = Duration::from_secs(2);
const CLIENT: &str = "Chordinal";

/// A message the page plays: a key down or up, or a controller (the sustain pedal) moved. Anything else is left out.
pub fn playable(message: &[u8]) -> Option<[u8; 3]> {
    let &[status, a, b, ..] = message else { return None };
    matches!(status & 0xf0, 0x80 | 0x90 | 0xb0).then_some([status, a, b])
}

/// The names of the inputs that are connected, in the order they were found.
#[derive(Default)]
pub struct Inputs(Mutex<Vec<String>>);

impl Inputs {
    pub fn names(&self) -> Vec<String> {
        lock(&self.0).clone()
    }

    pub fn set(&self, names: Vec<String>) {
        *lock(&self.0) = names;
    }
}

/// Connects to every input and goes on looking for new ones. Called on the main thread: the system tells this process
/// about keyboards plugged in later on the thread that first asked for MIDI, which has to be one that waits for events.
pub fn listen(
    inputs: Arc<Inputs>,
    wanted: impl Fn(&str) -> bool + Send + 'static,
    changed: impl Fn() + Send + 'static,
    message: impl Fn([u8; 3]) + Send + Clone + 'static,
) {
    let looking = match MidiInput::new(CLIENT) {
        Ok(client) => client,
        Err(e) => return eprintln!("MIDI keyboards can't be used: {e}"),
    };
    std::thread::spawn(move || {
        let mut connected: HashMap<String, MidiInputConnection<()>> = HashMap::new();
        loop {
            let mut there = Vec::new();
            for port in looking.ports() {
                let name = looking.port_name(&port).unwrap_or_else(|_| "MIDI keyboard".into());
                if wanted(&name) {
                    there.push((port, name));
                }
            }
            connected.retain(|id, _| there.iter().any(|(port, _)| port.id() == *id));
            there.retain(|(port, name)| {
                connected.contains_key(&port.id())
                    || match connect(port, message.clone()) {
                        Ok(connection) => connected.insert(port.id(), connection).is_none(),
                        Err(e) => {
                            eprintln!("The MIDI keyboard {name} can't be used: {e}");
                            false
                        }
                    }
            });
            let names: Vec<String> = there.into_iter().map(|(_, name)| name).collect();
            if names != inputs.names() {
                inputs.set(names);
                changed();
            }
            std::thread::sleep(LOOK_EVERY);
        }
    });
}

fn connect(
    port: &midir::MidiInputPort,
    message: impl Fn([u8; 3]) + Send + 'static,
) -> Result<MidiInputConnection<()>, String> {
    let mut client = MidiInput::new(CLIENT).map_err(|e| e.to_string())?;
    client.ignore(Ignore::All);
    let play = move |_time: u64, bytes: &[u8], _: &mut ()| {
        if let Some(bytes) = playable(bytes) {
            message(bytes);
        }
    };
    client.connect(port, CLIENT, play, ()).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::playable;

    #[test]
    fn keys_and_controllers_are_played_and_the_rest_is_left_out() {
        assert_eq!(playable(&[0x93, 60, 100]), Some([0x93, 60, 100]));
        assert_eq!(playable(&[0x80, 60, 0]), Some([0x80, 60, 0]));
        assert_eq!(playable(&[0xb0, 64, 127]), Some([0xb0, 64, 127]));
        for other in [&[0xfe][..], &[0xf8], &[0xe0, 0, 64], &[0xc0, 5], &[0xf0, 1, 2, 0xf7], &[]] {
            assert_eq!(playable(other), None, "{other:?}");
        }
    }
}
