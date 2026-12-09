// The side panel's browser (Chordinal PRD §7), in four tabs: Instruments, the
// instrument plugins, the instruments by General MIDI family, the synth's presets (§13) and the drum kits in one list
// with a search field; Tweak, the selected track's instrument (§13, §14, §19); Effects, the track effects (§15.5); and Files, the projects (Open Recent and those in
// iCloud Drive/Chordinal/, or Documents/Chordinal/ without iCloud Drive) and the open project's recorded takes (§9.3). Click a sound to hear it, double-click to put it
// on the selected track, or drag it onto a track. Click a take to read it onto the selected track at the playhead, or
// drag it onto a track.
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { ComponentChildren } from 'preact';
import { signal } from '@preact/signals';
import { soundfontLibrary, SYNTH_GROUPS, SYNTH_PRESETS } from '@chordinal/audio';
import type { LibraryPreset, SynthPreset } from '@chordinal/audio';
import { folderTitle, LIBRARY_NAME, projectFolders } from '@chordinal/ui';
import { settings, setSettings, selected, selectedTrack, projectName, beat, focus } from '@chordinal/ui';
import type { BrowserTab } from '@chordinal/ui';
import type { NativeFolder } from '@chordinal/ui/native-bridge';
import { place } from '@chordinal/ui';
import { dropTake, takesKept } from '@chordinal/ui';
import { assignPreset } from '@chordinal/ui';
import { liveName } from '@chordinal/ui';
import { preview, previewPlugin, previewSynth, stopPluginPreview } from '@chordinal/ui';
import { findPlugins, installedPlugins, usePlugin } from '@chordinal/ui';
import type { NativePlugin } from '@chordinal/ui/native-bridge';
import { pluginsAvailable } from '@chordinal/playback';
import type { InstrumentRef } from '@chordinal/ui';
import { presetMenu, takeMenu } from '@chordinal/ui';
import { PRESET, writePreset } from '@chordinal/ui';
import { EFFECT_GROUPS, NEW_EFFECT, addEffect } from '@chordinal/ui';
import { effectSpec, isDrums } from '@chordinal/daw';
import { LibraryPicker, Sound } from '@chordinal/ui/components';
import { recent, openRecent } from '../files.ts';
import { instrumentGroups, kits } from '../rack.ts';

const TABS: [BrowserTab, string][] = [
  ['instruments', 'Instruments'],
  ['tweak', 'Tweak'],
  ['effects', 'Effects'],
  ['files', 'Files'],
];

/** the open project's takes, as last listed */
const takes = signal<string[]>([]);

interface ItemProps {
  /** what it puts on a track, and its name */
  p: InstrumentRef & { name: string };
  hear: () => void;
}

/** an instrument in the browser: click to hear it, double-click to put it on the selected track, or drag it */
function Item({ p, hear }: ItemProps) {
  return (
    <div
      class={`item ${p.name === liveName.value ? 'on' : ''}`}
      draggable
      title="Click to hear it, double-click to put it on the selected track"
      onDragStart={(e) => e.dataTransfer?.setData(PRESET, writePreset(p))}
      onClick={hear}
      onDblClick={() => selected.value && assignPreset(selected.value, p)}
      onContextMenu={(e) => {
        e.preventDefault();
        presetMenu(p);
      }}
    >
      {p.name}
    </div>
  );
}

const Preset = ({ p }: { p: LibraryPreset }) => <Item p={p} hear={() => preview(p)} />;

/** an instrument plugin (desktop app, PRD §19): click to hear it, double-click to put it on the selected track */
function Plugin({ p }: { p: NativePlugin }) {
  const put = () => {
    const t = selectedTrack.value;
    if (t && !isDrums(t)) void usePlugin(t.id, p);
  };
  return (
    <div
      class={`item ${p.name === liveName.value ? 'on' : ''}`}
      title={`${p.vendor ? `${p.name} by ${p.vendor}. ` : ''}Click to hear it, double-click to put it on the selected track`}
      onClick={() => void previewPlugin(p)}
      onDblClick={put}
    >
      {p.name}
    </div>
  );
}

/** a synth preset: its General MIDI program stays on the track for a MIDI export */
const Synth = ({ s }: { s: SynthPreset }) => (
  <Item
    p={{ bank: 0, program: s.program, name: s.settings.name, synth: s.settings }}
    hear={() => previewSynth(s.settings)}
  />
);

/**
 * Where a section heading sits in the list's content. The headings are sticky, so their own offsetTop moves once they
 * stick: measure from the row under them instead.
 */
function headTop(head: HTMLElement): number {
  const next = head.nextElementSibling;
  return next instanceof HTMLElement ? next.offsetTop - head.offsetHeight : head.offsetTop;
}

/** the index of the last section heading at or above the top of the list */
function sectionAtTop(list: HTMLElement): number {
  let at = 0;
  list.querySelectorAll<HTMLElement>('.group').forEach((h, i) => {
    if (headTop(h) <= list.scrollTop + 1) at = i;
  });
  return at;
}

interface SectionListProps {
  sections: string[];
  /** the section to show first, again whenever `startKey` changes */
  start?: number;
  startKey?: string;
  children: ComponentChildren;
}

/**
 * The scrolling list, with a dropdown above it to jump to a section when there's more than one (PRD §7.3). The
 * sections are the list's `.group` headings, in order.
 */
function SectionList({ sections, start = 0, startKey, children }: SectionListProps) {
  const list = useRef<HTMLDivElement>(null);
  const [at, setAt] = useState(0);
  const key = sections.join('\n');
  useEffect(() => {
    if (list.current) setAt(sectionAtTop(list.current));
  }, [key]);
  const jump = (i: number) => {
    const el = list.current;
    const head = el?.querySelectorAll<HTMLElement>('.group')[i];
    if (!el || !head) return;
    el.scrollTop = headTop(head);
    setAt(i);
  };
  useEffect(() => {
    if (start) jump(start);
    else if (list.current) list.current.scrollTop = 0;
  }, [startKey]);
  return (
    <>
      {sections.length > 1 && (
        <div class="sections">
          <select
            aria-label="Go to section"
            value={String(Math.min(at, sections.length - 1))}
            onChange={(e) => jump(Number(e.currentTarget.value))}
          >
            {sections.map((s, i) => (
              <option value={String(i)}>{s}</option>
            ))}
          </select>
        </div>
      )}
      <div
        class="list"
        role="group"
        aria-label="Browser list"
        ref={list}
        onScroll={(e) => setAt(sectionAtTop(e.currentTarget))}
      >
        {children}
      </div>
    </>
  );
}

const PLUGINS = 'Plugins';
const KITS = 'Drum kits';

/** a section of the Sounds list: its heading and its rows, each with the name the search matches */
type Section = [string, [string, ComponentChildren][]];

/**
 * Every sound a track can play, in one list (PRD §7.1): the instrument plugins installed, the instruments by family,
 * the synth's presets by group, and the drum kits. A drum track opens at the kits. The search field keeps the sounds
 * whose name has what's typed in it.
 */
function Sounds() {
  const [find, setFind] = useState('');
  const presets = useMemo(() => soundfontLibrary.presets(), [settings.value.library]);
  const track = selectedTrack.value;
  const plugins = pluginsAvailable() ? (installedPlugins.value ?? []).filter((p) => p.instrument) : [];
  useEffect(() => {
    void findPlugins();
    return stopPluginPreview;
  }, []);
  const all: Section[] = [
    [PLUGINS, plugins.map((p) => [p.name, <Plugin p={p} />])],
    ...instrumentGroups(presets).map(([group, list]): Section => [
      group,
      list.map((p) => [p.name, <Preset p={p} />]),
    ]),
    ...SYNTH_GROUPS.map((g): Section => [
      `Synths: ${g}`,
      SYNTH_PRESETS.filter((s) => s.group === g).map((s) => [s.settings.name, <Synth s={s} />]),
    ]),
    [KITS, kits(presets).map((p) => [p.name, <Preset p={p} />])],
  ];
  const words = find.trim().toLowerCase();
  const sections = all
    .map(([head, rows]): Section => [
      head,
      words ? rows.filter(([n]) => n.toLowerCase().includes(words)) : rows,
    ])
    .filter(([, rows]) => rows.length > 0);
  const kitsAt = track && isDrums(track) && !words ? sections.findIndex(([h]) => h === KITS) : -1;
  return (
    <>
      <div class="find">
        <input
          type="search"
          aria-label="Find a sound"
          placeholder="Find a sound"
          value={find}
          onInput={(e) => setFind(e.currentTarget.value)}
          onKeyDown={(e) => e.key === 'Escape' && find && (e.stopPropagation(), setFind(''))}
        />
      </div>
      <SectionList
        sections={sections.map(([h]) => h)}
        start={Math.max(kitsAt, 0)}
        startKey={`${kitsAt >= 0 ? 'kits' : 'all'}\n${words}`}
      >
        {sections.map(([head, rows]) => (
          <>
            <div class="group" role="heading" aria-level={3}>
              {head}
            </div>
            {rows.map(([, row]) => row)}
          </>
        ))}
        {!sections.length && <div class="empty">No sound is called that.</div>}
      </SectionList>
      <div class="foot">
        <LibraryPicker />
      </div>
    </>
  );
}

/** the track effects by section (PRD §15.5): double-click one to add it to the selected track, or drag it onto a
 * strip in the mixer, the master's included */
function Effects() {
  const track = selectedTrack.value;
  return (
    <>
      <div class="foot">
        {track
          ? `Double-click to add an effect to ${track.name}, or drag it onto a strip`
          : 'Drag an effect onto a strip in the mixer'}
      </div>
      <SectionList sections={EFFECT_GROUPS.map(([g]) => g)}>
        {EFFECT_GROUPS.map(([group, types]) => (
          <>
            <div class="group" role="heading" aria-level={3}>
              {group}
            </div>
            {types.map((type) => {
              const spec = effectSpec(type);
              return (
                spec && (
                  <div
                    class="item"
                    draggable
                    title={spec.about}
                    onDragStart={(e) => {
                      e.dataTransfer?.setData(NEW_EFFECT, type);
                      if (e.dataTransfer) e.dataTransfer.effectAllowed = 'copy';
                    }}
                    onDblClick={() => track && addEffect(track.id, type)}
                  >
                    {spec.name}
                  </div>
                )
              );
            })}
          </>
        ))}
      </SectionList>
    </>
  );
}

/** the projects (Recent and Chordinal's own folder: iCloud Drive/Chordinal or Documents/Chordinal) and the open project's recorded takes, in one list (PRD §7.1) */
function Files() {
  const open = projectName.value;
  const kept = takesKept.value;
  const [library, setLibrary] = useState<NativeFolder[]>([]);
  const [libraryName, setLibraryName] = useState(LIBRARY_NAME);
  useEffect(() => {
    let live = true;
    projectFolders.libraryName().then(
      (n) => {
        if (live) setLibraryName(n);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  useEffect(() => {
    let live = true;
    projectFolders.library().then(
      (l) => {
        if (live) setLibrary(l);
      },
      () => {},
    );
    return () => {
      live = false;
    };
  }, [open, recent.value]);
  // a late answer for a project no longer shown is dropped
  useEffect(() => {
    let live = true;
    if (open)
      place.files.takes(open).then(
        (t) => {
          if (live) takes.value = t;
        },
        () => {},
      );
    else takes.value = [];
    return () => {
      live = false;
    };
  }, [open, kept]);
  const track = selectedTrack.value;
  const item = (p: NativeFolder, missing = false) => (
    <div
      class={`item ${p.path === open ? 'on' : ''} ${missing ? 'missing' : ''}`}
      title={p.path}
      onClick={() => p.path !== open && openRecent(p.path)}
    >
      {folderTitle(p.path)}
    </div>
  );
  return (
    <SectionList sections={['Recent', libraryName, 'Takes']}>
      <div class="group" role="heading" aria-level={3}>
        Recent
      </div>
      {recent.value.length ? (
        recent.value.map((p) => item(p, !p.exists))
      ) : (
        <div class="empty">Projects you open or save show here.</div>
      )}
      <div class="group" role="heading" aria-level={3}>
        {libraryName}
      </div>
      {library.length ? library.map((p) => item(p)) : <div class="empty">No projects saved there yet.</div>}
      <div class="group" role="heading" aria-level={3}>
        Takes
      </div>
      {!open ? (
        <div class="empty">Save the project to keep its recorded takes.</div>
      ) : takes.value.length ? (
        <>
          <div class="hint">
            {track
              ? `Click a take to read it onto ${track.name} at the playhead`
              : 'Select a track to read a take onto it'}
          </div>
          {takes.value.map((f) => (
            <div
              class="item"
              draggable
              onDragStart={(e) => e.dataTransfer?.setData('application/x-take', f)}
              onClick={() => track && dropTake(track.id, f, beat.value)}
              onContextMenu={(e) => {
                e.preventDefault();
                takeMenu(f, beat.value);
              }}
            >
              {f}
            </div>
          ))}
        </>
      ) : (
        <div class="empty">Takes you record (●) are kept here.</div>
      )}
    </SectionList>
  );
}

export function LibraryBrowser() {
  const tab = TABS.some(([id]) => id === settings.value.browserTab)
    ? settings.value.browserTab
    : 'instruments';
  return (
    <div class="browser" role="region" aria-label="Browser" onPointerDown={() => (focus.value = 'browser')}>
      <div class="tabs">
        {TABS.map(([id, label]) => (
          <button class={tab === id ? 'on' : ''} onClick={() => setSettings({ browserTab: id })}>
            {label}
          </button>
        ))}
      </div>
      {tab === 'tweak' ? (
        <Sound />
      ) : tab === 'files' ? (
        <Files />
      ) : tab === 'effects' ? (
        <Effects />
      ) : (
        <Sounds />
      )}
    </div>
  );
}
