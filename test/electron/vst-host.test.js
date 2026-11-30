// The VST3 helper (apps/vst-host), spoken to the way the desktop app speaks to it: it lists a bundle's plugins, plays
// notes on an instrument, runs audio through an effect, and hands back a state it takes again. It needs the helper
// built (`just vst-host`) and a plugin installed: Surge XT by default, or CHORDINAL_TEST_VST3 and
// CHORDINAL_TEST_VST3_FX. No plugin window opens.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const HELPER = path.join(ROOT, 'apps/vst-host/build/release/chordinal-vst-host');
const VST3 = '/Library/Audio/Plug-Ins/VST3';
const SYNTH = process.env.CHORDINAL_TEST_VST3 ?? path.join(VST3, 'Surge XT.vst3');
const FX = process.env.CHORDINAL_TEST_VST3_FX ?? path.join(VST3, 'Surge XT Effects.vst3');
const RATE = 48000;
const BLOCK = 512;
const skip = (bundle)=> process.platform !== 'darwin' ? 'macOS only'
    : !existsSync(HELPER) ? 'run just vst-host first'
    : !existsSync(bundle) ? `no plugin at ${bundle}` : false;

const IN = { render: 1, getState: 2, setState: 3, params: 4, reset: 7, quit: 8 };
const OUT = { ready: 100, audio: 101, state: 102, ok: 103, params: 104, error: 199 };

/** the helper serving one plugin, with a call that sends a frame and waits for the next reply */
function serve(bundle, id)
{
    const proc = spawn(HELPER, ['serve', bundle, id, String(RATE), String(BLOCK)], { stdio: ['pipe', 'pipe', 'inherit'] });
    let buf = Buffer.alloc(0);
    const waiting = [];
    const frames = [];
    proc.stdout.on('data', (d)=>
    {
        buf = Buffer.concat([buf, d]);
        while (buf.length >= 8 && buf.length >= 8 + buf.readUInt32LE(4))
        {
            const n = buf.readUInt32LE(4);
            const frame = { type: buf.readUInt32LE(0), body: buf.subarray(8, 8 + n) };
            buf = buf.subarray(8 + n);
            if (frame.type >= 110 && frame.type < 199) continue; // notices come between the replies, as in the app
            const w = waiting.shift();
            if (w) w(frame); else frames.push(frame);
        }
    });
    const next = ()=> frames.length ? Promise.resolve(frames.shift()) : new Promise(r => waiting.push(r));
    const send = (type, body = Buffer.alloc(0))=>
    {
        const head = Buffer.alloc(8);
        head.writeUInt32LE(type, 0);
        head.writeUInt32LE(body.length, 4);
        proc.stdin.write(Buffer.concat([head, body]));
    };
    const exited = new Promise(r => proc.once('exit', (code, sig)=> { if (code !== 0) console.error('helper exit', code, sig); r(code); }));
    return { proc, next, send, exited, call: (type, body)=> { send(type, body); return next(); } };
}

/** a render request: notes as [frame, on, key], input as channel arrays */
function renderBody(start, frames, notes = [], input = [])
{
    const parts = [];
    const head = Buffer.alloc(16);
    head.writeBigInt64LE(BigInt(start), 0);
    head.writeUInt32LE(frames, 8);
    head.writeUInt32LE(notes.length, 12);
    parts.push(head);
    for (const [at, on, key] of notes)
    {
        const e = Buffer.alloc(12);
        e.writeUInt32LE(at, 0);
        e.writeUInt8(on ? 1 : 0, 4);
        e.writeUInt8(0, 5);
        e.writeUInt8(key, 6);
        e.writeFloatLE(0.8, 8);
        parts.push(e);
    }
    const tail = Buffer.alloc(8);
    tail.writeUInt32LE(0, 0); // no parameter points
    tail.writeUInt32LE(input.length, 4);
    parts.push(tail);
    for (const ch of input) parts.push(Buffer.from(ch.buffer, ch.byteOffset, ch.byteLength));
    return Buffer.concat(parts);
}

/** the loudest sample in an audio reply */
function peak(frame)
{
    assert.equal(frame.type, OUT.audio, frame.type === OUT.error ? frame.body.toString() : 'an audio reply');
    const frames = frame.body.readUInt32LE(8);
    assert.equal(frame.body.readUInt32LE(12), 2, 'stereo');
    let p = 0;
    for (let i = 0; i < frames * 2; i++) p = Math.max(p, Math.abs(frame.body.readFloatLE(16 + i * 4)));
    return p;
}

const scan = (bundle)=> JSON.parse(execFileSync(HELPER, ['scan', bundle], { encoding: 'utf8' }));

test('an instrument plays its notes, hands back its state and takes it again, and quits', { skip: skip(SYNTH), timeout: 60000 }, async ()=>
{
    const [synth] = scan(SYNTH).filter(p => p.instrument);
    assert.ok(synth, 'the bundle lists an instrument');
    const h = serve(SYNTH, synth.id);
    try
    {
        const ready = await h.next();
        assert.equal(ready.type, OUT.ready, ready.body.toString());
        const info = JSON.parse(ready.body.toString());
        assert.equal(info.instrument, true);
        const params = await h.call(IN.params);
        assert.equal(params.type, OUT.params);
        assert.ok(JSON.parse(params.body.toString()).length > 0, 'it has parameters');

        // silence, then a note held for a quarter second, rendered in blocks the way playback asks for them
        const quiet = peak(await h.call(IN.render, renderBody(0, 4800)));
        let loud = 0;
        for (let start = 4800; start < 4800 + RATE / 2; start += 4800)
        {
            const notes = start === 4800 ? [[0, true, 60]] : start === 4800 + 14400 ? [[0, false, 60]] : [];
            loud = Math.max(loud, peak(await h.call(IN.render, renderBody(start, 4800, notes))));
        }
        assert.ok(quiet < 0.001, `silent before the note (${quiet})`);
        assert.ok(loud > 0.01, `the note sounds (${loud})`);

        const state = await h.call(IN.getState);
        assert.equal(state.type, OUT.state, state.body.toString());
        assert.ok(state.body.readUInt32LE(0) > 0, 'the state has bytes');
        const taken = await h.call(IN.setState, state.body);
        assert.equal(taken.type, OUT.ok, taken.body.toString());

        h.send(IN.quit);
        assert.equal(await h.exited, 0);
    }
    finally
    {
        h.proc.kill();
    }
});

test('an effect changes the audio it is given', { skip: skip(FX), timeout: 60000 }, async ()=>
{
    const fx = scan(FX).find(p => !p.instrument);
    assert.ok(fx, 'the bundle lists an effect');
    const h = serve(FX, fx.id);
    try
    {
        const ready = await h.next();
        assert.equal(ready.type, OUT.ready, ready.body.toString());
        assert.equal(JSON.parse(ready.body.toString()).inputs, true, 'it takes audio in');
        const sine = new Float32Array(4800).map((_, i)=> 0.5 * Math.sin(2 * Math.PI * 440 * i / RATE));
        let out = 0;
        for (let start = 0; start < RATE / 2; start += 4800) out = Math.max(out, peak(await h.call(IN.render, renderBody(start, 4800, [], [sine, sine]))));
        assert.ok(out > 0.001, `audio comes out (${out})`);
        h.send(IN.quit);
        assert.equal(await h.exited, 0);
    }
    finally
    {
        h.proc.kill();
    }
});
