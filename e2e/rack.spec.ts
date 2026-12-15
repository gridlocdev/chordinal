// The track headers and the browser panel beside the arrangement (PRD §5.2, §6, §7.1).
import { expect, openApp, test } from './fixtures.ts';

test.beforeEach(async ({ page }) => openApp(page));

test('a track’s header opens its editor, and + Drums adds a track', async ({ page }) => {
  await expect(page.getByTitle('Double-click to rename')).toHaveText(['Drums', 'Grand Piano']);
  const headers = page.getByRole('group', { name: / track$/ });
  await expect(headers.getByRole('slider', { name: / volume$/ })).toHaveCount(2);
  await headers.first().getByTitle('Instrument').dblclick();
  await expect(page.getByRole('tab', { selected: true })).toHaveText('Step Grid');
  await page.getByRole('group', { name: 'Add tracks' }).getByRole('button', { name: /Drums/ }).click();
  await expect(headers).toHaveCount(3);
});

test('the browser lists the instruments, its edge drags, and B hides it unless the roll has the keys', async ({
  page,
}) => {
  const browser = page.getByRole('region', { name: 'Browser' });
  await browser.getByRole('button', { name: 'Instruments', exact: true }).click();
  await browser.getByRole('heading', { name: 'Piano', exact: true }).waitFor();
  await browser.getByRole('heading', { name: 'Synths: Bass', exact: true }).waitFor();
  await expect(browser.getByText(/^Standard/).first()).toBeAttached();

  const panel = page.getByRole('complementary', { name: 'Side panel' });
  const width = async () => (await panel.boundingBox())!.width;
  const before = await width();
  const edge = (await panel.getByTitle('Drag to resize').boundingBox())!;
  await page.mouse.move(edge.x + 3, edge.y + 200);
  await page.mouse.down();
  await page.mouse.move(edge.x + 63, edge.y + 200, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Math.round((await width()) - before)).toBe(60);

  const arrangement = page.getByRole('region', { name: 'Arrangement' });
  await arrangement.click();
  await page.keyboard.press('b');
  await expect(panel).toBeHidden();
  await page.keyboard.press('b');
  await expect(panel).toBeVisible();
  // while the piano roll has the focus its letters play notes
  await page.getByRole('tab', { name: 'Piano Roll' }).click();
  await page.getByTestId('piano-roll').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('b');
  await page.waitForTimeout(300);
  await expect(panel).toBeVisible();
  await arrangement.click();
  await page.keyboard.press('b');
  await expect(panel).toBeHidden();
});
