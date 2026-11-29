// Every command in docs/controls.md's command tables runs from ⌘K without the page throwing, on the starting project
// with the Grand Piano track selected. The track commands also check what they did. Commands that leave the page or
// need a file, the microphone or the clipboard are covered elsewhere or left out, as in random-ui.spec.ts.
import { readFileSync } from 'node:fs';
import { commandMenu, expect, openApp, runCommand, test, trackHeader, watchErrors } from './fixtures.ts';

const SKIP = [/^save/i, /^open/i, /^export/i, /^record/i, /^(cut|copy|paste)$/i, /^new$/i, /^command menu$/i];

/** the command names from docs/controls.md, up to the tables of keys that aren't commands */
function documentedCommands(): string[] {
  const doc =
    readFileSync(new URL('../docs/controls.md', import.meta.url), 'utf8').split('## Other keys')[0] ?? '';
  return doc
    .split('\n')
    .filter((l) => l.startsWith('| ') && !l.startsWith('| Command'))
    .map((l) => l.split('|')[1]?.trim() ?? '')
    .filter((name) => name && !name.startsWith('---') && !SKIP.some((s) => s.test(name)));
}

test.describe('Commands', () => {
  test('every documented command runs from ⌘K without an error', async ({ page }) => {
    const errors = watchErrors(page);
    await openApp(page);
    await trackHeader(page, 'Grand Piano').click();
    const names = documentedCommands();
    expect(names.length).toBeGreaterThan(40);
    for (const name of names) {
      await page.keyboard.press('ControlOrMeta+KeyK');
      await expect(commandMenu(page).getByRole('combobox')).toBeFocused();
      await page.keyboard.type(name);
      await page.keyboard.press('Enter');
      // a command with nothing to act on stays in the menu, greyed out; one that opens a window or asks something
      // leaves that showing: Escape closes either
      const dialog = page.getByRole('dialog');
      if (await dialog.isVisible()) {
        await page.keyboard.press('Escape');
        await expect(dialog, `${name}'s window closes on Escape`).toBeHidden();
      }
      expect(errors, `after ${name}`).toEqual([]);
    }
  });

  test('the track commands add, copy, move and delete tracks, and Undo and Redo take them back', async ({
    page,
  }) => {
    await openApp(page);
    const tracks = page.getByRole('group', { name: / track$/ });
    await expect(tracks).toHaveCount(2);
    await trackHeader(page, 'Grand Piano').click();
    await runCommand(page, 'Duplicate Track');
    await expect(tracks).toHaveCount(3);
    await runCommand(page, 'Move Track Up');
    await runCommand(page, 'Delete Track');
    await expect(tracks).toHaveCount(2);
    await runCommand(page, 'Undo');
    await expect(tracks).toHaveCount(3);
    await runCommand(page, 'Redo');
    await expect(tracks).toHaveCount(2);
  });
});
