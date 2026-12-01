// The bar along the bottom of the window (PRD §5.6). On the left, the latest notice: what just happened, what's under
// way, or an error with a button to dismiss it. On the right, what the letter keys play (dimmed while they don't),
// the key and place under the mouse in the piano roll, the MIDI keyboard when one is connected, and "Not saved" while the project has changes to save.
import { noteName } from '@chordinal/lib';
import { status, statusTone, notify, settings, dirty, project } from '../store.ts';
import { rollHover } from './roll-view.ts';
import { position } from './Transport.tsx';
import { liveName, midiInputs, typedRange } from '../live.ts';
import { musicalTyping } from '../focus.ts';

const KEYS_TIP =
  'What the letter keys play. They play while the piano roll or the side panel is the part last clicked; Z and X move them an octave down or up.';

export function StatusBar() {
  const text = status.value,
    tone = statusTone.value;
  const { lo, hi } = typedRange(settings.value.octave);
  const playing = musicalTyping();
  const midi = midiInputs.value;
  const over = rollHover.value,
    grid = settings.value.grid;
  return (
    <footer class="status-bar">
      <div class={`notice ${tone}`} role="status">
        {text && <span class="text">{text}</span>}
        {text && tone === 'error' && (
          <button class="ghost dismiss" aria-label="Dismiss" title="Dismiss" onClick={() => notify('')}>
            ×
          </button>
        )}
      </div>
      <div class="facts">
        {over && (
          <span class="pointer" title="The key and the bar.beat.step under the mouse in the piano roll">
            {noteName(over.key)} · {position(project.value.meters, over.beat)}
            {grid < 1 && `.${Math.floor(((over.beat % 1) + 1e-6) / grid) + 1}`}
          </span>
        )}
        <span class={`keys ${playing ? '' : 'idle'}`} aria-disabled={!playing || undefined} title={KEYS_TIP}>
          Keys {noteName(lo)}–{noteName(hi)}
          {liveName.value && ` · ${liveName.value}`}
        </span>
        {midi.length > 0 && <span class="midi">MIDI: {midi.join(', ')}</span>}
        {dirty.value && <span class="unsaved">Not saved</span>}
      </div>
    </footer>
  );
}
