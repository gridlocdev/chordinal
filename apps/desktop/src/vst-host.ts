// VST3 plugins (Chordinal PRD §19): finds the plugins installed on this Mac and runs each one the page opens in its own
// chordinal-vst-host process (apps/vst-host), so a plugin that crashes takes only that process with it. The page
// builds and reads the frames itself (packages/playback/src/plugin.ts); this side only checks which requests it may
// send, keeps each helper's replies in order and passes on the notices it sends between them.
import { spawn, execFile, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

/** a plugin in a bundle, as the helper's `scan` lists it */
export interface FoundPlugin {
  bundle: string;
  id: string;
  name: string;
  vendor: string;
  version: string;
  subCategories: string;
  instrument: boolean;
}

/** a reply from a helper: its frame type and body */
export interface Reply {
  type: number;
  body: Uint8Array;
}

// the requests the page may send (wire.h's In); `quit` is close()'s
const PAGE_REQUESTS = new Set([1, 2, 3, 4, 5, 6, 7]);
const QUIT = 8;
const READY = 100;
const ERROR = 199;
const NOTICES = new Set([110, 111, 112, 113]);

/** the folders macOS keeps VST3 plugins in: everyone's, then this user's */
export const PLUGIN_FOLDERS = [
  '/Library/Audio/Plug-Ins/VST3',
  path.join(os.homedir(), 'Library/Audio/Plug-Ins/VST3'),
];

interface Helper {
  proc: ChildProcessWithoutNullStreams;
  waiting: ((r: Reply) => void)[];
  failed: Error | null;
}

/**
 * The plugins: `helper` is the chordinal-vst-host binary, `notice` is told of a helper's notices (a setting moved in
 * the plugin's window, its state changed, its window closed, a note key typed in it) and of one that stopped.
 */
export function vstHost(helper: string, notice: (id: string, type: number, body: Uint8Array) => void) {
  const helpers = new Map<string, Helper>();
  const ERR_GONE = 'the plugin stopped';

  const fail = (h: Helper, why: string) => {
    h.failed ??= new Error(why);
    for (const w of h.waiting.splice(0)) w({ type: ERROR, body: new TextEncoder().encode(h.failed.message) });
  };

  /** a helper's frames as they come: `ready` first, then one reply per request, with notices anywhere */
  function frames(h: Helper, id: string, first: (r: Reply) => void) {
    let buf = Buffer.alloc(0);
    let started = false;
    h.proc.stdout.on('data', (d: Buffer) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readUInt32LE(4)) {
        const n = buf.readUInt32LE(4);
        const r: Reply = { type: buf.readUInt32LE(0), body: new Uint8Array(buf.subarray(8, 8 + n)) };
        buf = buf.subarray(8 + n);
        // a plugin can say a setting moved while it starts, before `ready`
        if (NOTICES.has(r.type)) notice(id, r.type, r.body);
        else if (!started) {
          started = true;
          first(r);
        } else h.waiting.shift()?.(r);
      }
    });
  }

  function send(h: Helper, type: number, body: Uint8Array): void {
    const head = Buffer.alloc(8);
    head.writeUInt32LE(type, 0);
    head.writeUInt32LE(body.length, 4);
    h.proc.stdin.write(head);
    if (body.length) h.proc.stdin.write(body);
  }

  return {
    /** every plugin in the plugin folders, each bundle listed by its own helper so one that crashes is only skipped */
    async scan(): Promise<FoundPlugin[]> {
      const bundles = (
        await Promise.all(
          PLUGIN_FOLDERS.map(async (dir) =>
            (await fs.readdir(dir).catch(() => [] as string[]))
              .filter((f) => f.endsWith('.vst3'))
              .map((f) => path.join(dir, f)),
          ),
        )
      ).flat();
      const lists = await Promise.all(
        bundles.map(
          (bundle) =>
            new Promise<FoundPlugin[]>((resolve) =>
              execFile(helper, ['scan', bundle], { timeout: 30_000 }, (err, out) => {
                try {
                  const found = err ? [] : (JSON.parse(out) as Omit<FoundPlugin, 'bundle'>[]);
                  resolve(found.map((p) => ({ ...p, bundle })));
                } catch {
                  resolve([]);
                }
              }),
            ),
        ),
      );
      return lists.flat().sort((a, b) => a.name.localeCompare(b.name));
    },

    /** starts a helper for one plugin under `id`, replacing any already there; resolves to what it says of itself */
    async open(id: string, bundle: string, classId: string, rate: number, block: number): Promise<string> {
      this.close(id);
      if (!bundle.endsWith('.vst3') || !PLUGIN_FOLDERS.some((d) => path.dirname(bundle) === d))
        throw new Error('not a plugin in the plugin folders');
      const proc = spawn(
        helper,
        ['serve', bundle, classId, String(Math.round(rate)), String(Math.round(block))],
        {
          stdio: ['pipe', 'pipe', 'pipe'],
        },
      );
      const h: Helper = { proc, waiting: [], failed: null };
      helpers.set(id, h);
      proc.stderr.resume();
      proc.stdin.on('error', () => fail(h, ERR_GONE));
      return new Promise((resolve, reject) => {
        proc.once('error', (e) => reject(e));
        proc.once('exit', () => {
          fail(h, ERR_GONE);
          if (helpers.get(id) === h) {
            helpers.delete(id);
            notice(id, ERROR, new Uint8Array());
          }
          reject(new Error(ERR_GONE));
        });
        frames(h, id, (r) => {
          const text = new TextDecoder().decode(r.body);
          if (r.type === READY) resolve(text);
          else reject(new Error(text || 'the plugin did not start'));
        });
      });
    },

    /** sends a request to `id`'s helper and resolves to its reply */
    call(id: string, type: number, body: Uint8Array): Promise<Reply> {
      const h = helpers.get(id);
      if (!h) return Promise.reject(new Error('no such plugin'));
      if (!PAGE_REQUESTS.has(type)) return Promise.reject(new Error('not a request'));
      if (h.failed) return Promise.reject(h.failed);
      return new Promise((resolve) => {
        h.waiting.push(resolve);
        send(h, type, body);
      });
    },

    /** asks `id`'s helper to quit, and stops it if it hasn't in two seconds */
    close(id: string): void {
      const h = helpers.get(id);
      if (!h) return;
      helpers.delete(id);
      fail(h, 'the plugin was closed');
      if (h.proc.exitCode === null) {
        send(h, QUIT, new Uint8Array());
        setTimeout(() => h.proc.exitCode === null && h.proc.kill(), 2000).unref();
      }
    },

    /** stops every helper: the app is quitting or the page reloaded */
    closeAll(): void {
      for (const id of [...helpers.keys()]) this.close(id);
    },
  };
}

export type VstHost = ReturnType<typeof vstHost>;
