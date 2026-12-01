// The piano roll's toolbar: the snap grid, the track and clip shown, and the click.
import { barAt } from '@chordinal/daw';
import { findClip } from '@chordinal/daw';
import { project, selectedClip, selectedTrack, settings, setSettings } from '../store.ts';
import { GRIDS } from '../notes.ts';
import { resetRollZoom, view, zoomed, paintMode } from './roll-view.ts';

export function RollToolbar() {
  const t = selectedTrack.value,
    sel = selectedClip.value;
  const clip = sel && findClip(project.value, sel.track, sel.clip);
  return (
    <div class="toolbar">
      <label>
        Snap
        <select
          value={String(settings.value.grid)}
          onChange={(e) => setSettings({ grid: Number(e.currentTarget.value) })}
        >
          {GRIDS.map(([g, name]) => (
            <option value={String(g)}>{name}</option>
          ))}
        </select>
      </label>
      <span class="sep" />
      <span>
        {t
          ? `${t.name}${clip ? ` · clip at bar ${barAt(project.value.meters, clip.start).bar + 1}` : ''}`
          : 'Select a track'}
      </span>
      <span class="sep" />
      <label title="A drag on empty space lays a note on each step, as long as the last note drawn">
        <input
          type="checkbox"
          checked={paintMode.value}
          onChange={(e) => {
            paintMode.value = e.currentTarget.checked;
          }}
        />{' '}
        Paint
      </label>
      <span class="sep" />
      <button
        type="button"
        disabled={!zoomed(view.value)}
        title="Put the piano roll back to its usual size (pinch, or Cmd and the scroll wheel, zooms it; over the keys or with Alt, up and down)"
        onClick={resetRollZoom}
      >
        Reset Zoom
      </button>
      <span class="sep" />
      <label title="A click while recording, after the count-in">
        <input
          type="checkbox"
          checked={settings.value.click}
          onChange={(e) => setSettings({ click: e.currentTarget.checked })}
        />{' '}
        Record click
      </label>
    </div>
  );
}
