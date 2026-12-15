# Development

Chordinal is a [Tauri](https://tauri.app) app. Its interface is [Preact](https://preactjs.com) with [signals](https://preactjs.com/guide/v10/signals/), built by [Vite](https://vite.dev) into `apps/web/dist/`; Cargo builds the desktop app in `apps/desktop/src-tauri/`, a small Rust program that shows the page in the system's web view. Everything under the interface (the melody transcription, the SoundFont 2 parser and the Web Audio sampler, all written from scratch) is TypeScript or JavaScript ES modules that also run as they are in Node, for the tools and tests. The rules in `AGENTS.md` at the repository root apply to everyone working on it, and the code layout and its layer rules are in [architecture.md](architecture.md).

## Getting set up

You need Node.js, Python 3, [just](https://github.com/casey/just) and, for the desktop app, [Rust](https://rustup.rs) (on Linux also [what Tauri builds on](https://v2.tauri.app/start/prerequisites/#linux) and `libasound2-dev`).

```bash
just setup              # pnpm install: the pinned Preact, signals, Vite, esbuild, the CLI's Electron and dev tools
just soundfonts         # download GeneralUser GS, FluidR3_GM and MuseScore_General into soundfonts/
just build              # bundle apps/web/src/main.tsx into apps/web/dist/
just run-desktop        # build, then run Chordinal in its own window
just run-desktop-watch  # rebuild on every change and reload the window
just install-desktop    # install it as an app: ~/Applications/Chordinal.app on macOS
just vst-host           # macOS: fetch Steinberg's VST3 SDK and build the plugin helper (debug: just vst-host debug)
```

`just build`, `just run-desktop`, `just run-desktop-watch` and `just install-desktop` install the dependencies first if anything is missing. `dist/` is ignored by git.

## Checking your work

Run `just check` after every change, and `just e2e-desktop` after a change to the desktop app:

```bash
just check   # everything CI checks: format, lint, types, the bundle, the tests, the Rust code, the browser scenarios
just test    # only the tests: node --test and Vitest
just e2e-desktop  # the built desktop app, headless (below)
```

### In a browser

`just preview-web` builds the page and serves it with the SoundFont libraries in `soundfonts/` at http://127.0.0.1:8020/ (or the next free port). Without the desktop app the page keeps its projects and settings in the browser (IndexedDB and localStorage).

### Browser scenarios

`just e2e` builds the page and runs the scenarios in `e2e/` against the browser build (`apps/web/dist`), served on 127.0.0.1:8823, in headless, muted Chromium and WebKit from Playwright (WebKit is the engine of the desktop app on macOS and Linux). They cover start-up, a drum beat in the step grid with play and stop, notes in the piano roll with undo and redo, saving and reopening a project, New with unsaved changes, the ⌘K menu, the shortcuts window and the theme. Pass a file name or Playwright options to run fewer: `just e2e drums`.

`random-ui.spec.ts` clicks and presses keys at random on the visible controls and fails on any page error or lost focus. It prints the seed of a failing run; replay it with `SEED=4 just e2e random-ui`. `RUNS` (default 3) and `STEPS` (default 40) set how much it does. It never records, opens file pickers or downloads.

Each test starts from a fresh browser profile, so projects (IndexedDB) and settings (localStorage) start empty. The SoundFont libraries aren't served, so instruments from them don't load; the scenarios don't listen to the sound. The microphone is refused, and a test that asks for it fails. Results, traces of failed tests and screenshots go to `.e2e-results/`, which git ignores.

`just drive` runs steps against the same build for a quick look without writing a test, for example `just drive cmd:Mixer shot:mixer` or `just drive --dark aria`. The steps are listed at the top of `e2e/drive.ts`.

The whole run takes a minute or two, and `just check` runs it too.

## The command line

`apps/cli` is Chordinal's command line, `chordinal`, on the same engine as the app. `just cli <command> …` builds it (`node tools/build.mjs --cli`, into `apps/cli/dist/`) and runs it from the folder you're in; `just export` is a shortcut for one of its commands. `just cli help` lists the commands, and `just cli <command> --help` explains one. `export` and `render` play projects in a hidden, muted Electron window (no Dock icon), which the CLI ends when it's done; they take `--library <id>` for another SoundFont library: generaluser (the default), fluidr3 or musescore.

`export` makes a `.mid` and a `.wav` of project folders, as the app's Export as MIDI and Export as Audio File make them (the whole song, the mix, a 3 s tail, not normalized), about ten seconds a song. `just export` exports the project folders you name to `export/` (not committed):

```bash
just export songs/first-light songs/lanterns  # these projects
just export songs/first-light --mp3           # and an MP3 (320 kbps; needs ffmpeg)
just export songs/first-light --library fluidr3   # on another SoundFont library
just cli export path/to/project --out out     # any project folder, into out/
```

`render` renders a game's soundtrack. It takes a soundtrack file, JSON whose `tracks` lists `{ id, project, loop?, trim? }` (`project` is a project folder, relative to the file; `loop: [first, end]` names the markers the loop runs between, and the marker at `end` must have the same `meta.type` as the one at `first`; `trim` starts the file at the loop; any other field is copied to the data file as it is), and a folder for the mp3s. Each project is rendered at 44100 Hz, cut 0.05 s before its first beat (and just after its loop's end, crossfaded at the seam), brought to −20 dB RMS (peaks at most −1 dB) and encoded by ffmpeg (160 kbps, or `--bitrate`). Each mp3 is then decoded again to check it lines up with the render. With `--data <file>` it writes the tracks' timing for the game (file, tempo, offset, loop points or end, bar lines, length, rate), keeping the entries of tracks not rendered this time; name tracks after the folder to render only those:

```bash
just -f path/to/chordinal/justfile cli render music/soundtrack.json music --data src/audio/tracks-data.js
just -f path/to/chordinal/justfile cli render music/soundtrack.json music title --data src/audio/tracks-data.js   # one track
```

Songs are composed in Chordinal Melody Composer, a separate repository next to this one, which writes them as project folders and calls this `render` for the games.

### Recording audio into notes

The pitch tracker follows one clear line, one note at a time, from a low voice to a high flute (about 50 to 4,000 Hz): singing, humming or an instrument. It finds the take's register itself, and a frame read an octave away from the frames on both sides of it is put back in their octave.

**In the app.** Select a track (or none, and a Melody track is added) and press **●** (or `R`). After a bar of count-in, at the project's tempo and meter where the playhead is, sing the melody. The click is a tick of noise with no pitch, so it isn't read as a note, but use headphones anyway. Nothing else plays while you record, so the band can't leak into the take. The playhead follows the take, and notes are written into the arrangement and the piano roll about a beat behind it (keys you play show up as you play them). When you stop, the whole take is read again on the click's grid and put in a new clip from the bar you started in, and the playhead goes back to the start of that clip.

In a saved project each take's audio is kept as `<project folder>/takes/take-n.wav` (ignored by git), listed under Takes in the browser's Files tab: click one, or drag it onto a track, to read it again. Audio files dropped on a track are read the same way, at the project's tempo.

**Convert Audio Again.** A clip made from a take or a dropped file keeps its audio in memory (`sources` in `packages/ui/src/recording.ts`) while its project is open. **Track ▸ Convert Audio Again…** reads it again with the choices in its panel (the grid's divisions, snapping to the key, and the sensitivity, which sets the pitch floor and how much of a slot must be voiced) and replaces the clip's notes in one undoable edit. The choices live in `packages/sketch/src/takes.ts` (`GRIDS`, `pitchFloor`, `voicedShare`, `snapToKey`). The step guide for users is [Recording audio into notes](guides/recording-audio-into-notes.md).

**From the command line.** Chordinal Melody Composer, a separate repository, has `just transcribe`, which writes an audio file in its notation for a song spec, and `just seed`, which reads a recorded clip from a saved project folder the same way.

### The desktop app

`just run-desktop` builds the page and a debug build of the app, then runs Chordinal from the checkout. On macOS it opens `build/dev/Chordinal.app`, under its own bundle id, so the microphone prompt is for Chordinal and not for the terminal. The app is in `apps/desktop/src-tauri/`; the modules are listed in [architecture.md](architecture.md). `just install-desktop` (`tools/install-app.sh`) makes it an app you open from the Dock: on macOS `~/Applications/Chordinal.app`, which runs the page the checkout was last built into, with its `soundfonts/` and plugin helper. If that app is running, it asks in a dialog whether to quit it (**Install and Restart**), quits it as ⌘Q would, so a project with unsaved changes asks about them first, installs and opens it again; **Cancel** leaves it running and installs nothing. On Linux it adds a launcher to `~/.local/share/applications`. Run it again after changing `apps/desktop` or moving the checkout. To share it, make release builds (below).

The app serves its page on `chordinal://localhost/` and lets that page (and nothing else) use the microphone. The settings (library, panel sizes, browser tab, last project, grid, theme) go to `save.json` in the app's data folder (`Chordinal`, in `~/Library/Application Support` on a Mac), beside Open Recent and, in `recovery/`, the work not yet saved. Projects are folders anywhere on disk, saved in `~/Library/Mobile Documents/com~apple~CloudDocs/Chordinal/` (iCloud Drive/Chordinal in the Finder) unless you pick somewhere else; Linux, Windows and a Mac without iCloud Drive use `Documents/Chordinal/` (`places.rs`). If you refused the microphone, turn Chordinal on under System Settings → Privacy & Security → Microphone. macOS ties that answer to the app's signature, and these builds are signed for no one in particular, so a new build may have to ask again.

The icon is drawn by hand in `apps/desktop/assets/icon.svg`, a tile on Apple's icon grid with a white glyph. `just icons` (`tools/make-icons.sh`, needs Inkscape) renders it into `apps/desktop/assets/icon/`: `icon.icns` for the macOS app, which `just install-desktop` and the release builds put in the bundle, `icon.ico` and `icon.png` for Windows and Linux (the window's icon). The rendered files are committed, so only a change to the SVG needs Inkscape.

Flags that help while working on it:

- `--dev` (what `just run-desktop-watch` passes) reloads the window whenever `apps/web/dist/` changes. A change to the Rust code needs `just run-desktop` again.
- `--headless` shows no window, Dock icon, dialog or notification, plays no sound, never opens the microphone or a MIDI device, and keeps its settings and projects in a temporary folder, or in `--profile=<folder>`.
- `--pretend-microphone`, in a headless debug build, gives the page a generated beep as its microphone.

`just e2e-desktop` runs the scenarios in `e2e/desktop*.spec.ts` on a debug build, headless, each on a throwaway profile. `e2e/desktopApp.ts` starts the app and talks to it over its stdin and stdout (`checks.rs`, left out of release builds): it runs code in the page, presses keys and clicks the menu bar through AppKit, answers the dialogs, takes pictures and crashes the page or the app. A change to `checks.rs` needs the same care as the app's own code, since a check that opens a real device or a dialog does it on the person's Mac: WebKit's own pretend microphone opens the real one, for example, so it isn't used.

### VST3 plugins

On macOS the desktop app plays VST3 instrument and effect plugins (PRD §19) through `chordinal-vst-host`, a helper in `apps/vst-host/` that runs one plugin per process. `just vst-host` clones Steinberg's VST3 SDK (MIT) at a pinned tag into `apps/vst-host/vst3sdk/` (git-ignored) and builds the helper with Xcode's clang into `apps/vst-host/build/release/`, where `just run-desktop` finds it; `just vst-host debug` builds one with AddressSanitizer and UBSan into `build/debug/`. Without the helper, **Use a Plugin…** lists nothing.

`just vst-test-plugins` builds two plugins of the repo's own, an instrument and an effect (`apps/vst-host/test/plugins.cpp`), into `apps/vst-host/build/test/`. They are never installed. `test/vst-host/helper.test.js` drives the helper with them as the app does: it plays a note and checks it sounds, round-trips the state, and runs a sine through the effect. `e2e/desktop-sound.spec.ts` uses them in the app. No test loads a plugin you have installed.

A package made on a Mac carries the helper, built for that Mac's processor.

### Release builds

`just package-desktop` builds the installable app for this OS with Tauri (`apps/desktop/scripts/package.mjs`) into `release/chordinal/`. On macOS it is a `.dmg` and a `.zip` for this Mac's processor, ad-hoc signed and not notarized; on Windows an NSIS installer; on Linux a `.flatpak` bundle. The Flatpak (`apps/desktop/flatpak/`) needs `flatpak` and `flatpak-builder` and the Flathub remote (`flatpak remote-add --user --if-not-exists flathub https://dl.flathub.org/repo/flathub.flatpakrepo`), from which it installs the GNOME runtime it's built on, which has WebKitGTK. It may use Wayland or X11, devices (the GPU and MIDI keyboards), the network (downloads), PulseAudio or PipeWire (sound and the microphone), and the home folder, since projects can be anywhere. Its settings and downloaded libraries go in `~/.var/app/<app id>/`. A package carries what `apps/desktop/scripts/release-files.mjs` lists, the built page, the docs and `soundfonts/GeneralUser-GS/` (downloaded first if it's missing), and on a Mac the plugin helper. `just package-desktop-dir` makes only the `.app`.

A release build takes its SoundFonts from the app's resources, then from `soundfonts/` in the app's data folder, where the Instruments tab's **Download** puts FluidR3_GM and MuseScore_General (`soundfonts.rs`: the same sources as `tools/fetch-soundfonts.sh`, read as they stream in, into a temporary folder renamed when done).

A release build can be run with `--headless --profile=<folder>` too, but has no check channel; build with `--debug --features packaged` to drive one that uses its own resources.

To publish a release, set `version` in `package.json`, `apps/desktop/package.json` and `apps/desktop/src-tauri/Cargo.toml` (a test checks they agree), commit, and push a tag `v<version>`. `.github/workflows/release.yml` tests and builds the app on macOS, Windows and Linux and attaches the builds to one draft release on GitHub; check it and publish it there.

## Adding a command

Add it to `COMMANDS` in `packages/ui/src/commands.ts` with a label, an `accelerator` (a Cmd shortcut the menu bar answers) or `shown` (a plain key the page answers, which still types in a text field; never one of the musical-typing letters `A`–`L`, `;`, `'`, `W E T Y U O P`, `Z`, `X`; a letter waits while the piano roll has the focus, since its letters play notes there), and `enabled`/`checked` if it has them. Mark it `field: true` if it changes the project and its Cmd shortcut should go to a text field that has focus instead (Cmd+Backspace deletes text there, not the track). Then put `item('id')` in the shared menus in `packages/ui/src/menu-bar.ts` (or the File menu in `apps/web/src/menu-bar.ts`) and in any right-click menu in `packages/ui/src/context-menus.ts` it belongs in.

## SoundFont libraries

| Library | Folder | Size | License |
|---|---|---|---|
| GeneralUser GS 2.0.3 | `soundfonts/GeneralUser-GS/` | 32 MB | GeneralUser GS License v2.0: free for commercial music and software |
| FluidR3_GM | `soundfonts/FluidR3_GM/` | 148 MB | MIT |
| MuseScore_General 0.2 | `soundfonts/MuseScore_General/` | 216 MB | MIT; keep its credits in any derivative |

`soundfonts/` is ignored by git; `just soundfonts` runs `tools/fetch-soundfonts.sh`, which
downloads every library (or the ones named, like `just soundfonts generaluser`) that isn't on disk
yet, with its license file next to its `.sf2`. `just package-desktop` runs it for GeneralUser GS only,
and the release workflow runs it once per release, in its own job, and hands the file to each platform's
build. A release build downloads the other two itself (`soundfonts.rs`). The web
deploy doesn't download any: the server keeps its copies, and the deploy leaves them alone, so a new or
updated library is copied to the server by hand. Checks and tests never download them. The libraries and their folders are listed in
`packages/audio/src/soundfont-libraries-data.ts`.

### Adding or replacing a library

1. Put the `.sf2` and its license file in `soundfonts/<folder>/`, and add the download to
   `tools/fetch-soundfonts.sh`, so `just soundfonts` fetches it too (and copy it to the web server), and to `LIBRARIES`
   in `apps/desktop/src-tauri/src/soundfonts.rs`, so a release build can download it.
2. Add the library to `LIBRARY_SOURCES` in `packages/audio/src/soundfont-libraries-data.ts`.
3. Run `just catalog` to regenerate `packages/audio/src/soundfont-catalog-data.ts`, the list of every
   file and preset that lets the instrument menu load without the files.
4. Run `just check` and `just test`.

### Chip instruments

The chip instruments aren't a file. `packages/lib/src/chip-synth.ts` builds them in memory the first time
one is played: pulse waves at the NES's 12.5%, 25% and 50% widths, a pulse-width sweep, triangle,
saw and sine, each stored with only the harmonics its notes can play cleanly, and drum kits made
from NES-style LFSR noise and falling tones. They come with every library, listed under
"Chip · built in" (melodic on bank 64, kits on bank 192). A song uses them with `sound: 'chip'`.
The Chiptune genre sets that.

To change how they sound, edit `packages/audio/src/chip-instruments-data.ts`; the fields are documented
at the top of `chip-synth.ts`:

- `wave`: the shape. `steps` quantises it, like the NES triangle's 16 levels. `dpcm` plays the
  cycle through the NES sample channel's delta coding (a counter stepping 2 a clock), for the
  gritty DPCM Bass; fewer clocks a cycle is grittier.
- `soft`: how far the upper harmonics are rolled off. 0 is the raw chip; 0.3–0.6 is the modern sound.
- `layers`: detuned, panned or octave copies, for width.
- `env`: attack, decay, sustain and release.
- `filter`: a low-pass, optionally swept for a pluck.
- `velocityTone: false`: soft notes are quieter but not darker.
- A kit drum's `dpcm` is the sample-channel rate its hit is delta-coded at. The DPCM Kit (kit
  program 2) has its kick, snare, clap and toms on the sample channel and its hats on the noise
  channel, as the later NES soundtracks did.

Keep each program in its General MIDI family (80–87 leads, 38–39 bass, 88–95 pads), so
Humanize's vibrato, slide and scoop rules still pick it up. `CHIP_ROLES` is the instrument each part
falls back to when the band names one the chip bank doesn't have.

## Adding to the interface

The interface lives in `packages/ui/src/`: the state as signals in `store.ts`, what the controls do in
`document.ts` (open, save, New and `edit`), `player.ts`, `recording.ts` and `live.ts`, and the
views in `components/`. A view reads signals and calls actions; it doesn't touch the audio engine
itself. Every change to the project goes through `edit(p => …)` with one of the pure
edits in `packages/daw/src/` (`project.ts`, `timeline.ts`, `note-edits.ts`), so it can be undone; add a new edit there, with a test. DAW logic that isn't about
songs goes in `packages/daw/`; music logic goes in `packages/sketch/` or `packages/perform/`, which know nothing of the interface,
and content goes in a `*-data.js` file with a test. Show a control only when there is code behind
it. The full rules are in [architecture.md](architecture.md#rules).
