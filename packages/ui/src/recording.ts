// Audio to notes: ● (or R) records a melody from the microphone (sung, hummed, played) into a new clip on the selected track, from the bar the playhead
// is in, with a bar's count-in and a click at the project's tempo. Keys played meanwhile, on the computer keyboard or
// a MIDI keyboard, are recorded instead of the microphone, into the clip the take starts in (the selected one first;
// a pattern's other clips share them), and need no microphone. Audio files dropped on a track are read the same way. A saved project keeps its takes' audio in <project folder>/takes/.
// A clip read from audio keeps that audio while the project is open, so Convert Audio Again can read it once more with
// another grid, snapped to the key or more or less sensitive, without recording it again.
import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import { mic } from '@chordinal/playback';
import { place } from './place.ts';
import { trackPitch } from '@chordinal/lib';
import { guessKeys } from '@chordinal/lib';
import { pitchName, MODES } from '@chordinal/lib';
import { encodeWav } from '@chordinal/lib';
import { bpmAt } from '@chordinal/lib';
import type { Mode, NamedKey } from '@chordinal/lib';
import { barAt, meterAt, isAudioTrack } from '@chordinal/daw';
import { makeTrack, addTrack, addClip, updateClip, newId, findClip } from '@chordinal/daw';
import type { MeterChange, Note } from '@chordinal/daw';
import { startRecording, takeBlock, updateRecording, stopRecording, keyBeat } from '@chordinal/playback';
import type { MicTake, Recording } from '@chordinal/playback';
import { analyse, playedNotes, recordInto, pitchFloor, snapToKey, CONVERT_DEFAULTS } from '@chordinal/sketch';
import type { ConvertOptions } from '@chordinal/sketch';
import type { Frame } from '@chordinal/lib';
import { audioEngine } from '@chordinal/playback';
import { onPlayed } from './live.ts';
import type { PlayedKey } from './live.ts';
import { takingKeys } from './focus.ts';
import {
  project,
  projectName,
  selected,
  selectedClip,
  beat,
  status,
  statusTone,
  notify,
  settings,
} from './store.ts';
import { edit, projectShown } from './document.ts';
import { stop } from './player.ts';
import { errorText } from './errors.ts';
import { audioTake, finishAudio, recordAudio } from './audio-recording.ts';
import { takeEnded, takeHeard, takeStarted } from './unsaved-work.ts';
import type { UnsavedTake } from './platform/native-bridge.ts';

const MELODY = { name: 'Melody', instrument: { bank: 0, program: 73 } }; // a flute
const VELOCITY = 90;
const DEFAULT_SIG = '4/4'; // a project always has a meter; this is only for one that somehow has none

/** a key played during a melody take, at its beat in the take */
export interface RecordedKey extends PlayedKey {
  beat: number;
}

/** the take being recorded: its track, its start beat, and the recording */
export interface Take {
  track: string;
  start: number;
  rec: Recording;
  played: RecordedKey[];
  unhear: () => unknown;
  mic: boolean;
}

/** the take being recorded: { track, start (beat), rec }, for the views to show. It
 * changes only as a take starts and stops: `rec` fills in place, and the lane redraws as the playhead moves. */
export const recording: Signal<Take | null> = signal(null);
let frame = 0;

/** the notes of the melody take being recorded so far, in the project's beats: the keys played (a key still held
 * runs to the playhead), else what the mic has heard. The arrangement and the piano roll draw them as they come in. */
export const takeNotes: Signal<Note[]> = signal([]);

/** a melody take's notes so far, in the project's beats */
function notesSoFar(r: Take): Note[] {
  const notes = r.played.length
    ? playedNotes(r.played, keyBeat(r.rec, takeClock.now(), takeClock.latency()))
    : r.rec.notes
        .filter((n) => n.beat >= 0)
        .map((n) => ({ beat: n.beat, beats: n.beats, key: n.key, vel: VELOCITY }));
  return notes.map((n) => ({ ...n, beat: r.start + n.beat }));
}

/** whether two lists of notes would draw the same */
const sameNotes = (a: Note[], b: Note[]) =>
  a.length === b.length &&
  a.every((n, i) => n.key === b[i]?.key && n.beat === b[i].beat && n.beats === b[i].beats);

/** counts the takes kept, so the list of them knows to look again */
export const takesKept: Signal<number> = signal(0);

/** the context's output latency in seconds, 0 when the browser doesn't say (or the context is offline) */
function outputLatency(): number {
  const ctx = audioEngine.context;
  return ('outputLatency' in ctx && ctx.outputLatency) || 0;
}

/** the audio clock that times played keys against a take: its time now (s) and its output latency (s). Tests replace
 * it, since Node has no audio. */
export const takeClock = { now: (): number => audioEngine.context.currentTime, latency: outputLatency };

const isMode = (m: string): m is Mode => Object.hasOwn(MODES, m);
const sigAt = (meters: MeterChange[], at: number) => meterAt(meters, at)?.sig ?? DEFAULT_SIG;

/** the key the project is in, or the likeliest for some notes */
export function keyFor(notes: { key: number; beats: number }[]): NamedKey {
  const k = project.value.key;
  if (k && isMode(k.mode)) return { key: pitchName(k.tonic, true), tonic: k.tonic, mode: k.mode };
  return (notes.length ? guessKeys(notes)[0] : undefined) ?? { key: 'C', tonic: 0, mode: 'major' };
}

/** the selected track, or a new melody track */
function targetTrack(): string {
  const sel = selected.value;
  if (sel !== null && project.value.tracks.some((t) => t.id === sel)) return sel;
  let id = '';
  edit((p) => {
    const t = makeTrack(p, MELODY);
    id = t.id;
    return addTrack(p, t);
  });
  selected.value = id;
  return id;
}

// ── audio to notes ─────────────────────────────────────────────────────────────────────────────────────────────────

/** recorded or dropped audio a clip was read from: the sound, the tempo and meter it was read at, the click's downbeat
 * (null: none), its name for notices, and the project it belongs to (projectShown) */
export interface AudioSource {
  samples: Float32Array;
  rate: number;
  tempo: number;
  meter: string;
  downbeat: number | null;
  label: string;
  shown: number;
}

/** the audio each clip read from audio came from, by clip id, while its project is open */
const sources = new Map<string, AudioSource>();

/** how the last audio was converted, used for the next take too; kept while the app is open */
export const convertChoices: Signal<ConvertOptions> = signal({ ...CONVERT_DEFAULTS });

/** the clip Convert Audio Again is open on, or null */
export const convertDialog: Signal<{ track: string; clip: string } | null> = signal(null);

/** the audio a clip was read from, if it's still there to read again */
export function sourceOf(trackId: string, clipId: string): AudioSource | null {
  const src = sources.get(clipId);
  return src && src.shown === projectShown() && findClip(project.value, trackId, clipId) ? src : null;
}

/** audio read into notes, in beats from where it starts; `frames` when they're already tracked at the default floor */
function readAudio(src: AudioSource, o: ConvertOptions, frames?: Frame[]): Note[] {
  const fresh = !frames || o.sensitivity !== CONVERT_DEFAULTS.sensitivity;
  const take = analyse(
    {
      kind: 'melody',
      samples: src.samples,
      rate: src.rate,
      frames: fresh ? trackPitch(src.samples, src.rate, { floor: pitchFloor(o.sensitivity) }) : frames,
      tempo: src.tempo,
      meter: src.meter,
      downbeat: src.downbeat,
    },
    'auto',
    o,
  );
  const read = take.notes.filter((n) => n.beat >= 0);
  const k = keyFor(read);
  return (o.snap ? snapToKey(read, k.tonic, MODES[k.mode]) : read).map((n) => ({
    beat: n.beat,
    beats: n.beats,
    key: n.key,
    vel: VELOCITY,
  }));
}

/** whole bars from `start` that hold some notes */
function barsFor(start: number, notes: Note[]): number {
  const bpb = barAt(project.value.meters, start).beatsPerBar;
  return Math.max(1, Math.ceil(Math.max(...notes.map((n) => n.beat + n.beats)) / bpb - 1e-6)) * bpb;
}

/** audio read into notes as a new clip from a bar on a track, with the last choices; returns the clip's id, or '' when
 * no notes were heard */
export function placeAudio(
  trackId: string,
  start: number,
  audio: Omit<AudioSource, 'shown'>,
  frames?: Frame[],
): string {
  const src = { ...audio, shown: projectShown() };
  const notes = readAudio(src, convertChoices.value, frames);
  if (!notes.length) {
    notify(`No notes heard in ${src.label}.`);
    return '';
  }
  let clip = '';
  edit((p) => {
    clip = newId(p, 'c');
    return addClip(p, trackId, { id: clip, start, beats: barsFor(start, notes), notes });
  });
  sources.set(clip, src);
  selectedClip.value = { track: trackId, clip };
  notify(`${notes.length} notes from ${src.label}`);
  return clip;
}

/** a clip read from audio read again with other choices, which become the last ones: its notes replaced, and it grows
 * by whole bars if they need more room; one undo step */
export function convertAgain(trackId: string, clipId: string, o: ConvertOptions): void {
  const src = sourceOf(trackId, clipId);
  if (!src) return;
  convertChoices.value = o;
  const notes = readAudio(src, o);
  edit((p) =>
    updateClip(p, trackId, clipId, (c) => ({
      ...c,
      notes,
      beats: notes.length ? Math.max(c.beats, barsFor(c.start, notes)) : c.beats,
    })),
  );
  notify(notes.length ? `${notes.length} notes from ${src.label}` : `No notes heard in ${src.label}.`);
}

/** notes played on the keys during a take: into the clip under its start (the selected one first), else a new clip;
 * returns that clip's start */
function placePlayed(trackId: string, start: number, notes: Note[]): number {
  let clip = '';
  edit((p) => {
    const sel = selectedClip.value;
    const out = recordInto(p, trackId, start, notes, sel?.track === trackId ? sel.clip : null);
    clip = out.clip;
    return out.project;
  });
  selectedClip.value = { track: trackId, clip };
  notify(`${notes.length} played note${notes.length === 1 ? '' : 's'} recorded`);
  return findClip(project.value, trackId, clip)?.start ?? start;
}

/** keeps a take's audio beside a saved project */
async function keepAudio(take: Pick<MicTake, 'samples' | 'rate'>): Promise<string> {
  const name = projectName.value;
  if (!name) return '';
  const files = await place.files.takes(name).catch((): string[] => []);
  const n = Math.max(0, ...files.map((f) => Number(/^take-(\d+)\.wav$/.exec(f)?.[1] ?? 0))) + 1;
  await place.files.writeTake(name, `take-${n}.wav`, encodeWav(take.samples, take.rate));
  takesKept.value++;
  return `take-${n}.wav`;
}

// ── recording ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** whether a take is being recorded: a melody, or audio onto an audio track */
export const isRecording = (): boolean => !!recording.value || !!audioTake.value;

/** a melody on the selected track, or audio onto it when it's an audio track (PRD §16.7); again to stop */
export async function record(): Promise<void> {
  const sel = project.value.tracks.find((t) => t.id === selected.value);
  if (audioTake.value || (!recording.value && sel && isAudioTrack(sel)))
    return recordAudio(audioTake.value?.track ?? sel?.id ?? '');
  if (recording.value) {
    void finish();
    return;
  }
  // nothing plays while recording: the band leaking into the mic would be heard as notes
  stop();
  let heard = '';
  try {
    // also while it's on, for a monitor or after a take on an audio track: its sound comes here from now on
    await mic.start((samples, time) => {
      if (!recording.value) return;
      takeBlock(recording.value.rec, samples, time);
      takeHeard(samples, time);
    });
  } catch (e) {
    // a melody can still be played on the keys
    heard = `No microphone: ${errorText(e)}.`;
    if (!hasAudio()) {
      notify(`${heard} You can still drop audio files on a track.`, 'error');
      return;
    }
  }
  if (recording.value) return;
  const p = project.value;
  const at = barAt(p.meters, beat.value).start;
  const track = targetTrack();
  const rec = startRecording({
    kind: 'melody',
    tempo: Math.round(bpmAt(p.tempoMap, at)),
    meter: sigAt(p.meters, at),
    click: settings.value.click,
  });
  // keys played during a melody take (the computer keyboard or a MIDI keyboard) are kept, at their beats in it
  const played: RecordedKey[] = [];
  const unhear = onPlayed((e) => played.push({ ...e, beat: keyBeat(rec, e.time, takeClock.latency()) }));
  takingKeys.value = true;
  recording.value = { track, start: at, rec, played, unhear, mic: !heard };
  takeStarted({
    kind: 'melody',
    track,
    start: at,
    from: rec.start,
    rate: rec.rate,
    tempo: rec.tempo,
    meter: rec.meter,
    downbeat: rec.origin,
  });
  const doing = heard ? `${heard} Recording the keys you play…` : 'Recording…';
  notify(doing, 'busy');
  const step = () => {
    const r = recording.value;
    if (!r) return;
    if (!updateRecording(r.rec)) {
      void finish();
      return;
    }
    // the playhead follows the take as heard, from its bar once the count-in is over
    beat.value = r.start + Math.max(0, (r.rec.playhead - r.rec.origin) / r.rec.beatSec);
    const notes = notesSoFar(r);
    if (!sameNotes(notes, takeNotes.value)) takeNotes.value = notes;
    notify(r.rec.countIn ? `Count-in: ${r.rec.countIn}` : doing, 'busy');
    frame = requestAnimationFrame(step);
  };
  step();
}

/** whether there's any sound at all to time a take on (none where Web Audio is missing) */
function hasAudio(): boolean {
  try {
    return !!audioEngine.context;
  } catch {
    return false;
  }
}

/** stops recording and reads the take */
export async function finish(): Promise<void> {
  const r = recording.value;
  if (!r) return;
  try {
    await readTake(r);
  } finally {
    takeEnded();
  }
}

/** ends the take under way, whichever kind it is, and keeps it: the window is closing */
export const endTake = (): Promise<void> => (audioTake.value ? finishAudio() : finish());

/** a melody take a crash cut short, read as if it had been stopped there: the notes played on the keys, else its sound */
export async function placeMelodyTake(
  take: UnsavedTake,
  played: Note[],
  samples: Float32Array<ArrayBuffer>,
): Promise<void> {
  const { track, start, rate, tempo, meter = DEFAULT_SIG, downbeat = 0 } = take;
  if (played.length) beat.value = placePlayed(track, start, played);
  else if (tempo && samples.length >= rate * (downbeat + 0.5)) {
    placeAudio(track, start, { samples, rate, tempo, meter, downbeat, label: 'the take' });
    await keepAudio({ samples, rate });
  }
}

async function readTake(r: Take): Promise<void> {
  cancelAnimationFrame(frame);
  recording.value = null;
  takeNotes.value = [];
  takingKeys.value = false;
  r.unhear();
  // the playhead goes back to the start of the clip the take went into (or of the take, when nothing was kept)
  beat.value = r.start;
  // keys played win over the mic, which heard them clicking
  const notes = playedNotes(r.played, keyBeat(r.rec, takeClock.now(), takeClock.latency()));
  if (notes.length) {
    beat.value = placePlayed(r.track, r.start, notes);
    return;
  }
  if (!r.mic) {
    notify('No keys were played in that take.');
    return;
  }
  const take = stopRecording(r.rec);
  if (!take) {
    notify('That take was too short to read.');
    return;
  }
  // a melody take from the mic always has its downbeat
  placeAudio(
    r.track,
    r.start,
    {
      samples: take.samples,
      rate: take.rate,
      tempo: take.tempo,
      meter: take.meter,
      downbeat: take.downbeat ?? null,
      label: 'the take',
    },
    take.frames,
  );
  const file = await keepAudio(take).catch((e: unknown) => {
    notify(errorText(e), 'error');
    return '';
  });
  if (file) notify(`${status.value} · audio kept in takes/${file}`, statusTone.value);
}

/** audio files dropped on a track: each read as a recorded melody at the project's tempo, in a clip from the bar at `at` */
export async function dropAudio(trackId: string, files: Iterable<File>, at: number): Promise<void> {
  selected.value = trackId;
  let start = barAt(project.value.meters, at).start;
  for (const file of files) {
    notify(`Reading ${file.name}…`, 'busy');
    try {
      const { samples, rate } = await mic.decode(await file.arrayBuffer());
      const p = project.value;
      const clip = placeAudio(trackId, start, {
        samples,
        rate,
        tempo: Math.round(bpmAt(p.tempoMap, start)),
        meter: sigAt(p.meters, start),
        downbeat: null,
        label: file.name,
      });
      const c = clip && findClip(project.value, trackId, clip);
      if (c) start = c.start + c.beats;
    } catch (err) {
      notify(`${file.name}: ${errorText(err)}`, 'error');
    }
  }
}

/** a take kept with the project, read again onto a track at `at` */
export async function dropTake(trackId: string, file: string, at: number): Promise<void> {
  const name = projectName.value;
  if (!name) return;
  const bytes = await place.files.readTake(name, file).catch((e: unknown) => {
    notify(errorText(e), 'error');
    return null;
  });
  if (bytes) await dropAudio(trackId, [new File([bytes], file, { type: 'audio/wav' })], at);
}
