// Editing notes in the piano roll, with undo and redo.
import {
  clickAt,
  expect,
  openApp,
  savedNotes,
  saveAs,
  storedProject,
  test,
  trackHeader,
  watchErrors,
} from './fixtures.ts';

/** the piano roll's keyboard at the left, and the chord names above the lanes (roll-view.ts) */
const GUTTER = 52;
const STRIP = 26;

test.describe('Editing', () => {
  test('notes added in the piano roll come back after undo and redo', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    await expect(roll).toBeVisible();

    // three notes, a beat apart (the view shows 40 px a beat), on different keys
    for (const [i, y] of [STRIP + 30, STRIP + 54, STRIP + 78].entries()) {
      await clickAt(page, 'piano-roll', GUTTER + 20 + i * 40, y);
    }
    // nothing picked, so the notes look the same however they came back
    await page.mouse.move(0, 0);
    await page.keyboard.press('Escape');
    const added = await roll.screenshot();

    for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+KeyZ');
    await expect(page).toHaveTitle('Untitled — Chordinal');
    expect((await roll.screenshot()).equals(added), 'undo takes the notes away').toBe(false);

    for (let i = 0; i < 3; i++) await page.keyboard.press('ControlOrMeta+Shift+KeyZ');
    await expect(page).toHaveTitle('• Untitled — Chordinal');
    await page.keyboard.press('Escape');
    await expect
      .poll(async () => (await roll.screenshot()).equals(added), { message: 'redo brings them back' })
      .toBe(true);

    await saveAs(page, 'Notes');
    const notes = savedNotes((await storedProject(page, 'Notes')) ?? '', 'Grand Piano');
    expect(notes).toHaveLength(3);
    expect(new Set(notes.map(([, , key]) => key)).size).toBe(3);
    expect(errors).toEqual([]);
  });

  test('Alt-drag slices a note in two and Cmd-drag (Ctrl on Windows and Linux) deletes the notes it passes over', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    const box = (await roll.boundingBox())!;
    const at = (x: number, y: number) => [box.x + x, box.y + y] as const;
    const y = STRIP + 40;

    // one note two beats long (40 px a beat), drawn by dragging out its length
    await page.mouse.move(...at(GUTTER + 20, y));
    await page.mouse.down();
    await page.mouse.move(...at(GUTTER + 100, y), { steps: 4 });
    await page.mouse.up();

    // a line down through its middle cuts it in two
    await page.keyboard.down('Alt');
    await page.mouse.move(...at(GUTTER + 60, y - 12));
    await page.mouse.down();
    await page.mouse.move(...at(GUTTER + 61, y + 12), { steps: 3 });
    await page.mouse.up();
    await page.keyboard.up('Alt');

    await saveAs(page, 'Sliced');
    const halves = savedNotes((await storedProject(page, 'Sliced')) ?? '', 'Grand Piano');
    expect(halves).toHaveLength(2);
    expect(new Set(halves.map(([, , key]) => key)).size, 'both halves on the same key').toBe(1);

    // sweep across both halves
    const command = process.platform === 'darwin' ? 'Meta' : 'Control';
    await page.keyboard.down(command);
    await page.mouse.move(...at(GUTTER + 30, y));
    await page.mouse.down();
    await page.mouse.move(...at(GUTTER + 90, y), { steps: 2 });
    await page.mouse.up();
    await page.keyboard.up(command);
    await page.keyboard.press('ControlOrMeta+KeyS');
    await expect
      .poll(async () => savedNotes((await storedProject(page, 'Sliced')) ?? '', 'Grand Piano').length)
      .toBe(0);

    await page.keyboard.press('ControlOrMeta+KeyZ');
    await page.keyboard.press('ControlOrMeta+KeyS');
    await expect
      .poll(async () => savedNotes((await storedProject(page, 'Sliced')) ?? '', 'Grand Piano').length, {
        message: 'one undo brings back both halves',
      })
      .toBe(2);
    expect(errors).toEqual([]);
  });

  test('Cmd V pastes copied notes under the mouse in the piano roll, snapped to the grid', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    const box = (await roll.boundingBox())!;
    const y = STRIP + 40;

    // one note at the start (40 px a beat), copied
    await clickAt(page, 'piano-roll', GUTTER + 4, y);
    await page.keyboard.press('ControlOrMeta+KeyA');
    await page.keyboard.press('ControlOrMeta+KeyC');
    // the mouse a little past beat 2, on another key: the copy lands on beat 2, on the note's own key
    await page.mouse.move(box.x + GUTTER + 2 * 40 + 3, box.y + y + 40);
    await page.keyboard.press('ControlOrMeta+KeyV');

    await saveAs(page, 'Pasted');
    const notes = savedNotes((await storedProject(page, 'Pasted')) ?? '', 'Grand Piano');
    expect(notes).toHaveLength(2);
    const [a, b] = [...notes].sort((p, q) => Number(p[0]) - Number(q[0]));
    expect(Number(b?.[0]) - Number(a?.[0]), 'pasted two beats on, where the mouse is').toBe(2);
    expect(b?.[2], 'on the copied key').toBe(a?.[2]);
    expect(errors).toEqual([]);
  });

  test('a note drawn past a clip grows it, the status bar names the key and place under the mouse, and Paint lays a note on each step', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    const box = (await roll.boundingBox())!;
    const y = STRIP + 40;

    // a note at the start makes a one-bar clip; one in the next bar goes into it, and it grows to two bars
    await clickAt(page, 'piano-roll', GUTTER + 4, y);
    await clickAt(page, 'piano-roll', GUTTER + 5 * 40 + 4, y);
    await page.mouse.move(box.x + GUTTER + 6 * 40 + 4, box.y + y);
    await expect(page.locator('.status-bar .pointer')).toHaveText(/^[A-G]#?-?\d · 2\.3/);

    // Paint: one drag from beat 8 to past beat 10 lays a note on each step it passes
    await page.getByRole('checkbox', { name: 'Paint' }).check();
    await page.mouse.move(box.x + GUTTER + 8 * 40 + 4, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + GUTTER + 9 * 40 + 4, box.y + y, { steps: 4 });
    await page.mouse.move(box.x + GUTTER + 10 * 40 + 4, box.y + y, { steps: 4 });
    await page.mouse.up();

    await saveAs(page, 'Grown');
    const text = (await storedProject(page, 'Grown')) ?? '';
    const piano = (
      JSON.parse(text) as { tracks: { name: string; clips: { beats: number }[] }[] }
    ).tracks.find((t) => t.name === 'Grand Piano');
    expect(
      piano?.clips.map((c) => c.beats),
      'one clip, grown to three bars by the painted notes',
    ).toEqual([12]);
    expect(
      savedNotes(text, 'Grand Piano').length,
      'two drawn, at least three painted',
    ).toBeGreaterThanOrEqual(5);
    expect(errors).toEqual([]);
  });

  test("a pinch over the roll's keyboard makes the keys taller, and Reset Zoom puts them back", async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    const box = (await roll.boundingBox())!;
    const reset = page.getByRole('button', { name: 'Reset Zoom' });
    await expect(reset).toBeDisabled();
    const before = await roll.screenshot();

    // a trackpad pinch comes as the wheel with Ctrl held
    await page.mouse.move(box.x + GUTTER / 2, box.y + box.height / 2);
    await page.keyboard.down('Control');
    await page.mouse.wheel(0, -60);
    await page.keyboard.up('Control');
    await expect(reset).toBeEnabled();
    expect((await roll.screenshot()).equals(before), 'the keys are taller').toBe(false);

    await reset.click();
    await expect(reset).toBeDisabled();
    expect(errors).toEqual([]);
  });

  test("WebKit's own pinch events zoom the roll as the wheel with Ctrl does, and never the page", async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    const reset = page.getByRole('button', { name: 'Reset Zoom' });
    await expect(reset).toBeDisabled();
    const before = await roll.screenshot();

    // Safari and the Mac app send these three for a pinch over the roll's keyboard; no other browser does
    const handled = await roll.evaluate((el, x) => {
      const box = el.getBoundingClientRect();
      const at = { clientX: box.left + x, clientY: box.top + box.height / 2, altKey: false };
      return ['gesturestart', 'gesturechange', 'gestureend'].map((type, i) => {
        const e = new Event(type, { bubbles: true, cancelable: true });
        Object.assign(e, at, { scale: i === 0 ? 1 : 1.8 });
        el.dispatchEvent(e);
        return e.defaultPrevented;
      });
    }, GUTTER / 2);
    expect(handled, 'the page keeps its own size').toEqual([true, true, false]);
    await expect(reset).toBeEnabled();
    expect((await roll.screenshot()).equals(before), 'the keys are taller').toBe(false);
    expect(errors).toEqual([]);
  });

  test("a key pressed on the roll's keyboard or typed lights its row while it sounds", async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    const roll = page.getByTestId('piano-roll');
    await expect(roll).toBeVisible();
    const box = await roll.boundingBox();
    if (!box) throw new Error('no piano roll');
    // a pixel of the row out to the right, away from any note
    const y = STRIP + 100;
    const row = async () =>
      (
        await page.screenshot({ clip: { x: box.x + box.width - 40, y: box.y + y, width: 4, height: 2 } })
      ).toString('base64');
    const before = await row();

    await page.mouse.move(box.x + 10, box.y + y);
    await page.mouse.down();
    await expect.poll(row, { message: 'the row lights while the key is held' }).not.toBe(before);
    await page.screenshot({ path: test.info().outputPath('held-key.png') });
    await page.mouse.up();
    await expect.poll(row, { message: 'and goes back when it is let go' }).toBe(before);

    // the press gave the roll the focus, so the letter keys play it: A is C in the current octave
    const unlit = await roll.screenshot();
    await page.keyboard.down('KeyA');
    await expect
      .poll(async () => (await roll.screenshot()).equals(unlit), { message: 'a typed key lights its row' })
      .toBe(false);
    await page.screenshot({ path: test.info().outputPath('typed-key.png') });
    await page.keyboard.up('KeyA');
    await expect
      .poll(async () => (await roll.screenshot()).equals(unlit), { message: 'and lets it go with the key' })
      .toBe(true);

    await expect(page).toHaveTitle('Untitled — Chordinal');
    expect(errors).toEqual([]);
  });
  test('letters typed into the piano roll are kept from the shortcuts and the menu bar until the arrangement is clicked', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    await page.getByRole('tab', { name: 'Piano Roll' }).click();
    await clickAt(page, 'piano-roll', 10, STRIP + 100); // a key on the roll's keyboard: the roll has the focus
    // a listener added after the app's: a key the page left unhandled would go on to the desktop app's menu bar, which
    // answers its plain-letter shortcuts itself on macOS (A is Show Automation, M mutes, B shows the browser)
    await page.evaluate(() => {
      const w = window as unknown as { unhandled: string[] };
      w.unhandled = [];
      addEventListener('keydown', (e) => {
        if (!e.defaultPrevented) w.unhandled.push(e.code + (e.repeat ? ' (repeat)' : ''));
      });
    });
    await page.keyboard.down('KeyA');
    await page.keyboard.down('KeyA'); // held: the key repeats
    await page.keyboard.up('KeyA');
    for (const code of ['KeyM', 'KeyB', 'KeyZ', 'Quote']) await page.keyboard.press(code);
    expect(await page.evaluate(() => (window as unknown as { unhandled: string[] }).unhandled)).toEqual([]);
    await expect(page.getByRole('combobox', { name: 'Grand Piano automation' })).toHaveCount(0);
    await expect(
      trackHeader(page, 'Grand Piano').getByRole('button', { name: 'Mute', pressed: true }),
    ).toHaveCount(0);

    // a click on a track's header gives the keys back to the shortcuts: A shows its automation
    await trackHeader(page, 'Grand Piano').click();
    await page.keyboard.press('KeyA');
    await expect(page.getByRole('combobox', { name: 'Grand Piano automation' })).toHaveCount(1);
    expect(errors).toEqual([]);
  });
  test('the letter keys play the selected track while its sound is set in the side panel', async ({
    page,
  }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    const keys = page.locator('.status-bar .keys');
    await expect(keys).toHaveAttribute('aria-disabled', 'true');
    await page.keyboard.press('ControlOrMeta+4');
    const browser = page.getByRole('region', { name: 'Browser' });
    await browser.getByRole('button', { name: 'Use a Synth' }).click();
    await expect(keys).not.toHaveAttribute('aria-disabled');
    await page.keyboard.press('KeyA');
    await expect(page.getByRole('combobox', { name: 'Grand Piano automation' })).toHaveCount(0);
    await expect(page.getByRole('tab', { name: 'Piano Roll' })).toHaveAttribute('aria-selected', 'true');
    expect(errors).toEqual([]);
  });
});
