import { test } from 'vitest';
import assert from 'node:assert/strict';
import path from 'node:path';
import { defaultParent, icloudDrive } from '../src/default-folder.ts';

const home = path.join(path.sep, 'Users', 'me');
const documents = path.join(home, 'Documents');
const icloud = path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');
const only = (dir: string) => (d: string) => d === dir;

test("iCloud Drive's root is under Library/Mobile Documents", () => {
  assert.equal(icloudDrive(home), icloud);
});

test('a Mac with iCloud Drive keeps the app folder at its root', () => {
  assert.deepEqual(defaultParent({ platform: 'darwin', home, documents, exists: only(icloud) }), {
    dir: icloud,
    label: 'iCloud Drive',
  });
});

test('a Mac with iCloud Drive off keeps it in Documents', () => {
  assert.deepEqual(defaultParent({ platform: 'darwin', home, documents, exists: () => false }), {
    dir: documents,
    label: 'Documents',
  });
});

test('Linux and Windows keep it in Documents', () => {
  for (const platform of ['linux', 'win32'] as const)
    assert.deepEqual(defaultParent({ platform, home, documents, exists: () => true }), {
      dir: documents,
      label: 'Documents',
    });
});

test("a headless run's own Documents folder wins over iCloud Drive", () => {
  const own = path.join(path.sep, 'tmp', 'profile', 'documents');
  assert.deepEqual(
    defaultParent({ platform: 'darwin', home, documents: own, exists: () => true, override: true }),
    { dir: own, label: 'Documents' },
  );
});
