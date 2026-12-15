// Desktop checks of sound (see desktop.spec.ts): playing on time behind other windows, recording, MIDI keyboards and
// plugins. Nothing is heard: the page plays through a gain of 0 and the web view is muted, and what it plays is measured
// before that. The microphone is a beep the page makes (headless.js), the MIDI keyboard is the check's, and the plugins are the repo's own
// test plugins; none of the Mac's are touched.
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ONE_NOTE, expect, savedProject, test, type Desktop, type DesktopPage } from './desktopPage.ts';
import { ROOT } from './server.ts';

const MAC = process.platform === 'darwin';
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** A MIDI file of `count` notes, each half a beat long, half a beat apart, at 120 bpm: one every 250 ms, on a drum. */
function ticks(count: number): Uint8Array {
  const events: number[] = [];
  for (let i = 0; i < count; i++) events.push(0, 0x99, 37, 110, 48, 0x89, 37, 0);
  events.push(0, 0xff, 0x2f, 0);
  const n = events.length;
  const head = [0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b];
  return Uint8Array.from([...head, 0, 0, n >> 8, n & 255, ...events]);
}

/** A WAV file's first channel, as numbers from -1 to 1, and its rate. */
function readWav(file: string): { samples: Float32Array; rate: number } {
  const b = readFileSync(file);
  let channels = 1,
    bits = 16,
    rate = 0;
  for (let at = 12; at < b.length;) {
    const id = b.toString('latin1', at, at + 4),
      size = b.readUInt32LE(at + 4);
    if (id === 'fmt ')
      [channels, rate, bits] = [b.readUInt16LE(at + 10), b.readUInt32LE(at + 12), b.readUInt16LE(at + 22)];
    if (id === 'data') {
      const step = (channels * bits) / 8;
      const samples = Float32Array.from(
        { length: Math.floor(Math.min(size, b.length - at - 8) / step) },
        (_, i) => (bits === 32 ? b.readFloatLE(at + 8 + i * step) : b.readInt16LE(at + 8 + i * step) / 32768),
      );
      return { samples, rate };
    }
    at += 8 + size;
  }
  throw new Error(`no sound in ${file}`);
}

/** Where each sound starts, in seconds: the first sample over `level` after a tenth of a second under it. */
function onsets(samples: ArrayLike<number>, rate: number, level: number): number[] {
  const found: number[] = [];
  let last = -Infinity;
  for (let i = 0; i < samples.length; i++) {
    if (Math.abs(samples[i]!) < level) continue;
    if (i - last > rate * 0.1) found.push(i / rate);
    last = i;
  }
  return found;
}
const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]!);
const loudest = (samples: ArrayLike<number>) =>
  Array.from(samples).reduce((m, x) => Math.max(m, Math.abs(x)), 0);

/** Starts keeping what the page plays. */
const listen = (app: DesktopPage) =>
  app.evaluate(async () => {
    const all = globalThis as unknown as {
      quietSpeakers: GainNode[];
      heard: Float32Array[];
      clock: number[];
    };
    const speakers = all.quietSpeakers.find((g) => g.context instanceof AudioContext)!;
    const c = speakers.context as AudioContext;
    await c.resume();
    await c.audioWorklet.addModule('mic-worklet.js');
    const tap = new AudioWorkletNode(c, 'mic-tap', { numberOfOutputs: 0, channelCount: 1 });
    all.heard = [];
    tap.port.onmessage = ({ data }: MessageEvent<{ samples: Float32Array }>) =>
      void all.heard.push(data.samples);
    speakers.connect(tap);
    // the clock stands still until the speakers have started
    await new Promise((done) => setTimeout(done, 1000));
    all.heard = [];
    all.clock = [c.currentTime, performance.now()];
  });

interface Heard {
  samples: number[];
  rate: number;
  /** Seconds the sound fell behind the clock: what a drop-out costs. */
  behind: number;
}
/** What the page played since `listen`, thinned to its peaks in steps of a fifth of a millisecond. */
const heard = (app: DesktopPage) =>
  app.evaluate((): Heard => {
    const all = globalThis as unknown as {
      quietSpeakers: GainNode[];
      heard: Float32Array[];
      clock: number[];
    };
    const c = all.quietSpeakers[0]!.context;
    const step = Math.round(c.sampleRate / 5000);
    const samples: number[] = [];
    let at = 0,
      peak = 0;
    for (const block of all.heard)
      for (const x of block) {
        peak = Math.max(peak, Math.abs(x));
        if (++at % step === 0) {
          samples.push(Math.round(peak * 1e5) / 1e5);
          peak = 0;
        }
      }
    const behind = (performance.now() - all.clock[1]!) / 1000 - (c.currentTime - all.clock[0]!);
    return { samples, rate: c.sampleRate / step, behind };
  });

/** Exports the project as a WAV file, and reads it back. */
async function exported(app: DesktopPage, file: string): Promise<{ samples: Float32Array; rate: number }> {
  await app.request('answerSave', file);
  await app.pick('exportAudio');
  await expect.poll(() => app.dialog()).toBe('Export as audio');
  await app.answer('Export');
  await expect.poll(() => existsSync(file) && statSync(file).size > 1000, { timeout: 30_000 }).toBe(true);
  return readWav(file);
}

/** The app with the tests' plugins installed in its throwaway plugin folder. */
async function withPlugins(desktop: Desktop, ...args: string[]): Promise<DesktopPage> {
  const bundle = path.join(ROOT, 'apps/vst-host/build/test/Chordinal Test.vst3');
  cpSync(bundle, path.join(desktop.profile, 'plugins/Chordinal Test.vst3'), { recursive: true });
  return desktop.start(...args).open();
}

test.describe('Playing', () => {
  for (const under of ['behind other windows', 'on a busy page', 'while a menu is open'] as const)
    test(`keeps time ${under}`, async ({ desktop }) => {
      const COUNT = 32;
      const midi = path.join(desktop.folder, 'Ticks.mid');
      writeFileSync(midi, ticks(COUNT));
      const app = await desktop.start(midi).open();
      expect(await app.evaluate(() => document.visibilityState)).toBe('hidden');
      const wav = await exported(app, path.join(desktop.folder, 'ticks.wav'));
      const written = onsets(wav.samples, wav.rate, loudest(wav.samples) * 0.2);
      expect(written).toHaveLength(COUNT);

      await listen(app);
      if (under === 'on a busy page')
        await app.request(
          'eval',
          // three quarters of the page's time is taken
          'globalThis.busy = setInterval(() => { const end = performance.now() + 60; while (performance.now() < end); }, 80); true',
        );
      if (under === 'while a menu is open' && MAC) await app.request('track', '8');
      await app.request('eval', `document.querySelector('[aria-label="Play"]').click(); true`);
      await pause(9500);
      const { samples, rate, behind } = await heard(app);
      const played = onsets(samples, rate, loudest(samples) * 0.2);
      expect(played).toHaveLength(COUNT);
      gaps(played).forEach((gap, i) =>
        expect(Math.abs(gap - gaps(written)[i]!), `note ${i + 1}`).toBeLessThan(0.0011),
      );
      expect(Math.abs(behind), 'no drop-outs').toBeLessThan(0.05);
    });

  test('the page is not put behind other programs while the window is hidden', async ({ desktop }) => {
    test.skip(!MAC, 'WebKit on the Mac does it');
    const app = await desktop.start().open();
    const priority = async () =>
      Number(
        execFileSync('ps', ['-o', 'pri=', '-p', String(await app.request('pageProcess'))], {
          encoding: 'utf8',
        }),
      );
    // WebKit puts a hidden page's process at 4 within two seconds; an ordinary one is at 20 and up
    for (let i = 0; i < 8; i++) {
      await pause(500);
      expect(await priority()).toBeGreaterThanOrEqual(20);
    }
  });

  test('timers run at full speed while the window is hidden', async ({ desktop }) => {
    const app = await desktop.start().open();
    // Left alone, WebKit runs a hidden page's timers once a second, and ever later.
    const count = () =>
      app.evaluate(
        () =>
          new Promise<number>((resolve) => {
            let n = 0;
            const timer = setInterval(() => n++, 50);
            setTimeout(() => (clearInterval(timer), resolve(n)), 2000);
          }),
      );
    await expect.poll(count, { timeout: 15_000 }).toBeGreaterThan(30);
  });
});

test.describe('Recording', () => {
  const MIC = '--pretend-microphone';
  const recording = async (app: DesktopPage) => (await app.status()).startsWith('Recording');
  const take = (desktop: Desktop) => path.join(desktop.profile, 'data/recovery/take.f32');
  const takeBytes = (desktop: Desktop) => (existsSync(take(desktop)) ? statSync(take(desktop)).size : 0);

  test('a headless run has no microphone unless it is told to pretend', async ({ desktop }) => {
    const app = await desktop.start().open();
    const answer = await app.evaluate(() =>
      navigator.mediaDevices.getUserMedia({ audio: true }).then(
        () => 'opened',
        (e: Error) => e.name,
      ),
    );
    expect(answer).toBe('NotAllowedError');
  });

  test('audio goes onto an audio track, and a take under way is kept when the app quits', async ({
    desktop,
  }) => {
    const folder = path.join(desktop.folder, 'Takes');
    let app = await desktop.start(MIC).open();
    await app.pick('newAudioTrack');
    await app.saveTo(folder);
    await app.pick('record');
    await expect.poll(() => recording(app)).toBe(true);
    await pause(2000);
    await app.pick('record');
    await expect.poll(() => app.status()).toBe('Recorded Take.wav');
    const { samples, rate } = readWav(path.join(folder, 'audio/Take.wav'));
    expect(samples.length / rate).toBeGreaterThan(1.5);
    expect(loudest(samples), 'the microphone’s beep').toBeGreaterThan(0.1);
    await app.pick('save');
    await expect.poll(() => app.title()).toBe('Takes — Chordinal');
    expect(takeBytes(desktop), 'nothing is left of a take that was kept').toBe(0);

    await app.pick('start');
    await app.pick('record');
    await expect.poll(() => recording(app)).toBe(true);
    await expect.poll(async () => (await app.window()).frame?.edited, 'it counts as unsaved').toBe(true);
    await pause(1500);
    const quit = app.quit('menu');
    await expect.poll(() => app.dialog()).toBe('Save changes to “Takes”?');
    await app.answer('Save');
    await quit;
    const track = savedProject(folder).tracks.find((t) => t.audio?.length);
    expect(track?.audio?.map((c) => c.file).sort()).toEqual(['Take 2.wav', 'Take.wav']);
    expect(readdirSync(path.join(folder, 'audio')).sort()).toEqual(['Take 2.wav', 'Take.wav']);
    app = await desktop.start().open();
    expect(await app.title()).toBe('Takes — Chordinal');
  });

  for (const how of ['the page', 'the app'] as const)
    test(`a take and a project that has no folder yet come back when ${how} crashes`, async ({ desktop }) => {
      let app = await desktop.start(MIC).open();
      await app.pick('newAudioTrack');
      await app.pick('record');
      await expect.poll(() => recording(app)).toBe(true);
      await pause(600);
      await app.pick('record');
      await expect.poll(() => app.status()).toBe('Recorded Take.wav');
      await app.pick('end');
      await app.pick('record');
      await expect.poll(() => recording(app)).toBe(true);
      // two seconds of sound are on the disk
      await expect.poll(() => takeBytes(desktop)).toBeGreaterThan(2 * 48_000 * 4);
      if (how === 'the page') {
        await app.request('eval', 'globalThis.before = true');
        await app.request('crash');
        const back = () =>
          Promise.race([
            app.request('eval', "!('before' in globalThis) && document.title.length > 12"),
            pause(300).then(() => 'no answer'),
          ]);
        await expect.poll(back, { timeout: 15_000 }).toBe(true);
      } else {
        app.process.kill('SIGKILL');
        await app.exited;
        app = desktop.start(MIC);
      }
      await app.open();
      await expect.poll(() => app.status()).toContain('closed before this was saved');
      expect(await app.title()).toBe('• Untitled — Chordinal');
      await expect.poll(() => takeBytes(desktop), 'it is in the project now, so it comes back once').toBe(0);
      const folder = path.join(desktop.folder, 'Back');
      await app.saveTo(folder);
      const clips = savedProject(folder).tracks.flatMap((t) => t.audio ?? []);
      expect(clips.map((c) => c.file).sort()).toEqual(['Take 2.wav', 'Take.wav']);
      const { samples, rate } = readWav(path.join(folder, 'audio/Take 2.wav'));
      expect(samples.length / rate).toBeGreaterThan(1.5);
      expect(loudest(samples)).toBeGreaterThan(0.1);
      const held = () => readdirSync(path.join(desktop.profile, 'data/recovery'), { recursive: true });
      await expect.poll(held, 'nothing is held once it is saved').toEqual([]);
      await app.quit();
      expect(await app.exited).toBe(0);
    });

  test('a melody recorded after a take on an audio track gets its sound', async ({ desktop }) => {
    const app = await desktop.start(MIC).open();
    await app.pick('newAudioTrack');
    await app.pick('record');
    await expect.poll(() => recording(app)).toBe(true);
    await pause(600);
    await app.pick('record');
    await expect.poll(() => app.status()).toBe('Recorded Take.wav');
    // with the audio track selected it would be audio again
    await app.click('Grand Piano', '[title="Double-click to rename"]');
    await app.pick('recordMelody');
    await expect.poll(() => app.status()).toContain('Count-in');
    await expect.poll(() => recording(app), { timeout: 10_000 }).toBe(true);
    await pause(2500);
    await app.pick('recordMelody');
    await expect.poll(() => recording(app)).toBe(false);
    const folder = path.join(desktop.folder, 'Both');
    await app.saveTo(folder);
    const notes = savedProject(folder).tracks.flatMap((t) => (t.clips ?? []).flatMap((c) => c.notes ?? []));
    // the beep is the A above middle C
    expect(notes.filter(([, , key]) => key === 69).length, JSON.stringify(notes)).toBeGreaterThan(3);
  });

  test('a melody played on a MIDI keyboard is recorded, and comes back after a crash', async ({
    desktop,
  }) => {
    const app = await desktop.start(MIC).open();
    await app.request('midiInputs', '["Test Keys"]');
    await app.pick('recordMelody');
    // keys played in the bar counted in are not part of the take
    await expect.poll(() => app.status()).toContain('Count-in');
    await expect.poll(() => recording(app), { timeout: 10_000 }).toBe(true);
    for (const key of [60, 64]) {
      await app.request('midi', `144,${key},100`);
      await pause(250);
      await app.request('midi', `128,${key},0`);
    }
    const kept = path.join(desktop.profile, 'data/recovery/project.json');
    const played = () =>
      existsSync(kept)
        ? (JSON.parse(readFileSync(kept, 'utf8')) as { played: { key: number }[] }).played
        : [];
    await expect.poll(() => played().map((n) => n.key)).toEqual([60, 64]);
    await app.request('eval', 'globalThis.before = true');
    await app.request('crash');
    const back = () =>
      Promise.race([
        app.request('eval', "!('before' in globalThis) && document.title.length > 12"),
        pause(300).then(() => 'no answer'),
      ]);
    await expect.poll(back, { timeout: 15_000 }).toBe(true);
    await app.open();
    const folder = path.join(desktop.folder, 'Keys');
    await app.saveTo(folder);
    const notes = savedProject(folder).tracks.flatMap((t) => (t.clips ?? []).flatMap((c) => c.notes ?? []));
    const pitches = JSON.stringify(notes);
    expect(pitches).toContain('60');
    expect(pitches).toContain('64');
  });
});

test.describe('Plugins', () => {
  const HELPER = path.join(ROOT, 'apps/vst-host/build/release/chordinal-vst-host');
  test.beforeEach(() => {
    test.skip(!MAC, 'plugins are macOS only');
    expect(existsSync(HELPER), 'just e2e-desktop builds the plugin helper').toBe(true);
  });

  test('an instrument plays the track’s notes into an export, and its state is kept', async ({ desktop }) => {
    const midi = path.join(desktop.folder, 'One.mid');
    mkdirSync(path.join(desktop.profile, 'plugins'), { recursive: true });
    writeFileSync(midi, ONE_NOTE);
    const app = await withPlugins(desktop, midi);
    const library = await exported(app, path.join(desktop.folder, 'library.wav'));
    await app.click('Tweak', 'button', '[role=region][aria-label=Browser]');
    const chosen = () =>
      app.evaluate(() => {
        const use = ui.named('button', 'Use a Plugin…')[0];
        use?.click();
        const list = document.querySelector<HTMLSelectElement>('select[aria-label="Instrument plugin"]');
        const synth = [...(list?.options ?? [])].find((o) => o.text.startsWith('Test Synth'));
        if (!list || !synth) return false;
        list.value = synth.value;
        list.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      });
    await expect.poll(chosen, { timeout: 15_000 }).toBe(true);
    await expect.poll(() => app.evaluate(() => ui.named('button', 'Open Plugin Window').length)).toBe(1);
    const synth = await exported(app, path.join(desktop.folder, 'synth.wav'));
    const [before] = onsets(library.samples, library.rate, 0.01),
      [after] = onsets(synth.samples, synth.rate, 0.01);
    expect(Math.abs(before! - after!), 'on the beat').toBeLessThan(0.02);
    // the test synth is a square wave: it is at its top or bottom all the time
    const middle = synth.samples.subarray(
      Math.round((after! + 0.1) * synth.rate),
      Math.round((after! + 0.3) * synth.rate),
    );
    expect(middle.filter((x) => Math.abs(x) > loudest(middle) * 0.4).length / middle.length).toBeGreaterThan(
      0.9,
    );
    const folder = path.join(desktop.folder, 'Plugged');
    await app.saveTo(folder);
    expect(readFileSync(path.join(folder, 'project.json'), 'utf8')).toMatch(/"name": ?"Test Synth"/);
    await app.quit();
    expect(await app.exited).toBe(0);
  });

  test('an effect changes the sound, and its delay is taken off the export', async ({ desktop }) => {
    const midi = path.join(desktop.folder, 'One.mid');
    writeFileSync(midi, ONE_NOTE);
    const app = await withPlugins(desktop, midi);
    const dry = await exported(app, path.join(desktop.folder, 'dry.wav'));
    await app.click('Mixer', '[role=tab]');
    const added = () =>
      app.evaluate(() => {
        const list = document.querySelector<HTMLSelectElement>(
          'select[aria-label^="Add an effect to "]:not([aria-label="Add an effect to Master"])',
        );
        list?.focus();
        const effect = [...(list?.options ?? [])].find((o) => o.text === 'Test Effect');
        if (!list || !effect) return false;
        list.value = effect.value;
        list.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      });
    await expect.poll(added, { timeout: 15_000 }).toBe(true);
    await expect
      .poll(() =>
        app.evaluate(() => document.querySelector('[role=group][aria-label="Test Effect"]') !== null),
      )
      .toBe(true);
    const wet = await exported(app, path.join(desktop.folder, 'wet.wav'));
    expect(wet.samples.length).toBe(dry.samples.length);
    const [a] = onsets(dry.samples, dry.rate, 0.01),
      [b] = onsets(wet.samples, wet.rate, 0.01);
    expect(Math.abs(a! - b!)).toBeLessThan(0.005);
    expect(loudest(wet.samples)).toBeLessThan(loudest(dry.samples) * 0.8);
  });
});
