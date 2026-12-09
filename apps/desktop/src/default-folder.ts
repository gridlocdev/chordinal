// Where the desktop app's own files go by default (Chordinal PRD §4): the root of iCloud Drive on a Mac that has it
// turned on (~/Library/Mobile Documents/com~apple~CloudDocs, iCloud Drive in the Finder), otherwise Documents. A
// headless run (the tests) always uses its own Documents folder, so it never reaches the real iCloud Drive.
import path from 'node:path';

/** the folder the app's own folder goes in, and its name in the window */
export interface DefaultParent {
  dir: string;
  label: 'iCloud Drive' | 'Documents';
}

/** iCloud Drive's root in a home folder (macOS) */
export const icloudDrive = (home: string): string =>
  path.join(home, 'Library', 'Mobile Documents', 'com~apple~CloudDocs');

/**
 * @param options.documents Electron's Documents folder (a headless run's own, when overridden)
 * @param options.exists whether a folder is there
 * @param options.override the Documents folder was set for a test run: use it and skip iCloud Drive
 */
export function defaultParent({
  platform,
  home,
  documents,
  exists,
  override = false,
}: {
  platform: NodeJS.Platform;
  home: string;
  documents: string;
  exists: (dir: string) => boolean;
  override?: boolean;
}): DefaultParent {
  const icloud = icloudDrive(home);
  return !override && platform === 'darwin' && exists(icloud)
    ? { dir: icloud, label: 'iCloud Drive' }
    : { dir: documents, label: 'Documents' };
}
