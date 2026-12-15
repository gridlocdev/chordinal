// Drives the desktop app for the checks. The app is a native program around the system's web view, which
// Playwright can't attach to, so a debug build answers requests on its stdin (apps/desktop/src-tauri/src/checks.rs).
import { spawn, type ChildProcess } from 'node:child_process';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

const BINARY = fileURLToPath(
  new URL(
    `../apps/desktop/src-tauri/target/debug/chordinal${process.platform === 'win32' ? '.exe' : ''}`,
    import.meta.url,
  ),
);

/** Something a headless run would have put on the screen (dialogs.rs). */
export interface Prompt {
  readonly kind: string;
  readonly what: unknown;
}

export interface WindowInfo {
  readonly title: string;
  readonly visible: boolean;
  readonly width: number;
  readonly height: number;
  /** The window's own frame (macOS): where the close button is, and whether it has the dot of unsaved changes. */
  readonly frame: { readonly middle: number; readonly left: number; readonly edited: boolean } | null;
}

/** An item of the menu bar, as the system has it. */
export interface MenuItem {
  readonly title: string;
  readonly key: string;
  readonly enabled: boolean;
  readonly checked: boolean;
  readonly items: readonly MenuItem[] | null;
}

interface Waiting {
  resolve(value: unknown): void;
  reject(error: Error): void;
}

export class DesktopApp {
  readonly process: ChildProcess;
  stderr = '';
  readonly exited: Promise<number | null>;
  readonly #waiting = new Map<number, Waiting>();
  #next = 1;

  constructor(env: NodeJS.ProcessEnv, args: readonly string[] = []) {
    this.process = spawn(BINARY, args, { env, stdio: ['pipe', 'pipe', 'pipe'] });
    this.process.stderr!.on('data', (chunk: Buffer) => (this.stderr += chunk.toString()));
    createInterface({ input: this.process.stdout! }).on('line', (line) => {
      const reply = JSON.parse(line) as { id: number; value?: unknown; error?: string };
      const waiting = this.#waiting.get(reply.id);
      this.#waiting.delete(reply.id);
      if (reply.error !== undefined) waiting?.reject(new Error(reply.error));
      else waiting?.resolve(reply.value);
    });
    this.exited = new Promise((resolve) => {
      this.process.once('exit', (code) => {
        for (const w of this.#waiting.values())
          w.reject(new Error(`The app quit (${code}).\n${this.stderr}`));
        this.#waiting.clear();
        resolve(code);
      });
    });
  }

  request(op: string, arg = ''): Promise<unknown> {
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#waiting.set(id, { resolve, reject });
      this.process.stdin!.write(`${JSON.stringify({ id, op, arg })}\n`);
    });
  }

  /** Runs `fn` in the page with `arg`, waiting for a promise it returns. */
  async evaluate<A, R>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R> {
    const slot = `check${this.#next}`;
    await this.request(
      'eval',
      `globalThis.${slot} = null; Promise.resolve().then(() => (${fn.toString()})(${JSON.stringify(arg) ?? ''}))
        .then((value) => ({ value }), (e) => ({ error: String(e) })).then((r) => { globalThis.${slot} = r; }); true`,
    );
    for (;;) {
      const done = (await this.request('eval', `globalThis.${slot}`)) as { value: R; error?: string } | null;
      if (done?.error !== undefined) throw new Error(done.error);
      if (done) return done.value;
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
  }

  /** Presses the button called `name`, in the dialog called `dialog` if given; false when there's no such button. */
  clickButton = (name: string, dialog?: string) =>
    this.evaluate(
      (want) => {
        const title = (d: Element) => document.getElementById(d.getAttribute('aria-labelledby') ?? '');
        const dialogs = [...document.querySelectorAll('[role=dialog]')];
        const root = want.dialog
          ? dialogs.find((d) => (title(d)?.textContent ?? d.getAttribute('aria-label')) === want.dialog)
          : document;
        const buttons = [...(root?.querySelectorAll('button') ?? [])];
        const named = (b: Element) => b.getAttribute('aria-label') ?? b.textContent?.trim();
        const button = buttons.find((b) => named(b) === want.name);
        button?.click();
        return button !== undefined;
      },
      { name, dialog },
    );

  /** Types into the focused field, as the keyboard does. */
  type = (text: string) =>
    this.evaluate((t) => {
      for (const key of t) {
        const target = document.activeElement ?? document.body;
        const down = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
        if (target.dispatchEvent(down)) document.execCommand('insertText', false, key);
      }
    }, text);

  /** Presses one key, with ⌘ (Ctrl elsewhere) when `mod` is set; false when the page took it for itself. */
  press = (key: string, mod = false) =>
    this.evaluate(
      (k) => {
        const held = k.mac ? { metaKey: k.mod } : { ctrlKey: k.mod };
        const init = { key: k.key, code: k.code, bubbles: true, cancelable: true, ...held };
        const target = document.activeElement ?? document.body;
        const left = target.dispatchEvent(new KeyboardEvent('keydown', init));
        target.dispatchEvent(new KeyboardEvent('keyup', init));
        return left;
      },
      {
        key,
        code: key.length === 1 ? `Key${key.toUpperCase()}` : key,
        mod,
        mac: process.platform === 'darwin',
      },
    );

  window = () => this.request('window') as Promise<WindowInfo>;
  prompts = () => this.request('prompts') as Promise<Prompt[]>;
  places = () => this.request('places') as Promise<{ own: string[]; web: string; soundfonts: string[] }>;
  menu = () => this.request('menu') as Promise<MenuItem[]>;
  /** An item of the menu bar by its titles, from the menu down. */
  async menuItem(...titles: string[]): Promise<MenuItem> {
    let items: readonly MenuItem[] = await this.menu();
    let found: MenuItem | undefined;
    for (const title of titles) {
      found = items.find((i) => i.title === title);
      if (!found) throw new Error(`No menu item ${title}.`);
      items = found.items ?? [];
    }
    return found!;
  }
  /** Picks an item of the menus by its id, as a click on it does. */
  pick = (id: string) => this.request('click', id);
  /** What went wrong on the page so far (headless.js). */
  errors = () => this.evaluate(() => (globalThis as unknown as { pageErrors: string[] }).pageErrors);

  /** Ends the run without asking the page; a run that hangs is killed. */
  async stop(): Promise<void> {
    this.process.stdin?.end();
    const late = setTimeout(() => this.process.kill('SIGKILL'), 3000);
    await this.exited;
    clearTimeout(late);
  }

  /** Quits by closing the window, as ⌘Q does, or as the Dock and a shutdown do, and waits for the app to end. */
  async quit(how: 'close' | 'menu' | 'terminate' = 'close'): Promise<void> {
    if (this.process.exitCode !== null) return;
    (how === 'menu' ? this.pick('app:quit') : this.request(how)).catch(() => {});
    await this.exited;
  }
}
