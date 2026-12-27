/**
 * Water on a window's top frame (ledge) — window-local, 1-D along x.
 *
 * The frame is not perfectly level: a gentle dome (water drifts toward both
 * corners), a random per-window tilt and a fine roughness whose pockets hold
 * small droplets. A droplet feels the slope averaged over its own footprint, so
 * small droplets sit in pockets while merged masses feel the large-scale shape
 * (and the wind) and travel sideways to a corner, where water gathers and drops
 * off. Positions are relative to the window, so water rides along when the
 * window moves.
 */
import {
  CELL, MAX_LEDGE_BEADS, BEAD_R0, BEAD_R1, DOME_SLOPE, TILT_RANGE, ROUGHNESS, ROUGH_WAVELENGTH,
} from './constants.ts';
import type { VisibleRect } from '../data/occlusion.ts';
import { cornerSlope, edgeFullyOpen } from './edges.ts';

export const beadRadius = (vol: number): number => BEAD_R0 * Math.cbrt(Math.max(vol, 0)) + BEAD_R1;

/** Footprint half-width along the frame: larger masses spread into a flat lens. */
export const beadSpread = (vol: number): number => beadRadius(vol) * Math.sqrt(1 + Math.max(vol, 0) / 25);
/** Height of the water lens above the frame line. */
export const beadHeight = (vol: number): number => Math.min(beadRadius(vol) * 0.8, 3.4);

/** Droplets on one ledge (SoA). x is window-local (px from the left edge). */
export class LedgeBeads {
  n = 0;
  readonly x = new Float32Array(MAX_LEDGE_BEADS);
  readonly vx = new Float32Array(MAX_LEDGE_BEADS);
  readonly vol = new Float32Array(MAX_LEDGE_BEADS);
  readonly age = new Float32Array(MAX_LEDGE_BEADS);
  readonly moving = new Uint8Array(MAX_LEDGE_BEADS);
  get full(): boolean { return this.n >= MAX_LEDGE_BEADS; }
  add(x: number, vol: number): number {
    if (this.n >= MAX_LEDGE_BEADS) return -1;
    const i = this.n++;
    this.x[i] = x; this.vx[i] = 0; this.vol[i] = vol; this.age[i] = 0; this.moving[i] = 0;
    return i;
  }
  remove(i: number): void {
    const j = --this.n;
    if (i === j) return;
    this.x[i] = this.x[j]; this.vx[i] = this.vx[j]; this.vol[i] = this.vol[j];
    this.age[i] = this.age[j]; this.moving[i] = this.moving[j];
  }
  total(): number { let v = 0; for (let i = 0; i < this.n; i++) v += this.vol[i]; return v; }
}

export interface LedgeSurface {
  id: number;
  /** Screen position of the window's top-left (CSS px) and its width. */
  left: number; top: number; width: number;
  z: number;
  /** Radius of the window's rounded top corners (0 = square, e.g. maximized). */
  radius: number;
  /** Visible parts of the edge band (screen CSS px), as the occlusion engine gave them. */
  edge: readonly VisibleRect[];
  /** No window in front touches the band: nothing needs clipping when it is drawn. */
  open: boolean;
  cols: number;
  /** 1 where the top frame is visible (not covered by a window in front). */
  vis: Uint8Array;
  anyVisible: boolean;
  /** Number of visible columns. */
  visCount: number;
  /** Downhill direction field (+ = water runs to the right), per column, and its prefix sum. */
  slope: Float32Array;
  slopeSum: Float64Array;
  tilt: number;
  /** Wet trace where water travelled (0–1, visual). */
  wet: Float32Array;
  beads: LedgeBeads;
  /** Water gathered at the left / right corner, waiting to drop. */
  cornerL: number; cornerR: number;
  /** Next corner release threshold (randomised per drop). */
  nextL: number; nextR: number;
  /** Rain accumulator (fractional drops). */
  acc: number;
}

/** Deterministic hash noise in [-1, 1] (same frame shape after a resize). */
function hash(id: number, k: number): number {
  let h = (Math.imul(id | 0, 0x9e3779b1) ^ Math.imul(k | 0, 0x85ebca6b)) >>> 0;
  h = Math.imul(h ^ (h >>> 16), 0x7feb352d) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x846ca68b) >>> 0;
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295 * 2 - 1;
}

/** Smooth value noise along the frame (wavelength ROUGH_WAVELENGTH). */
function roughHeight(id: number, x: number): number {
  const u = x / ROUGH_WAVELENGTH, k = Math.floor(u), f = u - k, s = f * f * (3 - 2 * f);
  return hash(id, k) * (1 - s) + hash(id, k + 1) * s;
}

function buildSlope(s: LedgeSurface): void {
  const cols = s.cols;
  // s.slope holds only the fine roughness (its prefix sum in slopeSum); the
  // large-scale shape (dome + tilt) is evaluated analytically in slopeOver().
  s.slope = new Float32Array(cols);
  s.slopeSum = new Float64Array(cols + 1);
  // Peak roughness slope ≈ ROUGHNESS (smoothstep noise: max dh/dx = 3/λ).
  const amp = ROUGHNESS * ROUGH_WAVELENGTH / 3;
  for (let c = 0; c < cols; c++) {
    const x = c * CELL + CELL / 2;
    s.slope[c] = -(roughHeight(s.id, x + 1) - roughHeight(s.id, x - 1)) / 2 * amp;
    s.slopeSum[c + 1] = s.slopeSum[c] + s.slope[c];
  }
}

export function createLedge(id: number, left: number, top: number, width: number, z: number, radius = 0): LedgeSurface {
  const cols = Math.max(1, Math.ceil(width / CELL));
  const s: LedgeSurface = {
    id, left, top, width, z, radius, edge: [], open: true, cols,
    vis: new Uint8Array(cols), anyVisible: false, visCount: 0,
    slope: new Float32Array(0), slopeSum: new Float64Array(0),
    tilt: hash(id, -7) * TILT_RANGE,
    wet: new Float32Array(cols),
    beads: new LedgeBeads(),
    cornerL: 0, cornerR: 0, nextL: 0, nextR: 0, acc: 0,
  };
  buildSlope(s);
  return s;
}

/**
 * Downhill direction felt by a droplet whose footprint is [x − half, x + half]
 * (window-local px; + = water runs to the right): the frame's large-scale shape
 * (dome toward both corners + tilt) plus the fine roughness averaged over the
 * footprint. Roughness pockets hold small droplets; a wide mass bridges them
 * (its contact line spans several pockets), so their effect fades with size.
 */
export function slopeOver(s: LedgeSurface, x: number, half: number): number {
  const W = Math.max(1, s.width);
  const shape = DOME_SLOPE * (2 * Math.min(1, Math.max(0, x / W)) - 1) + s.tilt;
  const c0 = Math.max(0, Math.min(s.cols - 1, Math.floor((x - half) / CELL)));
  const c1 = Math.max(0, Math.min(s.cols - 1, Math.floor((x + half) / CELL)));
  const rough = (s.slopeSum[c1 + 1] - s.slopeSum[c0]) / (c1 - c0 + 1);
  // Rounded corners: the frame curves down at its ends, so water there runs off.
  return shape + rough / (1 + (half / 7) * (half / 7)) + cornerSlope(s.width, s.radius, x);
}

/**
 * Visible top-frame columns from the window's edge band (occlusion engine
 * edgeRects: the band around the top edge minus every window in front, screen
 * CSS px). A column is visible where the band contains the line just above the
 * edge — exactly where water resting on the frame can be seen.
 */
export function updateLedgeVisibility(s: LedgeSurface, edge: readonly VisibleRect[]): void {
  s.vis.fill(0);
  let any = false, n = 0;
  const y = s.top - 0.5;
  for (const r of edge) {
    if (y < r.y || y >= r.y + r.h) continue;
    const c0 = Math.max(0, Math.floor((r.x - s.left) / CELL));
    const c1 = Math.min(s.cols - 1, Math.ceil((r.x + r.w - s.left) / CELL) - 1);
    for (let c = c0; c <= c1; c++) { if (!s.vis[c]) n++; s.vis[c] = 1; any = true; }
  }
  s.anyVisible = any;
  s.visCount = n;
  s.edge = edge;
  s.open = edgeFullyOpen(edge);
}

/** Window resized: keep water where it was; anything beyond the new right edge gathers at the right corner. */
export function resizeLedge(s: LedgeSurface, width: number): void {
  const cols = Math.max(1, Math.ceil(width / CELL));
  s.width = width;
  if (cols !== s.cols) {
    const wet = new Float32Array(cols);
    wet.set(s.wet.subarray(0, Math.min(cols, s.cols)));
    s.wet = wet;
    s.vis = new Uint8Array(cols);
    s.cols = cols;
  }
  buildSlope(s);
  const b = s.beads;
  for (let i = b.n - 1; i >= 0; i--) {
    if (b.x[i] > width - 0.5) { s.cornerR += b.vol[i]; b.remove(i); }
  }
}

export function ledgeVolume(s: LedgeSurface): number { return s.beads.total() + s.cornerL + s.cornerR; }
