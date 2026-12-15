// Desktop checks: a debug build of the app, headless (no window, Dock icon, sound, dialog or permission prompt), each on
// a throwaway profile with its own Documents and plugin folder. `just e2e-desktop` builds it first. The throwaway
// profile matters: the app must never read the owner's settings, projects or plugins.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { ONE_NOTE, expect, savedProject, test, type DesktopPage } from './desktopPage.ts';

const MAC = process.platform === 'darwin';

/** The question about unsaved changes, answered with Don't Save. */
async function dontSave(app: DesktopPage, title: string): Promise<void> {
  await expect.poll(() => app.dialog()).toBe(`Save changes to “${title}”?`);
  await app.answer('Don’t Save');
}

test.describe('Projects on disk', () => {
  test('a new project is saved to a chosen folder, asked about at close, and reopened at the next start', async ({
    desktop,
  }) => {
    const folder = path.join(desktop.folder, 'Night Drive');
    let app = await desktop.start().open();
    expect(await app.title()).toBe('Untitled — Chordinal');
    expect(await app.tracks()).toEqual(['Drums', 'Grand Piano']);
    expect(await app.prompts()).toEqual([]);
    const places = await app.places();
    for (const place of places.own) expect(place.startsWith(desktop.profile), place).toBe(true);

    await app.change();
    if (MAC) await expect.poll(async () => (await app.window()).frame?.edited).toBe(true);
    await app.request('answerSave', folder);
    await app.pick('save');
    await expect.poll(() => app.title()).toBe('Night Drive — Chordinal');
    expect((await app.prompts())[0]!.what).toMatchObject({
      defaultPath: path.join(desktop.profile, 'documents/Chordinal/Untitled'),
    });
    expect(savedProject(folder)).toMatchObject({ title: 'Night Drive' });
    expect(savedProject(folder).tracks).toHaveLength(3);
    if (MAC) {
      expect((await app.window()).frame?.edited).toBe(false);
      await expect
        .poll(() => app.menuItem('File', 'Open Recent', 'Night Drive').catch(() => null))
        .toMatchObject({ enabled: true });
    }

    await app.change();
    const closing = app.quit();
    await dontSave(app, 'Night Drive');
    await closing;
    expect(await app.exited).toBe(0);
    expect(savedProject(folder).tracks, 'the change was not saved').toHaveLength(3);

    app = await desktop.start().open();
    expect(await app.title()).toBe('Night Drive — Chordinal');
    expect(await app.tracks()).toHaveLength(3);
    await app.quit();

    // Gone at the next start: a new project, and Open Recent greys it out.
    rmSync(folder, { recursive: true });
    app = await desktop.start().open();
    expect(await app.title()).toBe('Untitled — Chordinal');
    if (MAC)
      expect(await app.menuItem('File', 'Open Recent', 'Night Drive')).toMatchObject({ enabled: false });
    expect(await app.errors()).toEqual([]);
    await app.quit();
  });

  for (const how of ['close', 'menu', 'terminate'] as const)
    test(`unsaved changes are asked about and saved when the app is quit (${how})`, async ({ desktop }) => {
      if (how === 'terminate' && !MAC) return;
      const folder = path.join(desktop.folder, 'Song');
      const app = await desktop.start().open();
      await app.saveTo(folder);
      const kept = path.join(desktop.profile, 'data/recovery/project.json');
      expect(existsSync(kept), 'nothing is unsaved').toBe(false);
      await app.change();
      expect(savedProject(folder).tracks, 'nothing saved it yet').toHaveLength(2);
      // Cancel stays.
      const ask = how === 'menu' ? () => app.pick('app:quit') : () => app.request(how);
      await ask();
      await expect.poll(() => app.dialog()).toBe('Save changes to “Song”?');
      await app.answer('Cancel');
      await expect.poll(() => app.dialog()).toBe(null);
      expect(await app.tracks()).toHaveLength(3);

      const quit = app.quit(how);
      await expect.poll(() => app.dialog()).toBe('Save changes to “Song”?');
      await app.answer('Save');
      await quit;
      expect(await app.exited).toBe(0);
      expect(savedProject(folder).tracks).toHaveLength(3);
      expect(existsSync(path.dirname(kept)), 'nothing is left to recover').toBe(false);
      const again = await desktop.start().open();
      expect(await again.title()).toBe('Song — Chordinal');
    });

  test('a change on the disk is asked about before it is replaced', async ({ desktop }) => {
    const folder = path.join(desktop.folder, 'Song');
    const app = await desktop.start().open();
    await app.saveTo(folder);
    writeFileSync(path.join(folder, 'project.json'), '{"changed":"elsewhere"}');
    await app.change();
    await app.pick('save');
    await expect.poll(() => app.dialog()).toContain('changed on disk');
    await app.answer('Cancel');
    expect(readFileSync(path.join(folder, 'project.json'), 'utf8')).toBe('{"changed":"elsewhere"}');
  });

  test('a project is opened with Open…, and its docs and folder in their own apps', async ({ desktop }) => {
    const folder = path.join(desktop.folder, 'Song');
    const app = await desktop.start().open();
    await app.change();
    await app.saveTo(folder);
    await app.pick('new');
    await expect.poll(() => app.title()).toBe('Untitled — Chordinal');
    await app.request('answerOpen', path.join(folder, 'project.json'));
    await app.pick('open');
    await expect.poll(() => app.title()).toBe('Song — Chordinal');
    await app.pick('reveal');
    await app.pick('readme');
    await expect.poll(() => app.kinds()).toContain('openPath');
    const prompts = await app.prompts();
    expect(prompts.find((p) => p.kind === 'showInFolder')?.what).toBe(path.join(folder, 'project.json'));
    expect(prompts.find((p) => p.kind === 'openPath')?.what).toMatch(/README\.md$/);
  });

  test('a MIDI file handed over at the start or while it runs opens as a new project', async ({
    desktop,
  }) => {
    const first = path.join(desktop.folder, 'Sage Rescue.mid'),
      second = path.join(desktop.folder, 'Later.midi');
    writeFileSync(first, ONE_NOTE);
    writeFileSync(second, ONE_NOTE);
    const app = await desktop.start(first).open();
    expect(await app.title()).toContain('Sage Rescue');
    await app.request('handOver', second);
    await dontSave(app, 'Sage Rescue');
    await expect.poll(() => app.title()).toContain('Later');
  });

  test('settings being written as the window closes are finished', async ({ desktop }) => {
    const app = await desktop.start().open();
    await app.evaluate(() => {
      const native = (globalThis as unknown as { chordinalNative: { storage: { write(x: object): void } } })
        .chordinalNative;
      native.storage.write({ mark: 'closing', filler: 'x'.repeat(20_000_000) });
      native.storage.write({ mark: 'closed' });
    });
    await app.quit();
    expect(await app.exited).toBe(0);
    const settings = JSON.parse(readFileSync(path.join(desktop.profile, 'data/save.json'), 'utf8'));
    expect(settings).toBeInstanceOf(Object);
    expect(readdirSync(path.join(desktop.profile, 'data')).filter((f) => f.includes('tmp'))).toEqual([]);
  });

  test('a project of many tracks opens, changes and is saved without a wait that shows', async ({
    desktop,
  }) => {
    const folder = path.join(desktop.profile, 'documents/Chordinal/Long');
    mkdirSync(folder, { recursive: true });
    const from = new URL('../test/fixtures/projects/first-light/project.json', import.meta.url);
    const project = JSON.parse(readFileSync(from, 'utf8'));
    const tracks = project.tracks.filter((t: { clips?: unknown[] }) => t.clips?.length);
    project.tracks = Array.from({ length: 60 }, (_, i) => ({
      ...tracks[i % tracks.length],
      id: `long${i}`,
      clips: tracks[i % tracks.length].clips.map((c: object, n: number) => ({ ...c, id: `long${i}-${n}` })),
      name: `Track ${i}`,
    }));
    project.title = 'Long';
    writeFileSync(path.join(folder, 'project.json'), JSON.stringify(project));
    const app = await desktop.start(folder).open();
    expect(await app.title()).toBe('Long — Chordinal');
    expect(await app.tracks()).toHaveLength(60);
    const took = await app.evaluate(async () => {
      const start = performance.now();
      ui.mouse(ui.get('button', 'New', 'body'), 'mousemove');
      await new Promise((done) => setTimeout(done));
      return performance.now() - start;
    });
    expect(took).toBeLessThan(500);
    await app.change();
    await app.pick('save');
    await expect.poll(() => app.title()).toBe('Long — Chordinal');
    expect(savedProject(folder).tracks).toHaveLength(61);
  });
});

test.describe('The window', () => {
  test('stays hidden, and drags by the page’s top row', async ({ desktop }) => {
    const app = await desktop.start().open();
    const { visible, frame } = await app.window();
    expect(visible).toBe(false);
    const chrome = () =>
      app.evaluate(() => {
        const style = (el: Element) => getComputedStyle(el);
        const region = (el: Element) => style(el).getPropertyValue('--app-region').trim();
        const toggle = '[aria-label="Show or hide the browser"]';
        const bar = document.querySelector('[role=group][aria-label=Transport]')!;
        const top = document.querySelector(`[aria-label="Side panel"] ${toggle}`)?.parentElement;
        const box = top?.getBoundingClientRect();
        return {
          bar: [style(bar).paddingLeft, region(bar), region(bar.querySelector('button')!)],
          top:
            top && box && style(top).display !== 'none'
              ? [
                  style(top).paddingLeft,
                  region(top),
                  region(top.querySelector('button')!),
                  box.top,
                  box.height,
                ]
              : null,
        };
      });
    if (!MAC) {
      expect(await chrome()).toMatchObject({ bar: ['12px', '', ''], top: null });
      return;
    }
    expect(await chrome()).toEqual({
      bar: ['12px', 'drag', 'no-drag'],
      top: ['84px', 'drag', 'no-drag', 0, 52],
    });
    expect(frame!.left).toBe(18);
    expect(Math.abs(frame!.middle - 26), 'the lights are in the middle of the top row').toBeLessThanOrEqual(
      0.5,
    );
    await app.click('Show or hide the browser');
    await expect.poll(chrome).toEqual({ bar: ['84px', 'drag', 'no-drag'], top: null });
    // A new title leaves them where they are.
    await app.change();
    await expect.poll(async () => Math.abs((await app.window()).frame!.middle - 26)).toBeLessThanOrEqual(0.5);
    await expect.poll(async () => (await app.window()).title).toMatch(/^• Untitled/);

    const titleBar = async () =>
      (await app.prompts()).filter((p) => p.kind === 'titleBar').map((p) => p.what);
    await app.evaluate(() => {
      const bar = document.querySelector('[role=group][aria-label=Transport]')!;
      const down = (el: Element, detail: number) =>
        el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail }));
      down(bar.querySelector('button')!, 1);
      down(bar, 1);
      down(bar, 2);
    });
    await expect.poll(titleBar).toEqual(['drag', 'double-click']);
  });

  test('a reload with unsaved changes asks first', async ({ desktop }) => {
    const app = await desktop.start().open();
    await app.change();
    await app.evaluate(() => {
      Object.assign(globalThis, { before: true });
    });
    await app.pick('app:reload');
    await expect.poll(() => app.request('eval', "'before' in globalThis")).toBe(false);
    await app.open();
    expect(await app.prompts()).toMatchObject([
      { kind: 'askToClose', what: { message: 'Close without saving?' } },
    ]);
    expect(await app.tracks(), 'what was not saved is gone').toHaveLength(2);
    expect(await app.title()).toBe('Untitled — Chordinal');
  });

  test('its dialogs take the keyboard, and nothing native shows', async ({ desktop }) => {
    const app = await desktop.start().open();
    const rename = (name: string) =>
      app.evaluate((n) => {
        const title = [...document.querySelectorAll('[title="Double-click to rename"]')];
        ui.mouse(
          title.find((t) => t.textContent === n)!,
          'dblclick',
        );
      }, name);
    await rename('Grand Piano');
    await expect.poll(() => app.dialog()).toBe('Track name');
    await app.evaluate(() => (document.activeElement as HTMLInputElement).select());
    await app.type('Lead');
    await app.press('Enter', true);
    await expect.poll(() => app.tracks()).toEqual(['Drums', 'Lead']);
    await rename('Lead');
    await expect.poll(() => app.dialog()).toBe('Track name');
    await app.type('Pad');
    await app.press('Escape');
    await expect.poll(() => app.dialog()).toBe(null);
    expect(await app.tracks()).toEqual(['Drums', 'Lead']);
    expect(await app.prompts()).toEqual([]);
  });

  test('web links open in the browser, and no other address loads in the window', async ({ desktop }) => {
    if (!MAC) return;
    const app = await desktop.start().open();
    await app.evaluate(() => {
      const link = (href: string, top: number) => {
        const a = document.createElement('a');
        Object.assign(a, { href, target: '_blank', textContent: href });
        a.style.cssText = `position: fixed; left: 0; top: ${top}px; width: 300px; height: 40px; z-index: 9999`;
        document.body.append(a);
      };
      link('https://example.com/docs', 200);
      link('file:///etc/hosts', 260);
    });
    await app.request('mouse', '20,220');
    await app.request('mouse', '20,280');
    await expect
      .poll(async () => (await app.prompts()).map((p) => p.what))
      .toEqual(['https://example.com/docs']);
    await app.request('eval', "location.href = 'https://example.com/'; true");
    await new Promise((done) => setTimeout(done, 300));
    expect(await app.request('eval', 'location.href')).toBe('chordinal://localhost/');
  });

  test('a file dropped on the page reaches it', async ({ desktop }) => {
    const app = await desktop.start().open();
    const dropped = await app.evaluate(() => {
      const samples = 24_000,
        bytes = new DataView(new ArrayBuffer(44 + samples * 2));
      [...'RIFF'].forEach((c, i) => bytes.setUint8(i, c.charCodeAt(0)));
      bytes.setUint32(4, 36 + samples * 2, true);
      [...'WAVEfmt '].forEach((c, i) => bytes.setUint8(8 + i, c.charCodeAt(0)));
      [16, 0x10001, 48_000, 96_000, 0x100002].forEach((v, i) => bytes.setUint32(16 + i * 4, v, true));
      [...'data'].forEach((c, i) => bytes.setUint8(36 + i, c.charCodeAt(0)));
      bytes.setUint32(40, samples * 2, true);
      const data = new DataTransfer();
      data.items.add(new File([bytes], 'Loop.wav', { type: 'audio/wav' }));
      const below = document.querySelector('[role=group][aria-label="Add tracks"]')!;
      for (const type of ['dragover', 'drop'])
        below.dispatchEvent(new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer: data }));
      return data.files.length;
    });
    expect(dropped).toBe(1);
    await expect.poll(() => app.tracks()).toHaveLength(3);
    // Not saved yet, its sound is in the copy a crash would bring back, and goes into the folder at the first save.
    const kept = path.join(desktop.profile, 'data/recovery/audio');
    await expect.poll(() => existsSync(kept) && readdirSync(kept)).toEqual(['Loop.wav']);
    const folder = path.join(desktop.folder, 'Drop');
    await app.saveTo(folder);
    await expect.poll(() => existsSync(path.join(folder, 'audio/Loop.wav'))).toBe(true);
    await expect.poll(() => existsSync(kept)).toBe(false);
  });

  test('a bug in the app ends a headless run with code 1 and no crash report', async ({ desktop }) => {
    const app = await desktop.start().open();
    app.request('panic', 'boom from the check').catch(() => {});
    expect(await app.exited).toBe(1);
    expect(app.stderr).toContain('boom from the check');
  });
});

test.describe('Menus', () => {
  test.beforeEach(() => test.skip(!MAC, 'the menu bar is read back on macOS'));

  test('the bar shows every shortcut and answers only its own', async ({ desktop }) => {
    const app = await desktop.start().open();
    expect((await app.menu()).map((m) => m.title)).toEqual([
      'Chordinal',
      'File',
      'Edit',
      'Track',
      'Transport',
      'View',
      'Window',
      'Help',
    ]);
    expect(await app.menuItem('Track', 'Record Melody')).toMatchObject({ enabled: true });
    expect((await app.menuItem('Track')).items!.map((i) => i.title)).not.toContain('Record a Chord');
    // The page answers Space itself: the bar has it only while a menu is open to be looked at.
    const key = async (...item: string[]) => (await app.menuItem(...item)).key;
    expect(await key('Transport', 'Play or Stop')).toBe('');
    await app.request('menuOpens');
    expect(await key('Transport', 'Play or Stop')).toBe(' ');
    // What changes under an open menu waits for it to close.
    await app.pick('newTrack');
    await expect.poll(() => app.tracks()).toHaveLength(3);
    expect(await app.menuItem('Edit', 'Undo')).toMatchObject({ enabled: false });
    await app.request('menuCloses');
    await expect.poll(() => key('Transport', 'Play or Stop')).toBe('');
    await expect.poll(() => app.menuItem('Edit', 'Undo')).toMatchObject({ enabled: true });
  });

  test('a text field keeps its keys and does its own edits', async ({ desktop }) => {
    const app = await desktop.start().open();
    const key = async (...item: string[]) => (await app.menuItem(...item)).key;
    expect(await key('Track', 'Delete Track')).toBe('cmd+\b');
    await app.change();
    await app.evaluate(() => {
      const box = document.createElement('input');
      box.id = 'test-box';
      document.body.append(box);
      box.focus();
      document.execCommand('insertText', false, 'one');
    });
    await expect.poll(() => key('Track', 'Delete Track')).toBe('');
    expect(await key('Edit', 'Duplicate')).toBe('');
    expect(await key('File', 'Save')).toBe('cmd+s');
    const box = () =>
      app.evaluate(() => {
        const b = document.getElementById('test-box') as HTMLInputElement;
        return [b.value, b.value.slice(b.selectionStart!, b.selectionEnd!)];
      });
    await app.pick('selectAll');
    await expect.poll(box).toEqual(['one', 'one']);
    await app.pick('undo');
    await expect.poll(box, 'the field’s own undo').toEqual(['', '']);
    expect(await app.tracks(), 'not the project’s').toHaveLength(3);
    await app.evaluate(() => document.getElementById('test-box')!.blur());
    await expect.poll(() => key('Track', 'Delete Track')).toBe('cmd+\b');
    await app.pick('undo');
    await expect.poll(() => app.tracks()).toHaveLength(2);
  });

  test('a key with ⌘ goes to the page first and then the bar, and ticks follow the page', async ({
    desktop,
  }) => {
    const app = await desktop.start().open();
    const S = 1;
    await app.request('key', `${S},s`);
    await expect.poll(() => app.kinds()).toEqual(['saveDialog']);
    expect(await app.menuItem('Transport', 'Metronome')).toMatchObject({ checked: false });
    await app.pick('metronome');
    await expect.poll(() => app.menuItem('Transport', 'Metronome')).toMatchObject({ checked: true });
    expect(await app.menuItem('View', 'Theme', 'System')).toMatchObject({ checked: true });
    await app.pick('themeSystem');
    expect(await app.menuItem('View', 'Theme', 'System')).toMatchObject({ checked: true });
    await app.pick('app:full-screen');
    expect((await app.prompts()).at(-1)).toEqual({ kind: 'fullScreen', what: true });
    // The dialogs the page draws, from the bar.
    await app.pick('commandMenu');
    await expect.poll(() => app.dialog()).toBe('Command menu');
    await app.press('Escape');
    await expect.poll(() => app.dialog()).toBe(null);
    await app.pick('shortcuts');
    await expect.poll(() => app.dialog()).toBe('Keyboard shortcuts');
    await app.answer('Done');
  });

  test('a right-click builds its menu from the page’s, and the web view’s own never shows', async ({
    desktop,
  }) => {
    const app = await desktop.start().open();
    const answered = await app.evaluate(() =>
      ['[title="Double-click to rename"]', '[role=status]'].map((where) => {
        const e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 });
        document.querySelector(where)!.dispatchEvent(e);
        return e.defaultPrevented;
      }),
    );
    expect(answered).toEqual([true, true]);
    expect(app.stderr).toBe('');
  });
});

test.describe('Keys', () => {
  test('a key held down acts once or goes on, as it should', async ({ desktop }) => {
    const app = await desktop.start().open();
    const hold = (key: string, code: string) =>
      app.evaluate(
        (k) => {
          for (let i = 0; i < 6; i++)
            document.body.dispatchEvent(
              new KeyboardEvent('keydown', { ...k, repeat: i > 0, bubbles: true, cancelable: true }),
            );
          document.body.dispatchEvent(new KeyboardEvent('keyup', { ...k, bubbles: true }));
        },
        { key, code },
      );
    const panel = () => app.evaluate(() => document.querySelector('[aria-label="Side panel"]') !== null);
    await app.evaluate(() =>
      ui.mouse(document.querySelector('[role=region][aria-label=Arrangement]')!, 'click'),
    );
    expect(await panel()).toBe(true);
    await app.press('b');
    await expect.poll(panel).toBe(false);
    await app.press('b');
    await expect.poll(panel).toBe(true);
    const at = () => app.evaluate(() => document.querySelector('.lcd')!.textContent);
    const before = await at();
    await hold('.', 'Period');
    await expect.poll(at, 'six bars on').toMatch(/^7\.1/);
    expect(before).toMatch(/^1\.1/);
    expect(await app.errors()).toEqual([]);
  });
});
