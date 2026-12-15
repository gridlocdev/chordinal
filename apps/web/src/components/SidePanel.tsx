// The browser on the left (Chordinal PRD §5): its right edge drags, and the width is kept in the settings. B hides and
// shows it. On macOS it runs to the top of the window, and its top row holds the window's buttons and the browser's
// toggle (§5.8); elsewhere that row is hidden.
import type { TargetedPointerEvent } from 'preact';
import { settings, setSettings } from '@chordinal/ui';
import { BrowserToggle } from '@chordinal/ui/components';
import { LibraryBrowser } from './LibraryBrowser.tsx';

export const LEFT_W = [200, 0.5] as const; // px, and at most this much of the window

export const clampWidth = (w: number, windowW: number): number =>
  Math.round(Math.max(LEFT_W[0], Math.min(windowW * LEFT_W[1], w)));

export function SidePanel() {
  const edge = (e: TargetedPointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const x0 = e.clientX,
      w0 = settings.value.leftWidth;
    const move = (m: PointerEvent) => setSettings({ leftWidth: clampWidth(w0 + m.clientX - x0, innerWidth) });
    const up = () => {
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', up);
      removeEventListener('pointercancel', up);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', up);
    addEventListener('pointercancel', up);
  };
  return (
    <div class="side-panel" role="complementary" aria-label="Side panel">
      <div class="side-top">
        <BrowserToggle />
      </div>
      <LibraryBrowser />
      {/* its press is its own: Chromium would start dragging the list's item behind it */}
      <div class="edge" onPointerDown={edge} onMouseDown={(e) => e.preventDefault()} title="Drag to resize" />
    </div>
  );
}
