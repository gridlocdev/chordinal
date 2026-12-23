# Changelog

## 2.0.0

### Before you update

- **The Mac app now needs macOS 15.4 or later.** Before, it ran on macOS 13 and up. If your Mac is on an older macOS, stay on [1.1.0](https://github.com/gridlocdev/chordinal/releases/tag/v1.1.0).
- **On Windows, uninstall the old version before you install this one.** The new installer doesn't replace it, so you would end up with two copies of Chordinal. Uninstalling the old one keeps your settings and files.
- **macOS may ask for the microphone again** the first time you record. If you said no and want to change it, turn Chordinal on under **System Settings → Privacy & Security → Microphone**.
- **Projects with an audio track don't open in 1.1.0.** Once you add one of the new audio tracks to a project, everyone who opens it needs 2.0.0. Your existing projects open in 2.0.0 as before.

### What's new

- **Audio tracks.** Play a vocal, a guitar part or a loop as it is, beside your MIDI tracks. Drop a WAV, AIFF or MP3 below the tracks, or pick **Track ▸ New Audio Track** and drop files on its lane. Each clip shows its waveform, and you can move, copy, trim, fade, split and mute it, or set its gain from its right-click menu in the desktop app. Audio tracks have the same mixer strip, effects and automation as any other track.
- **Record onto an audio track.** Select one and press **●** (or `R`): the project plays from the playhead, and what the microphone hears becomes a clip, lined up with what you heard. Turn on the track's **I** (Monitor) button to hear yourself through its effects, with headphones on.
- **Synths.** Any track can play a synth with two oscillators, noise, a filter, envelopes and an LFO. Ten presets (basses, leads, pads, plucks and keys) are in the **Instruments** tab: click one to hear it, and double-click it or drag it onto a track to use it. Shape and name the sound in the side panel's new **Tweak** tab (`⌘4`, or `Ctrl+4` on Windows and Linux).
- **Samplers.** Drop a WAV, AIFF or MP3 on a track's header to play it across the keys. Chordinal guesses its root key from its pitch, and the **Tweak** tab sets the key, where the sample starts, whether it plays once or loops while you hold a key, and its envelope.
- **Your own samples on drum rows.** Drop an audio file on a row of a drum track's step grid, and that row plays it in place of the kit's sound.
- **VST3 instrument plugins, on a Mac.** The desktop app plays the VST3 instruments you've installed. Double-click one under **Plugins** in the **Instruments** tab to put it on the selected track, then click its name on the track's header to open its window. What you change there is saved with the project, the letter keys still play the track while the window is in front, and a plugin that crashes doesn't take Chordinal with it.
- **VST3 effect plugins, on a Mac.** Pick one from the **Plugins** group of **+ Effect**, on a track or on the master. With one in the mix, everything plays about 50 ms later so the tracks stay together. Audio exports trim that delay off.
- **Track effects.** Each mixer strip lists its track's audio effects, with **+ Effect** to add **EQ**, **Compressor**, **Filter**, **Distortion**, **Chorus**, **Delay**, **Reverb**, **Phaser**, **Flanger**, **Tremolo**, **Bitcrusher**, **Limiter**, **Stereo Width** or **Gain**. Click an effect's name for its settings, and drag it to change the order. Delay and Tremolo follow the tempo. Play, the WAV and MP3 exports and the keys you play live go through them, and every change can be undone.
- **Master effects.** The master strip takes the same effects, for an EQ or a Limiter on the whole mix. The browser's new **Effects** tab lists them all: double-click one to add it to the selected track, or drag it onto any strip.
- **Automate an effect.** An effect's settings show up in the track's automation lane dropdown, so a filter can sweep or a delay can fade in as the song plays.
- **Step grid for melodies.** The step grid now works on every track. A melodic track's rows are the notes of the project's key over two octaves. **Octave −** and **Octave +** move them, and **Chromatic** shows all twelve notes. Each track remembers whether it opens in the step grid or the piano roll.
- **Velocity, probability and length for each step.** Drag across the lane under the step grid to paint how hard each step plays, or switch the lane to **Probability** to give steps a chance of playing each time round. Drag a step's right edge to make its note last longer.
- **Swing in the step grid.** The **Swing** slider delays every second step of a clip, up to 75%, without moving the notes you wrote.
- **Show Steps.** Right-click a drum track's header and pick **Show Steps** to see its steps under its clips in the arrangement, and click or drag there to change them.
- **Paint, slice and erase notes.** In the piano roll, turn on **Paint** to lay a note on each step you drag across. `Alt`-drag across notes to cut them in two, and `Cmd`-drag (`Ctrl`-drag on Windows and Linux) over notes to delete them. To place a note off the grid, hold `Alt` after you've started dragging.
- **Convert Audio Again.** Read a clip made from a recording or a dropped audio file into notes again without recording it again: pick another grid (quarter notes up to 16ths and triplets), snap the notes to the key, or change the sensitivity. Find it in the **Track** menu or the clip's right-click menu.
- **Pitch bend and notes off the key.** Importing a MIDI file now keeps its pitch bend, and exporting one writes it back. In a project file, a note can carry its own tuning in cents (`detune`) and a bend of up to two octaves that moves while it sounds (`bend`), for a quarter tone, a blue note or a slide.
- **Swing and pocket per section.** In a project file, a section's marker can have its own swing (0 plays it straight), pocket and tightness, which **Humanize** uses in place of the song's for that section.
- **MIDI keyboards in the desktop app.** Plug one in and play: the desktop app hears it now, where before only the browser version did.
- **Open MIDI files from the Finder.** Right-click a MIDI file and pick **Open With ▸ Chordinal** to open it as a new project.
- **Unsaved work comes back.** The desktop app keeps a copy of unsaved changes, and of a recording in progress, about once a second, and brings them back if Chordinal or your computer stops.

### Improvements

- **A much smaller desktop app.** Chordinal now uses the system's own web view in place of a copy of Chrome, so the download is a fraction of its size. Your projects, settings and downloaded sound libraries stay where they are.
- **Projects are kept in iCloud Drive.** On a Mac with iCloud Drive turned on, new projects are saved in a **Chordinal** folder at the root of iCloud Drive instead of `Documents/Chordinal`, and Open, Save As and the export dialogs start there. Existing projects stay where they are; move the folder yourself if you want them in iCloud Drive. Nothing changes on Windows, Linux or a Mac without iCloud Drive.
- **Record audio in any register.** Recording a melody from the microphone, or dropping an audio file on a track, now reads a line from a low voice up to a high flute (about 50 to 4,000 Hz) into notes, not just high ones, and puts back a note read an octave out.
- **One list of sounds in the browser.** The **Instruments** tab now holds plugins, instruments, synths and drum kits together, with a search field, and **Files** holds your projects and takes.
- **Clips follow their notes.** Draw, move or paste a note past a clip's end and the clip grows to fit. It shrinks back with its notes, unless you made it longer yourself.
- **Zoom the piano roll's keys.** Pinch or `Cmd` + scroll (`Ctrl` + scroll on Windows and Linux) over the roll's keyboard to make the keys taller or shorter. **Reset Zoom** in the toolbar puts it back.
- **Easier to find your place in the piano roll.** Beats and bars have stronger lines than the grid, the row and step under the mouse light up, and the status bar names them. Picking a clip scrolls to its notes, and dragging near an edge scrolls the roll.
- **Quicker note entry.** Copied notes paste under the mouse when it's over the piano roll, a new note is as long as the last one you drew, and `Alt` + scroll over a note changes its velocity.
- **Work on several automation points at once.** `Shift`-drag in an automation lane to pick the points in a box, then drag one to move them all or press `Delete` to remove them.
- **More from the keyboard.** `⌥↑` and `⌥↓` (`Alt+Up` and `Alt+Down`) select the track above or below, and a coloured ring shows which part of the window your keys act on.
- **⌘↩ presses a dialog's main button** (`Ctrl+Enter` on Windows and Linux) from anywhere in it, such as **Export** in Export as Audio File. It never presses **Discard** or **Replace**.
- **Press a Shortcut.** This button in **Help ▸ Keyboard Shortcuts** shows what any key you press runs, without running it.
- **Better in Safari.** In the browser version, pinching zooms the piano roll and the arrangement, and Tab reaches every control.
- **Clearer sound file errors.** When an instrument's sound file is missing or can't be downloaded, the message says so and names the file, instead of showing a web address.
- **+ FX** in a mixer strip is now **+ MIDI FX**, so it isn't mixed up with **+ Effect**.

### Bugs fixed

- A mixer with many tracks no longer pushes the window past its edge, which cut off strips and the end of the transport. It scrolls sideways instead.
- In the **Save changes?** question, Enter now presses the button you moved to with Tab. Before, it pressed **Save** even on **Don’t Save** or **Cancel**.
- Quitting, or opening or starting a project, right after **Save** no longer asks **Save changes?** about changes that were already being saved.
- Moving through the command menu with the arrow keys keeps the highlighted command in view.
- Dragging the side panel's edge beside an instrument in the list no longer stops after a few pixels and drags the instrument instead.

## 1.1.0

### What's new

- **MIDI effects.** Each mixer strip lists its track's MIDI effects. Use **+ FX** to add **Scale**, which moves notes into the project's key, **Chord**, which plays a chord over every note (a fixed shape, or the key's own chord on that note), and **Arpeggiator**, which plays held notes one at a time at a rate that follows the tempo: up, down, up and down, as played or at random, over up to four octaves, with a gate. Bypass or remove an effect and change its settings in the strip. Effects play in the order they're listed, before Humanize; in the desktop app, right-click one to move it up or down. Play, the exports and live playing all go through them, and recording keeps the keys you pressed.
- **Apply to Notes.** The **↧** button on an effect writes what it plays into the track's clips and removes it, so you can edit those notes in the piano roll. Any note effects that are on above it are written in too, so the track sounds the same.

### Improvements

- **Crowded mixer strips scroll.** When the mixer is short, a strip scrolls instead of hiding its buttons.

### Bugs fixed

- In the desktop app on macOS, letters typed into the piano roll to play notes no longer also run their shortcuts: `A` played a note and opened an automation lane, and `M`, `B`, `C`, `Q` and `R` muted the track, showed the browser, turned on the loop, quantized or started recording. Holding a letter down no longer does it either.
- Clicking anywhere in the arrangement, such as a track's header, now gives the letters back to their shortcuts. Before, only a click on a track's clips did.

## 1.0.0

Chordinal is a general-purpose DAW for writing songs by hand: you draw notes in a piano roll and a step grid, mix them with free instruments, and let the Humanize effect play them less like a machine. This is its first release. It used to be called Music Generator, which composed songs for you; Chordinal doesn't compose.

### What's new

- **Write in a piano roll or a step grid.** Draw, move and resize notes and set their velocity, on a grid or free. For drums, click steps on, drag to paint a row and `Shift` click to accent. Everything can be undone.
- **Arrange clips on tracks.** Move, copy, split and join clips, and change the tempo and meter partway through a song. Make a clip a **pattern** and its copies stay linked, so editing one changes them all.
- **Put any instrument on any track.** GeneralUser GS comes with the app, and two more free sound libraries download from the **Instruments** tab. Click an instrument to hear it, or drag it onto a track.
- **Humanize a track.** The effect adds ghost notes, swing, timing and ornaments as the track plays, so every pass round a loop is a little different. The notes you wrote stay as they are.
- **Mix the song.** Every track has a fader, pan, mute and solo. Soloing a track turns off any other solo.
- **Automation lanes.** **Track ▸ Show Automation** (`A`) opens a lane under a track for its volume, pan, tone and reverb and delay sends. Click to add points and drag them, double-click to delete one, and right-click for step, linear or exponential curves. Play and the audio exports follow the lane.
- **Play and record.** Play the selected track on your computer keys or a MIDI keyboard, and press `R` to record a melody. The notes appear in the piano roll as you play. You can also sing, hum or whistle into the microphone, and Chordinal turns the melody into notes you can fix.
- **Import and export.** Open a MIDI file as a new project, or drop one on a track. Export the project, the loop or the selection as MIDI, or as WAV: the mix, or a file for each track.
- **Keep projects anywhere.** A project is a folder, saved wherever you choose. If it changed on disk since you opened it, Chordinal asks before replacing it.
- **Command menu.** `⌘K` (`Ctrl+K` on Windows and Linux) lists every command with its shortcut; type to find one and press Return to run it. `⌘/` (`Ctrl+/`) opens the Keyboard Shortcuts window.
- **Light and dark themes.** Choose Light, Dark or the system's under **View ▸ Theme**.
- **Runs in a browser.** Chordinal also works without the desktop app, and keeps its projects and settings in the browser.
- **Command line.** From a checkout, `just cli export` turns projects into MIDI and WAV, and MP3 if you have ffmpeg. `just cli render` makes a game's soundtrack from project folders, with its timing data.
