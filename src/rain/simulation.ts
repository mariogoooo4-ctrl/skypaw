/**
 * ATMOS Rain Physics 2.0 — water on windows and the taskbar (overlay layer).
 *
 * Atmospheric rainfall is drawn by the desktop layer, BEHIND icons and windows
 * (atmosphere.ts). This simulation owns only the water that lands on things:
 *   • Top frames (ledges): every visible window top edge catches its share of
 *     the rain flux. Droplets sit on the frame, merge into larger masses and the
 *     masses travel SIDEWAYS along the frame (frame shape + wind), gather at a
 *     corner and drop off as drips. Nothing runs down the client area.
 *   • Drips fall beside the window and land on the next visible top frame below,
 *     on the taskbar, or leave the screen.
 *   • Taskbar: rain impacts with the approved splash and a thin water strip.
 *   • Large-window suspension: regions where no new rain arrives; water already
 *     there is kept (no evaporation) and moving water settles.
 *   • Volume ledger: added = held + evaporated + lost + removed.
 * Pure TypeScript, no DOM, fixed-step, deterministic with a seeded RNG.
 */
import {
  CELL, DROP_VOLUME, LEDGE_CATCH, TASKBAR_HIT, PIN_ACCEL, KINETIC_SHARE, SLOPE_ACCEL, WIND_ACCEL,
  LEDGE_DAMP, LEDGE_VMAX, LEDGE_VMIN, LEDGE_VCAP, DRIP_VOLUME, MAX_MASS, BEAD_EVAP, WET_DECAY,
  MAX_DRIPS, GRAVITY, TASKBAR_CAP, TASKBAR_EVAP, MAX_FX, CURSOR_R, CURSOR_MIN_SPEED, CURSOR_STALE_S,
} from './constants.ts';
import {
  createLedge, resizeLedge, updateLedgeVisibility, ledgeVolume, slopeOver, beadRadius, beadSpread,
  type LedgeSurface,
} from './ledge.ts';
import { rainFlux, windAt, type Region } from './atmosphere.ts';
import type { VisibleRect } from '../data/occlusion.ts';
import type { Rng } from '../snow/timestep.ts';
import { PARK_TTL_S, MAX_PARKED } from '../snow/simulation.ts';
import { dropAt, effectiveRadius, type Blocker } from './edges.ts';

export interface RainParams {
  intensity: number; speed: number; windStrength: number; windDirection: number;
  dropletSize: number; trailDensity: number; mergeFrequency: number; splashIntensity: number;
  surfaceDroplets: boolean; windowTrails: boolean; cursorInteraction: boolean; evaporation: boolean;
}

export const DEFAULT_RAIN: RainParams = {
  intensity: 55, speed: 58, windStrength: 35, windDirection: 20,
  dropletSize: 50, trailDensity: 50, mergeFrequency: 50, splashIntensity: 55,
  surfaceDroplets: true, windowTrails: true, cursorInteraction: true, evaporation: true,
};

/** A tracked window, CSS px. */
export interface RainWindowInput {
  id: number;
  left: number; top: number; right: number; bottom: number;
  z: number;
  /** Visible parts of the top-edge band (occlusion engine edgeRects), screen CSS px. */
  edge: VisibleRect[];
  fullyOccluded: boolean;
  /** Radius of the rounded corners (SnowSim.cornerRadiusFor; 0 = square). */
  cornerR?: number;
}

export interface RainStats { added: number; evaporated: number; lost: number; removed: number; steps: number }

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
/** Droplets touch when their footprints overlap by this share (× merge setting). */
const TOUCH = 0.9;
const CURSOR_HIST = 8;
/** Largest single drip; bigger releases are split. */
const MAX_DRIP_VOL = 6;

/** Falling runoff drips (carry volume). */
export class DripPool {
  n = 0;
  readonly x = new Float32Array(MAX_DRIPS); readonly y = new Float32Array(MAX_DRIPS);
  readonly vx = new Float32Array(MAX_DRIPS); readonly vy = new Float32Array(MAX_DRIPS);
  readonly vol = new Float32Array(MAX_DRIPS);
  /** Z-order of the window it fell from (windows in front hide it). */
  readonly z = new Float32Array(MAX_DRIPS);
  readonly src = new Float64Array(MAX_DRIPS);
  get full(): boolean { return this.n >= MAX_DRIPS; }
  add(x: number, y: number, vx: number, vy: number, vol: number, z: number, src: number): boolean {
    if (this.n >= MAX_DRIPS) return false;
    const i = this.n++;
    this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.vol[i] = vol; this.z[i] = z; this.src[i] = src;
    return true;
  }
  remove(i: number): void {
    const j = --this.n;
    if (i === j) return;
    this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j];
    this.vol[i] = this.vol[j]; this.z[i] = this.z[j]; this.src[i] = this.src[j];
  }
  total(): number { let v = 0; for (let i = 0; i < this.n; i++) v += this.vol[i]; return v; }
}

/**
 * Visual-only splashes and ripples (no volume). kind 0 = ripple ring, 1 = splash droplet.
 * A splash droplet that falls back onto the surface it rose from (its `floor`) is gone:
 * it never drops through a window's top into the client area. `z` is the depth of that
 * surface (windows in front hide it; -1 = the taskbar / Dock, in front of everything).
 */
export class FxPool {
  n = 0;
  readonly x = new Float32Array(MAX_FX); readonly y = new Float32Array(MAX_FX);
  readonly vx = new Float32Array(MAX_FX); readonly vy = new Float32Array(MAX_FX);
  readonly r = new Float32Array(MAX_FX); readonly a = new Float32Array(MAX_FX);
  readonly kind = new Uint8Array(MAX_FX);
  readonly floor = new Float32Array(MAX_FX); readonly z = new Float32Array(MAX_FX);
  add(kind: number, x: number, y: number, vx: number, vy: number, r: number, a: number, floor = Infinity, z = -1): void {
    if (this.n >= MAX_FX) return;
    const i = this.n++;
    this.kind[i] = kind; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.r[i] = r; this.a[i] = a;
    this.floor[i] = floor; this.z[i] = z;
  }
  remove(i: number): void {
    const j = --this.n;
    if (i === j) return;
    this.kind[i] = this.kind[j]; this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j];
    this.vy[i] = this.vy[j]; this.r[i] = this.r[j]; this.a[i] = this.a[j];
    this.floor[i] = this.floor[j]; this.z[i] = this.z[j];
  }
}

export interface TaskbarWater {
  left: number; top: number; width: number; cols: number; level: Float32Array;
  /** Rounded ends (the Mac Dock; 0 = the Windows taskbar, which runs edge to edge). */
  cornerR: number;
  /** Water run off the rounded ends, waiting to drip (and the next drip's size). */
  endL: number; endR: number; nextL: number; nextR: number;
}

/** Share of a rounded end (from the tip) where water cannot stay on the Dock and runs off. */
const END_RUNOFF = 0.6;

export class RainSim {
  readonly rng: Rng;
  params: RainParams = { ...DEFAULT_RAIN };
  viewW = 0; viewH = 0;
  time: number;
  windPx = 0;
  readonly ledges = new Map<number, LedgeSurface>();
  ledgeList: LedgeSurface[] = [];
  readonly drips = new DripPool();
  readonly fx = new FxPool();
  taskbar: TaskbarWater | null = null;
  /** Screen rects of all tracked windows with z and corner radius (front windows hide drips and splashes). */
  blockers: Blocker[] = [];
  /** Windows on another virtual desktop / Space: their frame water waits for them (id → ledge, time parked). */
  readonly parked = new Map<number, { s: LedgeSurface; since: number }>();
  readonly stats: RainStats = { added: 0, evaporated: 0, lost: 0, removed: 0, steps: 0 };
  /** Instrumentation hook for tests. */
  onDeposit: ((target: 'ledge' | 'taskbar', id: number, vol: number) => void) | null = null;
  /** Rain falling on/off (water already present keeps moving). */
  raining = true;
  /** Something visible changed since the renderer last cleared it. */
  dirty = true;

  private readonly frozen = new Set<LedgeSurface>();
  private regions: Region[] = [];
  private taskAcc = 0;
  private hist = new Float64Array(CURSOR_HIST * 3);
  private histN = 0; private histHead = 0; private cursorSimT = -Infinity;
  cursorX = -9999; cursorY = -9999;
  private lastRippleT = -1;

  constructor(rng: Rng, startTime = 0) { this.rng = rng; this.time = startTime; }

  // ── Configuration ────────────────────────────────────────────────────────
  setParams(p: RainParams): void { this.params = p; this.dirty = true; }
  setViewport(w: number, h: number): void { this.viewW = w; this.viewH = h; }

  /** Regions (CSS px) where rainfall is suspended by a large foreground window. */
  setSuspended(regions: readonly Region[]): void { this.regions = regions.slice(); this.dirty = true; }
  get suspendedRegions(): readonly Region[] { return this.regions; }
  suspendedAt(x: number, y: number): boolean {
    for (const r of this.regions) if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true;
    return false;
  }
  isSuspended(s: LedgeSurface): boolean { return this.regions.length > 0 && this.suspendedAt(s.left + s.width / 2, Math.max(0, s.top + 1)); }

  /**
   * Taskbar rect in CSS px (null: none). Water is kept when the bar moves. `cornerR`: the
   * bar's rounded ends (the Mac Dock, dockCornerRadius; 0 for the Windows taskbar).
   */
  setTaskbar(r: { left: number; top: number; right: number; bottom: number } | null, cornerR = 0): void {
    if (!r) {
      if (this.taskbar) { const t = this.taskbar; let v = t.endL + t.endR; for (const x of t.level) v += x; this.stats.removed += v; }
      this.taskbar = null; return;
    }
    const width = r.right - r.left, cols = Math.max(1, Math.ceil(width / CELL));
    const t = this.taskbar;
    if (t && t.cols === cols) {
      if (t.left !== r.left || t.top !== r.top || t.cornerR !== cornerR) this.dirty = true;
      t.left = r.left; t.top = r.top; t.width = width; t.cornerR = cornerR; return;
    }
    const level = new Float32Array(cols);
    if (t) for (let c = 0; c < t.cols; c++) level[Math.min(c, cols - 1)] += t.level[c];
    this.taskbar = {
      left: r.left, top: r.top, width, cols, level, cornerR,
      endL: t?.endL ?? 0, endR: t?.endR ?? 0, nextL: t?.nextL ?? DRIP_VOLUME, nextR: t?.nextR ?? DRIP_VOLUME,
    };
    this.dirty = true;
  }

  /**
   * `parkedIds`: windows hidden by a virtual-desktop / Space switch (not closed). Their
   * frame water is kept out of sight and comes back with them, instead of falling off as
   * drips onto a desktop where the window is not; they neither catch nor block rain.
   */
  syncWindows(wins: readonly RainWindowInput[], parkedIds: readonly number[] = []): void {
    const seen = new Set<number>();
    this.blockers = wins.map(w => ({ x: w.left, y: w.top, w: w.right - w.left, h: w.bottom - w.top, z: w.z, r: w.cornerR ?? 0 }));
    for (const w of wins) {
      const width = w.right - w.left, height = w.bottom - w.top;
      if (width < 40 || height < 40) continue;
      seen.add(w.id);
      let s = this.ledges.get(w.id);
      const back = this.parked.get(w.id);
      if (back) { s = back.s; this.parked.delete(w.id); this.ledges.set(w.id, s); this.ledgeList.push(s); }
      if (!s) {
        s = createLedge(w.id, w.left, w.top, width, w.z, w.cornerR ?? 0);
        s.nextL = this.nextDrip(); s.nextR = this.nextDrip();
        this.ledges.set(w.id, s);
        this.ledgeList.push(s);
      } else {
        s.left = w.left; s.top = w.top; s.z = w.z; s.radius = w.cornerR ?? 0;
        if (Math.abs(width - s.width) > 0.5) resizeLedge(s, width);
      }
      updateLedgeVisibility(s, w.edge);
      if (w.fullyOccluded || !s.anyVisible) this.frozen.add(s); else this.frozen.delete(s);
    }
    const parkSet = parkedIds.length ? new Set(parkedIds) : null;
    for (const s of [...this.ledgeList]) {
      if (seen.has(s.id)) continue;
      if (parkSet?.has(s.id)) this.parkLedge(s); else this.removeLedge(s);
    }
    // Parked water whose window closed meanwhile, or that waited too long, is gone (not dripped:
    // the window is not on this desktop).
    for (const [id, p] of this.parked) {
      if (!parkSet?.has(id) || this.time - p.since > PARK_TTL_S) this.dropParked(id);
    }
    while (this.parked.size > MAX_PARKED) {
      let oldest = -1, t = Infinity;
      for (const [id, p] of this.parked) if (p.since < t) { t = p.since; oldest = id; }
      this.dropParked(oldest);
    }
    this.dirty = true;
  }

  private parkLedge(s: LedgeSurface): void {
    this.ledges.delete(s.id);
    this.ledgeList.splice(this.ledgeList.indexOf(s), 1);
    this.frozen.delete(s);
    for (let i = 0; i < s.beads.n; i++) { s.beads.vx[i] = 0; s.beads.moving[i] = 0; }
    this.parked.set(s.id, { s, since: this.time });
  }

  private dropParked(id: number): void {
    const p = this.parked.get(id);
    if (!p) return;
    this.stats.removed += ledgeVolume(p.s);
    this.parked.delete(id);
  }

  private nextDrip(): number { return DRIP_VOLUME * (0.8 + this.rng() * 0.6); }

  /**
   * Where water gathered at a corner leaves the frame: beside the window, at the bottom of
   * its rounded corner (the corner point itself for square corners).
   */
  cornerReleaseY(s: LedgeSurface): number { return s.top + effectiveRadius(s.width, s.radius) + 2; }

  /** Window closed / minimized: the water on its frame falls off. */
  private removeLedge(s: LedgeSurface): void {
    const b = s.beads;
    for (let i = 0; i < b.n; i++) this.release(s.left + b.x[i], s.top + 1 + dropAt(s.width, s.radius, b.x[i]), b.vol[i], s.z, s.id, 0);
    if (s.cornerL > 0) this.release(s.left - 1.5, this.cornerReleaseY(s), s.cornerL, s.z, s.id, -1);
    if (s.cornerR > 0) this.release(s.left + s.width + 1.5, this.cornerReleaseY(s), s.cornerR, s.z, s.id, 1);
    this.ledges.delete(s.id);
    this.ledgeList.splice(this.ledgeList.indexOf(s), 1);
    this.frozen.delete(s);
  }

  /** Water leaving a frame as falling drips (counted as removed if the pool is full). */
  private release(x: number, y: number, vol: number, z: number, src: number, side: number): void {
    if (vol <= 0) return;
    let rest = vol;
    while (rest > 1e-6) {
      const v = Math.min(rest, MAX_DRIP_VOL);
      const vx = side === 0 ? (this.rng() - 0.5) * 20 : side * (8 + this.rng() * 18);
      if (!this.drips.add(x + (side === 0 ? (this.rng() - 0.5) * 4 : 0), y, vx, 10 + this.rng() * 25, v, z, src)) { this.stats.removed += rest; return; }
      rest -= v;
    }
  }

  clear(): void {
    this.stats.removed += this.totalVolume();
    for (const s of this.ledgeList) { s.beads.n = 0; s.cornerL = s.cornerR = 0; s.wet.fill(0); s.acc = 0; }
    this.parked.clear();
    if (this.taskbar) { this.taskbar.level.fill(0); this.taskbar.endL = this.taskbar.endR = 0; }
    this.drips.n = 0; this.fx.n = 0;
    this.dirty = true;
  }

  totalVolume(): number {
    let v = this.drips.total();
    for (const s of this.ledgeList) v += ledgeVolume(s);
    for (const p of this.parked.values()) v += ledgeVolume(p.s);
    if (this.taskbar) { v += this.taskbar.endL + this.taskbar.endR; for (const x of this.taskbar.level) v += x; }
    return v;
  }

  isFrozen(s: LedgeSurface): boolean { return this.frozen.has(s); }

  // ── Cursor (CSS px, seconds; stale samples mean "at rest") ───────────────
  setCursor(x: number, y: number, tSec: number): void {
    this.cursorX = x; this.cursorY = y; this.cursorSimT = this.time;
    const i = this.histHead;
    this.hist[i * 3] = x; this.hist[i * 3 + 1] = y; this.hist[i * 3 + 2] = tSec;
    this.histHead = (i + 1) % CURSOR_HIST;
    if (this.histN < CURSOR_HIST) this.histN++;
  }
  cursorVelocity(): [number, number] {
    if (this.histN < 2 || this.time - this.cursorSimT > CURSOR_STALE_S) return [0, 0];
    const a = (this.histHead - 1 + CURSOR_HIST) % CURSOR_HIST, b = (this.histHead - this.histN + CURSOR_HIST) % CURSOR_HIST;
    const dt = this.hist[a * 3 + 2] - this.hist[b * 3 + 2];
    if (dt < 0.001) return [0, 0];
    return [(this.hist[a * 3] - this.hist[b * 3]) / dt, (this.hist[a * 3 + 1] - this.hist[b * 3 + 1]) / dt];
  }

  // ── Deposition (public for tests) ────────────────────────────────────────
  /** Rain on a top frame at screen x. Returns false if the frame is not visible there. */
  depositLedge(s: LedgeSurface, x: number, vol: number): boolean {
    const c = Math.floor((x - s.left) / CELL);
    if (c < 0 || c >= s.cols || !s.vis[c]) return false;
    this.stats.added += vol;
    this.onDeposit?.('ledge', s.id, vol);
    this.addLedgeWater(s, x - s.left, vol);
    return true;
  }

  /** Add water to a frame at local x: joins a touching droplet or forms a new one. */
  addLedgeWater(s: LedgeSurface, lx: number, vol: number): void {
    const b = s.beads;
    lx = clamp(lx, 0.5, s.width - 0.5);
    const mm = 0.85 + (this.params.mergeFrequency / 100) * 0.5;
    const half = beadSpread(vol);
    let best = -1, bestD = Infinity;
    for (let i = 0; i < b.n; i++) {
      const d = Math.abs(b.x[i] - lx), reach = (beadSpread(b.vol[i]) + half) * TOUCH * mm;
      if (d < reach && d < bestD) { bestD = d; best = i; }
    }
    if (best < 0 && b.add(lx, vol) >= 0) { this.dirty = true; return; }
    if (best < 0) {
      // Frame crowded: the drop joins the nearest droplet.
      for (let i = 0; i < b.n; i++) { const d = Math.abs(b.x[i] - lx); if (d < bestD) { bestD = d; best = i; } }
      if (best < 0) { if (lx < s.width / 2) s.cornerL += vol; else s.cornerR += vol; return; }
    }
    const v = b.vol[best] + vol;
    b.x[best] = (b.x[best] * b.vol[best] + lx * vol) / v;
    b.vx[best] = (b.vx[best] * b.vol[best]) / v;
    b.vol[best] = v;
    this.dirty = true;
  }

  depositTaskbar(x: number, vol: number): boolean {
    const t = this.taskbar;
    if (!t || x < t.left || x >= t.left + t.width) return false;
    t.level[clamp(Math.floor((x - t.left) / CELL), 0, t.cols - 1)] += vol;
    this.dirty = true;
    return true;
  }

  // ── Fixed step ───────────────────────────────────────────────────────────
  step(dt: number): void {
    this.time += dt;
    this.stats.steps++;
    this.windPx = windAt(this.time, this.params);
    this.stepRain(dt);
    for (const s of this.ledgeList) {
      if (this.frozen.has(s)) continue;            // fully hidden: nothing visible changes
      this.stepLedge(s, dt);
    }
    this.stepDrips(dt);
    this.stepTaskbar(dt);
    this.stepCursor();
    this.stepFx(dt);
  }

  /** Rain arriving on visible top frames and on the taskbar (same flux the desktop layer draws). */
  private stepRain(dt: number): void {
    const p = this.params;
    if (!this.raining || !p.surfaceDroplets) return;
    const flux = rainFlux(p, this.viewW, this.viewH);
    if (flux <= 0) return;
    const dropVol = DROP_VOLUME * (0.5 + p.dropletSize / 100);
    const sp = p.splashIntensity / 100;
    const r = this.rng;
    for (const s of this.ledgeList) {
      if (this.frozen.has(s) || s.visCount === 0 || s.top < 0 || this.isSuspended(s)) continue;
      s.acc += flux * LEDGE_CATCH * s.visCount * CELL * dt;
      let guard = 8;
      while (s.acc >= 1 && guard-- > 0) {
        s.acc -= 1;
        let c = -1;
        for (let k = 0; k < 6 && c < 0; k++) { const t = Math.floor(r() * s.cols); if (s.vis[t]) c = t; }
        if (c < 0) continue;
        const x = s.left + c * CELL + r() * CELL;
        if (this.depositLedge(s, x, dropVol) && r() < 0.5 * sp) this.ledgeSplash(s, x, sp);
      }
      if (s.acc > 4) s.acc = 4;
    }
    // Taskbar impacts: identical splash to the approved Rain 2.0 behaviour.
    const t = this.taskbar;
    if (!t) return;
    this.taskAcc += flux * TASKBAR_HIT * t.width * dt;
    let guard = 64;
    while (this.taskAcc >= 1 && guard-- > 0) {
      this.taskAcc -= 1;
      const x = t.left + r() * t.width;
      if (this.regions.length && this.suspendedAt(x, t.top)) continue;
      if (this.depositTaskbar(x, dropVol)) {
        this.stats.added += dropVol; this.onDeposit?.('taskbar', -1, dropVol);
        // The approved taskbar splash; on the Dock's rounded ends it starts on the curve.
        const y = t.top + dropAt(t.width, t.cornerR, x - t.left);
        if (r() < 0.6 * sp) this.fx.add(1, x, y - 1, (r() - 0.5) * 60, -40 - r() * 50, 0.9, 0.4 * sp + 0.1, t.top + 0.5, -1);
      }
    }
    if (this.taskAcc > 8) this.taskAcc = 8;
  }

  /**
   * A raindrop striking a top frame: a small crown of one to three droplets of varied size,
   * speed and direction (drifting with the wind), from the frame's actual top (on the curve
   * near a rounded corner). The droplets fall back onto the frame and are gone there, so
   * nothing is drawn over the window below its top edge; windows in front hide them.
   */
  private ledgeSplash(s: LedgeSurface, x: number, sp: number): void {
    // Two draws from the simulation's RNG (as the single splash droplet always took), the
    // rest of the crown's variety from a small stream seeded by them: the water physics
    // stays on exactly the same random sequence.
    this.fxState = (Math.floor(this.rng() * 4294967296) ^ Math.imul(Math.floor(this.rng() * 65536) + 1, 0x9e3779b1)) >>> 0;
    const r = this.fxRand;
    const y = s.top + dropAt(s.width, s.radius, x - s.left);
    const big = r() < 0.22;
    const n = 1 + (r() < 0.45 ? 1 : 0) + (big && r() < 0.6 * sp + 0.2 ? 1 : 0);
    const drift = this.windPx * 0.12;
    for (let k = 0; k < n; k++) {
      const side = k === 0 ? r() - 0.5 : (k === 1 ? -1 : 1) * (0.3 + r() * 0.7);
      this.fx.add(1, x + (r() - 0.5) * 1.5, y - 0.6 - r() * 0.8,
        side * (big ? 80 : 55) + drift, -(18 + r() * (big ? 70 : 45)) * (0.6 + 0.4 * sp),
        (big ? 0.75 : 0.45) + r() * 0.55, (0.12 + 0.28 * sp) * (0.65 + 0.35 * r()), s.top + 0.5, s.z);
    }
  }

  private fxState = 1;
  /** Visual-only random stream (mulberry32) for splash variety. */
  private readonly fxRand = (): number => {
    let t = (this.fxState = (this.fxState + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  /** Droplets on one top frame: pinning, sideways travel, merging, corners. */
  private stepLedge(s: LedgeSurface, dt: number): void {
    const b = s.beads, p = this.params;
    const suspended = this.isSuspended(s);
    const evap = p.evaporation && !suspended;
    const trails = p.windowTrails ? 0.25 + (p.trailDensity / 100) * 0.75 : 0;
    const wind = this.windPx;
    const damp = Math.exp(-LEDGE_DAMP * dt);
    for (let i = b.n - 1; i >= 0; i--) {
      b.age[i] += dt;
      const vol = b.vol[i], r = beadRadius(vol), half = beadSpread(vol);
      const a = SLOPE_ACCEL * slopeOver(s, b.x[i], half) + WIND_ACCEL * wind * Math.min(1, r / 3);
      // At a corner: the water gathers there (checked first, so nothing can
      // pile up at the frame's end). On a rounded corner that is where the curve steepens.
      const endZone = Math.max(half * 0.5, effectiveRadius(s.width, s.radius) * 0.45);
      if (b.x[i] < endZone) { s.cornerL += vol; b.remove(i); this.dirty = true; continue; }
      if (b.x[i] > s.width - endZone) { s.cornerR += vol; b.remove(i); this.dirty = true; continue; }
      // Overflow: a puddle larger than the frame can hold sheds its excess
      // downhill — into the corner if that is where the excess would land.
      if (vol > MAX_MASS) {
        const dir = a !== 0 ? Math.sign(a) : (b.x[i] < s.width / 2 ? -1 : 1);
        const part = Math.min(vol - MAX_MASS * 0.75, MAX_MASS * 0.75);
        const tx = b.x[i] + dir * ((beadSpread(vol - part) + beadSpread(part)) * 1.3 + 1);
        b.vol[i] -= part;
        if (tx <= 0.5) s.cornerL += part;
        else if (tx >= s.width - 0.5) s.cornerR += part;
        else {
          const j = b.add(tx, part);
          if (j >= 0) { b.moving[j] = 1; b.vx[j] = dir * 20; }
          else s[dir < 0 ? 'cornerL' : 'cornerR'] += part;     // frame crowded: it runs off
        }
        this.dirty = true;
        continue;
      }
      const thr = PIN_ACCEL / (r * r);
      if (!b.moving[i]) {
        if (Math.abs(a) > thr) { b.moving[i] = 1; b.vx[i] = Math.sign(a) * 4; }
        else if (evap) {
          const ev = Math.min(vol, BEAD_EVAP * r * r * dt);
          b.vol[i] -= ev; this.stats.evaporated += ev;
          if (b.vol[i] < 0.12) { this.stats.evaporated += b.vol[i]; b.remove(i); this.dirty = true; continue; }
        }
      }
      if (b.moving[i]) {
        const vmax = clamp(LEDGE_VMAX * Math.sqrt(vol / 6), LEDGE_VMIN, LEDGE_VCAP);
        b.vx[i] = clamp((b.vx[i] + a * dt) * damp, -vmax, vmax);
        if (Math.abs(a) < thr * KINETIC_SHARE && Math.abs(b.vx[i]) < 6) { b.moving[i] = 0; b.vx[i] = 0; }
        b.x[i] += b.vx[i] * dt;
        if (trails > 0) { const c = Math.floor(b.x[i] / CELL); if (c >= 0 && c < s.cols) s.wet[c] = Math.min(1, s.wet[c] + trails * 0.5); }
        this.dirty = true;
      }
      // Reached a corner: the water gathers there.
      if (b.x[i] < endZone) { s.cornerL += b.vol[i]; b.remove(i); this.dirty = true; }
      else if (b.x[i] > s.width - endZone) { s.cornerR += b.vol[i]; b.remove(i); this.dirty = true; }
    }
    this.mergeLedge(s);
    // Corners: a drop detaches once enough water has gathered, and falls beside the window.
    if (s.cornerL > s.nextL) {
      const v = Math.min(s.cornerL, MAX_DRIP_VOL);
      s.cornerL -= v; s.nextL = this.nextDrip();
      this.release(s.left - 1.5, this.cornerReleaseY(s), v, s.z, s.id, -1);
    }
    if (s.cornerR > s.nextR) {
      const v = Math.min(s.cornerR, MAX_DRIP_VOL);
      s.cornerR -= v; s.nextR = this.nextDrip();
      this.release(s.left + s.width + 1.5, this.cornerReleaseY(s), v, s.z, s.id, 1);
    }
    // Wet trace fades.
    const k = Math.exp(-WET_DECAY * dt);
    for (let c = 0; c < s.cols; c++) {
      const w = s.wet[c];
      if (w === 0) continue;
      s.wet[c] = w < 0.02 ? 0 : w * k;
      this.dirty = true;
    }
  }

  /** Sort droplets along the frame (nearly sorted: insertion sort) and merge touching neighbours. */
  private mergeLedge(s: LedgeSurface): void {
    const b = s.beads, n = b.n;
    for (let i = 1; i < n; i++) {
      const x = b.x[i];
      if (b.x[i - 1] <= x) continue;
      const vx = b.vx[i], vol = b.vol[i], age = b.age[i], mv = b.moving[i];
      let j = i - 1;
      while (j >= 0 && b.x[j] > x) {
        b.x[j + 1] = b.x[j]; b.vx[j + 1] = b.vx[j]; b.vol[j + 1] = b.vol[j]; b.age[j + 1] = b.age[j]; b.moving[j + 1] = b.moving[j];
        j--;
      }
      b.x[j + 1] = x; b.vx[j + 1] = vx; b.vol[j + 1] = vol; b.age[j + 1] = age; b.moving[j + 1] = mv;
    }
    const mm = 0.85 + (this.params.mergeFrequency / 100) * 0.5;
    let w = 0;
    for (let i = 0; i < b.n; i++) {
      if (w > 0) {
        const k = w - 1;
        if (b.x[i] - b.x[k] < (beadSpread(b.vol[k]) + beadSpread(b.vol[i])) * TOUCH * mm) {
          const v = b.vol[k] + b.vol[i];
          b.x[k] = (b.x[k] * b.vol[k] + b.x[i] * b.vol[i]) / v;
          b.vx[k] = (b.vx[k] * b.vol[k] + b.vx[i] * b.vol[i]) / v;
          b.moving[k] = b.moving[k] | b.moving[i];
          b.age[k] = Math.max(b.age[k], b.age[i]);
          b.vol[k] = v;
          this.dirty = true;
          continue;
        }
      }
      if (w !== i) { b.x[w] = b.x[i]; b.vx[w] = b.vx[i]; b.vol[w] = b.vol[i]; b.age[w] = b.age[i]; b.moving[w] = b.moving[i]; }
      w++;
    }
    b.n = w;
  }

  private stepDrips(dt: number): void {
    const d = this.drips, sp = this.params.splashIntensity / 100;
    if (d.n > 0) this.dirty = true;
    for (let i = d.n - 1; i >= 0; i--) {
      const y0 = d.y[i];
      d.vy[i] += GRAVITY * dt;
      d.vx[i] += (this.windPx * 0.05 - d.vx[i]) * Math.min(1, dt);
      d.x[i] += d.vx[i] * dt;
      d.y[i] += d.vy[i] * dt;
      const x = d.x[i], y1 = d.y[i];
      // First visible frame crossed on the way down (never fall through one).
      let land: LedgeSurface | null = null;
      for (const s of this.ledgeList) {
        if (s.id === d.src[i] || s.top <= y0 || s.top > y1 || x < s.left || x >= s.left + s.width) continue;
        if (!s.vis[Math.floor((x - s.left) / CELL)]) continue;
        if (!land || s.top < land.top) land = s;
      }
      if (land) {
        this.addLedgeWater(land, x - land.left, d.vol[i]);
        const fy = land.top + dropAt(land.width, land.radius, x - land.left);
        if (d.vol[i] > 1.2) this.splash(x, fy - 1, d.vol[i], sp, land.top + 0.5, land.z);
        d.remove(i); continue;
      }
      const t = this.taskbar;
      if (t && t.top > y0 && t.top <= y1 && this.depositTaskbar(x, d.vol[i])) {
        this.splash(x, t.top - 1, d.vol[i], sp, t.top + 0.5, -1);
        d.remove(i); continue;
      }
      if (y1 > this.viewH + 10 || x < -100 || x > this.viewW + 100) {
        this.stats.lost += d.vol[i];
        d.remove(i);
      }
    }
  }

  private splash(x: number, y: number, vol: number, sp: number, floor = Infinity, z = -1): void {
    const n = Math.min(4, 1 + Math.floor(vol / 2));
    this.fx.add(0, x, y, 0, 0, 1.5, 0.3, Infinity, z);
    for (let k = 0; k < n; k++) {
      if (this.rng() > 0.35 + sp) continue;
      this.fx.add(1, x, y, (this.rng() - 0.5) * 90, -40 - this.rng() * 70 * (0.5 + sp), 0.7 + this.rng() * 0.8, 0.45, floor, z);
    }
  }

  /** Taskbar: a thin water strip that spreads out, evaporates, and spills off when full. */
  private stepTaskbar(dt: number): void {
    const t = this.taskbar;
    if (!t) return;
    const L = t.level, n = t.cols, k = Math.min(0.45, 10 * dt);
    let moved = 0;
    for (let pass = 0; pass < 2; pass++) {
      for (let c = 0; c + 1 < n; c++) { const d = (L[c] - L[c + 1]) * 0.5 * k; L[c] -= d; L[c + 1] += d; if (d > moved || -d > moved) moved = Math.abs(d); }
    }
    let ev = 0, lost = 0;
    const f = TASKBAR_EVAP * dt;
    const anyRegion = this.regions.length > 0;
    for (let c = 0; c < n; c++) {
      if (L[c] > TASKBAR_CAP) { lost += L[c] - TASKBAR_CAP; L[c] = TASKBAR_CAP; }
      if (!this.params.evaporation || L[c] <= 0) continue;
      // Suspended display: the water on the bar is preserved as it is.
      if (anyRegion && this.suspendedAt(t.left + c * CELL + CELL / 2, t.top)) continue;
      const d = L[c] < 0.01 ? L[c] : L[c] * f; L[c] -= d; ev += d;
    }
    this.stats.evaporated += ev; this.stats.lost += lost;
    if (moved > 1e-4 || ev > 1e-5 || lost > 0) this.dirty = true;
    if (t.cornerR > 0) this.stepTaskbarEnds(t);
  }

  /**
   * The Dock's rounded ends: water cannot rest on the curve. It runs off the last part of
   * each end and drips from the side of the Dock now and then (falling to the screen
   * bottom); a suspended display keeps it where it is.
   */
  private stepTaskbarEnds(t: TaskbarWater): void {
    const R = effectiveRadius(t.width, t.cornerR);
    const n = Math.max(1, Math.min(Math.floor(t.cols / 2), Math.ceil((R * END_RUNOFF) / CELL)));
    const L = t.level, anyRegion = this.regions.length > 0;
    for (const side of [-1, 1]) {
      const edgeX = side < 0 ? t.left : t.left + t.width;
      if (anyRegion && this.suspendedAt(side < 0 ? edgeX + 1 : edgeX - 1, t.top)) continue;
      let run = 0;
      for (let k = 0; k < n; k++) {
        const c = side < 0 ? k : t.cols - 1 - k;
        run += L[c]; L[c] = 0;
      }
      if (side < 0) t.endL += run; else t.endR += run;
      if (run > 1e-4) this.dirty = true;
      const acc = side < 0 ? t.endL : t.endR, next = side < 0 ? t.nextL : t.nextR;
      if (acc > next) {
        const v = Math.min(acc, MAX_DRIP_VOL);
        if (side < 0) { t.endL -= v; t.nextL = this.nextDrip(); } else { t.endR -= v; t.nextR = this.nextDrip(); }
        this.release(edgeX + side * 1.5, t.top + R + 2, v, -1, -1, side);
      }
    }
  }

  /** A moving cursor pushes water along frames and the taskbar; at rest it does nothing. */
  private stepCursor(): void {
    if (!this.params.cursorInteraction) return;
    const [vx, vy] = this.cursorVelocity();
    const speed = Math.hypot(vx, vy);
    if (speed < CURSOR_MIN_SPEED) return;
    const cx = this.cursorX, cy = this.cursorY, R = CURSOR_R;
    for (const s of this.ledgeList) {
      if (this.frozen.has(s) || Math.abs(cy - s.top) > 18 || cx < s.left - R || cx > s.left + s.width + R) continue;
      const c = clamp(Math.floor((cx - s.left) / CELL), 0, s.cols - 1);
      if (!s.vis[c]) continue;
      const b = s.beads, lx = cx - s.left, push = Math.sign(vx) * Math.min(Math.abs(vx), 700);
      let touched = 0;
      for (let i = 0; i < b.n; i++) {
        const d = Math.abs(b.x[i] - lx);
        if (d >= R) continue;
        const f = 1 - d / R;
        touched++;
        b.vx[i] += push * 0.35 * f;
        if (!b.moving[i] && b.vol[i] > 0.8) b.moving[i] = 1;
      }
      if (touched > 0) {
        this.dirty = true;
        if (this.time - this.lastRippleT > 0.05) {
          this.lastRippleT = this.time;
          if (this.rng() < 0.5) this.fx.add(1, cx, s.top - 2, Math.sign(vx) * 70 + (this.rng() - 0.5) * 40, -30 - this.rng() * 40, 0.8, 0.4);
        }
      }
    }
    const t = this.taskbar;
    if (t && cy > t.top - 14 && cy < t.top + 10 && cx >= t.left && cx < t.left + t.width) {
      const c = Math.floor((cx - t.left) / CELL), dir = Math.sign(vx), to = clamp(c + dir * 4, 0, t.cols - 1);
      const m = t.level[c] * 0.3;
      t.level[c] -= m; t.level[to] += m;
      if (m > 0.05) {
        this.dirty = true;
        if (this.time - this.lastRippleT > 0.05) { this.lastRippleT = this.time; this.fx.add(0, cx, t.top, 0, 0, 2, 0.3); }
      }
    }
  }

  private stepFx(dt: number): void {
    const f = this.fx;
    if (f.n > 0) this.dirty = true;
    for (let i = f.n - 1; i >= 0; i--) {
      if (f.kind[i] === 0) { f.r[i] += 26 * dt; f.a[i] -= 1.6 * dt; }
      else { f.vy[i] += GRAVITY * 0.5 * dt; f.x[i] += f.vx[i] * dt; f.y[i] += f.vy[i] * dt; f.a[i] -= 1.4 * dt; }
      // Landed back on its frame: the droplet joins the water there (never falls through it).
      if (f.a[i] <= 0 || (f.vy[i] > 0 && f.y[i] > f.floor[i])) f.remove(i);
    }
  }
}
