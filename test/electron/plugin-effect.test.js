// VST3 plugins in the app (Chordinal PRD §19), run headless against Surge XT when it's installed: as a track's
// instrument, picked in the side panel's Tweak tab, it plays the track's notes into an export; as an effect in a track's strip
// (§19.8), added from + Effect, it changes the exported sound, and the export still starts on the beat, its delay trimmed.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { stop } from './stop.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SYNTH = '/Library/Audio/Plug-Ins/VST3/Surge XT.vst3';
const EFFECT = '/Library/Audio/Plug-Ins/VST3/Surge XT Effects.vst3';
const HELPER = path.join(ROOT, 'apps/vst-host/build/release/chordinal-vst-host');
const skip = (bundle)=> !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) ? 'run just build first'
    : !existsSync(HELPER) ? 'run just vst-host first'
    : !existsSync(bundle) && `${path.basename(bundle, '.vst3')} is not installed`;
const LIMIT_MS = 30000;

async function until(what, fn)
{
    const deadline = Date.now() + LIMIT_MS;
    while (!await fn())
    {
        assert.ok(Date.now() < deadline, what);
        await new Promise(r => setTimeout(r, 100));
    }
}

// one beat of middle C at 120 bpm
const oneNote = ()=> Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 13, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0,
]);

/** a WAV file's first channel as numbers −1..1 */
function samples(bytes)
{
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    let at = 12, bits = 16, channels = 2;
    while (at < bytes.length)
    {
        const id = String.fromCharCode(...bytes.subarray(at, at + 4)), size = v.getUint32(at + 4, true);
        if (id === 'fmt ') { channels = v.getUint16(at + 10, true); bits = v.getUint16(at + 22, true); }
        if (id === 'data')
        {
            const step = channels * bits / 8, out = [];
            for (let i = at + 8; i + step <= at + 8 + size; i += step)
                out.push(bits === 32 ? v.getFloat32(i, true) : v.getInt16(i, true) / 32768);
            return out;
        }
        at += 8 + size;
    }
    throw new Error('no data chunk');
}

const onset = (s)=> s.findIndex(x => Math.abs(x) > 0.01);

/** the app, headless on a throwaway profile, with a one-note MIDI file open; `fn` gets the page and an export */
async function withApp(fn)
{
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chordinal-plugin-'));
    const midi = path.join(tmp, 'Plugin Check.mid');
    await fs.writeFile(midi, oneNote());
    const app = await _electron.launch({ executablePath: electronPath, args: [path.join(ROOT, 'apps/desktop/dist/chordinal.js'), '--headless', `--profile=${path.join(tmp, 'profile')}`, midi], cwd: ROOT });
    try
    {
        const page = await app.firstWindow();
        await until('the MIDI file opened', async ()=> (await page.title()).includes('Plugin Check'));
        let n = 0;
        /** exports the project as a WAV file and reads it back */
        const exportWav = async ()=>
        {
            const file = path.join(tmp, `${++n}.wav`);
            await app.evaluate((_e, file)=> globalThis.headlessAnswers.saveDialog.push(file), file);
            await until('Export is in the menu', ()=> app.evaluate(({ Menu })=> !!Menu.getApplicationMenu()?.getMenuItemById('exportAudio')?.enabled));
            await app.evaluate(({ Menu })=> Menu.getApplicationMenu().getMenuItemById('exportAudio').click());
            await page.getByRole('dialog', { name: 'Export as audio' }).getByRole('button', { name: 'Export' }).click();
            await until(`${path.basename(file)} was written`, ()=> existsSync(file));
            await until('the export finished', async ()=> (await fs.stat(file)).size > 1000);
            return samples(await fs.readFile(file));
        };
        await fn(page, exportWav);
    }
    finally
    {
        await stop(app.process(), LIMIT_MS);
        await fs.rm(tmp, { recursive: true, force: true });
    }
}

test('an instrument plugin picked in the side panel’s Tweak tab plays the track\'s note into an export', { skip: skip(SYNTH), timeout: 120000 }, ()=> withApp(async (page, exportWav)=>
{
    const library = await exportWav();
    await page.getByRole('region', { name: 'Browser' }).getByRole('button', { name: 'Tweak', exact: true }).click();
    // the plugins may have been looked for already, when the Instruments tab showed
    const look = page.getByRole('button', { name: 'Use a Plugin…' });
    if (await look.count()) await look.click();
    await page.getByLabel('Instrument plugin').selectOption({ label: 'Surge XT (Surge Synth Team)' });
    await page.getByRole('button', { name: 'Open Plugin Window' }).waitFor();
    const synth = await exportWav();
    assert.ok(onset(synth) >= 0, 'the plugin sounds');
    assert.ok(Math.abs(onset(synth) - onset(library)) < 48000 * 0.02, `on the beat: ${onset(library)} and ${onset(synth)}`);
    const diff = library.reduce((m, x, i)=> Math.max(m, Math.abs(x - (synth[i] ?? 0))), 0);
    assert.ok(diff > 0.01, 'not the library\'s sound');
}));

test('an instrument plugin in the Sounds browser is heard on a click and put on the track on a double-click', { skip: skip(SYNTH), timeout: 120000 }, ()=> withApp(async (page)=>
{
    const browser = page.getByRole('region', { name: 'Browser' });
    await browser.getByRole('button', { name: 'Instruments', exact: true }).click();
    await browser.getByRole('heading', { name: 'Plugins' }).waitFor();
    const synth = browser.getByText('Surge XT', { exact: true });
    await synth.click();
    await synth.dblclick();
    // the header names the plugin as a button that opens its window (not pressed here: no windows in tests)
    await until('the track plays Surge XT', ()=> page.getByRole('button', { name: 'Surge XT', exact: true }).and(page.getByTitle("Open Surge XT's window")).count().then(n => n > 0));
}));

test('an effect plugin added to a track changes its exported sound, and the export starts on the beat', { skip: skip(EFFECT), timeout: 120000 }, ()=> withApp(async (page, exportTo)=>
{
    const dry = await exportTo();

    await page.getByRole('tab', { name: 'Mixer' }).click();
    const add = page.locator('select[aria-label^="Add an effect to "]:not([aria-label="Add an effect to Master"])').first();
    await add.focus();
    await until('the plugins were found', ()=> add.locator('option', { hasText: 'Surge XT Effects' }).count().then(n => n > 0));
    await add.selectOption({ label: 'Surge XT Effects' });
    await page.getByRole('group', { name: 'Surge XT Effects' }).waitFor();
    const wet = await exportTo();

    assert.equal(wet.length, dry.length, 'the same length: the plugin\'s delay trimmed off');
    assert.ok(onset(dry) >= 0 && onset(wet) >= 0, 'both sound');
    assert.ok(Math.abs(onset(wet) - onset(dry)) < 48000 * 0.005, `the note starts on the beat: ${onset(dry)} and ${onset(wet)}`);
    const diff = dry.reduce((m, x, i)=> Math.max(m, Math.abs(x - wet[i])), 0);
    assert.ok(diff > 0.01, 'the plugin changed the sound');
}));
