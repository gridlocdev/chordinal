// VST3 plugins on tracks (PRD §19), in the desktop app: the plugins installed on this Mac, putting one on a track or
// taking it off, opening its window, and keeping its state in the project whenever it changes there. In a browser
// there are none, and a plugin track plays its program from the sound library.
import { effect, signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import {
  keepPlugins,
  openPlugin,
  pluginOf,
  pluginsAvailable,
  setPluginBridge,
  audioEngine,
} from '@chordinal/playback';
import type { PluginSettings } from '@chordinal/playback';
import { updateTrack } from '@chordinal/daw';
import { nativeBridge, type NativePlugin } from './platform/native-bridge.ts';
import { edit } from './document.ts';
import { project, notify } from './store.ts';
import { trackOf } from './tracks.ts';
import { errorText } from './errors.ts';

/** the plugins installed, once looked for; null until then */
export const installedPlugins: Signal<NativePlugin[] | null> = signal(null);

/** connects the desktop app's plugins, and closes a track's plugin once the track no longer plays it */
export function startPlugins(): void {
  const native = nativeBridge();
  if (!native?.plugins) return;
  setPluginBridge(native.plugins, (trackId, state) => {
    edit((p) => {
      const t = p.tracks.find((x) => x.id === trackId);
      const plugin = t?.instrument.plugin;
      return t && plugin && plugin.state !== state
        ? updateTrack(p, trackId, { instrument: { ...t.instrument, plugin: { ...plugin, state } } })
        : p;
    }, `plugin:${trackId}`);
  });
  effect(() => keepPlugins(project.value.tracks.filter((t) => t.instrument.plugin).map((t) => t.id)));
}

/** looks for the plugins installed (again, with `again`) */
export async function findPlugins(again = false): Promise<void> {
  const native = nativeBridge();
  if (!native?.plugins || (installedPlugins.value && !again)) return;
  try {
    installedPlugins.value = await native.plugins.scan();
  } catch (e) {
    installedPlugins.value = [];
    notify(`Couldn't look for plugins: ${errorText(e)}`, 'error');
  }
}

/** puts an instrument plugin on a track, keeping its program for a MIDI export and for a build without plugins */
export async function usePlugin(trackId: string, found: NativePlugin): Promise<void> {
  const t = trackOf(trackId);
  if (!t || !pluginsAvailable()) return;
  const plugin: PluginSettings = {
    bundle: found.bundle,
    id: found.id,
    name: found.name,
    vendor: found.vendor,
  };
  notify(`Starting ${found.name}…`, 'busy');
  try {
    await openPlugin(trackId, plugin, audioEngine.context.sampleRate);
    const state = pluginOf(trackId)?.state;
    edit((p) =>
      updateTrack(p, trackId, {
        instrument: { bank: 0, program: t.instrument.program, plugin: state ? { ...plugin, state } : plugin },
      }),
    );
    notify('');
  } catch (e) {
    notify(`Couldn't start ${found.name}: ${errorText(e)}`, 'error');
  }
}

/** takes the plugin off a track: it plays its program from the sound library again */
export function stopUsingPlugin(trackId: string): void {
  const t = trackOf(trackId);
  if (t?.instrument.plugin)
    edit((p) => updateTrack(p, trackId, { instrument: { bank: 0, program: t.instrument.program } }));
}

/** opens the plugin's own window, or brings it to the front */
export async function openPluginWindow(trackId: string): Promise<void> {
  const plugin = trackOf(trackId)?.instrument.plugin;
  if (!plugin) return;
  try {
    const s = pluginOf(trackId) ?? (await openPlugin(trackId, plugin, audioEngine.context.sampleRate));
    await s.openEditor();
  } catch (e) {
    notify(`Couldn't open ${plugin.name}'s window: ${errorText(e)}`, 'error');
  }
}
