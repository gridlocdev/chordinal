// What the desktop app keeps of work that isn't saved yet, so a crash of the page, the app or the Mac doesn't lose it:
// here, the audio files of a project with no folder, and the sound of a recording as it comes in. recovery.ts keeps the
// project itself, and brings everything back at the next start. In a browser nothing is kept.
import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { StampedBlock } from '@chordinal/lib';
import { nativeBridge } from './platform/native-bridge.ts';
import type { ChordinalNative, UnsavedFolder, UnsavedTake } from './platform/native-bridge.ts';
import { errorText } from './errors.ts';

const native = nativeBridge()?.unsaved;
const BATCH = 0.5; // seconds of a recording sent at a time: the most a crash can lose

let turn: Promise<void> = Promise.resolve();
/** asks the desktop app for something, after everything asked before it */
export function keepSafe(work: (native: ChordinalNative['unsaved']) => Promise<void>): void {
  if (!native) return;
  turn = turn
    .then(() => work(native))
    .catch((e: unknown) => console.error('keeping unsaved work:', errorText(e)));
}

/** whether the folders hold files that aren't in a project's own folder yet */
export const filesWaiting: Signal<Record<UnsavedFolder, boolean>> = signal({ samples: false, audio: false });

/** an audio file of a project that has no folder */
export function keepFile(folder: UnsavedFolder, name: string, bytes: Uint8Array): void {
  filesWaiting.value = { ...filesWaiting.peek(), [folder]: true };
  keepSafe((n) => n.keepFile(folder, name, bytes));
}

/** the project has its files in its own folder now, or another took its place */
export function forgetFiles(folder: UnsavedFolder): void {
  if (!filesWaiting.peek()[folder]) return;
  filesWaiting.value = { ...filesWaiting.peek(), [folder]: false };
  keepSafe((n) => n.forgetFiles(folder));
}

/** the recording under way, or null once it's in the project or given up */
export const takeUnderWay: Signal<UnsavedTake | null> = signal(null);
let heard: StampedBlock[] = [];

export function takeStarted(about: UnsavedTake): void {
  heard = [];
  keepSafe((n) => n.startTake(about));
  takeUnderWay.value = about;
}

/** sound from the microphone, as it comes in */
export function takeHeard(samples: Float32Array, time: number): void {
  const take = takeUnderWay.peek();
  if (!native || !take) return;
  heard.push({ samples, time });
  if (heard.reduce((n, b) => n + b.samples.length, 0) < take.rate * BATCH) return;
  const bytes = packBlocks(heard);
  heard = [];
  keepSafe((n) => n.addToTake(bytes));
}

/** the recording is over; recovery.ts lets go of its sound once the project with it is kept */
export function takeEnded(): void {
  heard = [];
  takeUnderWay.value = null;
}

const HEAD = 12; // bytes before each block's samples: its time (f64) and how many samples (u32)

/** blocks as bytes, each after its time and length */
export function packBlocks(blocks: readonly StampedBlock[]): Uint8Array {
  const out = new Uint8Array(blocks.reduce((n, b) => n + HEAD + b.samples.length * 4, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const { samples, time } of blocks) {
    view.setFloat64(at, time, true);
    view.setUint32(at + 8, samples.length, true);
    out.set(new Uint8Array(samples.buffer, samples.byteOffset, samples.byteLength), at + HEAD);
    at += HEAD + samples.byteLength;
  }
  return out;
}

/** the blocks in some bytes; one cut short by a crash is left out */
export function unpackBlocks(bytes: Uint8Array): StampedBlock[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const blocks: StampedBlock[] = [];
  for (let at = 0; at + HEAD <= bytes.length;) {
    const time = view.getFloat64(at, true),
      length = view.getUint32(at + 8, true) * 4,
      from = at + HEAD;
    if (from + length > bytes.length) break;
    blocks.push({ samples: new Float32Array(bytes.slice(from, from + length).buffer), time });
    at = from + length;
  }
  return blocks;
}
