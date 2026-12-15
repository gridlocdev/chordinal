// What a packaged app carries beside its program, and what its packages are called.

/** Each resource, and where it comes from in the repo. `page.rs` looks for them under these names. */
export const RESOURCES = {
  web: 'apps/web/dist',
  docs: 'docs',
  'README.md': 'README.md',
  LICENSE: 'LICENSE',
  'soundfonts/GeneralUser-GS': 'soundfonts/GeneralUser-GS',
};

const SYSTEM = { darwin: 'mac', win32: 'win', linux: 'linux' };

/** The name every release has had, such as Chordinal-1.1.0-mac-arm64.dmg, which Tauri's own names differ from. */
export function releaseName(version, platform, arch, extension) {
  const processor = platform === 'linux' && arch === 'x64' ? 'x86_64' : arch;
  return `Chordinal-${version}-${SYSTEM[platform]}-${processor}${extension}`;
}
