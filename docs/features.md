# Features

**Chordinal** is a DAW laid out like one (a transport, a browser, an arrangement, a step grid, a piano roll and a mixer), in a dark or a light theme, for writing and arranging songs by hand.

## Projects

A project is a folder with a `project.json`: tracks, clips of notes, instruments, the mixer, tempo, meter, markers and the names of its chords. Chordinal keeps projects anywhere, in `Chordinal` at the root of iCloud Drive (on Linux, Windows or a Mac without iCloud Drive, `Documents/Chordinal/`) unless you pick somewhere else.

## The window

On macOS the window has no separate title bar, as in the system's own apps: the browser runs to the top with the window buttons above its tabs, and the transport row beside it is the rest of the title bar; drag either to move the window. A status bar runs along the bottom: the latest notice at the left (errors stay until you dismiss them), and at the right what the letter keys play (`Keys C4–F5 · Grand Piano`, dimmed until the piano roll or the side panel has the focus), the connected MIDI keyboard and whether the project is saved.

Each track's header in the arrangement has its mute, solo and a volume knob: double-click it to edit the track (in the step grid or the piano roll, whichever that track last used), drag it to reorder, and drag instruments onto it from the browser at the left. The browser has four tabs: **Instruments** (plugins, instruments, synths and kits in one list, with a search field), **Tweak** (adjusts the selected track's instrument), **Effects**, and **Files** (projects and takes). Clicking an instrument plays a preview, and the dropdown under the tabs jumps to a section. With a drum track selected, **Instruments** opens at the drum kits.

## Synths

Besides the SoundFont libraries, any track can play a synth: two oscillators and noise through a filter, with envelopes, an LFO, velocity, and a mono switch that glides between held notes. The browser's **Instruments** tab lists its presets by group, under **Synths: Bass**, **Synths: Lead**, **Synths: Pad**, **Synths: Pluck** and **Synths: Keys**. Click one to hear it, double-click it to put it on the selected track, or drag it onto a track. The side panel's **Tweak** tab (`⌘4`) sets the selected track's synth, a card for each stage of the sound, and names it. On a track playing a sound-library instrument, **Use a Synth** starts it from a plain saw. The synth is saved with the project and plays live, on Play and in an export. A MIDI export names the track's nearest General MIDI instrument.

## Samplers

A track can also play an audio file of your own across the keys. Drop a WAV, AIFF or MP3 on a track's header, or use **Load a Sample…** in the **Tweak** tab. Chordinal copies the file into the project's `samples/` folder and listens for its pitch to set its root key, which you can change. In the **Tweak** tab, **One-shot** plays the whole sample on each note and **Sustain loop** holds it while the key is down; **Start** skips into the file, and the amp envelope shapes each note. **Replace Sample…** swaps the file. A sampler plays live, on Play, in an export and in `chordinal render`. In the browser, a sample can be up to 16 MB. On a drum track, drop the file on a row of the step grid instead: that row plays it once through, in place of the kit's sound. In the desktop app, right-click a row for **Load a Sample for…** and **Remove Sample**.

## Plugins

In the desktop app on macOS, a track can play a VST3 instrument plugin you've installed, such as Surge XT. Select a melodic track, then either double-click one under **Plugins** at the top of the **Instruments** tab (click one to hear it) or pick one from **Use a Plugin…** in the side panel's **Tweak** tab. Click the plugin's name on the track's header (or use **Open Plugin Window** in the **Track** menu, the track's right-click menu or the Tweak tab) to show the plugin's own controls; what you change there is saved with the project, and the letter keys still play the track while that window is in front. **Use the Sound Library** takes the plugin off again. Each plugin runs in a process of its own, so one that crashes doesn't take Chordinal with it. Effect plugins go in a track's or the master's effects: open **+ Effect** in the Mixer and pick one from its **Plugins** group. With one in the mix, everything plays a little later (about 50 ms) so the tracks stay together; an audio export trims that delay off. In the browser, a plugin track plays its General MIDI instrument from the sound library instead, and plugin effects pass their sound through.

## Audio tracks

An audio track plays audio files as they are, at their own speed: a vocal, a guitar part, a loop. Drop a WAV, AIFF or MP3 below the tracks to start a new audio track with it, or pick **Track ▸ New Audio Track** and drop files on its lane. A file lands on the nearest beat to where you drop it (hold `Shift` to place it exactly), and several files dropped at once go one after another. Each clip shows its file's name and waveform. Click a clip to select it, drag it to move it (to another audio track too; hold `Alt` to copy it), drag its left or right edge to trim it, and drag the small squares at its top corners to fade it in or out. Cut, copy, paste, duplicate, split, mute, nudge and delete work as they do for a MIDI clip, and the clip's right-click menu in the desktop app sets its gain. Chordinal copies the files into the project's `audio/` folder when you save. A clip starts at a beat, so a tempo change moves where it starts but not how fast it plays. Audio tracks have the same mixer strip, effects, sends and automation as any track, play on Play and in an audio export, and are left out of a MIDI export. In the browser, an audio file can be up to 64 MB.

To record onto an audio track, select it and press **●** (or `R`). The project plays from the playhead, on past its end, and what the microphone hears becomes a clip there when you press **●** again or stop. The time the sound takes to reach the speakers and come back through the microphone is taken off, so the take lines up with what you heard. You don't hear yourself unless you turn on the track's **I** (Monitor) button, which plays the microphone through the track's effects and mixer strip; use headphones with it.

## Humanize

A track can have a **Humanize** effect that adds ghost notes, swing, timing and ornaments as it plays, so every pass round a loop is a little different. Your own edits are played the same way. A section can swing on its own or play straight, and sit further behind or ahead of the beat, when its marker says so.

A note can be tuned off its key by a number of cents, written in the project file. It plays that way and stays under the note's other pitch moves (vibrato, scoops, slides). A note can also bend while it sounds: a curve of cents over its length, also written in the project file, so a held note can slide up a quarter tone and back, or a note can fall up to two octaves at its end. A chip part plays a bent note as written: it isn't cut short and gets no fall of its own.

## MIDI effects

A track's MIDI effects change its notes as they play, without changing the notes saved. Each mixer strip lists its track's effects above the pan: pick one from **+ MIDI FX** to add it, click its power button to bypass it, and click **×** to remove it. Right-click an effect in the desktop app to move it up or down the list.

- **Scale** moves every note outside the project's key to the nearest note in it, down when two are as near. With no key set, it leaves the notes alone.
- **Chord** plays a chord over every note. Pick its shape under its name: **In Key** builds the chord from the project's key on that note, so one finger plays the key's chords, and the others (**Major**, **Minor**, **7th**, **Major 7th**, **Minor 7th**, **Sus2**, **Sus4**, **Power**) are the same shape on every note. In the desktop app, its right-click menu moves the added notes an octave up or down.
- **Arpeggiator** (**Arp** in the strip) plays the notes held together one at a time, in steps that follow the tempo. Under its name, pick the **rate** (a step of 1/4 down to 1/32, `t` for triplets), the **direction** (**Up**, **Down**, **Up & Down**, **As Played**, or **Random**, which is the same every time), how many **octaves** it climbs (1 to 4), and the **gate**, how much of each step a note sounds. Each run of overlapping notes starts its steps on its first note. Put **Chord** before it and one held key plays the key's chord as an arpeggio; put **Chord** after it and every step is a chord.

**Apply to Notes** (**↧** on an effect, or its right-click menu) writes what the effect plays into the track's clips and takes it off the list, so you can edit the notes it made. Any note effects that are on above it are written in too, so the track plays the same as before. Humanize can't be applied: it plays differently every pass.

Effects play in the list's order, before **Humanize**. Play, the exports and the keys you play live all go through them, so you hear the same thing each way. A recording keeps the keys you pressed, not the effects' notes. Every change can be undone.

## Editing

Draw, move, resize and delete notes and their velocity in the piano roll, on a grid or free, or steps in the step grid. In the piano roll, `Alt`-drag across notes to slice them where the line is, and `Cmd`-drag (`Ctrl`-drag on Windows and Linux) over notes to delete them. Thin, brighter and thick lines mark the grid's steps, the beats and the bars. `Cmd V` pastes copied notes under the mouse. Pinch to zoom the roll across the beats, or pinch over its keyboard (or with `Alt` held) to make the keys taller or shorter; **Reset Zoom** in its toolbar puts it back. A clip grows when you draw past its end and shrinks back with its notes. New notes are as long as the last one you drew, **Paint** lays one on each step you drag across, `Alt` + scroll over a note changes its velocity, and the status bar names the key and bar.beat under the mouse. Move, copy, split and delete clips, add and delete tracks, and change the tempo and meter. Everything can be undone. The keys and mouse actions for each are in [Controls](controls.md).

## Drums and patterns

The **Step Grid** tab edits a clip as rows and columns of steps: click a step on, drag to paint a row, `Shift` click to accent. Drag an on step's right edge to make its note last several steps (hold `Shift` to drop it between steps); the note shows as one bar, and turning on a step under it cuts it short there. The lane under the grid shows a bar for each on step: switch it between **Velocity** (how hard the step plays, 1 to 127) and **Probability** (its chance of playing each time round, 0 to 100%), and drag across it to paint the bars, one undo step per drag. A step holding a chord sets all its notes at once, and a step that may not play is drawn filled only to its chance. **Swing** in the toolbar delays every second step, up to 75%: at 50% the off step lands two thirds of the way through its pair. The notes stay where they are, so setting it back to 0% plays them straight again, and a pattern's clips share it. On a drum track the rows are its drum sounds. On any other track they are the notes of the project's key over two octaves, highest at the top, with the key's tonic marked; **Octave −** and **Octave +** move them, the toolbar shows the notes they run from and to, and **Chromatic** shows all twelve notes. A note in the clip outside those rows gets a row of its own. Each track remembers its editor: a drum track starts in the step grid and any other track in the piano roll, and picking the other tab with one of its clips selected (or **Open in Step Grid** and **Open in Piano Roll** on a clip's menu) makes that the track's editor from then on. Notes placed off the steps (from the piano roll or a MIDI file) are shown greyed and left alone.

**Show Steps**, in a drum track's right-click menu or **Track ▸ Show Steps**, shows that track's rows in the arrangement as strips of steps under its clips, with the rows' names under its header. Click a step there to turn it on or off in the clip over it, or drag along a row to paint, as in the step grid. The track remembers whether its steps are shown.

Make a clip a **pattern** and its copies stay linked: edit one, in the step grid or the piano roll, and every copy changes. A linked clip shows `⧉` and the pattern's name. **Make Unique** turns one copy back into an ordinary clip, and splitting or joining a copy does the same to the pieces.

## Mixing

Every track has mute, solo, a fader and pan. Put any instrument from the libraries on any track: click it in the browser, or drag it onto the track. The libraries are listed in [Credits](credits.md).

## Track effects

A track's audio effects change how it sounds. Each mixer strip lists them above its MIDI effects: pick one from **+ Effect** to add it at the end of the list, click its power button to bypass it, click **×** to remove it, and drag it up or down to change the order. Sound goes through them top to bottom, after the track's tone and before its fader.

Click an effect's name to open its settings beside the strips: a slider for each setting, or a dropdown for one with named values, with the value in its units next to it. Double-click a slider to put it back to its starting value, or click **Reset** for all of them. Right-clicking an effect shows the same actions. Every change can be undone, and a slider's drag is one step.

- **EQ**: low and high shelves and a mid band, each with its frequency.
- **Compressor**: threshold, ratio, attack, release and makeup gain.
- **Filter**: low, high or band pass, with cutoff and resonance.
- **Distortion**: drive, tone, output level and mix.
- **Chorus** and **Flanger**: short delays swept by a slow wave, with rate, depth and mix (and feedback on the flanger).
- **Phaser**: a sweep of notches, with rate, depth, feedback and mix.
- **Delay**: echoes timed to the tempo (from 1/16 to a half note, some dotted or triplet), with feedback, tone and mix.
- **Reverb**: its own room, with size, decay, tone and mix, on top of the track's reverb send.
- **Tremolo**: the volume pulses at a rate timed to the tempo, with depth and a smooth or square shape.
- **Bitcrusher**: fewer bits and a lower sample rate, for a lo-fi or chip sound.
- **Limiter**: turns the track up and keeps its peaks under a ceiling.
- **Stereo Width**: from mono to twice as wide.
- **Gain**: turns the track up or down by up to 24 dB.

Play, the WAV and MP3 exports and the keys you play live all go through the effects, and Delay and Tremolo follow tempo changes.

The master strip has effects of its own, the same fourteen, which the whole mix goes through before the mastering chain: a Limiter or an EQ on everything, for example. They are saved with the project.

The browser's **Effects** tab lists the effects by group (Tone, Dynamics, Drive, Modulation and Space); hover one to read what it does. Double-click one to add it to the selected track, or drag it onto a strip in the mixer, the master's included, to add it at the row you drop it on.

## Automation

A track's volume, pan, tone, reverb and delay sends and the settings of its [effects](#track-effects) can change as the song plays: a fade-out, a filter sweep, a pan from left to right. **Track ▸ Show Automation** (`A`, or **Show Automation** in a track's right-click menu) opens the track's automation lane under its row, and the dropdown at its left picks the value it shows; a value that has points has a dot after its name. Click the lane to add a point and drag it into place, drag a point to move it, and double-click one to delete it. Points snap to the beat; hold `Shift` while you drag to place one between beats. To work on several at once, `Shift`-drag on empty space to pick the points in a box (or `Shift`-click points one by one): drag one of them and the rest move with it, or press `Delete` to remove them all. Right-click a point for its curve into it (**Step**, **Linear**, or **Exponential** for tone), or right-click the lane to clear it. The value under the cursor shows next to the dropdown. Each edit can be undone, Play and the WAV and MP3 exports play the lane, and inserting or deleting bars moves the points with the clips.

A volume lane sets a gain on top of the track's fader, from silence up to +6 dB. A pan lane takes over from the mixer's pan while it has points (auto-pan still sways around it). Tone is a low-pass filter from 80 Hz to 20 kHz. An effect's lane is named after the effect (**Filter Cutoff**, or **Filter 2 Cutoff** when the track has two) and uses the setting's own range and units; it replaces the setting while it has points, and removing the effect removes its lanes. Settings picked from a dropdown, and Reverb's size and decay, can't be automated. Lanes belong to the track, not to its clips, so moving a clip leaves them where they are.

## Playing it like an instrument

Your computer keys (once you click the piano roll) or a MIDI keyboard, with velocity and a sustain pedal, play the selected track's instrument, through its [MIDI effects](#midi-effects) and its [track effects](#track-effects). Clicking a key on the piano roll's keyboard plays it too, and the row of every key sounding lights up.

## Recording

**Track ▸ Record Melody** (or **●**, or `R`) records a take onto the selected track over a click. Play it on the letter keys or a MIDI keyboard: the notes go into the clip the take starts in (the selected one first, so every clip of its pattern gets them, growing it to fit), or into a new clip if there's none. The notes appear in the piano roll as you play, and when you stop, the playhead goes back to the start of the clip they went into.

You can also record audio from the microphone instead: sing, hum or play one line on an instrument, vibrato included. Chordinal turns it into notes in the piano roll to fix by hand. It reads one note at a time anywhere from a low voice to a high flute (about 50 to 4,000 Hz), finding the take's register itself, and puts back the odd note it reads an octave out. A saved project keeps these takes in its folder's `takes/`, listed under **Takes** in the browser's **Files** tab to read onto a track again, and an audio file dropped on a track is read the same way.

To read a clip's audio again without recording it again, pick **Track ▸ Convert Audio Again…** (or right-click the clip). Choose the **Grid** (quarter notes up to 16ths and triplets), tick **snap notes to the key** to move notes that fell between the key's notes onto it, and move **Sensitivity** up to hear quieter and shorter notes or down to drop breaths and noise. The clip's notes change as you go, and **Undo** takes back each change. The next take uses the same choices. A clip keeps its audio until you open another project; after that, read the take again from the **Files** tab. [Recording audio into notes](guides/recording-audio-into-notes.md) walks through it step by step.

## Importing and exporting

Import a MIDI file as a new project from the File menu, or drop one on a track to add its tracks from that bar. In the Finder, **Open With ▸ Chordinal** on a MIDI file opens it in the desktop app the same way. Export the whole project, the loop or the selection as audio (the mix, or each track as its own WAV, normalized if you like) or as MIDI. A MIDI export writes a note's own tuning and its bend as pitch bend (each track's bend range widened to fit, up to two octaves), giving tuned notes that overlap on one track channels of their own, and an import reads pitch bend back as each note's tuning and bend, using the file's own bend range where it sets one.
