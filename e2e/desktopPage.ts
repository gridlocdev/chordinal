// What the desktop checks see and do on the page of the app they drive (desktopApp.ts): its buttons, fields and dialogs,
// by the role and name a user knows them by. A click or a drag here is an event sent to the element; the checks of the
// window itself send the app real mouse events.
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test as base, expect } from '@playwright/test';
import { DesktopApp, type Prompt } from './desktopApp.ts';

export { expect };

/** In the page: how its elements are found. Installed by `open`, as the global `ui`. */
interface Ui {
  /** Every element that matches, by its accessible name. */
  named(selector: string, name: string, within?: string): HTMLElement[];
  get(selector: string, name: string, within?: string): HTMLElement;
  dialog(): HTMLElement | null;
  mouse(el: Element, ...types: string[]): void;
}
declare global {
  const ui: Ui;
}

function lookAround(): void {
  const nameOf = (el: Element) => {
    const by = el.getAttribute('aria-labelledby');
    const label = (el as HTMLInputElement).labels?.[0];
    const named = by ? document.getElementById(by) : label;
    return (el.getAttribute('aria-label') ?? (named ?? el).textContent ?? '').trim();
  };
  const it: Ui = {
    named: (selector, name, within) =>
      [
        ...(within ? document.querySelector(within) : document)!.querySelectorAll<HTMLElement>(selector),
      ].filter((el) => nameOf(el) === name && el.getClientRects().length),
    get: (selector, name, within) => {
      const el = it.named(selector, name, within)[0];
      if (!el) throw new Error(`There is no ${selector} ${name}.`);
      return el;
    },
    dialog: () => document.querySelector('[role=dialog], dialog[open]'),
    mouse: (el, ...types) => {
      const { left, top } = el.getBoundingClientRect();
      for (const type of types)
        el.dispatchEvent(
          new (type.startsWith('pointer') ? PointerEvent : MouseEvent)(type, {
            bubbles: true,
            cancelable: true,
            button: type === 'contextmenu' ? 2 : 0,
            clientX: left + 5,
            clientY: top + 5,
          }),
        );
    },
  };
  Object.assign(globalThis, { ui: it });
}

export class DesktopPage extends DesktopApp {
  /** Waits for the app to draw its project. */
  async open(): Promise<this> {
    const drawn = () =>
      this.request(
        'eval',
        `document.title.endsWith('— Chordinal') && document.querySelector('[aria-label$=" clips"]') !== null`,
      );
    await expect.poll(drawn, { timeout: 15_000 }).toBe(true);
    await this.evaluate(lookAround);
    // the menus come last: the page hands them over 60 ms after it is drawn, and those of a page that crashed are
    // still there
    await new Promise((done) => setTimeout(done, 150));
    if (process.platform === 'darwin')
      await expect.poll(async () => (await this.menu()).map((m) => m.title)).toContain('Transport');
    return this;
  }

  title = () => this.evaluate(() => document.title);
  status = () => this.evaluate(() => document.querySelector('[role=status]')?.textContent ?? '');
  /** The tracks' names, top down. */
  tracks = () =>
    this.evaluate(() =>
      [...document.querySelectorAll('[title="Double-click to rename"]')].map((t) => t.textContent),
    );
  /** The open dialog's name, or null. */
  dialog = () =>
    this.evaluate(() => {
      const d = ui.dialog();
      const by = d?.getAttribute('aria-labelledby');
      return d && (d.getAttribute('aria-label') ?? (by && document.getElementById(by)?.textContent) ?? '');
    });
  click = (name: string, selector = 'button, [role=tab]', within?: string) =>
    this.evaluate((w) => ui.get(w.selector, w.name, w.within).click(), { name, selector, within });
  answer = (name: string) => this.click(name, 'button', '[role=dialog], dialog[open]');
  kinds = async () => (await this.prompts()).map((p: Prompt) => p.kind);

  /** Changes the project, so there is something to save. */
  async change(): Promise<void> {
    const before = (await this.tracks()).length;
    await this.pick('newTrack');
    await expect.poll(async () => (await this.tracks()).length).toBe(before + 1);
    await expect.poll(() => this.title()).toMatch(/^• /);
  }

  /** Saves the project in `folder`, which a person would pick in the dialog. */
  async saveTo(folder: string): Promise<void> {
    await this.request('answerSave', folder);
    await this.pick('saveAs');
    const saved = `${path.basename(folder)} — Chordinal`;
    // The title has the new name, after a dot, before the files are written. The dot goes once they are.
    await expect.poll(() => this.title(), { timeout: 15_000 }).toBe(saved);
  }
}

/** A saved project's file. */
export interface SavedProject {
  title: string;
  tracks: {
    name: string;
    clips?: { notes?: number[][] }[];
    audio?: { file: string; start: number; seconds: number }[];
  }[];
}
export const savedProject = (folder: string) =>
  JSON.parse(readFileSync(path.join(folder, 'project.json'), 'utf8')) as SavedProject;

export interface Desktop {
  /** The throwaway folder everything of the run is in. */
  readonly folder: string;
  readonly profile: string;
  start(...args: string[]): DesktopPage;
}

export const test = base.extend<{ desktop: Desktop }>({
  // Playwright reads which fixtures this one uses from the pattern, so it can't be left out
  desktop: async ({ browserName: _none }, use) => {
    const folder = realpathSync(mkdtempSync(path.join(tmpdir(), 'chordinal-desktop-')));
    const profile = path.join(folder, 'profile');
    const apps: DesktopPage[] = [];
    await use({
      folder,
      profile,
      start: (...args) => {
        const app = new DesktopPage(process.env, ['--headless', `--profile=${profile}`, ...args]);
        apps.push(app);
        return app;
      },
    });
    for (const app of apps) await app.stop();
    rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    expect(existsSync(folder)).toBe(false);
  },
});

/** A one-track MIDI file with one note, middle C for a beat at 120 bpm, and no title: the project is named after the file. */
export const ONE_NOTE = Uint8Array.from([
  0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, 0, 96, 0x4d, 0x54, 0x72, 0x6b, 0, 0, 0, 13, 0, 0x90, 60,
  100, 96, 0x80, 60, 0, 0, 0xff, 0x2f, 0,
]);
