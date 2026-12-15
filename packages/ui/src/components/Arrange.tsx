// The arrangement: a ruler of bars and markers, then a row per track, and below them + Track and
// + Drums and a place to drop an instrument (or a track's header, to move it last, or audio files, for an audio track
// that plays them). Cmd/Ctrl + wheel zooms. While
// playing, the view scrolls to keep the playhead in sight (Follow Playhead).
import { useEffect, useRef, useState } from 'preact/hooks';
import type { RefObject } from 'preact';
import { project, beat, playing, settings } from '../store.ts';
import { arrangeZoom as zoom, arrangePpb, moveTrackTo } from '../tracks.ts';
import { HEAD_W, ZOOM, width, px, span, fitted } from './arrange-view.ts';
import { Ruler } from './Ruler.tsx';
import { focus } from '../focus.ts';
import { TrackRow } from './TrackRow.tsx';
import { PRESET, TRACK, carries, readPreset } from './drag-data.ts';
import { dropAudioClips } from '../audio-tracks.ts';
import type { DroppedPreset } from './drag-data.ts';

// The parts that move with the playhead read `beat` in components of their own, so a frame of playback re-renders
// them and not the lanes.

/** the marker the playhead is in */
function MarkerName() {
  const now = beat.value;
  return <>{project.value.markers.findLast((m) => m.beat <= now + 1e-9)?.name ?? ''}</>;
}

interface PlayheadProps {
  ppb: number;
  scroller: RefObject<HTMLDivElement | null>;
}

/** the playhead; while playing, one that runs off the right (or is left of the view) brings the view along a page */
function Playhead({ ppb, scroller }: PlayheadProps) {
  const now = beat.value;
  useEffect(() => {
    const el = scroller.current;
    if (!el || !playing.value || !settings.value.follow) return;
    const x = now * ppb,
      view = el.clientWidth - HEAD_W;
    if (x > el.scrollLeft + view - 20 || x < el.scrollLeft) el.scrollLeft = Math.max(0, x - 20);
  }, [now, ppb]);
  return <div class="playhead" style={{ left: px(HEAD_W + now * ppb) }} />;
}

/** what the app does when a track is opened, an instrument dropped (on a track, or below them: null) and a track added */
export interface ArrangeActions {
  open: (id: string) => void;
  instrument: (id: string | null, preset: DroppedPreset) => void;
  addTrack: () => void;
  addDrums: () => void;
}

/** below the tracks: add one, or drop an instrument for a new track with it, or a header to move that track last */
function AddTrack({ actions }: { actions: ArrangeActions }) {
  const [drop, setDrop] = useState(false);
  const tracks = project.value.tracks;
  return (
    <div
      class={`add-track ${drop ? 'drop' : ''}`}
      role="group"
      aria-label="Add tracks"
      onDragOver={(e) => {
        if (carries(e, PRESET) || carries(e, TRACK) || carries(e, 'Files')) {
          e.preventDefault();
          setDrop(true);
        }
      }}
      onDragLeave={() => setDrop(false)}
      onDrop={(e) => {
        setDrop(false);
        if (carries(e, 'Files')) {
          e.preventDefault();
          void dropAudioClips(null, [...(e.dataTransfer?.files ?? [])], 0);
        } else if (carries(e, PRESET)) {
          e.preventDefault();
          const preset = readPreset(e.dataTransfer?.getData(PRESET) ?? '');
          if (preset) actions.instrument(null, preset);
        } else if (carries(e, TRACK)) {
          e.preventDefault();
          moveTrackTo(e.dataTransfer?.getData(TRACK) ?? '', tracks.length - 1);
        }
      }}
    >
      <div class="buttons">
        <button onClick={actions.addTrack} title="Add an instrument track (⌥⌘N)">
          + Track
        </button>
        <button onClick={actions.addDrums} title="Add a drum track with the Standard kit">
          + Drums
        </button>
      </div>
      <div class="hint">
        {tracks.length
          ? 'Drop an instrument or an audio file here for a new track'
          : 'No tracks yet: add one, or drop an instrument or an audio file here'}
      </div>
    </div>
  );
}

export interface ArrangeProps {
  actions: ArrangeActions;
}

export function Arrange({ actions }: ArrangeProps) {
  const scroller = useRef<HTMLDivElement>(null);
  const p = project.value;
  const beats = span();
  // a new project is fitted to the window, and stays fitted as the window resizes until zoomed
  const first = p.tracks[0]?.id;
  useEffect(() => {
    zoom.value = 0;
    if (scroller.current) scroller.current.scrollLeft = 0;
  }, [p.title, first]);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    let frame = 0;
    // on the next frame: fitting the project draws the rows again, and a size that changes while sizes are being
    // reported is an error in WebKit
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        width.value = el.clientWidth - HEAD_W - 12;
      });
    });
    observer.observe(el);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  // Cmd/Ctrl + wheel zooms around the pointer
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const wheel = (e: WheelEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      e.preventDefault();
      const r = el.getBoundingClientRect();
      const x = e.clientX - r.left - HEAD_W + el.scrollLeft;
      const was = fitted(),
        at = x / was;
      zoom.value = Math.max(ZOOM[0], Math.min(ZOOM[1], was * Math.exp(-e.deltaY * 0.004)));
      el.scrollLeft = at * zoom.value - (e.clientX - r.left - HEAD_W);
    };
    el.addEventListener('wheel', wheel, { passive: false });
    return () => el.removeEventListener('wheel', wheel);
  }, []);
  const ppb = fitted();
  useEffect(() => {
    arrangePpb.value = ppb;
  }, [ppb]);
  return (
    // a click anywhere in the arrangement (a header, the ruler, empty space) takes the keys back from the piano roll, so
    // its letters run their shortcuts again (R records, A shows automation)
    <div
      class="arrange"
      role="region"
      aria-label="Arrangement"
      data-focus-part="arrange"
      data-focused={focus.value === 'arrange' || undefined}
      onPointerDownCapture={() => (focus.value = 'arrange')}
    >
      <div class="scroll" ref={scroller}>
        <div class="rows" style={{ width: px(HEAD_W + beats * ppb) }}>
          <div class="ruler">
            <div class="head">
              <MarkerName />
            </div>
            <Ruler beats={beats} ppb={ppb} />
          </div>
          {p.tracks.map((t, i) => (
            <TrackRow
              key={t.id}
              track={t}
              index={i}
              beats={beats}
              ppb={ppb}
              onOpen={actions.open}
              onInstrument={actions.instrument}
            />
          ))}
          <AddTrack actions={actions} />
          <Playhead ppb={ppb} scroller={scroller} />
        </div>
      </div>
    </div>
  );
}
