/**
 * Display layout helpers (TASK 053). Pure functions over the monitor list that
 * Rust returns from `get_display_layout` (physical screen px, per-monitor-DPI
 * aware process; the primary monitor is always at (0,0), others may have
 * negative coordinates).
 */
import type { DisplayInfo, Rect4 } from './largeWindow.ts';

/** Same monitors in the same order with the same rects and work areas. */
export function sameLayout(a: readonly DisplayInfo[], b: readonly DisplayInfo[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (x.primary !== y.primary) return false;
    for (let k = 0; k < 4; k++) if (x.rect[k] !== y.rect[k] || x.work[k] !== y.work[k]) return false;
  }
  return true;
}

export function sameRect(a: Rect4 | null, b: Rect4 | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
}

/** The primary display (or the first one), null for an empty list. */
export function primaryOf(displays: readonly DisplayInfo[]): DisplayInfo | null {
  return displays.find(d => d.primary) ?? displays[0] ?? null;
}

/** Bounding rect of all monitors (the Windows virtual screen). */
export function virtualBounds(displays: readonly DisplayInfo[]): Rect4 | null {
  if (!displays.length) return null;
  return displays.reduce<Rect4>((b, d) => [Math.min(b[0], d.rect[0]), Math.min(b[1], d.rect[1]), Math.max(b[2], d.rect[2]), Math.max(b[3], d.rect[3])],
    [Infinity, Infinity, -Infinity, -Infinity]);
}

/** Index of the display that contains the point (physical px), -1 if none. */
export function displayAt(x: number, y: number, displays: readonly DisplayInfo[]): number {
  return displays.findIndex(d => x >= d.rect[0] && x < d.rect[2] && y >= d.rect[1] && y < d.rect[3]);
}

/**
 * Where a child window must sit inside Explorer's WorkerW (client coordinates) to
 * cover the primary monitor. The WorkerW spans the virtual screen, so its client
 * origin is the virtual-screen origin. Mirrors Rust `child_offset` (TASK 053 fix).
 */
export function desktopLayerOffset(displays: readonly DisplayInfo[]): { x: number; y: number } {
  const p = primaryOf(displays), v = virtualBounds(displays);
  if (!p || !v) return { x: 0, y: 0 };
  return { x: p.rect[0] - v[0], y: p.rect[1] - v[1] };
}

/**
 * Framing of the user's own Windows wallpaper on the desktop layer, which covers
 * only the primary monitor. 'span' stretches ONE image across the whole virtual
 * screen (cover), so the primary shows only its slice of it; every other style is
 * applied per monitor by Windows and therefore unchanged on the primary.
 * Returns CSS background-size / background-position in the layer's CSS px, or
 * null when the per-monitor framing applies.
 */
export function spanFraming(displays: readonly DisplayInfo[], natural: { w: number; h: number }, dpr: number): { size: string; pos: string } | null {
  const p = primaryOf(displays), v = virtualBounds(displays);
  if (!p || !v || displays.length < 2 || natural.w <= 0 || natural.h <= 0) return null;
  const vw = v[2] - v[0], vh = v[3] - v[1];
  const scale = Math.max(vw / natural.w, vh / natural.h);          // cover the virtual screen
  const iw = natural.w * scale, ih = natural.h * scale;
  const ox = v[0] + (vw - iw) / 2, oy = v[1] + (vh - ih) / 2;       // image top-left, screen px
  const r = (n: number) => Math.round(n * 100) / 100;
  return { size: `${r(iw / dpr)}px ${r(ih / dpr)}px`, pos: `${r((ox - p.rect[0]) / dpr)}px ${r((oy - p.rect[1]) / dpr)}px` };
}
