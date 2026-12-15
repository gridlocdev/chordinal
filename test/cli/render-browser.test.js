// The CLI's render browser (apps/cli/src/electron-main.ts), a windowless Electron: an error nothing caught exits it with
// code 1 and says why on stderr, instead of putting Electron's error dialog on the screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { _electron } from 'playwright-core';
import { stop } from './stop.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const electronPath = createRequire(path.join(ROOT, 'apps/cli/package.json'))('electron');
const LIMIT_MS = 15000;

/** the exit code, or 'still running' after the limit */
const exitOf = (run)=> Promise.race([run.exited, new Promise(r => setTimeout(()=> r('still running'), LIMIT_MS))]);

for (const [kind, throwIt] of [
    ['an uncaught exception', ()=> { setTimeout(()=> { throw new Error('boom from the test'); }); }],
    ['an unhandled rejection', ()=> { Promise.reject(new Error('boom from the test')); }],
])
{
    test(`the CLI's render browser: ${kind} exits with code 1 and no dialog`, { timeout: 60000 }, async ()=>
    {
        const app = await _electron.launch({ executablePath: electronPath, args: [path.join(ROOT, 'apps/cli/dist/electron.mjs'), 'about:blank'], cwd: ROOT });
        const proc = app.process();
        let stderr = '';
        proc.stderr.on('data', (d)=> { stderr += d; });
        const run = { exited: new Promise(r => proc.once('exit', (code)=> r(code))) };
        try
        {
            await app.firstWindow();
            await app.evaluate(throwIt).catch(()=> {});
            assert.equal(await exitOf(run), 1);
            assert.match(stderr, /boom from the test/);
        }
        finally { await stop(proc); }
    });
}
