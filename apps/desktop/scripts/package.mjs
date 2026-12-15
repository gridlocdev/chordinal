// Packages the desktop app for this system into release/chordinal/. Build the page first (`just package-desktop` does).
//   node scripts/package.mjs                      for this machine
//   node scripts/package.mjs --dir                the .app only, for local testing (macOS)
//   node scripts/package.mjs --target <triple>    for another processor, such as x86_64-apple-darwin
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESOURCES, releaseName } from './release-files.mjs';

const DESKTOP = fileURLToPath(new URL('..', import.meta.url));
const ROOT = path.join(DESKTOP, '../..');
const TAURI = path.join(DESKTOP, 'src-tauri');
const RELEASE = path.join(ROOT, 'release/chordinal');
const { productName, version } = JSON.parse(readFileSync(path.join(DESKTOP, 'package.json'), 'utf8'));

const args = process.argv.slice(2);
const appOnly = args.includes('--dir');
const at = args.indexOf('--target');
const host = /host: (.+)/.exec(execFileSync('rustc', ['-vV'], { encoding: 'utf8' }))[1].trim();
const target = at === -1 ? host : args[at + 1];
if (!target) throw new Error('--target needs a Rust target, such as x86_64-apple-darwin.');
const arch = target.startsWith('aarch64') ? 'arm64' : 'x64';
const run = (program, what, cwd = DESKTOP) =>
  execFileSync(program, what, { cwd, stdio: 'inherit', shell: process.platform === 'win32' });

/** What Tauri builds on each system: the bundles, and the folder and extension of the one that is released. */
const SYSTEMS = {
  darwin: { bundles: appOnly ? 'app' : 'app,dmg', released: appOnly ? null : ['dmg', '.dmg'] },
  win32: { bundles: 'nsis', released: ['nsis', '.exe'] },
  // the Flatpak is made from the .deb's files
  linux: { bundles: 'deb', released: null },
};
const system = SYSTEMS[process.platform];
if (!system) throw new Error(`No package for ${process.platform}.`);

// A copy of what it carries, without the page's source maps.
const staged = path.join(TAURI, 'target/staged');
rmSync(staged, { recursive: true, force: true });
for (const [name, from] of Object.entries(RESOURCES)) {
  const source = path.join(ROOT, from);
  if (!existsSync(source)) throw new Error(`${from} is missing.`);
  cpSync(source, path.join(staged, name), {
    recursive: true,
    filter: (file) => !file.endsWith('.map') && path.basename(file) !== '.DS_Store',
  });
}

const bundle = { resources: { [`${staged}/`]: './' } };
// The plugin helper, where it has been built for this processor: plugins are macOS only.
const helper = path.join(ROOT, 'apps/vst-host/build/release/chordinal-vst-host');
if (process.platform === 'darwin') {
  if (target === host && existsSync(helper)) {
    cpSync(helper, path.join(staged, '../programs', `chordinal-vst-host-${target}`));
    bundle.externalBin = [path.join(TAURI, 'target/programs/chordinal-vst-host')];
  } else console.warn(`No plugin helper for ${target} (just vst-host): this package plays no VST3 plugins.`);
}
const config = path.join(TAURI, 'target/package.conf.json');
writeFileSync(config, JSON.stringify({ bundle }));

// Cargo may be set to build somewhere else than src-tauri/target, so it is told where.
const output = path.join(TAURI, 'target');
const made = path.join(output, target, 'release/bundle');
// Earlier versions' packages would be taken for this one's.
rmSync(made, { recursive: true, force: true });
// `--ci` keeps the .dmg step from opening a Finder window.
const build = ['exec', 'tauri', 'build', '--ci', '--features', 'packaged', '--config', config];
run('pnpm', [...build, '--target', target, '--bundles', system.bundles]);

mkdirSync(RELEASE, { recursive: true });
const released = (extension) => path.join(RELEASE, releaseName(version, process.platform, arch, extension));
if (system.released) {
  const [folder, extension] = system.released;
  const built = readdirSync(path.join(made, folder)).find((file) => file.endsWith(extension));
  if (!built) throw new Error(`Tauri made no ${extension} file.`);
  cpSync(path.join(made, folder, built), released(extension));
}
if (process.platform === 'darwin') {
  const app = path.join(made, `macos/${productName}.app`);
  const copy = path.join(RELEASE, `mac-${arch}/${productName}.app`);
  rmSync(copy, { recursive: true, force: true });
  // ditto keeps the signature's extended attributes.
  run('ditto', [app, copy]);
  if (!appOnly) run('ditto', ['-c', '-k', '--keepParent', app, released('.zip')]);
}
if (process.platform === 'linux') {
  const deb = readdirSync(path.join(made, 'deb')).find((file) => file.endsWith('.deb'));
  if (!deb) throw new Error('Tauri made no .deb file.');
  const work = path.join(output, 'flatpak');
  rmSync(work, { recursive: true, force: true });
  mkdirSync(work, { recursive: true });
  cpSync(path.join(made, 'deb', deb), path.join(work, 'chordinal.deb'));
  const manifest = path.join(work, 'dev.gridloc.chordinal.yml');
  cpSync(path.join(DESKTOP, 'flatpak/dev.gridloc.chordinal.yml'), manifest);
  const flathub = ['--user', '--install-deps-from=flathub', '--disable-rofiles-fuse'];
  run('flatpak-builder', ['--force-clean', ...flathub, '--repo=repo', 'build', manifest], work);
  run('flatpak', ['build-bundle', 'repo', released('.flatpak'), 'dev.gridloc.chordinal'], work);
}
console.log(`Packaged into ${RELEASE}`);
