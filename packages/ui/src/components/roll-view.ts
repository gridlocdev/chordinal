// What the piano roll's parts share: the part of the roll shown, its geometry on a canvas, the selection rectangle
// and snapping to the grid.
import { signal } from '@preact/signals';
import type { Signal } from '@preact/signals';
import type { Clip } from '@chordinal/daw';
import { settings } from '../store.ts';

export const GUTTER = 52; // px of keyboard at the left
export const STRIP = 26; // px of chord names above the lanes
export const PPB: readonly [min: number, max: number] = [4, 400];
/** a key lane's height at the default zoom, and how far a vertical zoom goes either way */
export const LANE_H = 12;
export const LANE_HS: readonly [min: number, max: number] = [6, 40];
/** the roll's zoom when it opens and after Reset Piano Roll Zoom */
export const DEFAULT_PPB = 40;
export const VEL_H = 44;
export const EDGE = 5; // px at a note's right edge that resize it

/** a point on the roll: a beat and a key */
export interface RollPoint {
  beat: number;
  key: number;
}

/** what's shown: from beat, px per beat, the key at the bottom, and a key lane's height (LANE_H if not given) */
export interface RollView {
  from: number;
  ppb: number;
  low: number;
  laneH?: number;
}

/** a selection rectangle being dragged out: two corners */
export const band: Signal<{ a: RollPoint; b: RollPoint } | null> = signal(null);
/** a cut being dragged out with Alt: the beat it cuts at, across the keys from k0 to k1 */
export const knife: Signal<{ beat: number; k0: number; k1: number } | null> = signal(null);
/** Paint: a drag on empty space lays a note on each step instead of stretching one (PRD §5.16) */
/** the key lane and beat under the mouse on the roll, lit and named in the status bar (PRD §5.18) */
export const rollHover: Signal<{ key: number; beat: number } | null> = signal(null);
export const paintMode: Signal<boolean> = signal(false);
export const view: Signal<RollView> = signal({ from: 0, ppb: DEFAULT_PPB, low: 48, laneH: LANE_H });

/** the key lanes: the lowest and highest key shown, a lane's height, and the top of a key's lane */
export interface Lanes {
  lo: number;
  hi: number;
  laneH: number;
  y: (k: number) => number;
}

export interface RollGeometry {
  L: Lanes;
  top: number;
  bottom: number;
  w: number;
  h: number;
  from: number;
  ppb: number;
  x: (b: number) => number;
  beatAt: (x: number) => number;
  keyAt: (y: number) => number;
}

/** a view's geometry for a canvas of w × h */
export function rollGeometry(
  { from, ppb, low, laneH = LANE_H }: RollView,
  w: number,
  h: number,
): RollGeometry {
  const top = STRIP + 4,
    bottom = h - VEL_H;
  const rows = Math.ceil((bottom - top) / laneH);
  const L: Lanes = { lo: low, hi: low + rows - 1, laneH, y: (k) => bottom - (k - low + 1) * laneH };
  return {
    L,
    top,
    bottom,
    w,
    h,
    from,
    ppb,
    x: (b) => GUTTER + (b - from) * ppb,
    beatAt: (x) => from + (x - GUTTER) / ppb,
    keyAt: (y) => low + Math.floor((bottom - y) / laneH),
  };
}

/** the view zoomed in or out on the keys by `factor`, keeping the key `fromBottom` px above the lanes' bottom where it
 * is (PRD §5.14) */
export function zoomKeys(v: RollView, factor: number, fromBottom: number): RollView {
  const h = v.laneH ?? LANE_H,
    laneH = Math.max(LANE_HS[0], Math.min(LANE_HS[1], h * factor)),
    at = v.low + fromBottom / h;
  return { ...v, laneH, low: Math.max(0, Math.min(115, Math.round(at - fromBottom / laneH))) };
}

/** the roll back to its opening zoom, across and up and down, keeping the beat at its left edge */
export function resetRollZoom(): void {
  view.value = { ...view.value, ppb: DEFAULT_PPB, laneH: LANE_H };
}

/** whether the roll is zoomed from where it opens */
export const zoomed = (v: RollView): boolean => v.ppb !== DEFAULT_PPB || (v.laneH ?? LANE_H) !== LANE_H;

/** the view's geometry for a canvas of w × h */
export const geometry = (w: number, h: number): RollGeometry => rollGeometry(view.value, w, h);

/** a beat snapped to a grid of `grid` beats, unless Alt */
export const snapToGrid = (b: number, grid: number, altKey: boolean): number =>
  altKey ? b : Math.round(b / grid) * grid;

/** the beat snapped to the grid, unless Alt */
export const snap = (b: number, e: { altKey: boolean }): number =>
  snapToGrid(b, settings.value.grid, e.altKey);

/** the view moved up or down, as little as it takes, so keys lo to hi are all in its `rows` lanes (PRD §5.7) */
export function showKeys(v: RollView, lo: number, hi: number, rows: number): RollView {
  if (lo >= v.low && hi <= v.low + rows - 1) return v;
  const low = hi - lo + 1 > rows || lo < v.low ? lo : hi - rows + 1;
  return { ...v, low: Math.max(0, low) };
}

/** The view moved, as little as it takes, so a clip's start and its notes' keys are in view: across when the clip
 * starts off screen (`beats` are shown), and up or down over its `rows` lanes (PRD §5.19). */
export function revealClip(
  v: RollView,
  clip: Pick<Clip, 'start' | 'beats' | 'notes'>,
  beats: number,
  rows: number,
): RollView {
  let out = v;
  if (clip.start < v.from || clip.start >= v.from + beats * 0.9)
    out = { ...out, from: Math.max(0, clip.start - Math.min(1, beats * 0.05)) };
  const keys = clip.notes.map((n) => n.key);
  return keys.length ? showKeys(out, Math.min(...keys), Math.max(...keys), rows) : out;
}
