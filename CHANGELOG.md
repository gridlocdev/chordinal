# Changelog

## Unreleased

### What's new

- **Track effects.** Each mixer strip lists its track's audio effects, with **+ Effect** to add **EQ**, **Compressor**, **Filter**, **Distortion**, **Chorus**, **Delay**, **Reverb**, **Phaser**, **Flanger**, **Tremolo**, **Bitcrusher**, **Limiter**, **Stereo Width** or **Gain**. Click an effect's name for its settings panel, with a slider or dropdown for each setting (double-click a slider for its starting value). Bypass, remove or drag an effect to reorder it in the strip, or right-click it for the same. Delay and Tremolo follow the tempo. Play, the WAV and MP3 exports and the keys you play live go through them, and every change can be undone.
- **Automate an effect.** An effect's settings show up in the track's automation lane dropdown, so a filter can sweep or a delay can fade in as the song plays.
- **Notes off the key.** A note in a project can carry its own tuning in cents (`detune` in `project.json`), for a quarter tone, a blue note or just intonation. Play and the audio exports play it, and a MIDI export writes it as pitch bend.
- **Bends over a note.** A note can also carry a bend (`bend` in `project.json`): points of cents at beats into the note, joined by straight lines, so a held note can slide in pitch while it sounds. Play and the audio exports play it, a MIDI export writes it as pitch bend that moves over the note on a channel of its own, and importing a MIDI file reads pitch bend that moves under a held note back as its bend. Scaling notes stretches their bends with them.
- **Swing and pocket per section.** A section's marker can give it its own swing (0 plays it straight), pocket and tightness, which **Humanize** uses in place of the song's for that section.
- **More chord symbols.** Roman numerals take 11ths and 13ths (`V11`, `ii11`, `V13`, `Imaj13`) and altered tensions (`V7b9`, `V7#9`, `Imaj7#11`, `V7b13`), and chord names show them.
- **Convert Audio Again.** Read a clip made from a recording or a dropped audio file into notes again without recording it again: pick another grid (quarter notes up to 16ths and triplets), snap the notes to the key, or change the sensitivity. Find it in the **Track** menu or the clip's right-click menu.

- **MIDI keyboards in the desktop app.** Plug one in and play: the desktop app hears it now, where before only the browser version did.
- **Plugins in the downloaded app.** On a Mac, the downloaded app now plays VST3 plugins too; before, only a copy run from the source did.
- **Unsaved work comes back.** A project with unsaved changes, and a recording in progress, are kept about once a second and come back if Chordinal or the Mac stops.

### Improvements

- **A much smaller desktop app.** Chordinal now uses the system's own web view in place of a copy of Chrome, so the download is a fraction of its size. Your projects, settings and downloaded sound libraries stay where they are. On a Mac it needs macOS 15.4 or later, and it may ask for the microphone again.
- **Record audio in any register.** Recording from the microphone, or dropping an audio file on a track, now reads a line from a low voice up to a high flute (about 50 to 4,000 Hz) into notes, not just high ones, and puts back a note read an octave out. **Record Melody** turns up in the command menu for "record audio" too.
- **Projects are kept in iCloud Drive.** On a Mac with iCloud Drive turned on, new projects are saved in **Chordinal** at the root of iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs/Chordinal`) instead of `Documents/Chordinal`, and the Files tab, Open, Save As and the export dialogs start there. Linux, Windows and a Mac without iCloud Drive keep using `Documents/Chordinal`. Existing projects stay where they are; move the folder yourself if you want them in iCloud Drive.
- **+ FX** in a mixer strip is now **+ MIDI FX**, so it isn't mixed up with **+ Effect**.
- **⌘↩ presses a dialog's main button** (`Ctrl+Enter` on Windows and Linux) from anywhere in it: **Export** in Export as Audio File, **Done** in Convert Audio Again, and the answer in a question such as renaming a track. It never presses **Discard** or **Replace**. Plain Enter still does what it did.

### Bugs fixed

- Dragging the side panel's edge beside an instrument in the list could stop after a few pixels and drag the instrument instead.

- A melody recorded right after an audio track's take, or with **Monitor** on, got no sound.

- A MIDI file's pitch bend came into a project as a `cents` mark that nothing played. It now comes in as the note's detune, so it plays.

- In the **Save changes?** question, Enter pressed **Save** even after Tab or Shift+Tab moved to **Don’t Save** or **Cancel**. It now presses the button you moved to.

- Quitting, opening or starting a project right after **Save** could ask **Save changes?** about changes the save was already writing, and the question stayed up once it had. Chordinal now waits for the save, and asks only if something is still unsaved.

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
