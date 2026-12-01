# Controls

Every command is in the menu bar (File, Edit, Track, Transport, View, Help) and in the command menu (`⌘K`, `Ctrl+K`): type part of its name and press Return. **Help ▸ Keyboard Shortcuts** (`⌘/`, `Ctrl+/`) lists the shortcuts below inside the app; its **Press a Shortcut** button shows what any key you press runs, without running it, until you press `Esc` or **Stop**, or 10 seconds pass with no key. Right-clicking a clip, a lane, a track's header, the ruler, a note, a mixer strip or anything in the browser shows what can be done to it.

Plain keys (Space, `Q`, `R`, the arrows) wait while a text field has the focus, and the letters wait while the piano roll has it, because they play notes there; click anywhere in the arrangement to give them back.

## Keyboard shortcuts

### File

| Command | macOS | Windows and Linux | What it does |
| --- | --- | --- | --- |
| Save | `⌘S` | `Ctrl+S` | Save the project in its folder; the first save asks where. |
| Save As | `⇧⌘S` | `Ctrl+Shift+S` | Save a copy of the project in a new folder, with its takes. |
| Export as MIDI File | `⌘E` | `Ctrl+E` | Save the project as a MIDI file. |
| Export as Audio File | `⌘B` | `Ctrl+B` | Render the mix, or each track, to WAV. |
| New | `⌘N` | `Ctrl+N` | Start a new project: 120 bpm, 4/4, drums and a piano. |
| Open | `⌘O` | `Ctrl+O` | Open a project folder, or its project.json. |

### Edit

| Command | macOS | Windows and Linux | What it does |
| --- | --- | --- | --- |
| Undo | `⌘Z` | `Ctrl+Z` | Take back the last change. |
| Redo | `⇧⌘Z` | `Ctrl+Shift+Z` | Do again the change you took back. |
| Cut | `⌘X` | `Ctrl+X` | Copy the selected notes or clip, then delete them. |
| Copy | `⌘C` | `Ctrl+C` | Copy the selected notes or clip. |
| Paste | `⌘V` | `Ctrl+V` | On the selected track: copied notes go under the mouse in the piano roll (snapped to the grid), anything else at the playhead. |
| Duplicate | `⌘D` | `Ctrl+D` | Put a copy of the selected notes or clip right after them. |
| Delete | `⌫` (or `⌦`) | `Backspace` (or `Delete`) | Delete the selected notes, clip, chords or automation points. |
| Select All | `⌘A` | `Ctrl+A` | Select every note in the piano roll. |
| Deselect All | `Esc` | `Esc` | Select no notes, clip or automation points. |
| Split at Playhead | `⌘T` | `Ctrl+T` | Cut the clips under the playhead in two. |
| Join with Next Clip | `⌘J` | `Ctrl+J` | Make the selected clip and the one after it one clip. |
| Quantize | `Q` | `Q` | Move the selected notes, or the clip’s, onto the grid. |
| Transpose Up | `↑` | `Up` | Move the selected notes up a semitone. |
| Transpose Down | `↓` | `Down` | Move the selected notes down a semitone. |
| Octave Up | `⇧↑` | `Shift+Up` | Move the selected notes up an octave. |
| Octave Down | `⇧↓` | `Shift+Down` | Move the selected notes down an octave. |
| Nudge Left | `←` | `Left` | Move the selected notes back a grid step, or the clip a bar. |
| Nudge Right | `→` | `Right` | Move the selected notes on a grid step, or the clip a bar. |
| Mute Clip | `M` | `M` | Silence the selected clip, or play it again. |
| Make Pattern | `⌘P` | `Ctrl+P` | Make the selected clip a pattern, so its copies stay linked. |

### Track

| Command | macOS | Windows and Linux | What it does |
| --- | --- | --- | --- |
| New Track | `⌥⌘N` | `Ctrl+Alt+N` | Add an instrument track below the selected one. |
| Duplicate Track | `⇧⌘D` | `Ctrl+Shift+D` | Add a copy of the selected track, with its clips. |
| Delete Track | `⌘⌫` | `Ctrl+Backspace` | Delete the selected track and its clips. |
| Move Track Up | `⌥⌘↑` | `Ctrl+Alt+Up` | Move the selected track up the list. |
| Move Track Down | `⌥⌘↓` | `Ctrl+Alt+Down` | Move the selected track down the list. |
| Previous Track | `⌥↑` | `Alt+Up` | Select the track above, and give the arrangement the keys. |
| Next Track | `⌥↓` | `Alt+Down` | Select the track below, and give the arrangement the keys. |
| Show Automation | `A` | `A` | Show or hide the selected track's automation lane, to draw its volume, pan, tone or sends over time. |

### Transport

| Command | macOS | Windows and Linux | What it does |
| --- | --- | --- | --- |
| Play or Stop | `Space` | `Space` | Start or stop playing from the playhead. |
| Record | `R` | `R` | Record a melody on the selected track, or audio onto an audio track. |
| Go to Start | `↩` | `Enter` | Move the playhead to the start (of the loop, while it plays). |
| Go to End | `↘` | `End` | Move the playhead to the end of the project. |
| Back a Bar | `,` | `,` | Move the playhead back a bar. |
| Forward a Bar | `.` | `.` | Move the playhead on a bar. |
| Previous Marker | `⌥,` | `Alt+,` | Move the playhead to the marker before it. |
| Next Marker | `⌥.` | `Alt+.` | Move the playhead to the next marker. |
| Loop | `C` | `C` | Loop the selection, or the section at the playhead; again turns it off. |
| Loop Selection | `⌘U` | `Ctrl+U` | Move the loop to the selection. |

### View

| Command | macOS | Windows and Linux | What it does |
| --- | --- | --- | --- |
| Browser | `B` | `B` | Show or hide the browser: the track's sound, the sounds, the effects, and the projects and takes. |
| Piano Roll | `⌘1` | `Ctrl+1` | Show the piano roll in the editor. |
| Mixer | `⌘2` | `Ctrl+2` | Show the mixer in the editor. |
| Step Grid | `⌘3` | `Ctrl+3` | Show the step grid in the editor. The selected clip's track opens its clips there from then on. |
| Tweak | `⌘4` | `Ctrl+4` | Show the side panel's Tweak tab, to adjust the selected track's instrument: its synth or sampler settings, or the plugin it plays. |
| Zoom In | `⌘=` (or `⌘+`) | `Ctrl+=` (or `Ctrl++`) | Show less time, larger. |
| Zoom Out | `⌘-` | `Ctrl+-` | Show more time, smaller. |
| Zoom to Fit | `⌘0` | `Ctrl+0` | Fit the whole project in the arrangement. |
| Command Menu | `⌘K` | `Ctrl+K` | Find any command by name and run it. |

### Help

| Command | macOS | Windows and Linux | What it does |
| --- | --- | --- | --- |
| Keyboard Shortcuts | `⌘/` | `Ctrl+/` | List every command with its shortcut. |

## Other keys

| What | Keys |
| --- | --- |
| Play the selected track's instrument (click the piano roll first; while it has the focus, `B`, `C`, `M`, `Q` and `R` wait until you click the arrangement, or use the menus) | `A S D F G H J K L ; '` white keys, `W E T Y U O P` black keys |
| An octave down or up, while playing it (the piano roll scrolls to keep those keys in view; the status bar shows the range) | `Z`, `X` |
| Move through the command menu's list, run the command, close it | `↑` `↓` or `Tab` `Shift Tab`, `Return`, `Esc` |
| Press a dialog's main button (**Export**, **Done**, the answer to a question) from anywhere in it; never one that discards or writes over something, such as **Discard** or **Replace** | `⌘↩` (`Ctrl+Enter` on Windows and Linux) |
| Draw, move or resize a note without the grid | hold `Alt` once you've started dragging |
| Copy a clip as you drag it | `Alt` drag |
| Zoom with the scroll wheel | `Cmd` + scroll (`Ctrl` + scroll on Windows and Linux), or pinch on a trackpad |
| Make a note, or the picked notes, louder or softer | `Alt` + scroll over it in the piano roll |
| Make the piano roll's keys taller or shorter | pinch, or `Cmd` + scroll, over the roll's keyboard, or anywhere in the roll with `Alt` held |

## Mouse and MIDI

| What | How |
| --- | --- |
| Play and stop | **▶** and **■**; **■** twice goes back to the start |
| Move the playhead | click the ruler |
| Metronome | **♩** |
| New, save, save as | **New**, **Save**, **Save as** |
| Import a MIDI file as a new project, or drop one on a track to add its tracks from that bar | File ▸ Import MIDI File…, or drag it in |
| Paste where you clicked | right-click, **Paste Here** |
| Loop | drag along the ruler; right-click a clip, a marker or the ruler |
| Record a melody (into the microphone, or played on the keys or a MIDI keyboard) | **●** |
| Hear a note | press a key on the piano roll's keyboard (drag up or down to glide), or play the letter keys or a MIDI keyboard; the row of each key sounding lights up |
| Draw a note | click empty space in the piano roll; it's as long as the last note drawn or resized, and a note past a clip's end makes the clip longer |
| Paint notes | turn on **Paint** in the piano roll's toolbar (or **Edit ▸ Paint Notes**), then drag on empty space: a note on each step |
| Draw automation | in a track's automation lane: click to add a point and drag it, drag a point to move it, double-click it to delete it, right-click for its curve; `Shift` while dragging places it off the beat; `Shift`-drag on empty space picks the points in a box and `Shift`-click picks one more, then drag one to move them all or press `⌫` to delete them |
| Move or resize a note | drag it, or drag its right edge |
| Slice notes | `Alt` drag across them in the piano roll: they're cut where the line is, on the grid |
| Delete notes | `Cmd` drag over them in the piano roll (`Ctrl` drag on Windows and Linux), or select them and press `⌫` |
| Select notes | `Shift` click adds or removes one, `Shift` drag on empty space adds a rectangle of them |
| Humanize, double or half speed, reverse, transpose, velocity, legato | right-click the notes or the clip |
| Add, bypass or remove a MIDI effect; pick Chord's shape or the arpeggiator's rate, direction, octaves and gate | in the track's mixer strip: **+ MIDI FX**, its power button, **×**, the dropdowns under the effect's name; **↧** applies it to the notes; right-click the effect (desktop app) to move it or Chord's notes up or down |
| Add, bypass, reorder or remove an audio effect; change its settings | in the track's mixer strip: **+ Effect**, its power button, drag it, **×**; click its name for its settings panel (double-click a slider for its starting value); right-click it for the same |
| Add an audio effect from the browser | in the browser's **Effects** tab: double-click it for the selected track, or drag it onto a strip in the mixer (the master's too) |
| Move or copy a clip | drag it; `Alt` drag copies it |
| Split a clip where you clicked | right-click, **Split Here** |
| Insert or delete bars, add a marker, change the tempo or meter from a bar on (a flag on the ruler shows each change) | right-click the ruler; right-click or double-click a flag to edit it, ramp to the next tempo, or remove it |
| New, duplicate, rename, colour or delete a track; move it | right-click its header; drag the header |
| Draw an empty clip (on a drum track, a new pattern) | double-click a track's lane |
| Make a clip a pattern, so its copies stay linked; make one copy unique again; rename the pattern | right-click the clip |
| Turn steps on or off | click a step in the step grid, drag to paint; `Shift` click accents a step |
| Show a drum track's steps in the arrangement, and turn them on or off there | right-click its header, **Show Steps** (or **Track ▸ Show Steps**); then click a step in the strips under its clips, drag to paint |
| Make a step's note longer or shorter | drag its right edge in the step grid, a step at a time; hold `Shift` to drag freely |
| Set how hard each step plays, or its chance of playing | drag across the lane under the step grid, higher for more; its **Velocity** and **Probability** switch picks which. A step holding a chord sets all its notes |
| Show other notes in a melodic track's step grid | the step grid's **Octave −** and **Octave +**, and **Chromatic** for all twelve notes |
| Choose a track's editor | **Piano Roll** or **Step Grid** tab with one of its clips selected, or right-click the clip, **Open in Piano Roll** or **Open in Step Grid** |
| Step size of a drum clip (1/8, 1/16, 1/32, 1/16 triplet) | the step grid's **Step** menu |
| Swing a clip, delaying every second step | drag the step grid's **Swing** slider; double-click it for straight |
| Add or hide a drum row | right-click a row in the step grid, **Add Row**, **Hide** |
| Put an audio file on an audio track | drop a WAV, AIFF or MP3 below the tracks for a new audio track, or on an audio track's lane; it snaps to the beat, `Shift` places it exactly |
| Move, copy, trim or fade an audio clip | drag it (to another audio track too), `Alt`-drag to copy; drag its left or right edge to trim it; drag the small squares at its top corners for its fades; `Shift` places it exactly |
| Set an audio clip's gain | right-click it ▸ **Gain** (desktop app) |
| Record onto an audio track; hear the microphone through it | select the audio track and press **●** (or `R`), again to stop; its header's **I** button turns monitoring on and off |
| Play a sample on a drum row | drop a WAV, AIFF or MP3 on the row in the step grid; right-click the row (desktop app) to load or remove one |
| Put an instrument on a track | double-click it in the browser's **Instruments** tab, or drag it onto the track |
| Play notes from a MIDI keyboard | plug it in; its sustain pedal works too |
