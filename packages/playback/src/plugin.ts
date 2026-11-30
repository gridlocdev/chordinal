// A VST3 plugin playing a track (PRD §19). The plugin runs in its own helper process (apps/vst-host), reached through
// the desktop app's bridge; in a browser there is none, and a plugin track plays nothing.
//
// Each track's plugin is one session, kept while the track plays it. A session renders ahead of the audio clock: it
// asks the helper for the next stretch of audio with the notes that fall in it, at their exact frames, and plays what
// comes back as buffers laid end to end. Live, it keeps LOOKAHEAD seconds ready, so a note played on the keyboard
// sounds that much late and a scheduled one sounds on its frame. An offline render (an export) pauses at each step
// (audioEngine.render) and the session renders up to the next one before it goes on.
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
const Out = { paramEdit: 110, dirty: 111, error: 199 } as const;

const BLOCK = 512; // the most the plugin is asked for at once
const LIVE_CHUNK = 256; // frames rendered per live request
const LOOKAHEAD = 0.04; // seconds kept rendered ahead of the clock, live
const IDLE = 0.5; // seconds of silence after the last note before a session stops rendering
const STATE_WAIT = 800; // ms after a change in the plugin's window before its state is read

let bridge: PluginBridge | null = null;
let stateChanged: (trackId: string, state: string) => void = () => {};
const sessions = new Map<string, Session>();

/** the desktop app's bridge, and what's told of a plugin's new state (to keep in the project) */
export function setPluginBridge(b: PluginBridge, onState: (trackId: string, state: string) => void): void {
  bridge = b;
  stateChanged = onState;
  b.onNotice((id, type) => {
    const s = sessions.get(id);
    if (type !== Out.error) s?.notice(type);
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

/** one track's plugin, running in its helper */
class Session {
  readonly name: string;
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

  readonly trackId: string;
  readonly settings: PluginSettings;

  constructor(trackId: string, settings: PluginSettings, info: string) {
    this.trackId = trackId;
    this.settings = settings;
    this.name = (JSON.parse(info) as { name?: string }).name ?? settings.name;
  }

  private async call(type: number, body: Uint8Array = new Uint8Array()): Promise<Uint8Array> {
    if (!bridge) throw new Error('plugins play in the desktop app');
    const r = await bridge.call(this.trackId, type, body);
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
        (s) => s !== was && stateChanged(this.trackId, s),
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

  close(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.stateTimer) clearTimeout(this.stateTimer);
    void bridge?.close(this.trackId);
  }
}

/**
 * Starts a track's plugin, or keeps the one it has when it's the same plugin, and gives it the saved state when that
 * isn't the state it has. Rejects when plugins can't play here or the plugin won't start.
 */
export async function openPlugin(trackId: string, settings: PluginSettings, rate: number): Promise<Session> {
  if (!bridge) throw new Error('plugins play in the desktop app');
  let s = sessions.get(trackId);
  if (s && (s.settings.bundle !== settings.bundle || s.settings.id !== settings.id)) {
    s.close();
    sessions.delete(trackId);
    s = undefined;
  }
  if (!s) {
    const info = await bridge.open(trackId, settings.bundle, settings.id, rate, BLOCK);
    s = new Session(trackId, settings, info);
    sessions.set(trackId, s);
    if (!settings.state) await s.readState().catch(() => {});
  }
  if (settings.state && settings.state !== s.state) await s.setState(settings.state);
  return s;
}

/** closes the plugins of every track not listed */
export function keepPlugins(trackIds: readonly string[]): void {
  for (const [id, s] of sessions)
    if (!trackIds.includes(id)) {
      s.close();
      sessions.delete(id);
    }
}

/** the track's running plugin, if any */
export const pluginOf = (trackId: string): Session | undefined => sessions.get(trackId);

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
