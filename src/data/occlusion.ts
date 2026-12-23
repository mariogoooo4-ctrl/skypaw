import type { TrackedWindow } from '../hooks/useWindowTracker';

export interface VisibleRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface OccludedWindow extends TrackedWindow {
  /** Visible pieces of the window body (CSS px). */
  visibleRects:   VisibleRect[];
  /**
   * Visible pieces of the accumulation region around the window's top edge
   * (CSS px): the band above the edge, extended sideways for corner cornices
   * and slightly below the edge for drapes/icicles. Every window in front has
   * been subtracted, so this is exactly where accumulated snow may be drawn.
   */
  edgeRects:      VisibleRect[];
  /** True when no part of the top edge itself can be seen. */
  edgeHidden:     boolean;
  fullyOccluded:  boolean;
}

/** Height (CSS px) of the accumulation band above each window's top edge. */
export const EDGE_BAND_PX = 96;
/** Sideways extension of the band beyond the window frame (corner cornices). */
export const EDGE_OVERHANG_PX = 18;
/** Extension of the band below the top edge (corner drapes, icicles). */
export const EDGE_DRAPE_PX = 26;

/**
 * Subtract blocker from base rectangle. Returns up to 4 non-overlapping
 * pieces of base that are not covered by blocker.
 */
export function subtractRect(base: VisibleRect, blocker: VisibleRect): VisibleRect[] {
  const ix1 = Math.max(base.x, blocker.x);
  const iy1 = Math.max(base.y, blocker.y);
  const ix2 = Math.min(base.x + base.w, blocker.x + blocker.w);
  const iy2 = Math.min(base.y + base.h, blocker.y + blocker.h);

  if (ix2 <= ix1 || iy2 <= iy1) return [base];

  const pieces: VisibleRect[] = [];
  if (iy1 > base.y)
    pieces.push({ x: base.x, y: base.y, w: base.w, h: iy1 - base.y });
  if (iy2 < base.y + base.h)
    pieces.push({ x: base.x, y: iy2, w: base.w, h: base.y + base.h - iy2 });
  if (ix1 > base.x)
    pieces.push({ x: base.x, y: iy1, w: ix1 - base.x, h: iy2 - iy1 });
  if (ix2 < base.x + base.w)
    pieces.push({ x: ix2, y: iy1, w: base.x + base.w - ix2, h: iy2 - iy1 });

  return pieces.filter(p => p.w > 1 && p.h > 1);
}

export function subtractAll(base: VisibleRect, blockers: readonly VisibleRect[]): VisibleRect[] {
  let pieces: VisibleRect[] = [base];
  for (const b of blockers) {
    const next: VisibleRect[] = [];
    for (const piece of pieces) next.push(...subtractRect(piece, b));
    pieces = next;
    if (pieces.length === 0) break;
  }
  return pieces;
}

/** True when the point (x, y) lies inside any of the rects. */
export function pointInRects(rects: readonly VisibleRect[], x: number, y: number): boolean {
  for (const r of rects) {
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true;
  }
  return false;
}

/**
 * True when the window's top edge is visible at CSS x — i.e. the pixel row
 * just above the edge at x is not covered by any window in front.
 */
export function isEdgeVisibleAt(win: Pick<OccludedWindow, 'edgeRects'>, edgeY: number, x: number): boolean {
  return pointInRects(win.edgeRects, x, edgeY - 0.5);
}

/** Accumulation region for a frame rect (CSS px) before occlusion. */
export function edgeBandFor(rect: VisibleRect): VisibleRect {
  return {
    x: rect.x - EDGE_OVERHANG_PX,
    y: rect.y - EDGE_BAND_PX,
    w: rect.w + 2 * EDGE_OVERHANG_PX,
    h: EDGE_BAND_PX + EDGE_DRAPE_PX,
  };
}

/**
 * Given a Z-ordered list of windows (index 0 = frontmost), compute visible
 * regions for each window after subtracting all windows in front of it.
 * Occluder-only windows (ATMOS UI) block others but are not returned.
 * dpr scales screen coordinates to CSS pixels.
 */
export function computeOcclusion(
  windows: readonly TrackedWindow[],
  dpr = 1,
): OccludedWindow[] {
  const result: OccludedWindow[] = [];
  const blockers: VisibleRect[] = [];

  for (const win of windows) {
    if (win.isMinimized) continue;

    const rect: VisibleRect = {
      x: win.left   / dpr,
      y: win.top    / dpr,
      w: (win.right  - win.left) / dpr,
      h: (win.bottom - win.top)  / dpr,
    };

    if (!win.occluderOnly) {
      const visibleRects = subtractAll(rect, blockers);
      const edgeRects = subtractAll(edgeBandFor(rect), blockers);
      const edgeY = rect.y - 0.5;
      let edgeHidden = true;
      for (const r of edgeRects) {
        if (edgeY >= r.y && edgeY < r.y + r.h && r.x < rect.x + rect.w && r.x + r.w > rect.x) {
          edgeHidden = false;
          break;
        }
      }
      result.push({
        ...win,
        visibleRects,
        edgeRects,
        edgeHidden,
        fullyOccluded: visibleRects.length === 0,
      });
    }

    blockers.push(rect);
  }

  return result;
}
