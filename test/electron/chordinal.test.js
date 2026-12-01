// Chordinal's shell, run headless (no window on screen, no dialog): start-up, Save As to a chosen folder, the close
// question, reopening at the next start, and a missing project at start-up (Chordinal PRD §4); the macOS title bar (§5.8);
// a MIDI file handed over by the Finder's Open With (§9.2).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electronPath from 'electron';
import { _electron } from 'playwright-core';
import { stop as stopProcess } from './stop.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const LIMIT_MS = 15000;
// where a headless Chordinal keeps its settings and Documents (electron/shell.js)
// this file's own profile, so other test files running at the same time keep theirs
const PROFILE = path.join(os.tmpdir(), `chordinal-test-${process.pid}`);
const DATA = path.join(PROFILE, 'data'), DOCS = path.join(PROFILE, 'documents');

async function until(what, fn)
{
    const deadline = Date.now() + LIMIT_MS;
    while (!await fn())
    {
        assert.ok(Date.now() < deadline, what);
        await new Promise(r => setTimeout(r, 100));
    }
}

// every app started, so the file can stop them all even when a test fails partway
const running = new Set();

/** stops the app (stop.js) and forgets it */
async function stop(run)
{
    if (!run) return;
    running.delete(run);
    await stopProcess(run.proc, LIMIT_MS);
}

/** removes a folder, retrying while Windows still holds a file in it that a closing app had open */
const remove = (dir)=> fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

test.after(async ()=> { for (const run of [...running]) await stop(run); });

async function launch(marker, ...handed)
{
    const app = await _electron.launch({ executablePath: electronPath, args: [path.join(ROOT, 'apps/desktop/dist/chordinal.js'), '--headless', `--profile=${PROFILE}`, ...handed], cwd: ROOT });
    const page = await app.firstWindow();
    await page.waitForLoadState('domcontentloaded');
    // if the headless gate ever breaks, a native dialog still stays off the screen: it leaves a marker and answers
    await app.evaluate(({ dialog }, marker)=>
    {
        const fs = process.getBuiltinModule('node:fs');
        dialog.showMessageBoxSync = ()=> { fs.writeFileSync(marker, ''); return 0; };
        dialog.showSaveDialog = async ()=> { fs.writeFileSync(marker, ''); return { canceled: true }; };
        dialog.showOpenDialog = async ()=> { fs.writeFileSync(marker, ''); return { canceled: true, filePaths: [] }; };
    }, marker);
    await page.waitForFunction(()=> document.querySelector('[aria-label$=" clips"]'));
    await until('the menu bar was built', ()=> app.evaluate(({ Menu })=> !!Menu.getApplicationMenu()?.getMenuItemById('saveAs')));
    const click = async (id)=>
    {
        await until(`${id} is in the menu`, ()=> app.evaluate(({ Menu }, id)=> !!Menu.getApplicationMenu()?.getMenuItemById(id)?.enabled, id));
        await app.evaluate(({ Menu }, id)=> Menu.getApplicationMenu().getMenuItemById(id).click(), id);
    };
    const run = { app, page, proc: app.process(), click };
    running.add(run);
    return run;
}

/** closes the window and waits for the app to quit, so the next start finds it gone */
async function quit(run)
{
    const exited = new Promise(r => run.proc.once('exit', ()=> r(true)));
    await run.app.evaluate(({ BrowserWindow })=> BrowserWindow.getAllWindows()[0].close());
    assert.equal(await Promise.race([exited, new Promise(r => setTimeout(()=> r(false), LIMIT_MS))]), true, 'the app quit');
}

test('Chordinal starts on a new project, saves it to a chosen folder, asks before closing, and reopens it next time', { skip: !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) && 'run just build first', timeout: 90000 }, async ()=>
{
    await remove(DATA);
    await remove(DOCS);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chordinal-'));
    const marker = path.join(tmp, 'dialog-shown'), folder = path.join(tmp, 'Night Drive');
    let run = null;
    try
    {
        // §4.2, §4.3: the first run opens a new project, saying nothing
        run = await launch(marker);
        const { app, page, click } = run;
        assert.equal(await page.title(), 'Untitled — Chordinal');
        assert.deepEqual(await page.getByRole('group', { name: / track$/ }).count(), 2, 'a drum track and a Grand Piano track');
        assert.deepEqual(await app.evaluate(()=> globalThis.headlessPrompts), []);

        // §5.8: on macOS the browser runs to the top and its top row holds the traffic lights and the browser's toggle; the
        // transport beside it is the rest of the title bar. Both drag the window, their buttons don't. With the browser
        // hidden, the transport makes room for the lights.
        const unified = process.platform === 'darwin';
        await until('the page knows how it is framed', async ()=> await page.evaluate(()=> document.documentElement.classList.contains('unified')) === unified);
        const chrome = ()=> page.evaluate(()=>
        {
            const style = (el)=> el ? getComputedStyle(el) : null;
            const region = (el)=> style(el).getPropertyValue('-webkit-app-region') || style(el).getPropertyValue('app-region');
            const toggle = '[aria-label="Show or hide the browser"]';
            const bar = document.querySelector('[role=group][aria-label=Transport]'), top = document.querySelector(`[aria-label="Side panel"] ${toggle}`)?.parentElement;
            const shown = [...document.querySelectorAll(toggle)].filter(b => b.getClientRects().length).map(b => b.closest('[aria-label="Side panel"]') ? 'browser' : 'transport');
            return {
                bar: { padding: style(bar).paddingLeft, region: region(bar), button: region(bar.querySelector('button')) },
                top: top && style(top).display !== 'none' ? { padding: style(top).paddingLeft, region: region(top), y: top.getBoundingClientRect().top, height: top.getBoundingClientRect().height, button: region(top.querySelector('button')) } : null,
                toggle: shown,
            };
        });
        if (unified)
        {
            assert.deepEqual(await chrome(), {
                bar: { padding: '12px', region: 'drag', button: 'no-drag' },
                top: { padding: '84px', region: 'drag', y: 0, height: 52, button: 'no-drag' },
                toggle: ['browser'],
            });
            await page.getByRole('complementary', { name: 'Side panel' }).getByRole('button', { name: 'Show or hide the browser' }).click();
            await until('the browser hides', async ()=> (await chrome()).top === null);
            assert.deepEqual(await chrome(), { bar: { padding: '84px', region: 'drag', button: 'no-drag' }, top: null, toggle: ['transport'] });
            await page.getByRole('group', { name: 'Transport' }).getByRole('button', { name: 'Show or hide the browser' }).click();
            await until('the browser comes back', async ()=> (await chrome()).top !== null);
        }
        else
        {
            const c = await chrome();
            assert.equal(c.bar.padding, '12px');
            assert.equal(c.top, null);
            assert.deepEqual(c.toggle, ['transport']);
        }

        // §4.8: an unsaved change shows a dot
        await click('newTrack');
        await until('the title has a dot', async ()=> (await page.title()).startsWith('• '));

        // §4.6: the first save asks for a folder, in Documents/Chordinal/ by default, and writes project.json there
        await app.evaluate((x, folder)=> { globalThis.headlessAnswers.saveDialog.push(folder); }, folder);
        await click('save');
        await until('saved', async ()=> await page.title() === 'Night Drive — Chordinal');
        const asked = await app.evaluate(()=> globalThis.headlessPrompts.find(p => p.kind === 'saveDialog').what.defaultPath);
        assert.equal(asked, path.join(DOCS, 'Chordinal', 'Untitled'));
        const saved = JSON.parse(await fs.readFile(path.join(folder, 'project.json'), 'utf8'));
        assert.equal(saved.title, 'Night Drive');
        assert.equal(saved.tracks.length, 3);
        await until('it is in Open Recent', ()=> app.evaluate(({ Menu }, id)=> !!Menu.getApplicationMenu()?.getMenuItemById(id), `recent:${folder}`));

        // §4.7: closing with unsaved changes asks in the window; Don't Save closes without saving
        await click('newTrack');
        await until('the title has a dot', async ()=> (await page.title()).startsWith('• '));
        const exited = new Promise(r => run.proc.once('exit', ()=> r(true)));
        await app.evaluate(({ BrowserWindow })=> BrowserWindow.getAllWindows()[0].close());
        await page.getByRole('dialog', { name: 'Save changes to “Night Drive”?' }).getByRole('button', { name: 'Don’t Save' }).click();
        assert.equal(await Promise.race([exited, new Promise(r => setTimeout(()=> r(false), LIMIT_MS))]), true, 'the app quit');
        assert.equal(JSON.parse(await fs.readFile(path.join(folder, 'project.json'), 'utf8')).tracks.length, 3, 'the change was not saved');

        // §4.1: the next start reopens it
        run = await launch(marker);
        assert.equal(await run.page.title(), 'Night Drive — Chordinal');
        assert.equal(await run.page.getByRole('group', { name: / track$/ }).count(), 3);
        await quit(run);

        // §4.2, §4.5: gone at the next start: a new project, and Open Recent greys it out
        await fs.rm(folder, { recursive: true });
        run = await launch(marker);
        assert.equal(await run.page.title(), 'Untitled — Chordinal');
        assert.equal(await run.app.evaluate(({ Menu }, id)=> Menu.getApplicationMenu().getMenuItemById(id)?.enabled, `recent:${folder}`), false);
        await quit(run);
        assert.equal(existsSync(marker), false, 'no native dialog was asked for');
    }
    finally
    {
        await stop(run);
        await remove(tmp);
    }
});

test('a reload with unsaved changes asks through the headless gate, never a native dialog', { skip: !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) && 'run just build first', timeout: 60000 }, async ()=>
{
    await remove(DATA);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chordinal-'));
    const marker = path.join(tmp, 'dialog-shown');
    let run = null;
    try
    {
        run = await launch(marker);
        await run.click('newTrack');
        await until('the title has a dot', async ()=> (await run.page.title()).startsWith('• '));
        await run.page.reload();
        await run.page.waitForFunction(()=> document.querySelector('[aria-label$=" clips"]'));
        const prompts = await run.app.evaluate(()=> globalThis.headlessPrompts.map(p => p.what.message ?? p.kind));
        assert.deepEqual(prompts, ['Close without saving?']);
        assert.equal(existsSync(marker), false, 'no native dialog was asked for');
    }
    finally
    {
        await stop(run);
        await remove(tmp);
    }
});

test('the window\'s own dialogs take the keyboard: ⌘↩ presses the main answer, Escape cancels, nothing native shows', { skip: !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) && 'run just build first', timeout: 60000 }, async ()=>
{
    await remove(DATA);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chordinal-'));
    const marker = path.join(tmp, 'dialog-shown');
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control';
    let run = null;
    try
    {
        run = await launch(marker);
        const { page } = run;
        const name = page.getByRole('group', { name: 'Grand Piano track' }).getByTitle('Double-click to rename');
        const dialog = page.getByRole('dialog', { name: 'Track name' });
        // renaming a track asks in the window; ⌘↩ answers from the text field, the same as Rename
        await name.dblclick();
        await dialog.getByRole('textbox').waitFor();
        await page.keyboard.press(`${mod}+A`);
        await page.keyboard.type('Lead');
        await page.keyboard.press(`${mod}+Enter`);
        await dialog.waitFor({ state: 'hidden' });
        await until('the track is renamed', async ()=> await page.getByTitle('Double-click to rename').nth(1).textContent() === 'Lead');
        // Escape takes back what was typed
        await page.getByRole('group', { name: 'Lead track' }).getByTitle('Double-click to rename').dblclick();
        await dialog.getByRole('textbox').waitFor();
        await page.keyboard.type('Pad');
        await page.keyboard.press('Escape');
        await dialog.waitFor({ state: 'hidden' });
        assert.equal(await page.getByTitle('Double-click to rename').nth(1).textContent(), 'Lead');
        assert.deepEqual(await run.app.evaluate(()=> globalThis.headlessPrompts), [], 'nothing went to a native dialog');
        assert.equal(existsSync(marker), false, 'no native dialog was asked for');
    }
    finally
    {
        await stop(run);
        await remove(tmp);
    }
});

test('the track headers and the browser: a header\'s double-click, + Drums, the tabs, the edge and B', { skip: !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) && 'run just build first', timeout: 60000 }, async ()=>
{
    await remove(DATA);
    await remove(DOCS);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chordinal-'));
    const marker = path.join(tmp, 'dialog-shown');
    let run = null;
    try
    {
        run = await launch(marker);
        const { page } = run;
        // §6.1: a header per track, in track order, with a volume knob
        assert.deepEqual(await page.getByTitle('Double-click to rename').allTextContents(), ['Drums', 'Grand Piano']);
        assert.equal(await page.getByRole('group', { name: / track$/ }).getByRole('slider', { name: / volume$/ }).count(), 2);

        // §6.2: double-clicking the drum track's header makes a pattern at the playhead and opens the step grid
        await page.getByRole('group', { name: / track$/ }).first().getByTitle('Instrument').dblclick();
        await until('the step grid is open', async ()=> await page.getByRole('tab', { selected: true }).textContent() === 'Step Grid');

        // §6.4: + Add Drums
        await page.getByRole('group', { name: 'Add tracks' }).getByRole('button', { name: /Drums/ }).click();
        assert.equal(await page.getByRole('group', { name: / track$/ }).count(), 3);

        // §7.1: the tabs
        await page.getByRole('region', { name: 'Browser' }).getByRole('button', { name: 'Kits', exact: true }).click();
        assert.ok(await page.getByRole('region', { name: 'Browser' }).getByText(/^Standard/).count() > 0, 'the kits are listed');
        await page.getByRole('region', { name: 'Browser' }).getByRole('button', { name: 'Synths', exact: true }).click();
        assert.equal(await page.getByRole('region', { name: 'Browser' }).getByRole('heading').first().textContent(), 'Bass', 'the synths are listed by group');
        await page.getByRole('region', { name: 'Browser' }).getByRole('button', { name: 'Instruments', exact: true }).click();
        // Plugins come first when any are installed
        await page.getByRole('region', { name: 'Browser' }).getByRole('heading', { name: 'Piano', exact: true }).waitFor();

        // §5.2: the right edge drags, and B hides and shows the panel
        const box = await page.getByRole('complementary', { name: 'Side panel' }).getByTitle('Drag to resize').boundingBox();
        const before = (await page.getByRole('complementary', { name: 'Side panel' }).boundingBox()).width;
        await page.mouse.move(box.x + 3, box.y + 200);
        await page.mouse.down();
        await page.mouse.move(box.x + 63, box.y + 200, { steps: 4 });
        await page.mouse.up();
        assert.equal(Math.round((await page.getByRole('complementary', { name: 'Side panel' }).boundingBox()).width - before), 60);
        await page.getByRole('region', { name: 'Arrangement' }).click();
        await page.keyboard.press('b');
        await until('the panel is hidden', async ()=> !await page.getByRole('complementary', { name: 'Side panel' }).count());
        await page.keyboard.press('b');
        await until('the panel is back', async ()=> !!await page.getByRole('complementary', { name: 'Side panel' }).count());
        // while the piano roll has the focus its letters play notes, so B doesn't hide the panel until the arrangement is clicked
        await page.getByRole('tab', { name: 'Piano Roll' }).click();
        await page.getByTestId('piano-roll').click({ position: { x: 5, y: 5 } });
        await page.keyboard.press('b');
        await new Promise(r => setTimeout(r, 300));
        assert.ok(await page.getByRole('complementary', { name: 'Side panel' }).count(), 'B played a note instead of hiding the panel');
        await page.getByRole('region', { name: 'Arrangement' }).click();
        await page.keyboard.press('b');
        await until('the panel is hidden again', async ()=> !await page.getByRole('complementary', { name: 'Side panel' }).count());
        await page.keyboard.press('b');
        await until('the panel is back again', async ()=> !!await page.getByRole('complementary', { name: 'Side panel' }).count());
        // the command menu runs the same commands as the keys and the menu bar; Cmd+/ lists them
        await run.click('commandMenu');
        await page.getByRole('dialog', { name: 'Command menu' }).locator('input:focus').waitFor();
        await page.keyboard.type('sidebar');
        await page.keyboard.press('Enter');
        await until('the command menu closed and hid the panel', async ()=> !await page.getByRole('dialog', { name: 'Command menu' }).count() && !await page.getByRole('complementary', { name: 'Side panel' }).count());
        await run.click('commandMenu');
        await page.getByRole('dialog', { name: 'Command menu' }).locator('input:focus').waitFor();
        await page.keyboard.press('Escape');
        await until('Esc closed the command menu', async ()=> !await page.getByRole('dialog', { name: 'Command menu' }).count());
        assert.ok(!await page.getByRole('complementary', { name: 'Side panel' }).count(), 'Esc ran nothing');
        await run.click('shortcuts');
        const shortcuts = page.getByRole('dialog', { name: 'Keyboard shortcuts' });
        assert.match(await shortcuts.textContent(), /Duplicate/);
        await shortcuts.getByRole('button', { name: 'Done' }).click();
        await until('the shortcuts closed', async ()=> !await shortcuts.count());
        await run.click('browser');
        await until('the panel is back after the shortcuts', async ()=> !!await page.getByRole('complementary', { name: 'Side panel' }).count());
        // §9.3: recording is Chordinal's: Record Melody on a track (not clicked: a headless run never opens the microphone)
        const menuItem = (id)=> run.app.evaluate(({ Menu }, id)=> { const m = Menu.getApplicationMenu().getMenuItemById(id); return m && { enabled: m.enabled }; }, id);
        assert.deepEqual(await menuItem('recordMelody'), { enabled: true });
        assert.equal(await menuItem('recordChord'), null, 'there is no Record a Chord');
        await run.app.evaluate(({ BrowserWindow })=> BrowserWindow.getAllWindows()[0].webContents.send('doc:closing'));
        await page.getByRole('dialog').getByRole('button', { name: 'Don’t Save' }).click();
        await until('the app quit', ()=> run.proc.exitCode !== null);
        assert.equal(existsSync(marker), false, 'no native dialog was asked for');
    }
    finally
    {
        await stop(run);
        await remove(tmp);
    }
});

test('while a text field has focus, the menu bar leaves Cmd+Backspace and the other editing keys to it', { skip: !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) && 'run just build first', timeout: 60000 }, async ()=>
{
    const marker = path.join(os.tmpdir(), `chordinal-dialog-${Date.now()}`);
    const run = await launch(marker);
    try
    {
        const registered = (id)=> run.app.evaluate(({ Menu }, id)=> Menu.getApplicationMenu().getMenuItemById(id).registerAccelerator, id);
        assert.equal(await registered('deleteTrack'), true);
        await run.page.evaluate(()=> { const box = document.createElement('input'); box.id = 'test-box'; document.body.append(box); box.focus(); });
        await until('the bar was built for typing', async ()=> await registered('deleteTrack') === false);
        assert.equal(await registered('duplicate'), false);
        assert.equal(await registered('save'), true, 'Save still answers Cmd+S');
        await run.page.evaluate(()=> document.getElementById('test-box').blur());
        await until('the bar was built again', async ()=> await registered('deleteTrack') === true);
        assert.ok(!existsSync(marker), 'no dialog was shown');
    }
    finally { await stop(run); }
});

/** a one-track MIDI file with one note and no title, so the project is named after the file */
const oneNote = ()=> Uint8Array.from([
    0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96,
    0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 13, 0, 0x90, 60, 100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0,
]);

test('a MIDI file handed over at start-up or while it runs (the Finder\'s Open With) opens as a new project', { skip: !existsSync(path.join(ROOT, 'apps/web/dist/chordinal.js')) && 'run just build first', timeout: 60000 }, async ()=>
{
    await remove(DATA);
    const tmp = await fs.mkdtemp(path.join(os.tmpdir(), 'chordinal-'));
    const marker = path.join(tmp, 'dialog-shown');
    const first = path.join(tmp, 'Sage Rescue.mid'), second = path.join(tmp, 'Later.midi');
    await fs.writeFile(first, oneNote());
    await fs.writeFile(second, oneNote());
    let run = null;
    try
    {
        run = await launch(marker, first);
        await until('the handed MIDI file opened', async ()=> (await run.page.title()).includes('Sage Rescue'));
        // macOS's open-file while it runs
        await run.app.evaluate(({ app }, file)=> app.emit('open-file', { preventDefault() {} }, file), second);
        // the first import is unsaved, so it asks in the window first (§9.2)
        await run.page.getByRole('dialog').getByRole('button', { name: 'Don’t Save' }).click();
        await until('the second one opened', async ()=> (await run.page.title()).includes('Later'));
        assert.equal(existsSync(marker), false, 'no native dialog was asked for');
    }
    finally
    {
        await stop(run);
        await remove(tmp);
    }
});
