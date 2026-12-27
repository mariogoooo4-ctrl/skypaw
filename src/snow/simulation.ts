import {
  COLUMN, MAX_FLAKES, MAX_LOOSE, MAX_BALLS, DEPOSITION, WIN_MAX_FRAC, GROUND_MAX_FRAC,
  LAND_SLACK, FINE_PRECIP, LOOSE_GRAVITY, POWDER_GRAVITY, SETTLE_SPEED,
  CHUNK_BREAK_SPEED, AVALANCHE_T, SURFACE_ID_GROUND, SURFACE_ID_TASKBAR, CORNER_RADIUS, MAC_CORNER_RADIUS, REPOSE,
} from './constants.ts';
import {
  createSurface, buildCaps, deposit, depositPrecip, take, relax, compact, thaw, windDrift, reshape,
  colAt, colX, surfaceY, surfaceMass, type SnowSurface, type Spill, hasFreeEnds,
} from './surface.ts';
import { computeExposure, updateVisibility, driftReach, SurfaceIndex } from './exposure.ts';
import { FlakePool, LoosePool, LOOSE_GRAIN, LOOSE_POWDER } from './particles.ts';
import {
  BALL, CHUNK, makeBall, pushTrail, rollOnSurface, SimplePhysics, type Ball, type BallHost, type BallPhysics,
} from './balls.ts';
import { subtractAll, type VisibleRect } from '../data/occlusion.ts';
import {
  SWEEP_RADIUS, SWEEP_MIN_SPEED, SWEEP_MAX_RATE, SWEEP_FULL_SPEED, SWEEP_AIRBORNE, FLAKE_PUSH_RADIUS,
  ROLL_SCOOP, ROLL_THROW, ROLL_MAX_SPEED, mayStartSnowball, insideAny, onPile, rollPickup, rollRadius, rollMaxMass,
} from './cursorPlay.ts';
import type { Rng } from './timestep.ts';
import { noise3 } from '../ambient/common.ts';

/**
 * Parked surfaces: a window that is hidden but not closed (it is on another virtual desktop
 * or Space) keeps its snow outside the simulation until it is back. Dropped after this long
 * (s), or once the backend no longer lists the window at all.
 */
export const PARK_TTL_S = 30 * 60;
/** At most this many parked surfaces are kept (the oldest goes first). */
export const MAX_PARKED = 64;
/**
 * This many windows leaving in one sync is a desktop switch even when the backend did not
 * mark them parked: they are parked too (a real close of that many windows at the same
 * instant is rare, and its snow then simply leaves with the windows instead of falling).
 */
export const DESK_SWITCH_MIN = 3;
/** Size (h-units) of the grains a window ledge sheds when it carries more than its cap. */
const SHED_GRAIN = 1.5;

/** After a restore or a resume, a surface sheds nothing for this long (s): no spray, no calving. */
export const CALM_S = 1.5;

/** Shared air motion for falling flakes: eddy size in px and how fast the eddy field evolves. */
const EDDY_PX = 380;
const EDDY_TIME = 0.16;

export interface SnowSimParams {
  intensity: number; speed: number;
  windStrength: number; windDirection: number;
  accumulation: boolean; meltingEnabled: boolean;
  snowflakeSize: number; snowDepth: number;
}

/** Snow Play tool: gather/throw snowballs, or clear snow with a shovel brush. */
export type PlayTool = 'snowball' | 'shovel';

export interface PlaySettings {
  gatherSensitivity: number; maxBallSize: number;
  throwStrength: number; throwSpeed: number;
  impactIntensity: number; trailEnabled: boolean; cursorIntensity: number;
  /** Default 'snowball' (the original Snow Play behaviour). */
  tool?: PlayTool;
  /** Shovel brush size 1–100 (≈ 30–140 px radius). */
  brushSize?: number;
}

/** Shovel brush radius in CSS px. */
export function brushRadius(brushSize: number | undefined): number {
  return lerp(30, 140, clamp(brushSize ?? 45, 0, 100) / 100);
}

/** A tracked window, already in CSS px. */
export interface WindowInput {
  id: number;
  left: number; top: number; right: number; bottom: number;
  /** Z-order (0 = front). */
  z: number;
  cornerR: number;
  /** Exact visible accumulation region (edgeRects from the occlusion engine). */
  clip: VisibleRect[];
}

/** flake = falling snowflake, precip = sub-pixel snowfall, loose = displaced/spilled snow. */
export type DepositSource = 'flake' | 'precip' | 'loose';

export interface CarryState {
  active: boolean; x: number; y: number; r: number; mass: number; orbit: number;
  /** Cursor play (normal mode): a snowball rolled through the drift, not a Snow Play gather. */
  rolling: boolean;
  /** Roll angle (rad) and the position of the previous step (distance rolled). */
  angle: number; lastX: number; lastY: number;
}

export interface SimStats {
  massAdded: number; massMelted: number; massLost: number; massRemoved: number;
  steps: number;
}

const DEFAULT_PARAMS: SnowSimParams = {
  intensity: 48, speed: 38, windStrength: 30, windDirection: 12,
  accumulation: true, meltingEnabled: false, snowflakeSize: 50, snowDepth: 50,
};

const DEFAULT_PLAY: PlaySettings = {
  gatherSensitivity: 50, maxBallSize: 55, throwStrength: 55, throwSpeed: 55,
  impactIntensity: 60, trailEnabled: true, cursorIntensity: 50, tool: 'snowball', brushSize: 45,
};

function lerp(a: number, b: number, t: number): number { return a + (b - a) * t; }
function clamp(v: number, a: number, b: number): number { return v < a ? a : v > b ? b : v; }

/** Original density curve: intensity 0–100 → 0–500 flakes. */
export function targetFlakeCount(intensity: number): number {
  const d = [0, 60, 160, 320, 500];
  const t = clamp(intensity, 0, 100) / 100;
  const seg = Math.min(3, Math.floor(t * 4));
  return Math.round(lerp(d[seg], d[seg + 1], (t * 4) - seg));
}

const HIST = 12;
/** Cursor samples older than this (simulation seconds) mean the cursor is at rest. */
const CURSOR_STALE_S = 0.15;
/** Cursor velocity is measured over the samples of this window (s). */
const VEL_WINDOW_S = 0.12;

/** Flake depth at the 1/8, 3/8, 5/8, 7/8 quantiles of depth = random^1.6. */
const FALL_CLASS_DEPTH = [0.125, 0.375, 0.625, 0.875].map(q => Math.pow(q, 1.6));

/**
 * ATMOS snow simulation: falling flakes, per-surface heightfields with
 * tapered free ends, exposure/shelter map, loose snow, snowballs and cursor
 * interaction. Pure TypeScript (no DOM), fixed-step, mass-accounted.
 */
export class SnowSim implements BallHost {
  readonly rng: Rng;
  params: SnowSimParams = { ...DEFAULT_PARAMS };
  play: PlaySettings = { ...DEFAULT_PLAY };
  playMode = false;
  /** Visible falling flakes on/off (off isolates sub-pixel precipitation in tests). */
  flakesEnabled = true;
  /** Optional instrumentation: every deposit, tagged by where the snow came from. */
  onDeposit: ((s: SnowSurface, x: number, amount: number, source: DepositSource) => void) | null = null;

  viewW = 0; viewH = 0;
  readonly surfaces = new Map<number, SnowSurface>();
  surfaceList: SnowSurface[] = [];
  readonly index = new SurfaceIndex(32);
  readonly flakes = new FlakePool(MAX_FLAKES);
  readonly loose = new LoosePool(MAX_LOOSE);
  readonly balls: Ball[] = [];
  physics: BallPhysics = new SimplePhysics();
  readonly carry: CarryState = { active: false, x: 0, y: 0, r: 0, mass: 0, orbit: 0, rolling: false, angle: 0, lastX: 0, lastY: 0 };
  /**
   * "Play with snow" in normal (click-through) mode: the moving cursor sweeps
   * every visible drift and parts the falling flakes, and a press that begins
   * on a desktop/taskbar drift rolls a snowball. Off: only the original
   * ground-only hover push (the app preview).
   */
  cursorPlay = false;
  /** Primary button state from the last pointer sample (press-edge detection). */
  private buttonDown = false;
  /** Cursor velocity scratch (px/s), filled by computeVelocity(): no per-step arrays. */
  private velX = 0; private velY = 0;
  /** Shovel tool: true while the button is held. */
  shovelActive = false;
  /** Large-window suspension: screen regions (CSS px) where snow is hidden and frozen. */
  suspendRegions: VisibleRect[] = [];
  private readonly suspendedSurfaces = new Set<SnowSurface>();
  /**
   * Parked surfaces by window id: windows on another virtual desktop / Space. Not drawn,
   * not simulated, not hit by flakes or snowballs; restored exactly when the window is back.
   * `explicit`: the backend said so (it is dropped when the backend stops listing it).
   */
  readonly parked = new Map<number, { s: SnowSurface; since: number; explicit: boolean }>();
  /** Surfaces just restored or resumed: sim time until which they shed nothing. */
  private readonly calmUntil = new Map<SnowSurface, number>();
  /** Shovelled banks are packed snow: they may stand above the natural drift cap. */
  private readonly bankAllow = new Map<SnowSurface, Float32Array>();
  readonly stats: SimStats = { massAdded: 0, massMelted: 0, massLost: 0, massRemoved: 0, steps: 0 };

  time = 0;
  windPx = 0;
  windNorm = 0;
  /** Representative (2nd class) fall slope, for diagnostics. */
  slope = NaN;
  readonly slopes: number[] = FALL_CLASS_DEPTH.map(() => NaN);

  private geometryDirty = true;
  private exposureDirty = true;
  private stampCounter = 0;
  private blockers: VisibleRect[] = [];
  private taskbar: { left: number; top: number; right: number; bottom: number } | null = null;
  private moveState = new Map<number, { x: number; y: number; t: number }>();
  private hist = new Float64Array(HIST * 3);
  private histN = 0; private histHead = 0;
  /** Simulation time of the newest cursor sample. */
  private cursorSimT = -Infinity;
  cursorX = -9999; cursorY = -9999;
  private flakeSm = -1;
  private readonly spills: Spill[] = [];

  constructor(rng: Rng) { this.rng = rng; }

  // ── Configuration ────────────────────────────────────────────────────────
  setParams(p: SnowSimParams): void { this.params = p; }
  setPlay(settings: PlaySettings | undefined, playMode: boolean): void {
    if (settings) this.play = settings;
    if (this.playMode !== playMode) { this.releaseCarry(0, 0); this.shovelActive = false; }
    this.playMode = playMode;
  }

  /** "Play with snow" on/off (normal mode cursor sweep and snowballs). */
  setCursorPlay(on: boolean): void {
    if (this.cursorPlay && !on && this.carry.rolling) this.releaseCarry(0, 0);
    this.cursorPlay = on;
  }

  get tool(): PlayTool { return this.play.tool ?? 'snowball'; }

  /**
   * Automatic large-window suspension. Window ledges inside a region are hidden
   * and frozen (no snowfall, melt, drift or input — their mass is kept exactly);
   * flakes there are hidden and do not land. The taskbar drift stays as it is.
   */
  setSuspended(regions: VisibleRect[]): void {
    this.suspendRegions = regions;
    if (regions.length) this.releaseCarry(0, 0);
    this.shovelActive = this.shovelActive && !regions.length;
    this.refreshSuspended();
  }

  isSuspendedAt(x: number, y: number): boolean {
    for (const r of this.suspendRegions) if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true;
    return false;
  }

  isSurfaceSuspended(s: SnowSurface): boolean { return this.suspendedSurfaces.has(s); }

  /** The whole view is suspended (one monitor, one overlay): nothing visible moves. */
  isFullySuspended(): boolean {
    return this.suspendRegions.some(r => r.x <= 0 && r.y <= 0 && r.x + r.w >= this.viewW && r.y + r.h >= this.viewH);
  }

  private refreshSuspended(): void {
    const before = this.suspendedSurfaces.size ? [...this.suspendedSurfaces] : null;
    this.suspendedSurfaces.clear();
    this.fillSuspended();
    // Resumed ledges come back calm: whatever changed while they were frozen (wind-shaped
    // caps) must not make them calve or spray the moment they are visible again.
    if (before) for (const s of before) if (!this.suspendedSurfaces.has(s)) this.calm(s);
  }

  /** Give a surface CALM_S of calm (no grains shed off it, no avalanche spray). */
  private calm(s: SnowSurface): void { this.calmUntil.set(s, this.time + CALM_S); }

  isCalm(s: SnowSurface): boolean {
    const t = this.calmUntil.get(s);
    if (t === undefined) return false;
    if (t > this.time) return true;
    this.calmUntil.delete(s);
    return false;
  }

  private fillSuspended(): void {
    if (!this.suspendRegions.length) return;
    for (const s of this.surfaceList) {
      if (s.kind !== 'window') continue;
      // A maximized window's frame starts a few px ABOVE the monitor (y < 0):
      // its ledge still belongs to that monitor.
      const cx = s.left + s.width / 2;
      for (const r of this.suspendRegions) {
        if (cx >= r.x && cx < r.x + r.w && s.top < r.y + r.h && s.top >= r.y - 64) { this.suspendedSurfaces.add(s); break; }
      }
    }
  }

  setPhysics(ph: BallPhysics): void {
    for (const b of this.balls) { this.physics.remove(b); ph.add(b); }
    this.physics.dispose();
    this.physics = ph;
    ph.markStaticDirty();
  }

  setViewport(w: number, h: number): void {
    if (w === this.viewW && h === this.viewH) return;
    this.viewW = w; this.viewH = h;
    const g = this.surfaces.get(SURFACE_ID_GROUND);
    if (!g) {
      this.addSurface(createSurface(SURFACE_ID_GROUND, 'ground', 0, h, w, 0));
    } else {
      this.applySpills(g, 0, h, w, 0);
    }
    this.geometryDirty = true;
  }

  /** Taskbar rect in CSS px, or null. */
  /** `cornerR`: the ground's rounded ends (the Mac Dock; 0 for a Windows taskbar). */
  setTaskbar(rect: { left: number; top: number; right: number; bottom: number } | null, cornerR = 0): void {
    this.taskbar = rect;
    const tb = this.surfaces.get(SURFACE_ID_TASKBAR);
    if (!rect) {
      if (tb) this.removeSurface(tb, true);
    } else if (!tb) {
      this.addSurface(createSurface(SURFACE_ID_TASKBAR, 'taskbar', rect.left, rect.top, rect.right - rect.left, cornerR));
    } else {
      this.applySpills(tb, rect.left, rect.top, rect.right - rect.left, cornerR);
    }
    this.geometryDirty = true;
  }

  /**
   * Sync window surfaces. Snow is keyed by window id (HWND) and stored in
   * window-local columns, so it stays attached when windows move. Fast moves
   * shed a fraction of the snow, resizes re-map columns by world position,
   * closed/minimised windows release their visible snow.
   * `blockers` = every window rect (incl. ATMOS UI) for ground visibility.
   * `parkedIds` = windows that are hidden but not closed (another virtual desktop or
   * Space): their surfaces are parked with their snow and restored when they are back.
   * Many windows leaving at once is treated as a desktop switch too (DESK_SWITCH_MIN).
   */
  syncWindows(windows: readonly WindowInput[], blockers: VisibleRect[], nowSec: number, parkedIds: readonly number[] = []): void {
    this.blockers = blockers;
    const stamp = ++this.stampCounter;
    const parkedSet = new Set(parkedIds);
    for (const w of windows) {
      const width = w.right - w.left;
      let s = this.surfaces.get(w.id);
      if (!s) {
        const p = this.parked.get(w.id);
        if (p) {
          s = p.s;
          this.parked.delete(w.id);
          this.unpark(s, w);
        } else {
          s = createSurface(w.id, 'window', w.left, w.top, width, w.cornerR);
          this.addSurface(s);
        }
      } else if (s.left !== w.left || s.top !== w.top || s.width !== width) {
        const ms = this.moveState.get(w.id);
        const sameWidth = Math.max(1, Math.ceil(width / COLUMN)) === s.cols;
        if (ms && sameWidth) {
          const dtm = nowSec - ms.t;
          if (dtm > 0.005 && dtm < 0.5) {
            const vx = (w.left - s.left) / dtm, vy = (w.top - s.top) / dtm;
            const sp = Math.hypot(vx, vy);
            const f = clamp((sp - 900) / 3500, 0, 0.45) + clamp((vy - 500) / 2500, 0, 0.35);
            if (f > 0) this.shed(s, f, vx * 0.5, vy * 0.5);
          }
        }
        this.applySpills(s, w.left, w.top, width, w.cornerR);
      }
      s.z = w.z;
      s.stamp = stamp;
      updateVisibility(s, w.clip);
      this.moveState.set(w.id, { x: w.left, y: w.top, t: nowSec });
    }
    const gone = this.surfaceList.filter(s => s.kind === 'window' && s.stamp !== stamp);
    // A desktop switch: several windows leave in the same sync. They are parked even when
    // the backend did not mark them, so nothing falls off the windows of the old desktop.
    let unexplained = 0;
    for (const s of gone) if (!parkedSet.has(s.id)) unexplained++;
    const deskSwitch = unexplained >= DESK_SWITCH_MIN;
    for (const s of gone) {
      if (parkedSet.has(s.id)) this.park(s, nowSec, true);
      else if (deskSwitch) this.park(s, nowSec, false);
      else this.removeSurface(s, true);
      this.moveState.delete(s.id);
    }
    // Parked housekeeping: a window the backend stops listing closed while it was away;
    // anything parked too long (or beyond the budget) is dropped. Its snow was not
    // visible, so it leaves with the window.
    for (const [id, p] of this.parked) {
      if (parkedSet.has(id)) p.explicit = true;
      else if (p.explicit) { this.dropParked(id); continue; }
      if (nowSec - p.since > PARK_TTL_S) this.dropParked(id);
    }
    if (this.parked.size > MAX_PARKED) {
      const byAge = [...this.parked.entries()].sort((a, b) => a[1].since - b[1].since);
      for (let i = 0; i < byAge.length - MAX_PARKED; i++) this.dropParked(byAge[i][0]);
    }
    this.geometryDirty = true;
  }

  /** Total snow held by parked surfaces. */
  parkedMass(): number {
    let m = 0;
    for (const p of this.parked.values()) m += surfaceMass(p.s);
    return m;
  }

  /** Take a surface out of the simulation with all its snow (nothing is released). */
  private park(s: SnowSurface, nowSec: number, explicit: boolean): void {
    this.surfaces.delete(s.id);
    const i = this.surfaceList.indexOf(s);
    if (i >= 0) this.surfaceList.splice(i, 1);
    this.suspendedSurfaces.delete(s);
    this.calmUntil.delete(s);
    this.parked.set(s.id, { s, since: nowSec, explicit });
    this.geometryDirty = true;
  }

  /**
   * Put a parked surface back exactly as it was. A window that was resized while away is
   * re-shaped; snow without support then leaves quietly (it was never seen falling).
   */
  private unpark(s: SnowSurface, w: WindowInput): void {
    const width = w.right - w.left;
    this.addSurface(s);
    if (s.left !== w.left || s.top !== w.top || s.width !== width || s.cornerR !== w.cornerR) {
      s.vis.fill(0);
      this.applySpills(s, w.left, w.top, width, w.cornerR);
    }
    this.calm(s);
  }

  private dropParked(id: number): void {
    const p = this.parked.get(id);
    if (!p) return;
    this.stats.massRemoved += surfaceMass(p.s);
    this.parked.delete(id);
    this.bankAllow.delete(p.s);
  }

  clear(): void {
    for (const s of this.surfaceList) { s.h.fill(0); s.fresh.fill(0); }
    for (const p of this.parked.values()) { p.s.h.fill(0); p.s.fresh.fill(0); }
    this.loose.n = 0;
    for (const b of this.balls) { b.alive = false; this.physics.remove(b); }
    this.balls.length = 0;
    this.carry.active = false; this.carry.mass = 0;
    this.bankAllow.clear();
  }

  // ── Mass accounting ──────────────────────────────────────────────────────
  totalMass(): number {
    let m = 0;
    for (const s of this.surfaceList) m += surfaceMass(s);
    m += this.parkedMass();
    m += this.loose.totalMass();
    for (const b of this.balls) if (b.alive) m += b.mass;
    if (this.carry.active) m += this.carry.mass;
    return m;
  }

  // ── Pointer / cursor (CSS px, seconds) ───────────────────────────────────
  setCursor(x: number, y: number, tSec: number): void {
    this.cursorX = x; this.cursorY = y;
    this.cursorSimT = this.time;
    const i = this.histHead;
    this.hist[i * 3] = x; this.hist[i * 3 + 1] = y; this.hist[i * 3 + 2] = tSec;
    this.histHead = (i + 1) % HIST;
    if (this.histN < HIST) this.histN++;
    if (this.carry.active) {
      if (this.carry.rolling) this.rideOnSnow();
      else { this.carry.x = x; this.carry.y = y; }
    }
  }

  /**
   * Cursor velocity over the recent history window (px/s). A cursor that has
   * stopped sends no more samples, so the history alone would keep reporting
   * its last speed forever (a parked cursor kept ploughing a trench and fed a
   * spill cascade). No sample for CURSOR_STALE_S of simulation time → at rest.
   */
  cursorVelocity(): [number, number] {
    this.computeVelocity();
    return [this.velX, this.velY];
  }

  /** cursorVelocity() into velX / velY (allocation-free, for the step). */
  private computeVelocity(): void {
    this.velX = 0; this.velY = 0;
    if (this.histN < 2 || this.time - this.cursorSimT > CURSOR_STALE_S) return;
    const newest = (this.histHead - 1 + HIST) % HIST;
    // Only samples from the last VEL_WINDOW_S before the newest: a cursor that
    // paused and then sent one more sample (e.g. the button release) is at rest,
    // not still moving at the speed it had before the pause.
    const tNew = this.hist[newest * 3 + 2];
    let oldest = newest;
    for (let k = 1; k < this.histN; k++) {
      const j = (newest - k + HIST) % HIST;
      if (tNew - this.hist[j * 3 + 2] > VEL_WINDOW_S) break;
      oldest = j;
    }
    const dt = tNew - this.hist[oldest * 3 + 2];
    if (dt < 0.001) return;
    this.velX = (this.hist[newest * 3] - this.hist[oldest * 3]) / dt;
    this.velY = (this.hist[newest * 3 + 1] - this.hist[oldest * 3 + 1]) / dt;
  }

  /**
   * Global pointer sample in normal (click-through) mode: position plus the
   * primary button and `desk` (the press went to the desktop or a taskbar),
   * both read by Rust. A press that BEGINS on a desktop/taskbar drift starts
   * a snowball (see mayStartSnowball); releasing the button lets it go.
   */
  setPointer(x: number, y: number, down: boolean, desk: boolean, tSec: number): void {
    const began = down && !this.buttonDown;
    const ended = !down && this.buttonDown;
    this.buttonDown = down;
    this.setCursor(x, y, tSec);
    if (this.playMode) return;                      // Snow Play: the overlay's own mouse events
    if (began && this.canStartSnowball(x, y, desk)) this.startRoll(x, y, tSec);
    else if (ended && this.carry.active && this.carry.rolling) {
      this.computeVelocity();
      this.releaseRoll(this.velX, this.velY);
    }
  }

  /** The snowball start rule for a press that begins now at (x, y). */
  canStartSnowball(x: number, y: number, desk: boolean): boolean {
    return mayStartSnowball({
      cursorPlay: this.cursorPlay, snowPlayMode: this.playMode, pressBegan: true, desk,
      insideAppWindow: insideAny(this.blockers, x, y),
      suspended: this.suspendRegions.length > 0 && this.isSuspendedAt(x, y),
      onPile: this.pileAt(x, y) !== null,
    });
  }

  /** The visible snow pile at (x, y) (frontmost surface first), or null. */
  pileAt(x: number, y: number): SnowSurface | null {
    let best: SnowSurface | null = null;
    for (const s of this.index.query(x)) {
      if (this.suspendedSurfaces.has(s) || !onPile(s, x, y)) continue;
      if (!best || s.z < best.z) best = s;
    }
    return best;
  }

  private startRoll(x: number, y: number, tSec: number): void {
    const c = this.carry;
    c.active = true; c.rolling = true;
    c.x = x; c.y = y; c.lastX = x; c.lastY = y;   // last CURSOR position (distance rolled)
    c.mass = 0; c.orbit = 0; c.angle = 0;
    // Scoop a handful from under the press: the ball appears at once.
    const s = this.pileAt(x, y);
    if (s) {
      const c0 = Math.max(0, colAt(s, x - 6)), c1 = Math.min(s.cols - 1, colAt(s, x + 6));
      for (let k = c0; k <= c1 && c.mass < ROLL_SCOOP; k++) {
        if (s.vis[k]) c.mass += take(s, k, Math.min(s.h[k] * 0.5, ROLL_SCOOP - c.mass));
      }
    }
    c.r = rollRadius(c.mass);
    this.histN = 0;
    this.setCursor(x, y, tSec);
    this.rideOnSnow();
  }

  /** Snow Play: press on a snow pile starts gathering a snowball. */
  pointerDown(x: number, y: number, tSec: number): boolean {
    if (!this.playMode) return false;
    this.setCursor(x, y, tSec);
    if (this.isSuspendedAt(x, y)) return false;
    if (this.tool === 'shovel') { this.shovelActive = true; return true; }
    const [b0, b1] = this.index.range(x - 12, x + 12);
    const stamp = ++this.stampCounter;
    for (let bi = b0; bi <= b1; bi++) {
      for (const s of this.index.bucket(bi)) {
        if (s.stamp === stamp) continue;
        s.stamp = stamp;
        const c0 = colAt(s, x - 12), c1 = colAt(s, x + 12);
        for (let c = Math.max(0, c0); c <= Math.min(s.cols - 1, c1); c++) {
          if (!s.vis[c] || s.h[c] < 1) continue;
          if (y >= surfaceY(s, c) - 24 && y <= s.top + 10) {
            Object.assign(this.carry, { active: true, x, y, r: 3, mass: 0, orbit: 0 });
            this.histN = 0;
            this.setCursor(x, y, tSec);
            return true;
          }
        }
      }
    }
    return false;
  }

  pointerMove(x: number, y: number, tSec: number): void { this.setCursor(x, y, tSec); }

  /** Release: fast → throw; slow → drop (the ball falls and builds a pile). */
  pointerUp(x: number, y: number, tSec: number): void {
    this.setCursor(x, y, tSec);
    this.shovelActive = false;
    if (!this.carry.active) return;
    const [vx, vy] = this.cursorVelocity();
    this.releaseCarry(vx, vy);
  }

  private releaseCarry(vx: number, vy: number): void {
    const c = this.carry;
    if (!c.active) return;
    if (c.rolling) { this.releaseRoll(vx, vy); return; }
    c.active = false;
    if (c.mass <= 0) return;
    const sp = Math.hypot(vx, vy);
    let bvx = 0, bvy = 0;
    if (sp > 60) {
      const tsMul = 0.3 + (this.play.throwStrength / 100) * 1.0;
      const tpMul = 0.4 + (this.play.throwSpeed / 100) * 0.8;
      const scale = Math.min(sp / 350, 1.8) * tsMul;
      bvx = vx * scale * tpMul; bvy = vy * scale * tpMul;
    }
    // A ball released while sunk into a pile starts resting on top of it.
    let y = c.y;
    for (const s of this.index.query(c.x)) {
      const col = colAt(s, c.x);
      if (col < 0 || col >= s.cols || !s.vis[col]) continue;
      const sy = surfaceY(s, col);
      if (y + c.r > sy && y - c.r < s.top + 4) { y = sy - c.r; break; }
    }
    const b = makeBall(BALL, c.x, y, bvx, bvy, c.r, c.mass,
      (bvx >= 0 ? 1 : -1) * (2 + this.rng() * 4));
    c.mass = 0;
    this.addBall(b);
  }

  /**
   * Let go of a rolled snowball: it keeps the cursor's motion (gentler than a
   * Snow Play throw), lands gently and rolls on, or bursts if it falls hard.
   */
  private releaseRoll(vx: number, vy: number): void {
    const c = this.carry;
    c.active = false; c.rolling = false;
    if (c.mass <= 0) { c.mass = 0; return; }
    let bvx = vx * ROLL_THROW, bvy = vy * ROLL_THROW;
    const sp = Math.hypot(bvx, bvy);
    if (sp > ROLL_MAX_SPEED) { bvx *= ROLL_MAX_SPEED / sp; bvy *= ROLL_MAX_SPEED / sp; }
    const b = makeBall(BALL, c.x, c.y, bvx, bvy, c.r, c.mass, bvx / Math.max(1, c.r));
    b.angle = c.angle;
    b.roll = true;
    // Released on the drift: it starts on top of the snow (it rode a little sunk in),
    // rolling with the cursor's horizontal motion; flicked upwards, it flies.
    b.rolling = rollOnSurface(b, this.index, 0);
    if (b.rolling && bvy < -150) { b.rolling = false; b.vy = bvy; }
    c.mass = 0;
    this.addBall(b);
  }

  /** A carried snowball rides on the drift under the cursor (sunk in a little). */
  private rideOnSnow(): void {
    const c = this.carry;
    c.x = this.cursorX; c.y = this.cursorY;
    let top = Infinity;
    for (const s of this.index.query(c.x)) {
      const col = colAt(s, c.x);
      if (col < 0 || col >= s.cols || !s.vis[col] || this.suspendedSurfaces.has(s)) continue;
      // Only the ledge the cursor is at: within a ball above the snow, down to just below the ledge line.
      const sy = surfaceY(s, col);
      if (c.y < sy - c.r * 1.5 || c.y > s.top + c.r) continue;
      if (sy < top) top = sy;
    }
    if (top !== Infinity && c.y > top - c.r * 0.7) c.y = top - c.r * 0.7;
  }

  /** Held snowball: follow the cursor, roll, pick up snow from the drifts it rolls over. */
  private rollCarry(): void {
    const c = this.carry;
    this.rideOnSnow();
    // Distance rolled = how far the cursor moved (the ball's own height changes
    // as it grows or the drift under it sinks; that is not rolling).
    const dx = this.cursorX - c.lastX;
    const rolled = Math.hypot(dx, this.cursorY - c.lastY);
    c.angle += dx / Math.max(1, c.r);
    c.lastX = this.cursorX; c.lastY = this.cursorY;
    const room = rollMaxMass() - c.mass;
    if (rolled > 0.01 && room > 0) {
      const stamp = ++this.stampCounter;
      const lo = this.index.lo(c.x - c.r), hi = this.index.hi(c.x + c.r);
      for (let bi = lo; bi <= hi; bi++) {
        for (const s of this.index.bucket(bi)) {
          if (s.stamp === stamp) continue;
          s.stamp = stamp;
          if (this.suspendedSurfaces.has(s)) continue;
          c.mass += rollPickup(s, c.x, c.y, c.r, rolled, rollMaxMass() - c.mass);
        }
      }
      c.r = rollRadius(c.mass);
    }
  }

  /**
   * Sweep: the moving cursor pushes the snow under its footprint aside. Most
   * is banked just past the footprint in the direction of motion (straight
   * down/up motion parts it to both sides); ~22 % is thrown up as grains with
   * powder puffs. Mass is only moved. Every visible, unsuspended surface.
   */
  private sweep(cx: number, cy: number, vx: number, vy: number, dt: number): void {
    const sp = Math.hypot(vx, vy);
    if (sp < SWEEP_MIN_SPEED) return;
    const R = SWEEP_RADIUS;
    const dir = Math.abs(vx) > sp * 0.3 ? Math.sign(vx) : 0;
    const rate = clamp(sp / SWEEP_FULL_SPEED, 0.08, 1) * SWEEP_MAX_RATE * Math.min(1, dt * 60);
    let puffs = Math.min(6, Math.round(sp / 250));
    const stamp = ++this.stampCounter;
    const lo = this.index.lo(cx - R), hi = this.index.hi(cx + R);
    for (let bi = lo; bi <= hi; bi++) {
      for (const s of this.index.bucket(bi)) {
        if (s.stamp === stamp) continue;
        s.stamp = stamp;
        if (this.suspendedSurfaces.has(s) || cy > s.top + 6) continue;
        const c0 = Math.max(0, colAt(s, cx - R)), c1 = Math.min(s.cols - 1, colAt(s, cx + R));
        let left = 0, right = 0, airC = -1;
        for (let c = c0; c <= c1; c++) {
          if (!s.vis[c] || s.h[c] < 0.05) continue;
          if (cy < surfaceY(s, c) - R * 0.5) continue;      // the cursor passes above the snow here
          const dx = colX(s, c) - cx;
          const d = Math.abs(dx) / R;
          if (d >= 1) continue;
          const m = take(s, c, s.h[c] * rate * (1 - d * d));
          if (m <= 0) continue;
          if (dir > 0 || (dir === 0 && dx >= 0)) right += m; else left += m;
          airC = c;
          if (puffs > 0 && this.rng() < 0.25) { puffs--; this.puff(colX(s, c), surfaceY(s, c), 0.6 + sp / 1500); }
        }
        if (airC < 0) continue;
        this.bank(s, cx + R + COLUMN * 2, right, 1, vx, sp);
        this.bank(s, cx - R - COLUMN * 2, left, -1, vx, sp);
      }
    }
  }

  /** Swept snow: bank it beside the path, or throw it off the end of the ledge; a share flies. */
  private bank(s: SnowSurface, x: number, mass: number, side: number, vx: number, sp: number): void {
    if (mass <= 0) return;
    const air = mass * SWEEP_AIRBORNE;
    const c = colAt(s, x);
    const edgeC = Math.max(0, Math.min(s.cols - 1, c));
    if (c >= 0 && c < s.cols && s.vis[c]) deposit(s, x, mass - air);
    else this.launch(s, edgeC, mass - air, side * 40 + vx * 0.2, -10 - this.rng() * 20);
    const lift = 60 + Math.min(sp, 1200) * 0.12;
    this.launch(s, edgeC, air * 0.5, side * (30 + this.rng() * 60) + vx * 0.3, -lift - this.rng() * 60);
    this.launch(s, edgeC, air * 0.5, side * (10 + this.rng() * 40) + vx * 0.2, -lift * 0.7 - this.rng() * 40);
  }

  // ── Simulation step ──────────────────────────────────────────────────────
  step(dt: number): void {
    this.time += dt;
    this.stats.steps++;
    const p = this.params;
    const W = this.viewW, H = this.viewH;
    if (W <= 0 || H <= 0) return;

    const speedMul   = 0.3 + (p.speed / 100) * 1.7;
    const sm         = 0.5 + (p.snowflakeSize / 100) * 1.0;
    const depthScale = 0.2 + (p.snowDepth / 100) * 0.8;
    const ws = p.windStrength / 100;
    const t = this.time;
    const raw = 10 * Math.sin(t * 0.07) + 6 * Math.sin(t * 0.19 + 1.7) + 3 * Math.sin(t * 0.43 + 4.1);
    this.windPx = raw * ws * 0.6 + (p.windDirection / 100) * ws * 60;
    this.windNorm = clamp(this.windPx / 45, -1, 1);

    if (this.geometryDirty) this.rebuildGeometry();

    // Caps (drift profile follows depth setting and quantised wind)
    const windBucket = Math.round(this.windNorm * 10) / 10;
    for (const s of this.surfaceList) {
      const target = s.kind === 'window' ? H * WIN_MAX_FRAC * depthScale
        : s.kind === 'ground' ? H * GROUND_MAX_FRAC * depthScale
        : Math.max(20, H * 0.025);
      if (Math.abs(s.capScale - target) > 0.1 || s.capWind !== windBucket) buildCaps(s, target, windBucket);
    }

    // Shelter map: one straight-line slope per fall-speed class, taken from
    // the real flake fall speed at four depth quantiles (depth = q^1.6).
    let changed = this.exposureDirty;
    for (let k = 0; k < FALL_CLASS_DEPTH.length; k++) {
      const d = FALL_CLASS_DEPTH[k];
      const vy = (lerp(0.5, 2.2, d) * speedMul + lerp(1.4, 10, d) * sm * 0.08) * 60;
      const sl = Math.round((this.windPx / vy) / 0.05) * 0.05;
      if (sl !== this.slopes[k]) { this.slopes[k] = sl; changed = true; }
    }
    if (changed) {
      this.slope = this.slopes[1];
      computeExposure(this.surfaceList, this.slopes);
      this.exposureDirty = false;
      this.physics.markStaticDirty();
    }

    // Fully suspended: flakes are hidden and cannot land — don't spend CPU on them.
    if (!this.isFullySuspended()) this.stepFlakes(dt, W, H, speedMul, sm);

    if (p.accumulation) {
      // Sub-pixel precipitation, weighted by exposure: sheltered columns get none.
      const rate = FINE_PRECIP * Math.pow(clamp(p.intensity, 0, 100) / 100, 1.5) * dt;
      if (rate > 0) {
        const anySusp = this.suspendRegions.length > 0;
        for (const s of this.surfaceList) {
          if (!s.anyVisible) continue;
          // Suspended: no new snow anywhere in the region (the taskbar keeps what it has).
          if (anySusp && (this.suspendedSurfaces.has(s) || this.isSuspendedAt(s.left + s.width / 2, s.top - 1))) continue;
          for (let c = 0; c < s.cols; c++) {
            const e = s.exposure[c];
            if (e > 0 && s.h[c] < s.cap[c] * LAND_SLACK) {
              const a = Math.min(rate * e, s.cap[c] - s.h[c]);
              s.h[c] += a; s.fresh[c] += a;
              this.stats.massAdded += a;
              this.onDeposit?.(s, colX(s, c), a, 'precip');
            }
          }
        }
      }
      // Fully suspended: the overlay draws the visible (taskbar) drift once and then
      // stops redrawing, so it must not change underneath either — freeze it too.
      const allFrozen = this.isFullySuspended();
      for (const s of this.surfaceList) {
        if (allFrozen || this.suspendedSurfaces.has(s)) continue;   // frozen exactly as it was
        relax(s);
        windDrift(s, this.windNorm * Math.min(1, ws * 1.5), dt);
        compact(s, dt);
        // Suspension must not melt the drift it keeps visible (taskbar).
        if (p.meltingEnabled && !this.suspendRegions.length) this.stats.massMelted += thaw(s, dt);
        this.overflow(s);
        if (s.lastSlide > AVALANCHE_T && s.vis[s.lastSlideCol] && !this.isCalm(s)) this.avalancheSpray(s, s.lastSlideCol, s.lastSlide);
      }
    }

    this.stepInteraction(dt);
    this.physics.step(this.balls, dt, this);
    this.stepBalls(dt);
    this.stepLoose(dt, W, H);
  }

  // ── Internals ────────────────────────────────────────────────────────────
  private addSurface(s: SnowSurface): void {
    this.surfaces.set(s.id, s);
    this.surfaceList.push(s);
    this.geometryDirty = true;
  }

  /**
   * Drop a surface. Visible snow falls as grains; snow that was hidden behind
   * other windows (or exceeds the particle budget) leaves with the window.
   */
  private removeSurface(s: SnowSurface, releaseVisible: boolean): void {
    for (let c = 0; c < s.cols; c += 2) {
      const m = s.h[c] + (c + 1 < s.cols ? s.h[c + 1] : 0);
      if (m <= 0) continue;
      const visible = s.vis[c] === 1 || (c + 1 < s.cols && s.vis[c + 1] === 1);
      if (!(releaseVisible && visible && this.loose.add(LOOSE_GRAIN, colX(s, c), surfaceY(s, c),
        (this.rng() - 0.5) * 60, -20 - this.rng() * 40, 1 + this.rng() * 1.5, m, 0.95))) {
        this.stats.massRemoved += m;
      }
    }
    s.h.fill(0); s.fresh.fill(0);
    this.calmUntil.delete(s);
    this.surfaces.delete(s.id);
    const i = this.surfaceList.indexOf(s);
    if (i >= 0) this.surfaceList.splice(i, 1);
    this.geometryDirty = true;
  }

  private applySpills(s: SnowSurface, left: number, top: number, width: number, cornerR: number): void {
    const oldVis = s.vis;
    const oldLeft = s.left;
    this.spills.length = 0;
    reshape(s, left, top, width, cornerR, this.spills);
    for (const sp of this.spills) {
      const oc = Math.floor((sp.x - oldLeft) / COLUMN);
      const visible = oc >= 0 && oc < oldVis.length && oldVis[oc] === 1;
      if (!visible || !this.loose.add(LOOSE_GRAIN, sp.x, sp.y, (this.rng() - 0.5) * 40, -10 - this.rng() * 20,
        1 + this.rng() * 1.4, sp.mass, 0.95)) {
        this.stats.massRemoved += sp.mass;
      }
    }
    this.geometryDirty = true;
  }

  /** Release a fraction of the snow (window jerked) as falling grains. */
  private shed(s: SnowSurface, f: number, vx: number, vy: number): void {
    for (let c = 0; c + 1 < s.cols; c += 2) {
      if (!s.vis[c] || this.loose.full) continue;
      const m = take(s, c, s.h[c] * f) + take(s, c + 1, s.h[c + 1] * f);
      if (m <= 0) continue;
      this.loose.add(LOOSE_GRAIN, colX(s, c), surfaceY(s, c), vx + (this.rng() - 0.5) * 50,
        vy - this.rng() * 40, 1 + this.rng() * 1.4, m, 0.95);
    }
  }

  private rebuildGeometry(): void {
    this.geometryDirty = false;
    this.exposureDirty = true;
    // Ground: hidden where any window or the taskbar covers the bottom edge.
    const g = this.surfaces.get(SURFACE_ID_GROUND);
    if (g) {
      const blockers = this.taskbar
        ? [...this.blockers, { x: this.taskbar.left, y: this.taskbar.top, w: this.taskbar.right - this.taskbar.left, h: this.taskbar.bottom - this.taskbar.top }]
        : this.blockers;
      updateVisibility(g, subtractAll({ x: 0, y: g.top - 96, w: g.width, h: 96 }, blockers));
    }
    // Taskbar is topmost: never occluded by application windows.
    const tb = this.surfaces.get(SURFACE_ID_TASKBAR);
    if (tb) {
      // A free-standing Dock: room beside its ends and down its rounded corners for the tips.
      const pad = hasFreeEnds(tb) ? 8 : 0, below = hasFreeEnds(tb) ? tb.cornerR + 2 : 0;
      updateVisibility(tb, [{ x: tb.left - pad, y: tb.top - 96, w: tb.width + 2 * pad, h: 96 + below }]);
    }
    let minX = 0, maxX = this.viewW;
    for (const s of this.surfaceList) {
      minX = Math.min(minX, s.left);
      maxX = Math.max(maxX, s.left + s.cols * COLUMN);
    }
    this.index.rebuild(this.surfaceList, Math.max(-4000, minX), Math.min(maxX, this.viewW + 4000));
    this.physics.markStaticDirty();
    this.refreshSuspended();
    this.pruneBanks();
  }

  private stepFlakes(dt: number, W: number, H: number, speedMul: number, sm: number): void {
    const f = this.flakes;
    const target = this.flakesEnabled ? Math.min(targetFlakeCount(this.params.intensity), MAX_FLAKES) : 0;
    if (target !== f.n || Math.abs(sm - this.flakeSm) > 0.01) {
      const prev = f.n;
      for (let i = prev; i < target; i++) this.spawnFlake(i, W, H, prev === 0, sm, true);
      if (Math.abs(sm - this.flakeSm) > 0.01) for (let i = 0; i < Math.min(prev, target); i++) f.size[i] = lerp(1.4, 10, f.depth[i]) * sm;
      f.n = target;
      this.flakeSm = sm;
      if (target > prev) f.sortByDepth();
    }
    const acc = this.params.accumulation;
    const windPx = this.windPx;
    const ws = this.params.windStrength / 100;
    const t = this.time;
    // Real snow does not sway on a private sine: neighbouring flakes ride the same eddies
    // (the slow gusts are already in windPx). The eddy field drifts downwind, and each depth
    // layer samples it at its own offset (parallax). Eddies and flutter are zero-mean, so the
    // mean lateral speed stays windPx (the shelter map relies on it).
    const eddyAmp = 22 + 50 * ws;
    const drift = windPx * t * 0.6;
    // Cursor play: a moving cursor parts the falling snow and drags it along.
    let push = false;
    const pcx = this.cursorX, pcy = this.cursorY, PR = FLAKE_PUSH_RADIUS;
    let pvx = 0, pvy = 0;
    if (this.cursorPlay || this.playMode) {
      this.computeVelocity();
      pvx = this.velX; pvy = this.velY;
      push = pvx * pvx + pvy * pvy > SWEEP_MIN_SPEED * SWEEP_MIN_SPEED;
    }
    const pushK = Math.min(1, Math.hypot(pvx, pvy) / 600) * dt * 60;
    for (let i = 0; i < f.n; i++) {
      if (push) {
        const dx = f.x[i] - pcx, dy = f.y[i] - pcy;
        const d2 = dx * dx + dy * dy;
        if (d2 < PR * PR && d2 > 0.01) {
          const d = Math.sqrt(d2), k = (1 - d / PR) * (0.4 + 0.6 * f.depth[i]);
          f.x[i] += (dx / d) * k * 12 * pushK;
          f.y[i] += (dy / d) * k * 9 * pushK;
          f.vx[i] += (pvx * 0.5 - f.vx[i]) * k * 0.25;
        }
      }
      f.phase[i] += f.swayRate[i] * dt;
      const ph = f.phase[i];
      const d = f.depth[i];
      const nx = (f.x[i] - drift) / EDDY_PX, ny = f.y[i] / EDDY_PX + d * 4.3;
      const ex = noise3(nx, ny, t * EDDY_TIME);
      const ey = noise3(nx + 17.3, ny - 5.1, t * EDDY_TIME);
      // Flutter: a small zig-zag of the flake itself (two incommensurate rates, not one sine).
      const flutter = f.swayAmt[i] * (Math.cos(ph) + 0.35 * Math.cos(ph * 2.31 + 1.3)) * 14;
      const target = windPx + ex * eddyAmp * (0.55 + 0.9 * d) + flutter;
      const k = Math.min(1, dt / f.tau[i]);
      f.vx[i] += (target - f.vx[i]) * k;
      f.vy[i] = f.fall[i] * speedMul * (1 + 0.22 * ey) + f.size[i] * (1 + 0.12 * Math.sin(ph * 1.3)) * 0.08;
      f.rot[i] += (f.spin[i] + f.vx[i] * 0.004) * dt;
      const prevY = f.y[i];
      f.x[i] += f.vx[i] * dt;
      f.y[i] += f.vy[i] * dt * 60;
      if (f.x[i] < -16) f.x[i] = W + 14;
      else if (f.x[i] > W + 16) f.x[i] = -14;

      const half = f.size[i] * 0.5;
      if (acc) {
        const x = f.x[i];
        const prevBottom = prevY + half, bottom = f.y[i] + half;
        let landed = false;
        for (const s of this.index.query(x)) {
          const c = colAt(s, x);
          if (c < 0 || c >= s.cols || !s.vis[c]) continue;
          const sy = surfaceY(s, c);
          if (prevBottom <= sy + 0.5 && bottom >= sy) {
            // Hidden over a large window: the flake passes without landing.
            if (this.suspendRegions.length && (this.suspendedSurfaces.has(s) || this.isSuspendedAt(x, sy))) continue;
            // A saturated ledge still intercepts the flake (it never falls
            // through a window); the surplus simply blows off and is not added.
            // A flake that swayed sideways deep under a sheltering window was
            // caught by that window first: only the shelter margin receives drift.
            const reaches = s.exposure[c] > 0 || this.rng() < driftReach(s.drift[c], this.windNorm);
            if (reaches && s.h[c] < s.cap[c] * LAND_SLACK) {
              const amount = depositPrecip(s, x, Math.PI * f.size[i] * f.size[i] * DEPOSITION / (COLUMN * COLUMN)
                * (s.kind === 'ground' ? 1 : 0.5));
              this.stats.massAdded += amount;
              this.onDeposit?.(s, x, amount, 'flake');
            }
            landed = true;
            break;
          }
        }
        if (landed) { this.respawnFlake(i, W, sm); continue; }
      }
      if (f.y[i] > H + f.size[i]) this.respawnFlake(i, W, sm);
    }
  }

  private spawnFlake(i: number, W: number, H: number, scatter: boolean, sm: number, newDepth: boolean): void {
    const f = this.flakes, r = this.rng;
    if (newDepth) {
      const depth = Math.pow(r(), 1.6);
      f.depth[i] = depth;
      f.fall[i] = lerp(0.5, 2.2, depth);
      f.alpha[i] = lerp(0.30, 0.90, depth);
      f.soft[i] = lerp(0.75, 0.95, depth);
    }
    const depth = f.depth[i];
    f.size[i] = lerp(1.4, 10, depth) * sm;
    f.x[i] = r() * (W + 60) - 30;
    f.y[i] = scatter ? r() * H : -r() * 60 - f.size[i];
    f.vx[i] = 0; f.vy[i] = 0;
    f.phase[i] = r() * Math.PI * 2;
    f.swayRate[i] = lerp(0.5, 1.4, r());
    f.swayAmt[i] = lerp(0.4, 1.4, r()) * (1 + 1.6 * depth);
    f.rot[i] = r() * Math.PI * 2;
    f.spin[i] = (r() < 0.5 ? -1 : 1) * lerp(0.2, 1.6, r());
    f.shape[i] = Math.floor(r() * 4);
    f.tau[i] = lerp(0.25, 0.6, r());
  }

  /** Recycle a flake to the top, keeping its depth slot (order stays sorted). */
  private respawnFlake(i: number, W: number, sm: number): void {
    this.spawnFlake(i, W, 0, false, sm, false);
  }

  /** Extra height a packed shovel bank may keep above the cap at column c. */
  private allowAt(s: SnowSurface, c: number): number {
    const a = this.bankAllow.get(s);
    return a && a.length === s.cols ? a[c] : 0;
  }

  /** Drop bank allowances of surfaces that were removed or resized. */
  private pruneBanks(): void {
    if (!this.bankAllow.size) return;
    for (const [s, a] of this.bankAllow) {
      const live = this.surfaces.get(s.id) === s || this.parked.get(s.id)?.s === s;
      if (a.length !== s.cols || !live) this.bankAllow.delete(s);
    }
  }

  private overflow(s: SnowSurface): void {
    // Just restored / resumed: excess stays put (or flows to a neighbour) for a moment.
    const calm = this.isCalm(s);
    let budget = 6;
    const fwd = (this.stats.steps & 1) === 0;   // alternate sweep direction: no left/right bias
    for (let k = 0; k < s.cols && budget > 0; k++) {
      const c = fwd ? k : s.cols - 1 - k;
      const ex = s.h[c] - s.cap[c] - this.allowAt(s, c);
      if (ex <= 0.4 || !s.vis[c] || this.loose.full) continue;
      // Excess flows to a neighbour that still has room; when the ledge is
      // full there, it tumbles off the FRONT edge of the ledge as a small grain
      // and falls in front of the window (released just below the ledge line,
      // so it can never land back on the same ledge). At a window's tapered end
      // this is how a drift that outgrows its tip loses the surplus: as small
      // grains (about SHED_GRAIN each), never as one clump.
      const l = c > 0 ? s.cap[c - 1] - s.h[c - 1] : -Infinity;
      const r = c + 1 < s.cols ? s.cap[c + 1] - s.h[c + 1] : -Infinity;
      const to = l >= r ? c - 1 : c + 1;
      const room = Math.max(l, r);
      if (room > 0.05 && to >= 0 && to < s.cols) {
        const m = take(s, c, Math.min(ex, room)); s.h[to] += m; s.fresh[to] += m;
      } else if (s.kind === 'window' && !calm) {
        // The whole surplus leaves at once (the column is back at its cap, so a slow creep
        // cannot tip it over again a moment later), split into small grains.
        const n = Math.min(4, Math.ceil(ex / SHED_GRAIN));
        const m = take(s, c, Math.min(ex, n * SHED_GRAIN));
        for (let k = 0; k < n; k++) {
          if (!this.loose.add(LOOSE_GRAIN, colX(s, c) + (this.rng() - 0.5) * COLUMN, s.top + 1.5 + k * 0.7,
            (this.rng() - 0.5) * 30 + this.windPx * 0.3, 20 + this.rng() * 40, 0.8 + this.rng() * 1.2, m / n, 0.95)) {
            deposit(s, colX(s, c), m / n);
          }
        }
        budget--;
      } else if (s.kind !== 'ground' && !calm) {
        const m = take(s, c, ex);
        this.loose.add(LOOSE_GRAIN, colX(s, c) + (this.rng() - 0.5) * COLUMN, s.top + 1.5,
          (this.rng() - 0.5) * 30 + this.windPx * 0.3, 20 + this.rng() * 40, 0.8 + this.rng() * 1.2, m, 0.95);
        budget--;
      }
    }
  }

  private avalancheSpray(s: SnowSurface, c: number, amount: number): void {
    const n = Math.min(3, Math.ceil(amount));
    for (let k = 0; k < n; k++) this.puff(colX(s, c), surfaceY(s, c), 0.8);
  }

  /** Visual-only powder puff (no mass). */
  private puff(x: number, y: number, speedMul: number): void {
    const ang = -Math.PI / 2 + (this.rng() - 0.5) * Math.PI * 1.3;
    const spd = (30 + this.rng() * 150) * speedMul;
    this.loose.add(LOOSE_POWDER, x, y, Math.cos(ang) * spd + (this.rng() - 0.5) * 70,
      Math.sin(ang) * spd - 18, 0.4 + this.rng() * 1.4, 0, 0.5 + this.rng() * 0.4);
  }

  /**
   * Launch `mass` of displaced snow as an airborne grain (it lands and is
   * re-deposited); a visual powder puff accompanies it. If the particle pool
   * is full the snow is put straight back, so nothing ever disappears.
   */
  private launch(s: SnowSurface, c: number, mass: number, vx: number, vy: number): void {
    if (mass <= 0) return;
    const x = colX(s, c), y = surfaceY(s, c) - 1;
    if (!this.loose.add(LOOSE_GRAIN, x, y, vx, vy, 1 + Math.min(1.6, Math.sqrt(mass) * 0.5), mass, 0.95)) {
      deposit(s, x, mass);
    }
    if (this.rng() < 0.5) this.puff(x, y, 0.5);
  }

  /**
   * Clear-snow brush. Snow under the brush (strongest in the middle, soft rim)
   * is pushed ahead in the drag direction and banked just past the brush's
   * leading edge as a pile; ~12 % sprays up as powder grains that land again.
   * Past the end of a ledge it falls off as grains. Mass is only moved.
   */
  private shovel(cx: number, cy: number, velX: number, dt: number): void {
    if (Math.abs(velX) < 20) return;                         // a resting brush never digs
    const R = brushRadius(this.play.brushSize);
    const dir = Math.sign(velX);
    const rate = clamp(Math.abs(velX) / 500, 0.12, 0.6) * Math.min(1, dt * 60);
    const [b0, b1] = this.index.range(cx - R - 8, cx + R + 8);
    const stamp = ++this.stampCounter;
    for (let bi = b0; bi <= b1; bi++) {
      for (const s of this.index.bucket(bi)) {
        if (s.stamp === stamp) continue;
        s.stamp = stamp;
        if (this.suspendedSurfaces.has(s)) continue;
        const c0 = Math.max(0, colAt(s, cx - R)), c1 = Math.min(s.cols - 1, colAt(s, cx + R));
        let moved = 0;
        for (let c = c0; c <= c1; c++) {
          if (!s.vis[c] || s.h[c] < 0.05) continue;
          if (cy < surfaceY(s, c) - R * 0.6 || cy > s.top + R * 0.35) continue;   // brush must touch the pile
          const d = Math.abs(colX(s, c) - cx) / R;
          if (d >= 1) continue;
          moved += take(s, c, s.h[c] * Math.min(1, rate * (1.15 - d * d)));
        }
        if (moved <= 0) continue;
        const powder = moved * 0.12, bank = moved - powder;
        const edgeX = cx + dir * (R + COLUMN * 2);
        const edgeC = colAt(s, edgeX);
        if (edgeC >= 0 && edgeC < s.cols && s.vis[edgeC]) {
          deposit(s, edgeX - dir * COLUMN * 2, bank * 0.3);
          deposit(s, edgeX, bank * 0.45);
          deposit(s, edgeX + dir * COLUMN * 2, bank * 0.25);
          // The bank is packed: let it stand up to 80 % above the drift cap.
          // A tent with angle-of-repose flanks around the bank's peak: whatever
          // shape relaxation gives the bank stays inside it (no trickle).
          let a = this.bankAllow.get(s);
          if (!a || a.length !== s.cols) { a = new Float32Array(s.cols); this.bankAllow.set(s, a); }
          let peak = 0;
          for (let k = Math.max(0, edgeC - 6); k <= Math.min(s.cols - 1, edgeC + 6); k++) peak = Math.max(peak, s.h[k] - s.cap[k]);
          peak = Math.min(peak + 0.5, s.capScale * 0.8);
          const flank = REPOSE * COLUMN * 0.9;                       // px per column, a bit flatter than repose
          const span = Math.ceil(peak / flank) + 6;
          for (let k = Math.max(0, edgeC - span); k <= Math.min(s.cols - 1, edgeC + span); k++) {
            a[k] = Math.max(a[k], peak - Math.max(0, Math.abs(k - edgeC) - 4) * flank);
          }
        } else {
          // Pushed off the end of the ledge: it falls as a few clumps.
          const endC = dir > 0 ? Math.min(s.cols - 1, c1) : Math.max(0, c0);
          for (let k = 0; k < 3; k++) this.launch(s, endC, bank / 3, velX * 0.25 + dir * 30, -20 - this.rng() * 30);
        }
        this.launch(s, Math.max(0, Math.min(s.cols - 1, colAt(s, cx))), powder, velX * 0.3, -50 - this.rng() * 50);
      }
    }
  }

  private stepInteraction(dt: number): void {
    const cx = this.cursorX, cy = this.cursorY;
    // Normal mode, "Play with snow": sweep, or roll the held snowball.
    if (!this.playMode && this.cursorPlay) {
      if (this.carry.active) { this.rollCarry(); return; }
      if (cx < -100 || cx > this.viewW + 100) return;
      if (this.suspendRegions.length && this.isSuspendedAt(cx, cy)) return;
      this.computeVelocity();
      this.sweep(cx, cy, this.velX, this.velY, dt);
      return;
    }
    if (cx < -100 || cx > this.viewW + 100) return;
    if (this.suspendRegions.length && this.isSuspendedAt(cx, cy)) return;
    this.computeVelocity();
    const velX = this.velX;
    const sps = this.play;

    // Shovel tool: only a held, moving brush moves snow (hover never ploughs,
    // and it never gathers snowballs).
    if (this.playMode && this.tool === 'shovel') {
      if (this.shovelActive) this.shovel(cx, cy, velX, dt);
      return;
    }

    // Hover push: plough snow sideways (play mode: every surface; otherwise
    // only the ground, as before). Mass is moved, never deleted.
    if (!this.carry.active && Math.abs(velX) > 30) {
      const curIntMul = this.playMode ? 0.2 + (sps.cursorIntensity / 100) * 1.2 : 0.6;
      const R = 80;
      const dir = Math.sign(velX);
      const pushForce = Math.min(Math.abs(velX) * 0.0025, 0.08) * curIntMul * (dt * 60);
      const [b0, b1] = this.index.range(cx - R, cx + R);
      const stamp = ++this.stampCounter;
      for (let bi = b0; bi <= b1; bi++) {
        for (const s of this.index.bucket(bi)) {
          if (s.stamp === stamp) continue;
          s.stamp = stamp;
          if (!this.playMode && s.kind !== 'ground') continue;
          const c0 = Math.max(0, colAt(s, cx - R)), c1 = Math.min(s.cols - 1, colAt(s, cx + R));
          let airborne = 0, airCol = -1;
          for (let c = c0; c <= c1; c++) {
            if (!s.vis[c] || s.h[c] < 0.5) continue;
            const dist = Math.abs(colX(s, c) - cx);
            if (dist >= R) continue;
            if (cy < surfaceY(s, c) - R * 0.45 || cy > s.top + 8) continue;
            const moved = take(s, c, s.h[c] * (1 - dist / R) * pushForce);
            if (moved <= 0) continue;
            const air = moved * (Math.abs(velX) > 150 ? 0.08 : 0.03);
            deposit(s, colX(s, Math.max(0, Math.min(s.cols - 1, c + dir * 3))), moved - air);
            airborne += air; airCol = c;
            if (airborne > 1.5) {
              this.launch(s, c, airborne, velX * 0.35 + (this.rng() - 0.5) * 40, -Math.abs(velX) * 0.12 - this.rng() * 40);
              airborne = 0;
            }
            if (Math.abs(velX) > 150 && this.rng() < 0.03) this.puff(colX(s, c), surfaceY(s, c), 0.5);
          }
          if (airborne > 0 && airCol >= 0) deposit(s, colX(s, airCol), airborne);
        }
      }
    }

    // Carried snowball: gathers snow it touches; once full it carves a trench
    // and throws the excavated snow aside (digging).
    const carry = this.carry;
    carry.orbit += dt * 3.5;
    if (!carry.active) return;
    const maxR = lerp(10, 35, sps.maxBallSize / 100);
    const maxMass = (maxR - 3) / 0.12;
    const sens = 0.5 + (sps.gatherSensitivity / 100) * 1.5;
    const reach = carry.r + 8;
    const [b0, b1] = this.index.range(carry.x - reach, carry.x + reach);
    const stamp = ++this.stampCounter;
    for (let bi = b0; bi <= b1; bi++) {
      for (const s of this.index.bucket(bi)) {
        if (s.stamp === stamp) continue;
        s.stamp = stamp;
        const c0 = Math.max(0, colAt(s, carry.x - reach)), c1 = Math.min(s.cols - 1, colAt(s, carry.x + reach));
        for (let c = c0; c <= c1; c++) {
          if (!s.vis[c] || s.h[c] <= 0) continue;
          const sy = surfaceY(s, c);
          if (carry.y + carry.r + 10 < sy || carry.y - carry.r - 30 > s.top) continue;
          const got = take(s, c, 0.4 * dt * 60 * sens);
          if (got <= 0) continue;
          const room = maxMass - carry.mass;
          if (room > 0) {
            const keep = Math.min(room, got);
            carry.mass += keep;
            if (got > keep) this.launch(s, c, got - keep, (this.rng() - 0.5) * 120, -60 - this.rng() * 80);
          } else {
            this.launch(s, c, got, (c < colAt(s, carry.x) ? -1 : 1) * (40 + this.rng() * 80), -50 - this.rng() * 90);
          }
        }
      }
    }
    carry.r = Math.min(maxR, 3 + carry.mass * 0.12);
  }

  private addBall(b: Ball): void {
    if (this.balls.length >= MAX_BALLS) {
      // Too many bodies in flight: settle the oldest chunk onto the nearest surface.
      const old = this.balls.find(o => o.kind === CHUNK && o.alive);
      if (old) this.settleBall(old, null, old.x);
    }
    this.balls.push(b);
    this.physics.add(b);
  }

  private killBall(b: Ball): void {
    b.alive = false;
    this.physics.remove(b);
  }

  /** Put a ball's mass back into the heightfield (surface hit or the one below). */
  private settleBall(b: Ball, s: SnowSurface | null, x: number): void {
    let target = s;
    if (!target) {
      for (const cand of this.index.query(x)) {
        const c = colAt(cand, x);
        if (c >= 0 && c < cand.cols && cand.vis[c] && surfaceY(cand, c) >= b.y - b.r) { target = cand; break; }
      }
    }
    if (b.roll) for (let k = 0; k < 4; k++) this.puff(x, b.y + b.r, 0.45);
    if (target) deposit(target, x, b.mass);
    else if (!this.loose.add(LOOSE_GRAIN, b.x, b.y, b.vx * 0.5, b.vy * 0.5, 1.6, b.mass, 0.95)) this.stats.massLost += b.mass;
    b.mass = 0;
    this.killBall(b);
  }

  onBallContact(b: Ball, s: SnowSurface, x: number, y: number, speed: number): void {
    const impactMul = 0.5 + (this.play.impactIntensity / 100) * 1.5;
    const c = colAt(s, x);
    if (b.kind === BALL) {
      // A rolled snowball that lands gently rolls on (and comes to rest on the drift).
      if (b.roll && b.vy < SETTLE_SPEED && speed < SETTLE_SPEED * 6) {
        if (!b.rolling) {
          b.rolling = true;
          if (b.vy > 60) for (let k = 0; k < 2; k++) this.puff(x, y, 0.4);
        }
        b.vy = 0;
        b.velChanged = true;
        return;
      }
      if (speed < SETTLE_SPEED) {
        for (let k = 0; k < 3; k++) this.puff(x, y, 0.4);
        this.settleBall(b, s, x);
        return;
      }
      // Fragmentation: 35 % packs into the surface, 45 % flies on as chunks,
      // 20 % bursts into grains. Total mass is preserved.
      const total = b.mass;
      const direct = total * 0.35, chunkMass = total * 0.45, grainMass = total - direct - chunkMass;
      deposit(s, x, direct);
      const n = clamp(Math.round((2 + b.r / 7) * impactMul), 2, 6);
      const lift = clamp(speed / 400, 0.5, 1.5);
      for (let k = 0; k < n; k++) {
        const m = chunkMass / n;
        const r = 1.6 + Math.sqrt(m) * 0.55;
        const ch = makeBall(CHUNK, x + (this.rng() - 0.5) * b.r, y - r - 1,
          b.vx * 0.25 + (this.rng() - 0.5) * 160 * impactMul,
          -(60 + this.rng() * 140) * impactMul * lift, r, m, (this.rng() - 0.5) * 10);
        this.addBall(ch);
      }
      const ng = clamp(Math.round((6 + 14 * (impactMul - 0.5)) * Math.max(0.6, b.r / 15)), 4, 24);
      for (let k = 0; k < ng; k++) {
        const ang = -Math.PI + this.rng() * Math.PI;
        const spd = (30 + this.rng() * 90) * impactMul;
        if (!this.loose.add(LOOSE_GRAIN, x + (this.rng() - 0.5) * b.r, y - 1, Math.cos(ang) * spd,
          -Math.abs(Math.sin(ang)) * spd * 0.6 - 20, 0.7 + this.rng() * 1.3, grainMass / ng, 0.95)) {
          deposit(s, x, grainMass / ng);
        }
      }
      for (let k = 0; k < Math.round(5 * impactMul); k++) this.puff(x, y, impactMul);
      b.mass = 0;
      this.killBall(b);
      return;
    }
    // Chunk
    if (speed > CHUNK_BREAK_SPEED) {
      const ng = 4;
      for (let k = 0; k < ng; k++) {
        if (!this.loose.add(LOOSE_GRAIN, x, y - 1, (this.rng() - 0.5) * 120, -40 - this.rng() * 60,
          0.8 + this.rng(), b.mass / ng, 0.95)) deposit(s, x, b.mass / ng);
      }
      this.puff(x, y, 0.6);
      b.mass = 0;
      this.killBall(b);
    } else if (speed > 90 && b.bounces < 1 && c >= 0) {
      b.bounces++;
      b.vy = -Math.abs(b.vy) * 0.35;
      b.vx *= 0.6;
      b.velChanged = true;
      this.puff(x, y, 0.3);
    } else {
      this.settleBall(b, s, x);
    }
  }

  onBallLost(b: Ball): void {
    this.stats.massLost += b.mass;
    b.mass = 0;
    this.killBall(b);
  }

  private stepBalls(dt: number): void {
    let w = 0;
    for (let i = 0; i < this.balls.length; i++) {
      const b = this.balls[i];
      if (!b.alive) continue;
      if (this.play.trailEnabled && b.kind === BALL) pushTrail(b);
      // Chunks resting on something (Rapier contact) for a while settle into snow.
      if (Math.hypot(b.vx, b.vy) < 15) b.rest += dt; else b.rest = 0;
      // A rolled snowball sits on the drift for a moment before it packs into it.
      if (b.rest > (b.roll ? 1.2 : 0.4)) { this.settleBall(b, null, b.x); continue; }
      this.balls[w++] = b;
    }
    this.balls.length = w;
  }

  private stepLoose(dt: number, W: number, H: number): void {
    const L = this.loose;
    const gDrag = Math.pow(0.985, dt * 60), pDrag = Math.pow(0.96, dt * 60);
    let i = 0;
    while (i < L.n) {
      const powder = L.kind[i] === LOOSE_POWDER;
      const prevBottom = L.y[i] + L.size[i] * 0.5;
      if (powder) {
        L.vy[i] += POWDER_GRAVITY * dt; L.vx[i] *= pDrag; L.vy[i] *= pDrag;
        if (L.mass[i] === 0) {
          L.life[i] -= (0.018 + 0.028 * (i % 7) / 7) * dt * 60;
          if (L.life[i] <= 0) { L.remove(i); continue; }
        }
      } else {
        L.vy[i] += LOOSE_GRAVITY * dt; L.vx[i] *= gDrag;
      }
      L.x[i] += L.vx[i] * dt;
      L.y[i] += L.vy[i] * dt;
      const x = L.x[i];
      if (x < -40 || x > W + 40 || L.y[i] > H + 40) {
        this.stats.massLost += L.mass[i];
        L.remove(i); continue;
      }
      if (L.vy[i] > 0) {
        const bottom = L.y[i] + L.size[i] * 0.5;
        let landed = false;
        for (const s of this.index.query(x)) {
          const c = colAt(s, x);
          if (c < 0 || c >= s.cols || !s.vis[c]) continue;
          const sy = surfaceY(s, c);
          if (prevBottom <= sy + 0.5 && bottom >= sy) {
            // Hidden over a large window: the flake passes without landing.
            if (this.suspendRegions.length && (this.suspendedSurfaces.has(s) || this.isSuspendedAt(x, sy))) continue;
            if (L.mass[i] > 0) { deposit(s, x, L.mass[i]); this.onDeposit?.(s, x, L.mass[i], 'loose'); }
            landed = true;
            break;
          }
        }
        if (landed) { L.remove(i); continue; }
      }
      i++;
    }
  }

  /**
   * Corner radius of a window's top corners: Windows 11 rounds floating windows by about
   * 8 px, macOS by about 10 px; a maximized window has square corners.
   */
  static cornerRadiusFor(isMaximized: boolean, mac = false): number {
    return isMaximized ? 0 : mac ? MAC_CORNER_RADIUS : CORNER_RADIUS;
  }
}
