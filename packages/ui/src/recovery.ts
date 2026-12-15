// Work that wasn't saved when the page, the app or the Mac went down, brought back at the next start (desktop only).
// While the project has changes that aren't saved, or a recording is under way, the desktop app holds a copy: the
// project (here), its audio files and the recording's sound (unsaved-work.ts). Closing the window the usual way removes it.
import { effect } from '@preact/signals';
import { writeProject } from '@chordinal/daw';
import type { Project } from '@chordinal/daw';
import { takeSamples } from '@chordinal/lib';
import { nativeBridge } from './platform/native-bridge.ts';
import type { UnsavedTake } from './platform/native-bridge.ts';
import { classifyFile } from './store/classify-file.ts';
import { dirty, notify, project, projectName } from './store.ts';
import { openUnsaved, savedVersion } from './document.ts';
import { restoreSamples } from './sample-files.ts';
import { audioFiles } from './audio-files.ts';
import { placeAudioTake } from './audio-recording.ts';
import { placeMelodyTake, takeNotes } from './recording.ts';
import { filesWaiting, keepSafe, takeUnderWay, unpackBlocks } from './unsaved-work.ts';
import { errorText } from './errors.ts';

const EVERY = 1000; // ms between copies while the project is being changed: the most a crash can lose

/** opens what the last page left unsaved, as it was: a project with changes to save. Resolves to whether there was any. */
export async function recover(): Promise<boolean> {
  const native = nativeBridge()?.unsaved;
  const left = await native?.left().catch((e: unknown) => {
    notify(`Couldn't look for unsaved work: ${errorText(e)}`, 'error');
    return null;
  });
  if (!native || !left) return false;
  const file = classifyFile(left.project.text);
  if (file.kind !== 'project') {
    notify(`Couldn't bring back the unsaved work: ${file.message}`, 'error');
    return false;
  }
  const files = { samples: new Map<string, Uint8Array>(), audio: new Map<string, Uint8Array>() };
  for (const [folder, name] of left.files) files[folder].set(name, await native.readFile(folder, name));
  await openUnsaved(file.project, left.folder, left.project.version);
  kept = project.peek();
  keptName = left.folder;
  // a project that has a folder was being saved there for the first time: its files go along
  await restoreSamples(files.samples, left.folder);
  await audioFiles.restore(files.audio, left.folder);
  if (left.take) {
    await bringBackTake(left.take, left.project.played, await native.readTake());
    // another crash must find it once: in the project, and then no longer beside it
    keepProject();
    keepSafe((n) => n.endTake());
  }
  notify('Chordinal closed before this was saved. It’s back as it was: save it to keep it.');
  return true;
}

async function bringBackTake(
  take: UnsavedTake,
  played: Parameters<typeof placeMelodyTake>[1],
  sound: Uint8Array,
) {
  const samples = takeSamples(unpackBlocks(sound), take.from, take.rate);
  if (take.kind === 'audio') await placeAudioTake(take.track, take.start, samples, take.rate);
  else await placeMelodyTake(take, played, samples);
}

/** the project as it was last handed over */
let kept: Project | null = null;
let keptName = '';
let timer: ReturnType<typeof setTimeout> | undefined;
/** the desktop app holds a recording */
let holdsTake = false;

function keepProject(): void {
  clearTimeout(timer);
  timer = undefined;
  const p = project.peek(),
    copy = {
      dir: projectName.peek(),
      version: savedVersion(),
      text: writeProject(p),
      played: takeNotes.peek(),
    };
  kept = p;
  keepSafe((n) => n.keep(copy));
}

/** from now on, keeps a copy of whatever isn't saved */
export function startRecovery(): void {
  if (!nativeBridge()) return;
  effect(() => {
    const waiting = filesWaiting.value;
    const recording = !!takeUnderWay.value;
    // each is read every time, so that each runs this again when it changes
    const [unsavedChanges, now, name, notes] = [
      dirty.value,
      project.value,
      projectName.value,
      takeNotes.value,
    ];
    const unsaved = unsavedChanges || recording || waiting.samples || waiting.audio;
    const changed = now !== kept || name !== keptName || notes.length > 0;
    keptName = name;
    if (!unsaved) {
      clearTimeout(timer);
      timer = undefined;
      if (kept) keepSafe((n) => n.drop());
      kept = null;
    } else if (recording !== holdsTake) keepProject();
    else if (changed) timer ??= setTimeout(keepProject, EVERY);
    // its sound goes only now that the project with what came of it is kept
    if (holdsTake && !recording) keepSafe((n) => n.endTake());
    holdsTake = recording;
  });
}
