// VST3 plugins on tracks (PRD §19), in the desktop app: the plugins installed on this Mac, putting one on a track or
// taking it off, opening its window, and keeping its state in the project whenever it changes there. In a browser
// there are none, and a plugin track plays its program from the sound library.
import { effect, signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import {
  effectKey,
  effectOf,
  keepPlugins,
  openPlugin,
  pluginOf,
  pluginsAvailable,
  setPluginBridge,
  audioEngine,
} from '@chordinal/playback';
import type { PluginSettings } from '@chordinal/playback';
import { MASTER, addPluginInsert, insertsOf, setInsertPluginState, updateTrack } from '@chordinal/daw';
import type { Project } from '@chordinal/daw';
import { nativeBridge, type NativePlugin } from './platform/native-bridge.ts';
import { edit } from './document.ts';
import { project, notify } from './store.ts';
import { trackOf } from './tracks.ts';
import { errorText } from './errors.ts';
import { PREVIEW_PLUGIN } from './preview.ts';

/** the plugins installed, once looked for; null until then */
export const installedPlugins: Signal<NativePlugin[] | null> = signal(null);

/** connects the desktop app's plugins, and closes a track's plugin once the track no longer plays it */
export function startPlugins(): void {
  const native = nativeBridge();
  if (!native?.plugins) return;
  setPluginBridge(native.plugins, (key, state) => {
    const fx = effectOf(key);
    if (fx) {
      edit((p) => setInsertPluginState(p, fx.owner, fx.insert, state), `plugin:${key}`);
      return;
    }
    edit((p) => {
      const t = p.tracks.find((x) => x.id === key);
      const plugin = t?.instrument.plugin;
      return t && plugin && plugin.state !== state
        ? updateTrack(p, key, { instrument: { ...t.instrument, plugin: { ...plugin, state } } })
        : p;
    }, `plugin:${key}`);
  });
  effect(() => {
    const p = project.value;
    keepPlugins([
      ...p.tracks.filter((t) => t.instrument.plugin).map((t) => t.id),
      ...pluginEffects(p).map((e) => e.key),
      PREVIEW_PLUGIN,
    ]);
    void openPluginEffects(p);
  });
}

/** every plugin effect in the project: its key and its plugin */
function pluginEffects(p: Project) {
  const holders = [{ id: MASTER, inserts: p.masterInserts }, ...p.tracks];
  return holders.flatMap((h) =>
    insertsOf(h).flatMap((x) => (x.plugin ? [{ key: effectKey(h.id, x.id), plugin: x.plugin }] : [])),
  );
}

/** starts the project's plugin effects that aren't running; one that won't start passes its sound through */
export async function openPluginEffects(p: Project): Promise<void> {
  if (!pluginsAvailable()) return;
  const rate = audioEngine.context.sampleRate;
  await Promise.all(
    pluginEffects(p).map(({ key, plugin }) =>
      openPlugin(key, plugin, rate).catch((e: unknown) => {
        if (!failed.has(key)) notify(`Couldn't start ${plugin.name}: ${errorText(e)}`, 'error');
        failed.add(key);
      }),
    ),
  );
}
const failed = new Set<string>(); // plugin effects already said to have failed

/** puts an effect plugin at the end of a track's (or the master's) effects */
export function usePluginEffect(holderId: string, found: NativePlugin): void {
  edit((p) =>
    addPluginInsert(p, holderId, {
      bundle: found.bundle,
      id: found.id,
      name: found.name,
      vendor: found.vendor,
    }),
  );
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

/** opens the plugin's own window, or brings it to the front: the track's instrument, or with `insert`, that plugin
 * effect of the track (or the master) */
export async function openPluginWindow(trackId: string, insert?: string): Promise<void> {
  const p = project.value;
  const plugin = insert
    ? insertsOf(trackId === MASTER ? { inserts: p.masterInserts } : (trackOf(trackId) ?? {})).find(
        (x) => x.id === insert,
      )?.plugin
    : trackOf(trackId)?.instrument.plugin;
  if (!plugin) return;
  const key = insert ? effectKey(trackId, insert) : trackId;
  try {
    const s = pluginOf(key) ?? (await openPlugin(key, plugin, audioEngine.context.sampleRate));
    await s.openEditor();
  } catch (e) {
    notify(`Couldn't open ${plugin.name}'s window: ${errorText(e)}`, 'error');
  }
}
