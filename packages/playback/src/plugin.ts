// VST3 plugins (PRD §19): an instrument playing a track, or an effect in a track's (or the master's) chain. Each plugin
// runs in its own helper process (apps/vst-host), reached through the desktop app's bridge; in a browser there is none,
// and a plugin track plays nothing while a plugin effect passes its sound through.
//
// Each plugin is one session, kept while the project uses it, under its key: the track's id for an instrument, and
// effectKey(owner, insert) for an effect.
//
// An instrument's session A session renders ahead of the audio clock: it
// asks the helper for the next stretch of audio with the notes that fall in it, at their exact frames, and plays what
// comes back as buffers laid end to end. Live, it keeps LOOKAHEAD seconds ready, so a note played on the keyboard
// sounds that much late and a scheduled one sounds on its frame. An offline render (an export) pauses at each step
// (audioEngine.render) and the session renders up to the next one before it goes on.
//
// An effect's sound goes through an AudioWorklet (FX_WORKLET) that hands it to the main thread in CHUNK-frame pieces;
// each is sent to the helper, and what comes back plays FX_DELAY frames after it went in. The effect reports that
// delay (and the plugin's own) as its latency, and the mixer holds every other track back by as much (mixer.ts), so the
// mix stays together. Offline, the delay is a render step longer, so at each pause the stretch up to the next one has
// already been through the helper. A quiet input stops being sent once the effect's tail has had FX_TAIL seconds.
//
// The frames are wire.h's: a render request is { i64 start, u32 frames, u32 notes, notes { u32 offset, u8 on, u8
// channel, u8 key, u8 pad, f32 velocity }, u32 params, params { u32 id, u32 offset, f64 value }, u32 inputs, inputs
// × frames f32 }, and its reply { i64 start, u32 frames, u32 channels, channels × frames f32 }.
import { audioEngine } from './audio-engine.ts';
import type { Instrument } from './soundfont.ts';

/** the desktop app's plugin bridge (ChordinalNative.plugins) */
export interface PluginBridge {
  open(id: string, bundle: string, classId: string, rate: number, block: number): Promise<string>;
  call(id: string, type: number, body: Uint8Array): Promise<{ type: number; body: Uint8Array }>;
  close(id: string): Promise<void>;
  onNotice(fn: (id: string, type: number, body: Uint8Array) => void): void;
}

/** a track's plugin as saved: its bundle, its class id, its name, and its state (base64) once it has one */
export interface PluginSettings {
  bundle: string;
  id: string;
  name: string;
  vendor?: string;
  state?: string;
}

const In = { render: 1, getState: 2, setState: 3, openEditor: 5, closeEditor: 6, reset: 7 } as const;
const Out = { paramEdit: 110, dirty: 111, key: 113, error: 199 } as const;

const BLOCK = 512; // the most the plugin is asked for at once
const LIVE_CHUNK = 256; // frames rendered per live request
const LOOKAHEAD = 0.04; // seconds kept rendered ahead of the clock, live
const IDLE = 0.5; // seconds of silence after the last note before a session stops rendering
const STATE_WAIT = 800; // ms after a change in the plugin's window before its state is read

let bridge: PluginBridge | null = null;
let stateChanged: (key: string, state: string) => void = () => {};
let keyTyped: (what: 'down' | 'repeat' | 'up', code: string) => void = () => {};

/** told of a note key ("KeyA", "KeyZ"…) pressed, held or let go in a plugin's own window, which keeps the focus there */
export function onPluginKey(fn: (what: 'down' | 'repeat' | 'up', code: string) => void): void {
  keyTyped = fn;
}
const sessions = new Map<string, Session>();

/** the key of the effect plugin that is insert `insert` of `owner` (a track's id, or the master's) */
export const effectKey = (owner: string, insert: string): string => `fx:${owner}:${insert}`;

/** what an effect key names: its owner and its insert; null for an instrument's key */
export function effectOf(key: string): { owner: string; insert: string } | null {
  if (!key.startsWith('fx:')) return null;
  const at = key.lastIndexOf(':');
  return { owner: key.slice(3, at), insert: key.slice(at + 1) };
}

/** the desktop app's bridge, and what's told of a plugin's new state (to keep in the project), by its key */
export function setPluginBridge(b: PluginBridge, onState: (key: string, state: string) => void): void {
  bridge = b;
  stateChanged = onState;
  b.onNotice((id, type, body) => {
    const s = sessions.get(id);
    if (type === Out.key) {
      const [what, code] = new TextDecoder().decode(body).split(' ');
      if ((what === 'down' || what === 'repeat' || what === 'up') && code) keyTyped(what, code);
    } else if (type !== Out.error) s?.notice(type);
    else {
      // its helper stopped (a crash): the next Play starts it again
      s?.close();
      sessions.delete(id);
    }
  });
}

/** whether plugins can play here: in the desktop app */
export const pluginsAvailable = (): boolean => bridge !== null;

const toBase64 = (bytes: Uint8Array): string => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
const textOf = (body: Uint8Array) => new TextDecoder().decode(body);

interface NoteEvent {
  frame: number;
  on: boolean;
  key: number;
  velocity: number;
}

/** one plugin, running in its helper */
class Session {
  readonly name: string;
  /** frames the plugin's own processing holds the sound back by */
  readonly latency: number;
  private events: NoteEvent[] = [];
  private frontier = 0; // the frame rendered up to, on `ctx`'s clock
  private ctx: BaseAudioContext | null = null;
  private outs: AudioNode[] = []; // the instruments playing it, the newest last: it plays into that one
  private needsReset = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  private held = new Set<number>();
  private lastEvent = 0;
  private quiet = true;
  private stateTimer: ReturnType<typeof setTimeout> | null = null;
  state: string | undefined;

  readonly key: string;
  readonly settings: PluginSettings;

  constructor(key: string, settings: PluginSettings, info: string) {
    this.key = key;
    this.settings = settings;
    const said = JSON.parse(info) as { name?: string; latency?: number };
    this.name = said.name ?? settings.name;
    this.latency = Math.max(0, said.latency ?? 0);
  }

  private async call(type: number, body: Uint8Array = new Uint8Array()): Promise<Uint8Array> {
    if (!bridge) throw new Error('plugins play in the desktop app');
    const r = await bridge.call(this.key, type, body);
    if (r.type === Out.error) throw new Error(textOf(r.body) || 'the plugin failed');
    return r.body;
  }

  async setState(state: string): Promise<void> {
    await this.call(In.setState, fromBase64(state));
    this.state = state;
  }

  async readState(): Promise<string> {
    const body = await this.call(In.getState);
    this.state = toBase64(body);
    return this.state;
  }

  openEditor = (): Promise<unknown> => this.call(In.openEditor);
  closeEditor = (): Promise<unknown> => this.call(In.closeEditor);

  /** a notice from the helper: a change in the plugin's window means a new state to keep, soon */
  notice(type: number): void {
    if (type !== Out.paramEdit && type !== Out.dirty) return;
    if (this.stateTimer) clearTimeout(this.stateTimer);
    this.stateTimer = setTimeout(() => {
      const was = this.state;
      this.readState().then(
        (s) => s !== was && stateChanged(this.key, s),
        () => {},
      );
    }, STATE_WAIT);
  }

  /** plays into `out` on `ctx` from now on; a new context (an export, or back from one) starts the plugin afresh */
  attach(ctx: BaseAudioContext, out: AudioNode): void {
    if (ctx !== this.ctx) {
      this.ctx = ctx;
      this.events = [];
      this.held.clear();
      this.needsReset = true;
      this.frontier = 0;
      this.outs = [];
      if (ctx instanceof OfflineAudioContext)
        audioEngine.renderSteps.add((until) => this.renderTo(Math.round(until * ctx.sampleRate)));
    }
    this.outs.push(out);
  }

  /** stops playing into `out` */
  detach(out: AudioNode): void {
    this.outs = this.outs.filter((o) => o !== out);
  }

  note(ctx: BaseAudioContext, on: boolean, key: number, velocity: number, when: number | undefined): void {
    if (ctx !== this.ctx) return;
    const frame = Math.round((when ?? ctx.currentTime) * ctx.sampleRate);
    this.events.push({ frame, on, key, velocity });
    this.lastEvent = Math.max(this.lastEvent, frame);
    if (on) this.held.add(key);
    else this.held.delete(key);
    if (!(ctx instanceof OfflineAudioContext) && !this.timer) {
      this.timer = setInterval(() => void this.pumpLive(), 10);
      void this.pumpLive();
    }
  }

  /** every note that's held, let go at `when` */
  release(ctx: BaseAudioContext, when?: number): void {
    for (const key of [...this.held]) this.note(ctx, false, key, 0, when);
  }

  private async pumpLive(): Promise<void> {
    const ctx = this.ctx;
    if (this.busy || !ctx || ctx instanceof OfflineAudioContext) return;
    this.busy = true;
    try {
      const rate = ctx.sampleRate,
        now = Math.ceil(ctx.currentTime * rate);
      // fell behind, or idle until now: start just ahead of the clock
      if (this.frontier < now) this.frontier = Math.ceil(now / 128) * 128 + 128;
      const until = now + Math.round(LOOKAHEAD * rate);
      while (this.frontier < until && this.ctx === ctx) await this.renderChunk(ctx, LIVE_CHUNK);
      const idle = this.held.size === 0 && !this.events.length && this.quiet;
      if (idle && this.frontier - this.lastEvent > IDLE * rate && this.timer) {
        clearInterval(this.timer);
        this.timer = null;
      }
    } catch {
      if (this.timer) clearInterval(this.timer);
      this.timer = null;
    } finally {
      this.busy = false;
    }
  }

  /** renders up to `frame` in one go: an offline render's next step */
  private async renderTo(frame: number): Promise<void> {
    const ctx = this.ctx;
    if (ctx && this.frontier < frame) await this.renderChunk(ctx, frame - this.frontier);
  }

  private async renderChunk(ctx: BaseAudioContext, frames: number): Promise<void> {
    if (this.needsReset) {
      this.needsReset = false;
      await this.call(In.reset);
    }
    const start = this.frontier,
      end = start + frames;
    const due = this.events.filter((e) => e.frame < end).sort((a, b) => a.frame - b.frame);
    this.events = this.events.filter((e) => e.frame >= end);
    const body = new DataView(new ArrayBuffer(16 + due.length * 12 + 8));
    body.setBigInt64(0, BigInt(start), true);
    body.setUint32(8, frames, true);
    body.setUint32(12, due.length, true);
    due.forEach((e, i) => {
      const at = 16 + i * 12;
      body.setUint32(at, Math.max(0, e.frame - start), true);
      body.setUint8(at + 4, e.on ? 1 : 0);
      body.setUint8(at + 6, e.key);
      body.setFloat32(at + 8, e.velocity, true);
    });
    // no parameter points and no input: an instrument
    const reply = await this.call(In.render, new Uint8Array(body.buffer));
    this.frontier = end;
    const out = this.outs.at(-1);
    if (this.ctx !== ctx || !out) return;
    const got = new DataView(reply.buffer, reply.byteOffset, reply.byteLength).getUint32(8, true);
    const samples = new Float32Array(reply.slice(16).buffer);
    const buffer = ctx.createBuffer(2, got, ctx.sampleRate);
    let peak = 0;
    for (let c = 0; c < 2; c++) {
      const ch = samples.subarray(c * got, (c + 1) * got);
      buffer.copyToChannel(ch, c);
      for (const v of ch) peak = Math.max(peak, Math.abs(v));
    }
    this.quiet = peak < 1e-4;
    if (this.quiet && !due.length) return; // nothing to hear: skip the node
    const src = new AudioBufferSourceNode(ctx, { buffer });
    src.connect(out);
    src.start(start / ctx.sampleRate);
    src.onended = () => src.disconnect();
  }

  /** an effect's stretch of sound, `input` (two channels) from frame `start`, through the plugin */
  async process(start: number, input: readonly Float32Array[], fresh: boolean): Promise<Float32Array[]> {
    if (fresh) await this.call(In.reset);
    const frames = input[0]?.length ?? 0;
    const body = new DataView(new ArrayBuffer(24 + 2 * frames * 4));
    body.setBigInt64(0, BigInt(start), true);
    body.setUint32(8, frames, true);
    body.setUint32(12, 0, true); // no notes
    body.setUint32(16, 0, true); // no parameter points
    body.setUint32(20, 2, true);
    const bytes = new Uint8Array(body.buffer);
    input
      .slice(0, 2)
      .forEach((ch, c) =>
        bytes.set(new Uint8Array(ch.buffer, ch.byteOffset, ch.byteLength), 24 + c * frames * 4),
      );
    const reply = await this.call(In.render, bytes);
    const got = new DataView(reply.buffer, reply.byteOffset, reply.byteLength).getUint32(8, true);
    const samples = new Float32Array(reply.slice(16).buffer);
    return [samples.slice(0, got), samples.slice(got, 2 * got)];
  }

  close(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.stateTimer) clearTimeout(this.stateTimer);
    void bridge?.close(this.key);
  }
}

/**
 * Starts the plugin under `key` (a track's id, or an effectKey), or keeps the one there when it's the same plugin, and
 * gives it the saved state when that isn't the state it has. Rejects when plugins can't play here or the plugin won't
 * start.
 */
export async function openPlugin(key: string, settings: PluginSettings, rate: number): Promise<Session> {
  if (!bridge) throw new Error('plugins play in the desktop app');
  let s = sessions.get(key);
  if (s && (s.settings.bundle !== settings.bundle || s.settings.id !== settings.id)) {
    s.close();
    sessions.delete(key);
    s = undefined;
  }
  if (!s) {
    const info = await bridge.open(key, settings.bundle, settings.id, rate, BLOCK);
    s = new Session(key, settings, info);
    sessions.set(key, s);
    if (!settings.state) await s.readState().catch(() => {});
  }
  if (settings.state && settings.state !== s.state) await s.setState(settings.state);
  return s;
}

/** closes every plugin whose key isn't listed */
export function keepPlugins(keys: readonly string[]): void {
  for (const [id, s] of sessions)
    if (!keys.includes(id)) {
      s.close();
      sessions.delete(id);
    }
}

/** closes the plugin under `key`, if one runs there */
export function closePlugin(key: string): void {
  sessions.get(key)?.close();
  sessions.delete(key);
}

/** the plugin running under `key` (a track's id, or an effectKey), if any */
export const pluginOf = (key: string): Session | undefined => sessions.get(key);

export type PluginSession = Session;

/** an instrument that plays the track's plugin into `destination`; silent when the plugin isn't running */
export function createPluginInstrument(trackId: string, destination: AudioNode): Instrument {
  const ctx = destination.context;
  const output = new GainNode(ctx);
  output.connect(destination);
  const s = sessions.get(trackId);
  s?.attach(ctx, output);
  return {
    output,
    noteOn: (key, velocity = 100, when) =>
      s?.note(ctx, true, key, Math.min(127, Math.max(1, velocity)) / 127, when),
    noteOff: (key, _fast, when) => s?.note(ctx, false, key, 0, when),
    glide: () => false,
    tapeStop: () => {},
    setSustain: () => {},
    dispose: () => {
      s?.release(ctx);
      s?.detach(output);
      setTimeout(() => output.disconnect(), 3000); // the notes' release plays out
    },
  };
}

// ── effects ─────────────────────────────────────────────────────────────────────────────────────────────────────────

export const FX_WORKLET = 'chordinal-plugin-effect';
const CHUNK = 512; // frames sent to the helper at once
const FX_DELAY = 2048; // frames from a chunk going in to its sound coming out, live
const FX_TAIL = 4; // seconds a quiet input is still sent, for the effect's tail
const RING = 1 << 18; // frames the worklet keeps of what comes back: well over any delay

/** the worklet: plays what came back FX_DELAY frames late, and hands the sound in to the main thread in chunks */
export const FX_WORKLET_SOURCE = `
class PluginEffect extends AudioWorkletProcessor {
  constructor(o) {
    super();
    const p = o.processorOptions;
    this.chunk = p.chunk; this.delay = p.delay; this.tail = p.tail;
    this.ring = [new Float32Array(${RING}), new Float32Array(${RING})];
    this.cap = null; this.fill = 0; this.start = 0; this.active = false; this.quiet = Infinity;
    this.port.onmessage = (e) => {
      const m = e.data;
      if (m.active !== undefined) { this.active = m.active; this.fill = 0; this.quiet = Infinity; }
      if (m.out) {
        const at = m.start + this.delay, now = currentFrame;
        for (let i = 0; i < m.out[0].length; i++) {
          if (at + i < now) continue; // too late: its place has played
          const k = (at + i) & ${RING - 1};
          this.ring[0][k] = m.out[0][i];
          this.ring[1][k] = m.out[1][i];
        }
      }
      if (m.sync !== undefined) this.port.postMessage({ synced: m.sync });
    };
  }
  process(inputs, outputs) {
    const input = inputs[0], out = outputs[0], n = out[0].length, f = currentFrame;
    for (let i = 0; i < n; i++) {
      const k = (f + i) & ${RING - 1};
      out[0][i] = this.ring[0][k]; out[1][i] = this.ring[1][k];
      this.ring[0][k] = 0; this.ring[1][k] = 0;
    }
    if (!this.active) return true;
    if (this.fill === 0) { this.start = f; this.cap = [new Float32Array(this.chunk), new Float32Array(this.chunk)]; }
    let loud = false;
    for (let c = 0; c < 2; c++) {
      const from = input && (input[c] || input[0]);
      if (!from) continue;
      this.cap[c].set(from, this.fill);
      if (!loud) for (let i = 0; i < from.length; i++) if (from[i] > 1e-5 || from[i] < -1e-5) { loud = true; break; }
    }
    this.fill += n;
    this.quiet = loud ? 0 : this.quiet + n;
    if (this.fill >= this.chunk) {
      if (this.quiet < this.tail) this.port.postMessage({ start: this.start, in: this.cap }, [this.cap[0].buffer, this.cap[1].buffer]);
      this.fill = 0;
    }
    return true;
  }
}
registerProcessor('${FX_WORKLET}', PluginEffect);
`;

/** an effect plugin's nodes, by key: the newest last, and only it plays the plugin (the others are silent) */
const fxNodes = new Map<string, FxNode[]>();

/** one effect plugin's worklet on a context, and the work it has sent to the helper */
class FxNode {
  readonly node: AudioWorkletNode;
  private queue: Promise<void> = Promise.resolve();
  private fresh = true;
  private syncs = new Map<number, () => void>();
  private nextSync = 0;
  readonly key: string;

  constructor(key: string, ctx: BaseAudioContext, delay: number) {
    this.key = key;
    this.node = new AudioWorkletNode(ctx, FX_WORKLET, {
      numberOfInputs: 1,
      numberOfOutputs: 1,
      outputChannelCount: [2],
      channelCount: 2,
      channelCountMode: 'explicit',
      processorOptions: { chunk: CHUNK, delay, tail: Math.round(FX_TAIL * ctx.sampleRate) },
    });
    this.node.port.onmessage = (
      e: MessageEvent<{ synced?: number; start?: number; in?: Float32Array[] }>,
    ) => {
      const m = e.data;
      if (m.synced !== undefined) {
        this.syncs.get(m.synced)?.();
        this.syncs.delete(m.synced);
      }
      if (m.in && m.start !== undefined) this.chunk(m.start, m.in);
    };
  }

  /** starts or stops sending its sound; a start runs the plugin afresh */
  activate(on: boolean): void {
    this.fresh = on;
    this.node.port.postMessage({ active: on });
  }

  private chunk(start: number, input: Float32Array[]): void {
    const fresh = this.fresh;
    this.fresh = false;
    this.queue = this.queue.then(async () => {
      const s = sessions.get(this.key);
      const out = s ? await s.process(start, input, fresh).catch(() => input) : input; // no plugin: the sound as it came
      this.node.port.postMessage(
        { start, out },
        out.map((c) => c.buffer),
      );
    });
  }

  /** resolves once the worklet has handled every message sent to it so far, and sent back what it had */
  private sync(): Promise<void> {
    const n = this.nextSync++;
    return new Promise((resolve) => {
      this.syncs.set(n, resolve);
      this.node.port.postMessage({ sync: n });
    });
  }

  /** an offline render's step: every chunk so far through the helper, and its sound in the worklet */
  async settle(): Promise<void> {
    await this.sync();
    await this.queue;
    await this.sync();
  }

  dispose(): void {
    this.node.port.postMessage({ active: false });
    this.node.port.onmessage = null;
    this.node.disconnect();
    for (const done of this.syncs.values()) done();
  }
}

/** frames an effect plugin holds the sound back by on `ctx`: the worklet's delay */
function fxDelay(ctx: BaseAudioContext): number {
  if (!(ctx instanceof OfflineAudioContext)) return FX_DELAY;
  const step = Math.ceil((audioEngine.renderStep * ctx.sampleRate) / 128) * 128;
  return step + CHUNK + 256;
}

/**
 * The sound of a plugin effect, insert `insert` of `owner`, on `ctx`: through the plugin when it's running (else as it
 * comes), FX_DELAY late, which it reports as its latency. With no worklet (`worklet` false) or no plugins here, the
 * sound passes straight through.
 */
export function pluginEffect(
  ctx: BaseAudioContext,
  key: string,
  worklet: boolean,
): {
  input: AudioNode;
  output: AudioNode;
  latency: number;
  dispose(): void;
} {
  const input = new GainNode(ctx, { channelCount: 2, channelCountMode: 'explicit' });
  if (!bridge || !worklet) return { input, output: input, latency: 0, dispose: () => input.disconnect() };
  const delay = fxDelay(ctx);
  const fx = new FxNode(key, ctx, delay);
  input.connect(fx.node);
  const list = fxNodes.get(key) ?? [];
  list.at(-1)?.activate(false);
  list.push(fx);
  fxNodes.set(key, list);
  fx.activate(true);
  const step = () => (fxNodes.get(key)?.at(-1) === fx ? fx.settle() : Promise.resolve());
  if (ctx instanceof OfflineAudioContext) audioEngine.renderSteps.add(step);
  return {
    input,
    output: fx.node,
    latency: (delay + (sessions.get(key)?.latency ?? 0)) / ctx.sampleRate,
    dispose() {
      audioEngine.renderSteps.delete(step);
      input.disconnect();
      fx.dispose();
      const was = fxNodes.get(key) ?? [];
      const now = was.filter((x) => x !== fx);
      if (now.length) fxNodes.set(key, now);
      else fxNodes.delete(key);
      if (was.at(-1) === fx) now.at(-1)?.activate(true);
    },
  };
}
