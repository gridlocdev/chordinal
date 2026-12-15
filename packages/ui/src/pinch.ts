// Pinching on a trackpad zooms in every browser. Chromium and Firefox report a pinch as a wheel turned with Ctrl held,
// which is what the piano roll and the arrangement zoom on; WebKit (Safari, and the Mac app) sends gesture events of
// its own. This turns those into the same wheel.

/** the part of WebKit's GestureEvent used here; the DOM types leave it out */
interface Gesture extends Event {
  readonly scale: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly altKey: boolean;
}

const isGesture = (e: Event): e is Gesture => 'scale' in e && typeof e.scale === 'number' && e.scale > 0;

/** the wheel Chromium sends as a pinch goes from one scale to the next */
export const pinchDelta = (from: number, to: number): number => -100 * Math.log(to / from);

/** Call once. Gives back the function that stops it. */
export function startPinch(target: EventTarget = document): () => void {
  let last = 1;
  const start = (e: Event) => {
    e.preventDefault(); // the page itself never zooms
    last = 1;
  };
  const change = (e: Event) => {
    if (!isGesture(e)) return;
    e.preventDefault();
    const deltaY = pinchDelta(last, e.scale);
    last = e.scale;
    e.target?.dispatchEvent(
      new WheelEvent('wheel', {
        deltaY,
        ctrlKey: true,
        altKey: e.altKey,
        clientX: e.clientX,
        clientY: e.clientY,
        bubbles: true,
        cancelable: true,
        composed: true,
      }),
    );
  };
  target.addEventListener('gesturestart', start);
  target.addEventListener('gesturechange', change);
  return () => {
    target.removeEventListener('gesturestart', start);
    target.removeEventListener('gesturechange', change);
  };
}
