import { COLUMN, DRIFT_BASE_PX, DRIFT_WIND_PX } from './constants.ts';
import { colAt, colX, type SnowSurface } from './surface.ts';
import { pointInRects, type VisibleRect } from '../data/occlusion.ts';

/** Mark columns whose top edge is visible (point test on the exact clip region). */
export function updateVisibility(s: SnowSurface, clip: VisibleRect[]): void {
  s.clip = clip;
  const y = s.top - 0.5;
  let any = false;
  for (let c = 0; c < s.cols; c++) {
    const v = pointInRects(clip, colX(s, c), y) ? 1 : 0;
    s.vis[c] = v;
    if (v) any = true;
  }
  s.anyVisible = any;
}

const RAY_DX = [-0.25 * COLUMN, 0.25 * COLUMN];

/**
 * Precipitation exposure / shelter map.
 *
 * Snow falls along straight lines of slope = wind speed / fall speed
 * (horizontal px per vertical px). Flakes fall at different speeds, so
 * `slopes` holds one slope per fall-speed class. For every visible column of
 * every surface, one ray per class × two sub-column offsets is traced upward
 * against the wind. A ray is blocked when it crosses the VISIBLE top edge of
 * a surface that is higher up AND in front (lower z-order): that window's
 * ledge intercepts the snow before it reaches the one behind it. A window
 * further back never shelters a window in front of it.
 * Exposure = fraction of unblocked rays. Hidden columns get 0.
 *
 * Uses the exact per-column visibility from the occlusion engine, not
 * bounding boxes, so partially covered windows shelter only where they
 * actually present an exposed edge.
 */
export function computeExposure(surfaces: readonly SnowSurface[], slopes: number | readonly number[]): void {
  const sl = typeof slopes === 'number' ? [slopes] : slopes;
  const rays = sl.length * RAY_DX.length;
  for (const s of surfaces) {
    for (let c = 0; c < s.cols; c++) {
      if (!s.vis[c]) { s.exposure[c] = 0; continue; }
      const x0 = colX(s, c);
      const y0 = s.top;
      let open = 0;
      for (let r = 0; r < rays; r++) {
        const slope = sl[r >> 1];
        const x = x0 + RAY_DX[r & 1];
        let blocked = false;
        for (const t of surfaces) {
          if (t === s || t.z >= s.z || t.top >= y0 - 1) continue;
          const xt = x - slope * (y0 - t.top);
          const ct = colAt(t, xt);
          if (ct >= 0 && ct < t.cols && t.vis[ct]) { blocked = true; break; }
        }
        if (!blocked) open++;
      }
      s.exposure[c] = open / rays;
    }
    // Shelter depth: distance along the ledge to the nearest exposed column.
    let d = Infinity;
    for (let c = 0; c < s.cols; c++) { d = s.exposure[c] > 0 ? 0 : d + COLUMN; s.drift[c] = d; }
    d = Infinity;
    for (let c = s.cols - 1; c >= 0; c--) {
      d = s.exposure[c] > 0 ? 0 : d + COLUMN;
      if (d < s.drift[c]) s.drift[c] = d;
    }
  }
}

/**
 * Probability that a flake which drifted sideways into a sheltered column
 * really reaches it (instead of being intercepted by the sheltering window).
 * Decays with shelter depth; stronger wind carries snow further in.
 */
export function driftReach(depthPx: number, windNorm: number): number {
  if (depthPx <= 0) return 1;
  if (!Number.isFinite(depthPx)) return 0;
  return Math.exp(-depthPx / (DRIFT_BASE_PX + DRIFT_WIND_PX * Math.min(1, Math.abs(windNorm))));
}

const EMPTY: readonly SnowSurface[] = [];

/**
 * Uniform 1-D spatial hash over x. Each bucket lists the surfaces whose
 * (cornice-inclusive) span overlaps it, sorted top-first, so a particle only
 * tests the few surfaces under it instead of every window.
 */
export class SurfaceIndex {
  readonly bucketW: number;
  private buckets: SnowSurface[][] = [];
  private x0 = 0;

  constructor(bucketW = 32) { this.bucketW = bucketW; }

  rebuild(surfaces: readonly SnowSurface[], minX: number, maxX: number): void {
    this.x0 = Math.floor(minX);
    const n = Math.max(1, Math.ceil((maxX - this.x0) / this.bucketW) + 1);
    this.buckets = Array.from({ length: n }, () => []);
    for (const s of surfaces) {
      const a = s.left - s.ov * COLUMN, b = s.left + (s.inner + s.ov) * COLUMN;
      const i0 = Math.max(0, Math.floor((a - this.x0) / this.bucketW));
      const i1 = Math.min(n - 1, Math.floor((b - this.x0) / this.bucketW));
      for (let i = i0; i <= i1; i++) this.buckets[i].push(s);
    }
    for (const bk of this.buckets) bk.sort((p, q) => p.top - q.top);
  }

  query(x: number): readonly SnowSurface[] {
    const i = Math.floor((x - this.x0) / this.bucketW);
    return i >= 0 && i < this.buckets.length ? this.buckets[i] : EMPTY;
  }

  /** Bucket index range covering [x0, x1] (for area queries). */
  range(xa: number, xb: number): [number, number] {
    const n = this.buckets.length;
    return [
      Math.max(0, Math.floor((xa - this.x0) / this.bucketW)),
      Math.min(n - 1, Math.floor((xb - this.x0) / this.bucketW)),
    ];
  }

  bucket(i: number): readonly SnowSurface[] { return this.buckets[i] ?? EMPTY; }

  /** First / last bucket index covering x (allocation-free form of range()). */
  lo(x: number): number { return Math.max(0, Math.floor((x - this.x0) / this.bucketW)); }
  hi(x: number): number { return Math.min(this.buckets.length - 1, Math.floor((x - this.x0) / this.bucketW)); }
}
