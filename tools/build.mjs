// Builds the page (apps/web/index.html and everything it imports) into apps/web/dist/ with Vite, for the desktop
// app to serve (Cargo builds the app itself: `just build-desktop`); and the CLI into apps/cli/dist/ (chordinal.mjs, its render browser electron.mjs and page.js).
//   node tools/build.mjs           build once
//   node tools/build.mjs --cli     build the CLI only (`just cli`, `just compose`, `just export`)
//   node tools/build.mjs --check   bundle without writing, to find errors (`just check`)
//   node tools/build.mjs --watch   rebuild on every change; the app reloads its window when the page changes (`just run-desktop-watch`)
import * as esbuild from 'esbuild';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const web = path.join(root, 'apps/web');

// Vite is the web app's dependency, so it's loaded from there
const { build: viteBuild } = await import(pathToFileURL(createRequire(path.join(web, 'package.json')).resolve('vite')).href);

/** the page, through Vite (apps/web/vite.config.ts) */
const page = (extra = {}) => viteBuild({ root: web, configFile: path.join(web, 'vite.config.ts'), logLevel: 'warn', ...extra });

// the CLI: a Node script, the Electron main process it renders in, and that window's page
const cliDir = path.join(root, 'apps/cli');
const cli = {
    entryPoints: { chordinal: path.join(cliDir, 'src/chordinal.ts'), electron: path.join(cliDir, 'src/electron-main.ts') },
    outdir: path.join(cliDir, 'dist'),
    outExtension: { '.js': '.mjs' },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['electron'],
    // `just cli` runs this from the caller's folder, whose own tsconfig.json mustn't apply
    absWorkingDir: root,
    tsconfig: path.join(cliDir, 'tsconfig.json'),
    logLevel: 'warning',
};
const cliPage = {
    entryPoints: { page: path.join(cliDir, 'src/page/page.ts') },
    outdir: path.join(cliDir, 'dist'),
    bundle: true,
    platform: 'browser',
    format: 'esm',
    target: 'chrome140',
    absWorkingDir: root,
    tsconfig: path.join(cliDir, 'tsconfig.json'),
    logLevel: 'warning',
};

if (process.argv.includes('--cli'))
{
    await esbuild.build(cli);
    await esbuild.build(cliPage);
}
else if (process.argv.includes('--watch'))
{
    await page({ build: { watch: {} } });
}
else if (process.argv.includes('--check'))
{
    await page({ build: { write: false } });
    await esbuild.build({ ...cli, write: false });
    await esbuild.build({ ...cliPage, write: false });
}
else
{
    await page();
    await esbuild.build(cli);
    await esbuild.build(cliPage);
}
