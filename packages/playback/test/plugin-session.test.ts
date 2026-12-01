// A track's plugin (PRD §19) on a fake bridge and a fake offline context: the notes reach the helper on their exact
// frame, an offline render's steps are rendered end to end and played where they fall, and a change in the plugin's
// window is read back once as the track's new state.
import { test } from 'vitest';
import assert from 'node:assert/strict';
import {
  audioEngine,
  createPluginInstrument,
  openPlugin,
  keepPlugins,
  onPluginKey,
  setPluginBridge,
} from '@chordinal/playback';

const RATE = 48000;

/** a render request's start, length and notes, as plugin.ts writes them */
function readRender(body: Uint8Array) {
  const v = new DataView(body.buffer, body.byteOffset, body.byteLength);
  const start = Number(v.getBigInt64(0, true)),
    frames = v.getUint32(8, true),
    n = v.getUint32(12, true);
  const notes = Array.from({ length: n }, (_, i) => ({
    offset: v.getUint32(16 + i * 12, true),
    on: v.getUint8(20 + i * 12) === 1,
    key: v.getUint8(22 + i * 12),
  }));
  return { start, frames, notes };
}

/** an audio reply of `frames` stereo frames, all 0.5 */
function audioReply(start: number, frames: number) {
  const v = new DataView(new ArrayBuffer(16 + frames * 8));
  v.setBigInt64(0, BigInt(start), true);
  v.setUint32(8, frames, true);
  v.setUint32(12, 2, true);
  for (let i = 0; i < frames * 2; i++) v.setFloat32(16 + i * 4, 0.5, true);
  return { type: 101, body: new Uint8Array(v.buffer) };
}

// the parts of Web Audio plugin.ts touches, on a context that only records the buffers started
class FakeOffline {
  sampleRate = RATE;
  currentTime = 0;
  started: { at: number; frames: number }[] = [];
  createBuffer = (_c: number, frames: number) => ({ length: frames, copyToChannel() {} });
}
class FakeNode {
  context: FakeOffline;
  buffer?: { length: number };
  onended: (() => void) | null = null;
  constructor(ctx: FakeOffline, opts?: { buffer: { length: number } }) {
    this.context = ctx;
    this.buffer = opts?.buffer;
  }
  connect() {}
  disconnect() {}
  start(at: number) {
    this.context.started.push({ at, frames: this.buffer?.length ?? 0 });
  }
}
Object.assign(globalThis, {
  OfflineAudioContext: FakeOffline,
  GainNode: FakeNode,
  AudioBufferSourceNode: FakeNode,
});

test('an offline render plays a plugin track end to end, its notes on their frames, and keeps its new state', async () => {
  const requests: { type: number; body: Uint8Array }[] = [];
  let notice: (id: string, type: number, body: Uint8Array) => void = () => {};
  const states: string[] = [];
  let reads = 0;
  setPluginBridge(
    {
      open: () => Promise.resolve(JSON.stringify({ name: 'Fake Synth', instrument: true })),
      call: (_id, type, body) => {
        requests.push({ type, body });
        if (type === 1) {
          const r = readRender(body);
          return Promise.resolve(audioReply(r.start, r.frames));
        }
        if (type === 2) return Promise.resolve({ type: 102, body: new Uint8Array([1, 2, ++reads]) });
        return Promise.resolve({ type: 103, body: new Uint8Array() });
      },
      close: () => Promise.resolve(),
      onNotice: (fn) => {
        notice = fn;
      },
    },
    (_track, state) => states.push(state),
  );
  await openPlugin('t1', { bundle: '/Library/Audio/Plug-Ins/VST3/Fake.vst3', id: 'ABC', name: 'Fake' }, RATE);
  const ctx = new FakeOffline();
  const into = new FakeNode(ctx) as unknown as AudioNode;
  const synth = createPluginInstrument('t1', into);
  synth.noteOn(60, 127, 0.25);
  synth.noteOff(60, false, 0.5);

  // the render's start and two pauses, as audioEngine.render steps through them
  for (const until of [0.1, 0.2, 0.6]) for (const step of audioEngine.renderSteps) await step(until);
  audioEngine.renderSteps.clear();

  const renders = requests.filter((r) => r.type === 1).map((r) => readRender(r.body));
  assert.equal(requests[1]?.type, 7, 'the plugin starts afresh before the render');
  assert.deepEqual(
    renders.map((r) => [r.start, r.frames]),
    [
      [0, 4800],
      [4800, 4800],
      [9600, 19200],
    ],
    'each step renders on from the last',
  );
  assert.deepEqual(renders[2]?.notes, [
    { offset: 12000 - 9600, on: true, key: 60 },
    { offset: 24000 - 9600, on: false, key: 60 },
  ]);
  assert.deepEqual(
    ctx.started.map((s) => [Math.round(s.at * RATE), s.frames]),
    [
      [0, 4800],
      [4800, 4800],
      [9600, 19200],
    ],
    'each stretch plays where it falls',
  );

  // a setting moved in the plugin's window: its state is read once, after a pause, and kept
  notice('t1', 110, new Uint8Array());
  notice('t1', 110, new Uint8Array());
  await new Promise((r) => setTimeout(r, 900));
  assert.deepEqual(states, ['AQIC'], 'the state read after the change, once');
  keepPlugins([]);
});

test("a note key typed in a plugin's window is passed on, and nothing else is", () => {
  let notice: (id: string, type: number, body: Uint8Array) => void = () => {};
  setPluginBridge(
    {
      open: () => Promise.resolve('{}'),
      call: () => Promise.resolve({ type: 103, body: new Uint8Array() }),
      close: () => Promise.resolve(),
      onNotice: (fn) => {
        notice = fn;
      },
    },
    () => {},
  );
  const keys: string[] = [];
  onPluginKey((what, code) => keys.push(`${what} ${code}`));
  const text = (t: string) => new TextEncoder().encode(t);
  notice('t1', 113, text('down KeyA'));
  notice('t1', 113, text('repeat KeyA'));
  notice('t1', 113, text('up KeyA'));
  notice('t1', 113, text('sideways KeyA'));
  notice('t1', 110, text('down KeyS'));
  assert.deepEqual(keys, ['down KeyA', 'repeat KeyA', 'up KeyA']);
});
