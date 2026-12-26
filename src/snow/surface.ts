import {
  COLUMN, REPOSE, ROUNDING, DEPO_W, MELT_BASE, MELT_EXCESS,
  OVERHANG_COLS, CORNER_AMP, CORNER_WIND_ASYM, COMPACTION_TAU, SALTATION_RATE,
} from './constants.ts';
import type { VisibleRect } from '../data/occlusion.ts';

export type SurfaceKind = 'window' | 'taskbar' | 'ground';

/**
 * One persistent snow surface (a window top edge, the taskbar or the ground).
 * Columns are LOCAL to the surface: column c covers
 *   x ∈ [left + (c - ov)·COLUMN, left + (c - ov + 1)·COLUMN)
 * so the snow stays attached when the window moves. The first/last `ov`
 * columns are the corner cornices beyond the window frame.
 */
export interface SnowSurface {
  id: number;
  kind: SurfaceKind;
  /** Stacking order: lower = closer to the viewer (taskbar front, ground back). */
  z: number;
  left: number;
  top: number;
  width: number;
  ov: number;
  inner: number;
  cols: number;
  /** Total snow height per column (h-units). */
  h: Float32Array;
  /** Part of h that is still fresh, uncompacted snow (≤ h). */
  fresh: Float32Array;
  /** Maximum stable height per column (mound profile). */
  cap: Float32Array;
  /**
   * Maximum downward extent of the pile's UNDERSIDE below `top`: snow wraps
   * around the rounded frame corners and the cornice curls down beside the
   * frame. Render-only; support for landing/relaxation is the top line.
   */
  base: Float32Array;
  /** 1 = top edge visible at this column (from occlusion). */
  vis: Uint8Array;
  /** 0..1 precipitation exposure (shelter map). */
  exposure: Float32Array;
  /** Distance (px) along the ledge from a sheltered column to the nearest exposed one; 0 if exposed. */
  drift: Float32Array;
  /** Exact visible clip region for rendering (CSS px). */
  clip: VisibleRect[];
  cornerR: number;
  capScale: number;
  capWind: number;
  anyVisible: boolean;
  /** Largest relax transfer this step (avalanche indicator). */
  lastSlide: number;
  lastSlideCol: number;
  /** Scratch stamp for allocation-free de-duplication in queries. */
  stamp: number;
}

export function colX(s: SnowSurface, c: number): number {
  return s.left + (c - s.ov + 0.5) * COLUMN;
}

export function colAt(s: SnowSurface, x: number): number {
  return Math.floor((x - s.left) / COLUMN) + s.ov;
}

/** Screen y of the snow surface at column c. */
export function surfaceY(s: SnowSurface, c: number): number {
  return s.top - s.h[c];
}

/** Screen y of the pile's underside at column c (drapes over corners, never below the snow). */
export function undersideY(s: SnowSurface, c: number): number {
  return s.top + Math.min(s.base[c], s.h[c] * 1.2);
}

export function surfaceMass(s: SnowSurface): number {
  let m = 0;
  for (let c = 0; c < s.cols; c++) m += s.h[c];
  return m;
}

export function maxHeight(s: SnowSurface): number {
  let m = 0;
  for (let c = 0; c < s.cols; c++) if (s.h[c] > m) m = s.h[c];
  return m;
}

export function createSurface(
  id: number, kind: SurfaceKind,
  left: number, top: number, width: number,
  cornerR: number,
): SnowSurface {
  const ov = kind === 'window' ? OVERHANG_COLS : 0;
  const inner = Math.max(1, Math.ceil(width / COLUMN));
  const cols = inner + 2 * ov;
  const s: SnowSurface = {
    id, kind, z: kind === 'taskbar' ? -1000 : kind === 'ground' ? 1e9 : 0,
    left, top, width, ov, inner, cols,
    h: new Float32Array(cols),
    fresh: new Float32Array(cols),
    cap: new Float32Array(cols),
    base: new Float32Array(cols),
    vis: new Uint8Array(cols).fill(1),
    exposure: new Float32Array(cols).fill(1),
    drift: new Float32Array(cols),
    clip: [],
    // The Mac Dock's ground has rounded ends too (Windows taskbars pass 0).
    cornerR: kind === 'window' || kind === 'taskbar' ? cornerR : 0,
    capScale: -1,
    capWind: 0,
    anyVisible: true,
    lastSlide: 0,
    lastSlideCol: 0,
    stamp: 0,
  };
  buildBase(s);
  return s;
}

/**
 * Base contour: follows the rounded window corners (snow sits lower where the
 * frame curves away) and drapes down beside the frame in the cornice zone.
 */
export function buildBase(s: SnowSurface): void {
  const r = s.cornerR;
  for (let c = 0; c < s.cols; c++) {
    const i = c - s.ov;
    let b = 0;
    if (i < 0) {
      b = r + (-i) * COLUMN * 0.9;
    } else if (i >= s.inner) {
      b = r + (i - s.inner + 1) * COLUMN * 0.9;
    } else if (r > 0) {
      const dx = Math.min(i + 0.5, s.inner - i - 0.5) * COLUMN;
      if (dx < r) b = r - Math.sqrt(r * r - (r - dx) * (r - dx));
    }
    s.base[c] = b;
  }
}

/**
 * Largest cap slope (px per column) relaxation can hold without churn,
 * split between the ledge irregularity and the corner mound so that their
 * sum (where they overlap) still stays within the angle of repose.
 */
const STABLE_SLOPE = REPOSE * COLUMN * 0.7;
const LEDGE_SLOPE = STABLE_SLOPE * 0.35;
const MOUND_SLOPE = STABLE_SLOPE * 0.65;

/**
 * Natural ledge irregularity at local column i: two low-frequency waves
 * (≈140 px and ≈56 px). The amplitude is scaled so the profile never asks for
 * a slope steeper than the angle of repose — otherwise overflow and
 * relaxation would push the same snow back and forth forever.
 */
export function ledgeProfile(i: number, maxH: number): number {
  const x = i * COLUMN;
  const maxSlope = maxH * (0.12 * 0.045 + 0.06 * 0.113) * COLUMN;
  const k = maxSlope > 0 ? Math.min(1, LEDGE_SLOPE / maxSlope) : 1;
  return maxH * (1 + k * (0.12 * Math.sin(x * 0.045 + 2.1) + 0.06 * Math.sin(x * 0.113 + 0.7)));
}

/** Width (columns) of each corner mound zone for a given cap scale. */
export function cornerZone(s: SnowSurface, maxH: number): number {
  const ampMax = CORNER_AMP * (1 + CORNER_WIND_ASYM);
  const need = Math.ceil((maxH * ampMax * 1.5) / MOUND_SLOPE);    // smoothstep peak slope = 1.5/zone
  return Math.max(4, Math.min(need, Math.floor(s.inner / 3)));
}

/**
 * Cap profile: the ledge profile raised into mounds at both upper corners
 * (larger on the leeward side when wind blows), continuing into a cornice
 * beyond the frame that tapers at a slope cohesive snow can hold.
 * `wind` is normalised: -1 = full wind to the left, +1 = to the right.
 */
export function buildCaps(s: SnowSurface, maxH: number, wind: number): void {
  s.capScale = maxH;
  s.capWind = wind;
  const w = Math.max(-1, Math.min(1, wind));
  const isWin = s.kind === 'window';
  const zone = cornerZone(s, maxH);
  // Narrow windows: shrink the mound so its flanks stay within repose.
  const ampFit = Math.min(1, (zone * MOUND_SLOPE) / (1.5 * maxH * CORNER_AMP * (1 + CORNER_WIND_ASYM)));
  const ampL = CORNER_AMP * (1 - CORNER_WIND_ASYM * w) * ampFit;
  const ampR = CORNER_AMP * (1 + CORNER_WIND_ASYM * w) * ampFit;

  for (let i = 0; i < s.inner; i++) {
    let cap = ledgeProfile(i, maxH);
    if (isWin && s.inner > 6) {
      const dl = i, dr = s.inner - 1 - i;
      let boost = 0;
      if (dl < zone) { const t = 1 - dl / zone; boost += ampL * t * t * (3 - 2 * t); }
      if (dr < zone) { const t = 1 - dr / zone; boost += ampR * t * t * (3 - 2 * t); }
      cap += maxH * boost;
    }
    s.cap[i + s.ov] = cap;
  }
  if (hasFreeEnds(s)) taperEnds(s, maxH);
  if (s.ov > 0) {
    const capL = s.cap[s.ov], capR = s.cap[s.ov + s.inner - 1];
    const drop = STABLE_SLOPE * 1.2;
    for (let k = 1; k <= s.ov; k++) {
      s.cap[s.ov - k] = Math.max(capL * 0.3, capL - k * drop);
      s.cap[s.ov + s.inner - 1 + k] = Math.max(capR * 0.3, capR - k * drop);
    }
  }
}

/**
 * A surface whose ends stand free in the open: the Mac Dock (a taskbar with rounded ends,
 * shorter than the screen). The Windows taskbar runs edge to edge, and window ledges have
 * their own cornices, so neither tapers.
 */
export function hasFreeEnds(s: SnowSurface): boolean {
  return s.kind === 'taskbar' && s.cornerR > 0;
}

/** Height (px) of the small rounded tip a free-standing drift finishes in. */
export const END_TIP = 2.5;

/**
 * Length (columns) over which a free end rises from its tip to the full drift: as short as
 * snow can hold (the ramp's steepest part stays within the mound share of the angle of
 * repose, so relaxation never fights it), at most 30 % of the ledge from each end.
 */
export function endTaperCols(s: SnowSurface, maxH: number): number {
  const need = Math.ceil((1.5 * Math.max(0, maxH - END_TIP)) / MOUND_SLOPE);
  return Math.max(3, Math.min(need, Math.floor(s.inner * 0.3)));
}

/**
 * Free ends, the way snow ends on a real ledge: the full drift rolls over a soft shoulder,
 * thins out along a gentle slope and finishes in a small rounded tip at the very edge, not
 * a full-height wall. Shoulder and toe are a smoothstep (no kink where the taper meets the
 * level drift); the last few pixels are a quarter circle of radius END_TIP.
 */
function taperEnds(s: SnowSurface, maxH: number): void {
  const len = endTaperCols(s, maxH) * COLUMN;
  for (let i = 0; i < s.inner; i++) {
    const d = Math.min(i + 0.5, s.inner - i - 0.5) * COLUMN;   // px from the nearer end
    if (d >= len) continue;
    const c = i + s.ov;
    const full = s.cap[c];
    const tip = Math.min(END_TIP, full);
    const u = d / len;
    const ramp = u * u * (3 - 2 * u);
    const k = 1 - Math.min(1, d / tip);
    const nub = tip * Math.sqrt(1 - k * k);
    s.cap[c] = Math.min(full, nub + (full - tip) * ramp);
  }
}

/**
 * Gaussian deposit of `amount` h-units centred at world x. Mass is fully
 * absorbed (kernel weights falling outside the surface are folded onto the
 * nearest column); exceeding the cap is handled by overflow/relaxation.
 */
export function deposit(s: SnowSurface, x: number, amount: number): void {
  if (!(amount > 0)) return;
  const ci = colAt(s, x);
  for (let d = -2; d <= 2; d++) {
    let j = ci + d;
    if (j < 0) j = 0; else if (j >= s.cols) j = s.cols - 1;
    const a = amount * DEPO_W[d + 2];
    s.h[j] += a;
    s.fresh[j] += a;
  }
}

/**
 * Deposit for NEW precipitation: each column only takes what still fits under
 * its cap; the rest blows off a full ledge (it was never part of the snow
 * mass). Returns the amount actually added.
 */
export function depositPrecip(s: SnowSurface, x: number, amount: number): number {
  if (!(amount > 0)) return 0;
  const ci = colAt(s, x);
  let added = 0;
  for (let d = -2; d <= 2; d++) {
    let j = ci + d;
    if (j < 0) j = 0; else if (j >= s.cols) j = s.cols - 1;
    const a = Math.min(amount * DEPO_W[d + 2], Math.max(0, s.cap[j] - s.h[j]));
    s.h[j] += a;
    s.fresh[j] += a;
    added += a;
  }
  return added;
}

/** Remove up to `amount` from column c; returns what was removed. */
export function take(s: SnowSurface, c: number, amount: number): number {
  if (c < 0 || c >= s.cols) return 0;
  const t = Math.min(amount, s.h[c]);
  if (t <= 0) return 0;
  const f = s.h[c] > 0 ? s.fresh[c] / s.h[c] : 0;
  s.h[c] -= t;
  s.fresh[c] = Math.max(0, s.fresh[c] - t * f);
  return t;
}

function move(s: SnowSurface, from: number, to: number, t: number): void {
  const hf = s.h[from];
  if (t <= 0 || hf <= 0) return;
  if (t > hf) t = hf;
  const ft = s.fresh[from] * (t / hf);
  s.h[from] -= t; s.fresh[from] -= ft;
  s.h[to] += t;   s.fresh[to] += ft;
  if (t > s.lastSlide) { s.lastSlide = t; s.lastSlideCol = to; }
}

/**
 * Angle-of-repose relaxation of the snow surface (snow sliding off a steep
 * pile, into the cornice and from there over the corner via overflow),
 * followed by a gentle peak rounding. Both are mass conserving.
 */
export function relax(s: SnowSurface, passes = 6): void {
  const n = s.cols;
  s.lastSlide = 0;
  if (n < 2) return;
  const limit = REPOSE * COLUMN;
  const h = s.h;
  for (let pass = 0; pass < passes; pass++) {
    if (pass % 2 === 0) {
      for (let j = 0; j < n - 1; j++) {
        const diff = h[j] - h[j + 1];
        if (diff > limit) move(s, j, j + 1, (diff - limit) * 0.5);
      }
    } else {
      for (let j = n - 1; j > 0; j--) {
        const diff = h[j] - h[j - 1];
        if (diff > limit) move(s, j, j - 1, (diff - limit) * 0.5);
      }
    }
  }
  for (let j = 1; j < n - 1; j++) {
    const e = h[j];
    const avg = (h[j - 1] + h[j + 1]) * 0.5;
    if (e > avg && h[j] > 0) {
      const r = Math.min(h[j], (e - avg) * ROUNDING);
      const fr = h[j] > 0 ? s.fresh[j] * (r / h[j]) : 0;
      h[j] -= r; s.fresh[j] -= fr;
      h[j - 1] += r * 0.5; s.fresh[j - 1] += fr * 0.5;
      h[j + 1] += r * 0.5; s.fresh[j + 1] += fr * 0.5;
    }
  }
}

/** Fresh snow compacts over time (affects rendering only; mass unchanged). */
export function compact(s: SnowSurface, dt: number): void {
  const k = Math.exp(-dt / COMPACTION_TAU);
  for (let c = 0; c < s.cols; c++) s.fresh[c] *= k;
}

/** Melting (original dual-rate model). Returns melted mass. */
export function thaw(s: SnowSurface, dt: number): number {
  let melted = 0;
  for (let c = 0; c < s.cols; c++) {
    if (s.h[c] <= 0) continue;
    let m = MELT_BASE * dt * 60;
    if (s.h[c] > s.cap[c]) m += MELT_EXCESS * dt * 60;
    m = Math.min(m, s.h[c]);
    s.h[c] -= m;
    melted += m;
    if (s.fresh[c] > s.h[c]) s.fresh[c] = s.h[c];
  }
  return melted;
}

/**
 * Wind transport (saltation): loose fresh snow creeps downwind, building
 * leeward corner drifts and cornices. Snow only settles where the drift
 * still has room (a column already at its stable cap lets it bounce on), so
 * wind shapes the profile instead of pumping a constant overflow off the
 * leeward corner. `wind` in [-1, 1]. Mass conserving.
 */
export function windDrift(s: SnowSurface, wind: number, dt: number): void {
  const a = Math.abs(wind);
  if (a < 0.05 || s.cols < 2) return;
  const rate = Math.min(0.5, SALTATION_RATE * a * dt);
  if (wind > 0) {
    for (let c = s.cols - 2; c >= 0; c--) {
      const room = s.cap[c + 1] - s.h[c + 1];
      if (room > 0) move(s, c, c + 1, Math.min(s.fresh[c] * rate, room));
    }
  } else {
    for (let c = 1; c < s.cols; c++) {
      const room = s.cap[c - 1] - s.h[c - 1];
      if (room > 0) move(s, c, c - 1, Math.min(s.fresh[c] * rate, room));
    }
  }
}

export interface Spill { x: number; y: number; mass: number }

/**
 * Re-shape a surface for new window geometry.
 * - Same width (a move): snow stays attached in local coordinates.
 * - Width changed (a resize): columns are re-mapped by WORLD position so snow
 *   stays where it physically sits; snow left without support is returned as
 *   spills (mass conserving) for the caller to release as falling snow.
 */
export function reshape(
  s: SnowSurface, left: number, top: number, width: number, cornerR: number,
  spills: Spill[],
): void {
  const inner = Math.max(1, Math.ceil(width / COLUMN));
  if (inner === s.inner) {
    s.left = left; s.top = top; s.width = width;
    if (cornerR !== s.cornerR && (s.kind === 'window' || s.kind === 'taskbar')) { s.cornerR = cornerR; buildBase(s); }
    return;
  }
  const oldLeft = s.left, oldTop = s.top, oldOv = s.ov, oldCols = s.cols;
  const oh = s.h, of = s.fresh;
  const cols = inner + 2 * s.ov;
  const h = new Float32Array(cols), fr = new Float32Array(cols);
  const used = new Uint8Array(oldCols);
  for (let c = 0; c < cols; c++) {
    const wx = left + (c - s.ov + 0.5) * COLUMN;
    const oc = Math.floor((wx - oldLeft) / COLUMN) + oldOv;
    if (oc >= 0 && oc < oldCols && !used[oc]) {
      h[c] = oh[oc]; fr[c] = of[oc]; used[oc] = 1;
    }
  }
  for (let oc = 0; oc < oldCols; oc++) {
    if (!used[oc] && oh[oc] > 0) {
      spills.push({ x: oldLeft + (oc - oldOv + 0.5) * COLUMN, y: oldTop - oh[oc], mass: oh[oc] });
    }
  }
  s.left = left; s.top = top; s.width = width; s.inner = inner; s.cols = cols;
  s.cornerR = s.kind === 'window' || s.kind === 'taskbar' ? cornerR : 0;
  s.h = h; s.fresh = fr;
  s.cap = new Float32Array(cols);
  s.base = new Float32Array(cols);
  s.vis = new Uint8Array(cols).fill(1);
  s.exposure = new Float32Array(cols).fill(1);
  s.drift = new Float32Array(cols);
  s.capScale = -1;
  buildBase(s);
}
