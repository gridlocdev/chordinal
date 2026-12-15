// The installable app (apps/desktop/src-tauri/tauri.conf.json and scripts/package.mjs, built by Tauri): it is named and
// numbered as the releases before it, asks for the microphone, opens MIDI files, and carries the page, the docs, the
// SoundFont, the plugin helper and its icons (Chordinal PRD §3.3).
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { RESOURCES, releaseName } from '../../apps/desktop/scripts/release-files.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TAURI = path.join(ROOT, 'apps/desktop/src-tauri');
const read = (file)=> readFileSync(path.join(ROOT, file), 'utf8');
const pkg = JSON.parse(read('apps/desktop/package.json'));
const config = JSON.parse(read('apps/desktop/src-tauri/tauri.conf.json'));

test('the packages keep the names they have always had', ()=>
{
    assert.equal(releaseName('1.1.0', 'darwin', 'arm64', '.dmg'), 'Chordinal-1.1.0-mac-arm64.dmg');
    assert.equal(releaseName('1.1.0', 'darwin', 'x64', '.zip'), 'Chordinal-1.1.0-mac-x64.zip');
    assert.equal(releaseName('1.1.0', 'win32', 'x64', '.exe'), 'Chordinal-1.1.0-win-x64.exe');
    assert.equal(releaseName('1.1.0', 'linux', 'x64', '.flatpak'), 'Chordinal-1.1.0-linux-x86_64.flatpak');
});

test('the build ships the page, the docs and the bundled SoundFont as resources', ()=>
{
    assert.equal(RESOURCES.web, 'apps/web/dist');
    assert.equal(RESOURCES.docs, 'docs');
    assert.equal(RESOURCES['README.md'], 'README.md');
    assert.equal(RESOURCES.LICENSE, 'LICENSE');
    assert.equal(RESOURCES['soundfonts/GeneralUser-GS'], 'soundfonts/GeneralUser-GS');
    for (const file of ['apps/web/index.html', 'docs', 'README.md', 'LICENSE']) assert.ok(existsSync(path.join(ROOT, file)));
});

test('its icons are there', ()=>
{
    for (const file of config.bundle.icon) assert.ok(existsSync(path.join(TAURI, file)), `${file} is missing: run just icons`);
});

test('the app asks for the microphone, opens MIDI files and is the same app as before', ()=>
{
    assert.equal(config.identifier, 'dev.gridloc.chordinal');
    assert.equal(config.productName, pkg.productName);
    assert.match(read('apps/desktop/src-tauri/Info.plist'), /NSMicrophoneUsageDescription/);
    assert.match(read('apps/desktop/src-tauri/Entitlements.plist'), /com\.apple\.security\.device\.audio-input/);
    assert.deepEqual(config.bundle.fileAssociations[0].ext, ['mid', 'midi', 'smf']);
    // on a Mac, Info.plist's own list stands: MIDI files alone, not every sound file
    assert.match(read('apps/desktop/src-tauri/Info.plist'), /LSItemContentTypes<\/key>\s*<array>\s*<string>public\.midi-audio<\/string>\s*<\/array>/);
});

test('every version is the same', ()=>
{
    const root = JSON.parse(read('package.json'));
    assert.equal(root.name, 'chordinal');
    assert.equal(pkg.version, root.version);
    assert.match(read('apps/desktop/src-tauri/Cargo.toml'), new RegExp(`^version = "${root.version}"$`, 'm'));
});
