/**
 * Snow for the Skypaw website: a single-surface port of the app's snow
 * (src/snow/simulation.ts, surface.ts, balls.ts, cursorPlay.ts, render.ts).
 *
 *   • falling flakes with depth classes, shared eddies and flutter (same look and
 *     sprite atlas as the app);
 *   • a heightfield drift along the ground line: deposition, angle-of-repose
 *     relaxation, peak rounding, wind creep, compaction (fresh top layer);
 *   • cursor sweep: a moving pointer pushes the drift aside, banks it and throws
 *     a share up as grains with powder puffs, and parts the falling flakes;
 *   • press-and-hold on the drift rolls a snowball that picks up snow; let go to
 *     drop it (it rolls on) or flick to throw it (it bursts into chunks and grains).
 *
 * Everything is preallocated at construction / resize; the step and draw loops
 * allocate nothing. Coordinates are CSS px.
 */
import { clamp, lerp, makeSprite, noise3, seededRng, type EffectSystem, type PointerPhase, type Rng, type SpriteCanvas, type Tuning } from './core.ts';

// ── constants (from src/snow/constants.ts and cursorPlay.ts) ─────────────────
const COLUMN = 2;
const MAX_FLAKES = 520;
const MAX_LOOSE = 900;
const MAX_BALLS = 48;
const REPOSE = 0.8, ROUNDING = 0.15, DEPOSITION = 1.1;
const DEPO_W0 = 0.0625, DEPO_W1 = 0.25, DEPO_W2 = 0.375;
const LAND_SLACK = 0.98, COMPACTION_TAU = 18, SALTATION_RATE = 0.22, FINE_PRECIP = 0.05;
const GRAVITY = 420, AIR_DRAG = 0.998, LOOSE_GRAVITY = 900, POWDER_GRAVITY = 120;
const SETTLE_SPEED = 140, CHUNK_BREAK_SPEED = 260, AVALANCHE_T = 0.9;
const SWEEP_RADIUS = 34, SWEEP_MIN_SPEED = 40, SWEEP_MAX_RATE = 0.45, SWEEP_FULL_SPEED = 900, SWEEP_AIRBORNE = 0.22;
const FLAKE_PUSH_RADIUS = 70;
const ROLL_R0 = 3, ROLL_K = 2, ROLL_MAX_R = 28, ROLL_SCOOP = 5, ROLL_PICKUP = 0.6, ROLL_THROW = 0.7, ROLL_MAX_SPEED = 900;
const ROLL_FRICTION = 0.975;
// A press counts as "on the pile" this close to real snow (a little more generous than the
// app's desktop values: fingers and trackpads on a web page).
const PRESS_REACH_X = 14, PRESS_ABOVE = 22, PRESS_BELOW = 10, PRESS_MIN_H = 1.5;
const EDDY_PX = 380, EDDY_TIME = 0.16;
const HIST = 12, CURSOR_STALE_S = 0.15, VEL_WINDOW_S = 0.12;
const TRAIL_LEN = 7;
const BALL = 0, CHUNK = 1;
const GRAIN = 0, POWDER = 1;
/** Reference viewport for flake counts (the app's counts are for a full desktop). */
const REF_AREA = 1920 * 1080;

const rollRadius = (mass: number) => Math.min(ROLL_MAX_R, Math.sqrt(ROLL_R0 * ROLL_R0 + ROLL_K * Math.max(0, mass)));
const ROLL_MAX_MASS = (ROLL_MAX_R * ROLL_MAX_R - ROLL_R0 * ROLL_R0) / ROLL_K;

/** The app's density curve: intensity 0–100 → 0–500 flakes on a full desktop. */
export function targetFlakeCount(intensity: number): number {
  const d = [0, 60, 160, 320, 500];
  const t = clamp(intensity, 0, 100) / 100;
  const seg = Math.min(3, Math.floor(t * 4));
  return Math.round(lerp(d[seg], d[seg + 1], (t * 4) - seg));
}

/** Settled snow palette (opaque, as in the app). */
const C = {
  fresh: '#ffffff', bodyTop: '#f7f9fc', bodyMid: '#e7edf4', bodyBase: '#cfd9e5', rim: '#b7c3d0',
  grain: '#f3f6f9', ballLit: '#ffffff', ballMid: '#eef2f6', ballDark: '#d3dbe3',
} as const;

interface Ball {
  alive: boolean; kind: number;
  x: number; y: number; vx: number; vy: number; r: number; mass: number;
  angle: number; spin: number; rest: number; bounces: number;
  roll: boolean; rolling: boolean;
  trail: Float32Array; trailN: number; trailHead: number;
  /** Index of a ledge this body ignores (snow shaken off a ledge falls past it). */
  skip: number;
}

const newBall = (): Ball => ({
  alive: false, kind: BALL, x: 0, y: 0, vx: 0, vy: 0, r: 0, mass: 0, angle: 0, spin: 0, rest: 0, bounces: 0,
  roll: false, rolling: false, trail: new Float32Array(TRAIL_LEN * 2), trailN: 0, trailHead: 0, skip: -1,
});

/**
 * A ledge: a short flat top above the ground line where snow also settles (the top
 * edge of a button, a window, an icon). CSS px relative to the canvas, like the ground.
 * The website's stand-in for the app's window-top surfaces (src/snow/surface.ts).
 */
export interface LedgeRect { x0: number; x1: number; y: number; /** tallest cap, px (default 10) */ maxH?: number }

interface Ledge {
  x0: number; y: number; n: number; maxH: number;
  h: Float32Array; fresh: Float32Array; cap: Float32Array;
  grad: CanvasGradient | null; gradKey: number;
}
const DROP = 2;
/** Ledge snow fills about as fast as the ground drift, relative to its smaller cap. */
const LEDGE_DEPOSIT = 0.35;

// ── sprites (from src/snow/render.ts) ────────────────────────────────────────
const SPRITE = 64, S_POINT = 0, S_SOFT = 1, S_BOKEH = 2;
const BALL_CELL = 160, BALL_CX = 80, BALL_CY = 74, BALL_R = 56;

function softDisc(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, x: number, y: number, r: number, stops: [number, string][]): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  g.fillStyle = gr;
  g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill();
}

function buildFlakeAtlas(): SpriteCanvas | null {
  return makeSprite(SPRITE * 3, SPRITE, (g) => {
    const R = SPRITE / 2;
    softDisc(g, R, R, R, [[0, 'rgba(255,255,255,1)'], [0.42, 'rgba(252,253,255,0.96)'], [0.7, 'rgba(240,246,255,0.30)'], [1, 'rgba(232,242,255,0)']]);
    const mx = SPRITE + R;
    softDisc(g, mx, R, R, [[0, 'rgba(36,52,74,0)'], [0.55, 'rgba(36,52,74,0.10)'], [0.8, 'rgba(36,52,74,0.06)'], [1, 'rgba(36,52,74,0)']]);
    softDisc(g, mx, R, R * 0.92, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,0.96)'], [0.5, 'rgba(246,250,255,0.5)'], [0.72, 'rgba(236,244,255,0.12)'], [1, 'rgba(232,242,255,0)']]);
    softDisc(g, 2 * SPRITE + R, R, R, [[0, 'rgba(255,255,255,0.86)'], [0.5, 'rgba(250,252,255,0.74)'], [0.78, 'rgba(242,248,255,0.36)'], [1, 'rgba(236,244,255,0)']]);
  });
}

function buildBallSprite(): SpriteCanvas | null {
  return makeSprite(BALL_CELL, BALL_CELL, (g) => {
    const R = BALL_R, x = BALL_CX, y = BALL_CY;
    g.save();
    g.translate(x, y + R * 0.9); g.scale(1, 0.26);
    const sh = g.createRadialGradient(0, 0, 0, 0, 0, R * 1.05);
    sh.addColorStop(0, 'rgba(46,66,92,0.30)'); sh.addColorStop(0.6, 'rgba(46,66,92,0.12)'); sh.addColorStop(1, 'rgba(46,66,92,0)');
    g.fillStyle = sh; g.beginPath(); g.arc(0, 0, R * 1.05, 0, Math.PI * 2); g.fill();
    g.restore();
    const body = g.createRadialGradient(x - R * 0.38, y - R * 0.42, R * 0.05, x, y, R);
    body.addColorStop(0, C.ballLit); body.addColorStop(0.45, C.ballMid); body.addColorStop(0.82, C.ballDark); body.addColorStop(1, '#bfcbd8');
    g.fillStyle = body; g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
    g.save();
    g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.clip();
    const bounce = g.createRadialGradient(x + R * 0.15, y + R * 1.25, R * 0.3, x, y + R * 0.9, R * 1.1);
    bounce.addColorStop(0, 'rgba(246,250,255,0.55)'); bounce.addColorStop(1, 'rgba(246,250,255,0)');
    g.fillStyle = bounce; g.fillRect(x - R, y, R * 2, R);
    g.restore();
    const sheen = g.createRadialGradient(x - R * 0.42, y - R * 0.46, 0, x - R * 0.42, y - R * 0.46, R * 0.36);
    sheen.addColorStop(0, 'rgba(255,255,255,0.9)'); sheen.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = sheen; g.beginPath(); g.arc(x - R * 0.42, y - R * 0.46, R * 0.36, 0, Math.PI * 2); g.fill();
    g.strokeStyle = 'rgba(120,140,160,0.35)'; g.lineWidth = 1.5;
    g.beginPath(); g.arc(x, y, R - 0.75, 0, Math.PI * 2); g.stroke();
  });
}

const SPECKS = [0.4, 0.55, 0.11, 1.9, 0.35, 0.08, 3.1, 0.62, 0.1, 4.3, 0.5, 0.07, 5.4, 0.2, 0.09] as const;

export class SnowSystem implements EffectSystem {
  readonly kind = 'snow' as const;
  private readonly rng: Rng;
  private t: Tuning;

  // view
  private W = 0; private H = 0; private top = 0;
  // ground surface (heightfield, h-units = px of snow above the ground line)
  private cols = 0;
  private h = new Float32Array(0);
  private fresh = new Float32Array(0);
  private cap = new Float32Array(0);

  private lastSlide = 0; private lastSlideCol = 0;
  private steps = 0;

  // flakes (structure of arrays, depth-sorted slots)
  private fn = 0;
  private readonly fx = new Float32Array(MAX_FLAKES); private readonly fy = new Float32Array(MAX_FLAKES);
  private readonly fvx = new Float32Array(MAX_FLAKES); private readonly fvy = new Float32Array(MAX_FLAKES);
  private readonly fall = new Float32Array(MAX_FLAKES); private readonly depth = new Float32Array(MAX_FLAKES);
  private readonly size = new Float32Array(MAX_FLAKES); private readonly phase = new Float32Array(MAX_FLAKES);
  private readonly swayRate = new Float32Array(MAX_FLAKES); private readonly swayAmt = new Float32Array(MAX_FLAKES);
  private readonly rot = new Float32Array(MAX_FLAKES); private readonly spin = new Float32Array(MAX_FLAKES);
  private readonly tau = new Float32Array(MAX_FLAKES);

  // loose snow (grains carry mass, powder is visual)
  private ln = 0;
  private readonly lx = new Float32Array(MAX_LOOSE); private readonly ly = new Float32Array(MAX_LOOSE);
  private readonly lvx = new Float32Array(MAX_LOOSE); private readonly lvy = new Float32Array(MAX_LOOSE);
  private readonly lsize = new Float32Array(MAX_LOOSE); private readonly lmass = new Float32Array(MAX_LOOSE);
  private readonly lalpha = new Float32Array(MAX_LOOSE); private readonly llife = new Float32Array(MAX_LOOSE);
  private readonly lkind = new Uint8Array(MAX_LOOSE);
  private readonly lskip = new Int8Array(MAX_LOOSE);

  private readonly balls: Ball[] = Array.from({ length: MAX_BALLS }, newBall);

  // ledges (button / window tops), index-stable so the host can shake one by index
  private ledges: (Ledge | null)[] = [];
  /** Melt (season change): seconds left, and the total; 0 = not melting. */
  private meltT = 0; private meltDur = 0;
  /** Counters the host reads to react to play (hints, mascot). */
  sweeps = 0; throws = 0;

  // carried snowball (rolled with the pointer)
  private carry = false;
  private cx = 0; private cy = 0; private cr = 0; private cmass = 0; private cangle = 0;
  private clastX = 0; private clastY = 0;

  // pointer
  private readonly hist = new Float64Array(HIST * 3);
  private histN = 0; private histHead = 0;
  private cursorX = -9999; private cursorY = -9999; private cursorSimT = -Infinity;
  private velX = 0; private velY = 0;

  private time = 0;
  private windPx = 0; private windNorm = 0;

  // render caches
  private flakeAtlas: SpriteCanvas | null = null;
  private ballSprite: SpriteCanvas | null = null;
  private grad: CanvasGradient | null = null;
  private gradKey = -1;

  constructor(tuning: Tuning, seed = 7) {
    this.rng = seededRng(seed);
    this.t = tuning;
  }

  setTuning(t: Tuning): void { this.t = t; this.syncFlakeCount(); }

  resize(w: number, h: number, ground: number): void {
    const W = Math.max(1, Math.round(w)), H = Math.max(1, Math.round(h));
    this.top = ground;
    if (W === this.W && H === this.H) return;
    const cols = Math.max(2, Math.ceil(W / COLUMN));
    if (cols !== this.cols) {
      // Re-sample the drift onto the new width (keeps its shape when the window resizes).
      const oh = this.h, of = this.fresh, on = this.cols;
      const nh = new Float32Array(cols), nf = new Float32Array(cols);
      if (on > 0) for (let c = 0; c < cols; c++) { const oc = Math.min(on - 1, Math.floor(c * on / cols)); nh[c] = oh[oc]; nf[c] = of[oc]; }
      this.h = nh; this.fresh = nf; this.cap = new Float32Array(cols); this.cols = cols;
    }
    this.W = W; this.H = H;
    this.buildCaps(clamp(H * 0.054, 16, 60));
    for (let c = 0; c < this.cols; c++) if (this.h[c] > this.cap[c] * 1.2) { this.h[c] = this.cap[c]; if (this.fresh[c] > this.h[c]) this.fresh[c] = this.h[c]; }
    this.syncFlakeCount(true);
  }

  /** Ledge irregularity of the app's ground cap (src/snow/surface.ts ledgeProfile). */
  private buildCaps(maxH: number): void {

    const ledgeSlope = REPOSE * COLUMN * 0.7 * 0.35;
    const maxSlope = maxH * (0.12 * 0.045 + 0.06 * 0.113) * COLUMN;
    const k = maxSlope > 0 ? Math.min(1, ledgeSlope / maxSlope) : 1;
    for (let i = 0; i < this.cols; i++) {
      const x = i * COLUMN;
      this.cap[i] = maxH * (1 + k * (0.12 * Math.sin(x * 0.045 + 2.1) + 0.06 * Math.sin(x * 0.113 + 0.7)));
    }
  }

  private flakeTarget(): number {
    const area = clamp((this.W * this.H) / REF_AREA, 0.3, 1.25);
    return Math.min(MAX_FLAKES, Math.round(targetFlakeCount(this.t.intensity) * area));
  }

  private syncFlakeCount(rescatter = false): void {
    if (this.W <= 0) return;
    const target = this.flakeTarget(), prev = this.fn;
    if (target === prev && !rescatter) return;
    for (let i = prev; i < target; i++) this.spawnFlake(i, prev === 0 || rescatter, true);
    if (rescatter) for (let i = 0; i < Math.min(prev, target); i++) if (this.fx[i] > this.W + 16 || this.fy[i] > this.H) this.spawnFlake(i, true, false);
    this.fn = target;
    if (target > prev) this.sortByDepth();
  }

  private sortByDepth(): void {
    const n = this.fn;
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => this.depth[a] - this.depth[b]);
    for (const arr of [this.fx, this.fy, this.fvx, this.fvy, this.fall, this.depth, this.size, this.phase,
      this.swayRate, this.swayAmt, this.rot, this.spin, this.tau]) {
      const copy = arr.slice(0, n);
      for (let i = 0; i < n; i++) arr[i] = copy[order[i]];
    }
  }

  private spawnFlake(i: number, scatter: boolean, newDepth: boolean): void {
    const r = this.rng;
    if (newDepth) {
      const d = Math.pow(r(), 1.6);
      this.depth[i] = d;
      this.fall[i] = lerp(0.5, 2.2, d);
    }
    const d = this.depth[i];
    this.size[i] = lerp(1.4, 10, d);
    this.fx[i] = r() * (this.W + 60) - 30;
    this.fy[i] = scatter ? r() * Math.max(10, this.top) : -r() * 60 - this.size[i];
    this.fvx[i] = 0; this.fvy[i] = 0;
    this.phase[i] = r() * Math.PI * 2;
    this.swayRate[i] = lerp(0.5, 1.4, r());
    this.swayAmt[i] = lerp(0.4, 1.4, r()) * (1 + 1.6 * d);
    this.rot[i] = r() * Math.PI * 2;
    this.spin[i] = (r() < 0.5 ? -1 : 1) * lerp(0.2, 1.6, r());
    this.tau[i] = lerp(0.25, 0.6, r());
  }

  prime(): void {
    // A drift that has been building for a while: ~55 % of the cap, softly uneven.
    for (let c = 0; c < this.cols; c++) {
      const x = c * COLUMN;
      const v = 0.5 + 0.12 * Math.sin(x * 0.011 + 1.3) + 0.08 * Math.sin(x * 0.031 + 0.4);
      this.h[c] = this.cap[c] * clamp(v, 0.2, 0.9);
      this.fresh[c] = this.h[c] * 0.25;
    }
    for (let k = 0; k < 4; k++) this.relax();
    for (const L of this.ledges) {
      if (!L) continue;
      for (let c = 0; c < L.n; c++) { L.h[c] = L.cap[c] * (0.62 + 0.1 * Math.sin(c * 0.37)); L.fresh[c] = L.h[c] * 0.3; }
    }
    for (let i = 0; i < this.fn; i++) this.spawnFlake(i, true, false);
  }

  // ── heightfield ops (src/snow/surface.ts) ──────────────────────────────────
  private colAt(x: number): number { return Math.floor(x / COLUMN); }
  private colX(c: number): number { return (c + 0.5) * COLUMN; }

  private deposit(x: number, amount: number): void {
    if (!(amount > 0)) return;
    const ci = this.colAt(x), n = this.cols;
    for (let d = -2; d <= 2; d++) {
      let j = ci + d;
      if (j < 0) j = 0; else if (j >= n) j = n - 1;
      const a = amount * (d === 0 ? DEPO_W2 : (d === 1 || d === -1) ? DEPO_W1 : DEPO_W0);
      this.h[j] += a; this.fresh[j] += a;
    }
  }

  private depositPrecip(x: number, amount: number): void {
    if (!(amount > 0)) return;
    const ci = this.colAt(x), n = this.cols;
    for (let d = -2; d <= 2; d++) {
      let j = ci + d;
      if (j < 0) j = 0; else if (j >= n) j = n - 1;
      const w = d === 0 ? DEPO_W2 : (d === 1 || d === -1) ? DEPO_W1 : DEPO_W0;
      const a = Math.min(amount * w, Math.max(0, this.cap[j] - this.h[j]));
      this.h[j] += a; this.fresh[j] += a;
    }
  }

  private take(c: number, amount: number): number {
    if (c < 0 || c >= this.cols) return 0;
    const hc = this.h[c];
    const t = Math.min(amount, hc);
    if (t <= 0) return 0;
    const f = hc > 0 ? this.fresh[c] / hc : 0;
    this.h[c] = hc - t;
    this.fresh[c] = Math.max(0, this.fresh[c] - t * f);
    return t;
  }

  private move(from: number, to: number, t: number): void {
    const hf = this.h[from];
    if (t <= 0 || hf <= 0) return;
    if (t > hf) t = hf;
    const ft = this.fresh[from] * (t / hf);
    this.h[from] -= t; this.fresh[from] -= ft;
    this.h[to] += t; this.fresh[to] += ft;
    if (t > this.lastSlide) { this.lastSlide = t; this.lastSlideCol = to; }
  }

  private relax(passes = 6): void {
    const n = this.cols, h = this.h, fr = this.fresh;
    this.lastSlide = 0;
    const limit = REPOSE * COLUMN;
    for (let pass = 0; pass < passes; pass++) {
      if (pass % 2 === 0) {
        for (let j = 0; j < n - 1; j++) { const diff = h[j] - h[j + 1]; if (diff > limit) this.move(j, j + 1, (diff - limit) * 0.5); }
      } else {
        for (let j = n - 1; j > 0; j--) { const diff = h[j] - h[j - 1]; if (diff > limit) this.move(j, j - 1, (diff - limit) * 0.5); }
      }
    }
    for (let j = 1; j < n - 1; j++) {
      const e = h[j], avg = (h[j - 1] + h[j + 1]) * 0.5;
      if (e > avg && e > 0) {
        const r = Math.min(e, (e - avg) * ROUNDING);
        const f = fr[j] * (r / e);
        h[j] -= r; fr[j] -= f;
        h[j - 1] += r * 0.5; fr[j - 1] += f * 0.5;
        h[j + 1] += r * 0.5; fr[j + 1] += f * 0.5;
      }
    }
  }

  private windDrift(wind: number, dt: number): void {
    const a = Math.abs(wind), n = this.cols;
    if (a < 0.05 || n < 2) return;
    const rate = Math.min(0.5, SALTATION_RATE * a * dt);
    if (wind > 0) {
      for (let c = n - 2; c >= 0; c--) { const room = this.cap[c + 1] - this.h[c + 1]; if (room > 0) this.move(c, c + 1, Math.min(this.fresh[c] * rate, room)); }
    } else {
      for (let c = 1; c < n; c++) { const room = this.cap[c - 1] - this.h[c - 1]; if (room > 0) this.move(c, c - 1, Math.min(this.fresh[c] * rate, room)); }
    }
  }

  private overflow(): void {
    let budget = 6;
    const n = this.cols, fwd = (this.steps & 1) === 0;
    for (let k = 0; k < n && budget > 0; k++) {
      const c = fwd ? k : n - 1 - k;
      const ex = this.h[c] - this.cap[c];
      if (ex <= 0.4) continue;
      const l = c > 0 ? this.cap[c - 1] - this.h[c - 1] : -Infinity;
      const r = c + 1 < n ? this.cap[c + 1] - this.h[c + 1] : -Infinity;
      const to = l >= r ? c - 1 : c + 1;
      const room = Math.max(l, r);
      if (room > 0.05 && to >= 0 && to < n) { const m = this.take(c, Math.min(ex, room)); this.h[to] += m; this.fresh[to] += m; budget--; }
    }
  }

  // ── ledges (button / window tops) ──────────────────────────────────────────
  /**
   * Set the ledges where snow settles above the ground line. Index-stable: keep the same
   * order between calls. A ledge that moves keeps its snow; one that changes width is
   * re-sampled; a null/narrow entry clears that slot.
   */
  setLedges(rects: readonly (LedgeRect | null | undefined)[]): void {
    const next: (Ledge | null)[] = [];
    for (let i = 0; i < rects.length; i++) {
      const r = rects[i];
      const w = r ? r.x1 - r.x0 : 0;
      if (!r || !(w >= 8) || !Number.isFinite(r.y) || !Number.isFinite(r.x0)) { next.push(null); continue; }
      const n = Math.max(2, Math.round(w / COLUMN));
      const maxH = clamp(r.maxH ?? 10, 3, 40);
      const old = this.ledges[i];
      let L: Ledge;
      if (old && old.n === n && old.maxH === maxH) { L = old; }
      else {
        L = { x0: r.x0, y: r.y, n, maxH, h: new Float32Array(n), fresh: new Float32Array(n), cap: new Float32Array(n), grad: null, gradKey: -1 };
        if (old) for (let c = 0; c < n; c++) { const oc = Math.min(old.n - 1, Math.floor(c * old.n / n)); L.h[c] = old.h[oc]; L.fresh[c] = old.fresh[oc]; }
        const shoulder = Math.min(n * COLUMN * 0.5, maxH * 2.2);
        for (let c = 0; c < n; c++) {
          const x = (c + 0.5) * COLUMN, e = Math.min(x, n * COLUMN - x);
          const k = clamp(e / shoulder, 0, 1), sk = k * k * (3 - 2 * k);
          L.cap[c] = maxH * (0.28 + 0.72 * sk) * (1 + 0.07 * Math.sin(x * 0.09 + i * 1.7) + 0.04 * Math.sin(x * 0.23 + 0.4));
          if (L.h[c] > L.cap[c]) L.h[c] = L.cap[c];
          if (L.fresh[c] > L.h[c]) L.fresh[c] = L.h[c];
        }
      }
      L.x0 = r.x0; L.y = r.y;
      next.push(L);
    }
    this.ledges = next;
  }

  /** Knock the snow off ledge `i`: it slides off in clumps and grains and falls to the drift. */
  shakeLedge(i: number, dir = 0): void {
    const L = this.ledges[i];
    if (!L) return;
    const half = L.n * COLUMN * 0.5, mid = L.x0 + half;
    const sgn = dir !== 0 ? Math.sign(dir) : (this.rng() < 0.5 ? -1 : 1);
    let chunks = 0;
    for (let c = 0; c < L.n; c += 3) {
      let m = 0;
      for (let k = c; k < Math.min(L.n, c + 3); k++) { m += L.h[k]; L.h[k] = 0; L.fresh[k] = 0; }
      if (m <= 0.08) continue;
      const x = L.x0 + (c + 1.5) * COLUMN, y = L.y - 2;
      const rel = (x - mid) / half;
      const vx = rel * 70 + sgn * (50 + this.rng() * 70), vy = -(25 + this.rng() * 75);
      if (chunks < 5 && m > 6 && this.rng() < 0.35) {
        const b = this.addBall(CHUNK, x, y - 2, vx, vy, 1.8 + Math.sqrt(m) * 0.35, m, (this.rng() - 0.5) * 8);
        if (b) { b.skip = i; chunks++; continue; }
      }
      this.addLoose(GRAIN, x, y, vx, vy, 1 + Math.min(1.6, Math.sqrt(m) * 0.45), m, 0.95, i);
      if (this.rng() < 0.3) this.puff(x, y, 0.4);
    }
  }

  /** Total snow on ledge `i` (h-units), for tests and debugging. */
  ledgeMass(i: number): number { const L = this.ledges[i]; let m = 0; if (L) for (let c = 0; c < L.n; c++) m += L.h[c]; return m; }

  private ledgeDeposit(L: Ledge, x: number, amount: number): boolean {
    const ci = Math.floor((x - L.x0) / COLUMN);
    if (ci < 0 || ci >= L.n) return false;
    let any = false;
    for (let d = -2; d <= 2; d++) {
      const j = ci + d;
      if (j < 0 || j >= L.n) continue;
      const w = d === 0 ? DEPO_W2 : (d === 1 || d === -1) ? DEPO_W1 : DEPO_W0;
      const a = Math.min(amount * w, Math.max(0, L.cap[j] - L.h[j]));
      if (a > 0) { L.h[j] += a; L.fresh[j] += a; any = true; }
    }
    return any;
  }

  /** The ledge (index) whose snow top a body moving from prevBottom to bottom at x crosses, or -1. */
  private ledgeHit(x: number, prevBottom: number, bottom: number, skip: number): number {
    for (let i = 0; i < this.ledges.length; i++) {
      const L = this.ledges[i];
      if (!L || i === skip) continue;
      const c = Math.floor((x - L.x0) / COLUMN);
      if (c < 0 || c >= L.n) continue;
      const sy = L.y - L.h[c];
      if (prevBottom <= sy + 0.5 && bottom >= sy) return i;
    }
    return -1;
  }

  private stepLedges(dt: number, precip: number): void {
    const k = Math.exp(-dt / COMPACTION_TAU);
    const limit = REPOSE * COLUMN;
    for (let li = 0; li < this.ledges.length; li++) {
      const L = this.ledges[li];
      if (!L) continue;
      const h = L.h, fr = L.fresh, cap = L.cap, n = L.n;
      for (let c = 0; c < n; c++) {
        if (h[c] < cap[c] * LAND_SLACK) { const a = Math.min(precip * 0.5, cap[c] - h[c]); h[c] += a; fr[c] += a; }
        fr[c] *= k;
      }
      // angle of repose, both directions
      for (let j = 0; j < n - 1; j++) {
        const diff = h[j] - h[j + 1];
        if (diff > limit) { const t = (diff - limit) * 0.5; h[j] -= t; h[j + 1] += t; }
        else if (-diff > limit) { const t = (-diff - limit) * 0.5; h[j + 1] -= t; h[j] += t; }
      }
      // over the cap: spill over the ends as grains
      for (const c of [0, n - 1]) {
        const ex = h[c] - cap[c] * 1.05;
        if (ex > 0.6) {
          h[c] -= ex;
          const x = L.x0 + (c === 0 ? 0 : n * COLUMN), side = c === 0 ? -1 : 1;
          this.addLoose(GRAIN, x, L.y - 1, side * (15 + this.rng() * 25), -5, 1 + Math.min(1.4, Math.sqrt(ex) * 0.5), ex, 0.95, li);
        }
      }
      for (let c = 1; c < n - 1; c++) if (h[c] > cap[c]) { const ex = h[c] - cap[c]; h[c] = cap[c]; h[c - 1] += ex * 0.5; h[c + 1] += ex * 0.5; }
      if (this.meltDur > 0 && this.rng() < 0.12) {
        const c = Math.floor(this.rng() * n);
        if (h[c] > 0.8) this.addLoose(DROP, L.x0 + (c + 0.5) * COLUMN, L.y + 1, 0, 10, 1.1 + this.rng() * 0.6, 0, 0.85, li);
      }
    }
  }

  private sweepLedges(cx: number, cy: number, vx: number, vy: number, dt: number): void {
    const sp = Math.hypot(vx, vy);
    if (sp < SWEEP_MIN_SPEED) return;
    const R = SWEEP_RADIUS;
    const dir = Math.abs(vx) > sp * 0.3 ? Math.sign(vx) : 0;
    const rate = clamp(sp / SWEEP_FULL_SPEED, 0.15, 1) * 0.7 * Math.min(1, dt * 60);
    for (let li = 0; li < this.ledges.length; li++) {
      const L = this.ledges[li];
      if (!L) continue;
      if (cx < L.x0 - R || cx > L.x0 + L.n * COLUMN + R) continue;
      if (cy > L.y + 8 || cy < L.y - L.maxH - R) continue;
      const c0 = Math.max(0, Math.floor((cx - R - L.x0) / COLUMN)), c1 = Math.min(L.n - 1, Math.floor((cx + R - L.x0) / COLUMN));
      let got = 0, n = 0;
      for (let c = c0; c <= c1; c++) {
        const hx = L.x0 + (c + 0.5) * COLUMN, d = Math.abs(hx - cx) / R;
        if (d >= 1 || L.h[c] < 0.05) continue;
        const m = L.h[c] * rate * (1 - d * d);
        L.h[c] -= m; L.fresh[c] = Math.min(L.fresh[c], L.h[c]);
        got += m;
        if (got > 1.2 && n < 4) {
          const s = dir || (hx >= cx ? 1 : -1);
          this.addLoose(GRAIN, hx, L.y - L.h[c] - 1, s * (60 + this.rng() * 120) + vx * 0.25, -(50 + this.rng() * 110), 1 + Math.min(1.5, Math.sqrt(got) * 0.5), got, 0.95, li);
          if (this.rng() < 0.6) this.puff(hx, L.y - L.h[c], 0.6 + sp / 1500);
          got = 0; n++;
        }
      }
      if (got > 0) this.addLoose(GRAIN, cx, L.y - 2, (dir || 1) * 80, -60, 1, got, 0.95, li);
      if (n > 0) this.sweeps++;
    }
  }

  /** Burst a body on a ledge top: the snow sprays as grains and powder (no deposit on the ledge itself). */
  private burstOnLedge(b: Ball, li: number): void {
    const L = this.ledges[li]!;
    const y = b.y + b.r;
    const n = clamp(Math.round(3 + b.r / 3), 3, 10);
    for (let k = 0; k < n; k++) {
      this.addLoose(GRAIN, b.x + (this.rng() - 0.5) * b.r, y - 1, b.vx * 0.2 + (this.rng() - 0.5) * 160, -(40 + this.rng() * 120), 0.9 + this.rng(), b.mass * 0.6 / n, 0.95, li);
    }
    this.ledgeDeposit(L, b.x, b.mass * 0.4);
    for (let k = 0; k < 4; k++) this.puff(b.x, y, 0.8);
    b.mass = 0; b.alive = false;
  }

  /**
   * Season change: the settled snow eases away over `seconds`, flakes fade, ledges drip.
   * `finished` turns true a little after, so the host can drop the system.
   */
  melt(seconds = 1.2): void {
    this.meltDur = Math.max(0.1, seconds); this.meltT = this.meltDur;
    this.carry = false; this.cmass = 0;
  }
  get finished(): boolean { return this.meltDur > 0 && this.meltT < -0.9; }

  /** Start empty: no drift yet, the flakes arrive from above the top edge (season switch). */
  enter(): void {
    this.h.fill(0); this.fresh.fill(0);
    for (const L of this.ledges) if (L) { L.h.fill(0); L.fresh.fill(0); }
    for (let i = 0; i < this.fn; i++) { this.spawnFlake(i, false, false); this.fy[i] = -this.rng() * this.H * 0.9 - this.size[i]; }
  }

  // ── pointer ────────────────────────────────────────────────────────────────
  private setCursor(x: number, y: number, tSec: number): void {
    this.cursorX = x; this.cursorY = y; this.cursorSimT = this.time;
    const i = this.histHead;
    this.hist[i * 3] = x; this.hist[i * 3 + 1] = y; this.hist[i * 3 + 2] = tSec;
    this.histHead = (i + 1) % HIST;
    if (this.histN < HIST) this.histN++;
    if (this.carry) this.rideOnSnow();
  }

  private computeVelocity(): void {
    this.velX = 0; this.velY = 0;
    if (this.histN < 2 || this.time - this.cursorSimT > CURSOR_STALE_S) return;
    const newest = (this.histHead - 1 + HIST) % HIST;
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

  /** Is (x, y) on the visible pile? (src/snow/cursorPlay.ts onPile) */
  wantsPress(x: number, y: number): boolean {
    if (y > this.top + PRESS_BELOW || this.cols === 0) return false;
    const c0 = Math.max(0, this.colAt(x - PRESS_REACH_X)), c1 = Math.min(this.cols - 1, this.colAt(x + PRESS_REACH_X));
    for (let c = c0; c <= c1; c++) {
      if (this.h[c] < PRESS_MIN_H) continue;
      if (y >= this.top - this.h[c] - PRESS_ABOVE) return true;
    }
    return false;
  }

  pointer(phase: PointerPhase, x: number, y: number, tSec: number): boolean {
    if (phase === 'leave') {
      if (this.carry) { this.computeVelocity(); this.releaseRoll(this.velX, this.velY); }
      this.cursorX = -9999; this.cursorY = -9999; this.histN = 0;
      return false;
    }
    if (phase === 'down') {
      if (!this.wantsPress(x, y)) { this.setCursor(x, y, tSec); return false; }
      this.startRoll(x, y, tSec);
      return true;
    }
    this.setCursor(x, y, tSec);
    if (phase === 'up' && this.carry) { this.computeVelocity(); this.releaseRoll(this.velX, this.velY); }
    return false;
  }

  private startRoll(x: number, y: number, tSec: number): void {
    this.carry = true;
    this.cx = x; this.cy = y; this.clastX = x; this.clastY = y; this.cmass = 0; this.cangle = 0;
    const c0 = Math.max(0, this.colAt(x - 6)), c1 = Math.min(this.cols - 1, this.colAt(x + 6));
    for (let k = c0; k <= c1 && this.cmass < ROLL_SCOOP; k++) this.cmass += this.take(k, Math.min(this.h[k] * 0.5, ROLL_SCOOP - this.cmass));
    this.cr = rollRadius(this.cmass);
    this.histN = 0;
    this.setCursor(x, y, tSec);
    this.clastX = this.cx; this.clastY = this.cy;
  }

  /** The carried snowball rides on the drift under the pointer (sunk in a little). */
  private rideOnSnow(): void {
    this.cx = this.cursorX; this.cy = this.cursorY;
    const c = this.colAt(this.cx);
    if (c < 0 || c >= this.cols) return;
    const sy = this.top - this.h[c];
    if (this.cy < sy - this.cr * 1.5 || this.cy > this.top + this.cr + PRESS_BELOW) {
      if (this.cy > this.top - this.cr * 0.7) this.cy = this.top - this.cr * 0.7;
      return;
    }
    if (this.cy > sy - this.cr * 0.7) this.cy = sy - this.cr * 0.7;
  }

  private rollCarry(): void {
    this.rideOnSnow();
    const dx = this.cx - this.clastX, dy = this.cy - this.clastY;
    const rolled = Math.hypot(dx, dy);
    this.cangle += dx / Math.max(1, this.cr);
    this.clastX = this.cx; this.clastY = this.cy;
    const room = ROLL_MAX_MASS - this.cmass;
    if (!(rolled > 0.01) || room <= 0) return;
    // src/snow/cursorPlay.ts rollPickup
    const r = this.cr, bottom = this.cy + r;
    if (this.cy - r > this.top + 2) return;
    const reach = Math.max(COLUMN, r * 0.85);
    const f = Math.min(1, rolled / (2 * r)) * ROLL_PICKUP;
    const c0 = Math.max(0, this.colAt(this.cx - reach)), c1 = Math.min(this.cols - 1, this.colAt(this.cx + reach));
    let got = 0;
    for (let c = c0; c <= c1 && got < room; c++) {
      if (this.h[c] <= 0.05 || bottom < this.top - this.h[c] - 3) continue;
      const d = (this.colX(c) - this.cx) / reach;
      if (d <= -1 || d >= 1) continue;
      got += this.take(c, Math.min(this.h[c] * f * (1 - d * d), room - got));
    }
    this.cmass += got;
    this.cr = rollRadius(this.cmass);
  }

  private releaseRoll(vx: number, vy: number): void {
    this.carry = false;
    if (this.cmass <= 0) { this.cmass = 0; return; }
    let bvx = vx * ROLL_THROW, bvy = vy * ROLL_THROW;
    const sp = Math.hypot(bvx, bvy);
    if (sp > ROLL_MAX_SPEED) { bvx *= ROLL_MAX_SPEED / sp; bvy *= ROLL_MAX_SPEED / sp; }
    const b = this.addBall(BALL, this.cx, this.cy, bvx, bvy, this.cr, this.cmass, bvx / Math.max(1, this.cr));
    this.cmass = 0;
    this.throws++;
    if (!b) return;
    b.angle = this.cangle;
    b.roll = true;
    b.rolling = this.rollOnSurface(b, 0);
    if (b.rolling && bvy < -150) { b.rolling = false; b.vy = bvy; }
  }

  // ── sweep (src/snow/simulation.ts sweep/bank/launch/puff) ──────────────────
  private sweep(cx: number, cy: number, vx: number, vy: number, dt: number): void {
    const sp = Math.hypot(vx, vy);
    if (sp < SWEEP_MIN_SPEED || cy > this.top + 6) return;
    const R = SWEEP_RADIUS;
    const dir = Math.abs(vx) > sp * 0.3 ? Math.sign(vx) : 0;
    const rate = clamp(sp / SWEEP_FULL_SPEED, 0.08, 1) * SWEEP_MAX_RATE * Math.min(1, dt * 60);
    let puffs = Math.min(6, Math.round(sp / 250));
    const c0 = Math.max(0, this.colAt(cx - R)), c1 = Math.min(this.cols - 1, this.colAt(cx + R));
    let left = 0, right = 0, any = false;
    for (let c = c0; c <= c1; c++) {
      if (this.h[c] < 0.05) continue;
      if (cy < this.top - this.h[c] - R * 0.5) continue;
      const dx = this.colX(c) - cx, d = Math.abs(dx) / R;
      if (d >= 1) continue;
      const m = this.take(c, this.h[c] * rate * (1 - d * d));
      if (m <= 0) continue;
      if (dir > 0 || (dir === 0 && dx >= 0)) right += m; else left += m;
      any = true;
      if (puffs > 0 && this.rng() < 0.25) { puffs--; this.puff(this.colX(c), this.top - this.h[c], 0.6 + sp / 1500); }
    }
    if (!any) return;
    this.sweeps++;
    this.bank(cx + R + COLUMN * 2, right, 1, vx, sp);
    this.bank(cx - R - COLUMN * 2, left, -1, vx, sp);
  }

  private bank(x: number, mass: number, side: number, vx: number, sp: number): void {
    if (mass <= 0) return;
    const air = mass * SWEEP_AIRBORNE;
    const c = this.colAt(x);
    const edgeC = clamp(c, 0, this.cols - 1);
    if (c >= 0 && c < this.cols) this.deposit(x, mass - air);
    else this.launch(edgeC, mass - air, side * 40 + vx * 0.2, -10 - this.rng() * 20);
    const lift = 60 + Math.min(sp, 1200) * 0.12;
    this.launch(edgeC, air * 0.5, side * (30 + this.rng() * 60) + vx * 0.3, -lift - this.rng() * 60);
    this.launch(edgeC, air * 0.5, side * (10 + this.rng() * 40) + vx * 0.2, -lift * 0.7 - this.rng() * 40);
  }

  private addLoose(kind: number, x: number, y: number, vx: number, vy: number, size: number, mass: number, alpha: number, skip = -1): boolean {
    if (this.ln >= MAX_LOOSE) return false;
    const i = this.ln++;
    this.lskip[i] = skip;
    this.lkind[i] = kind; this.lx[i] = x; this.ly[i] = y; this.lvx[i] = vx; this.lvy[i] = vy;
    this.lsize[i] = size; this.lmass[i] = mass; this.lalpha[i] = alpha; this.llife[i] = 1;
    return true;
  }

  private removeLoose(i: number): void {
    const j = --this.ln;
    if (i === j) return;
    this.lkind[i] = this.lkind[j]; this.lskip[i] = this.lskip[j]; this.lx[i] = this.lx[j]; this.ly[i] = this.ly[j];
    this.lvx[i] = this.lvx[j]; this.lvy[i] = this.lvy[j]; this.lsize[i] = this.lsize[j];
    this.lmass[i] = this.lmass[j]; this.lalpha[i] = this.lalpha[j]; this.llife[i] = this.llife[j];
  }

  private puff(x: number, y: number, speedMul: number): void {
    const ang = -Math.PI / 2 + (this.rng() - 0.5) * Math.PI * 1.3;
    const spd = (30 + this.rng() * 150) * speedMul;
    this.addLoose(POWDER, x, y, Math.cos(ang) * spd + (this.rng() - 0.5) * 70, Math.sin(ang) * spd - 18,
      0.4 + this.rng() * 1.4, 0, 0.5 + this.rng() * 0.4);
  }

  private launch(c: number, mass: number, vx: number, vy: number): void {
    if (mass <= 0) return;
    const x = this.colX(c), y = this.top - this.h[c] - 1;
    if (!this.addLoose(GRAIN, x, y, vx, vy, 1 + Math.min(1.6, Math.sqrt(mass) * 0.5), mass, 0.95)) this.deposit(x, mass);
    if (this.rng() < 0.5) this.puff(x, y, 0.5);
  }

  // ── balls (src/snow/balls.ts SimplePhysics + simulation.ts contacts) ───────
  private addBall(kind: number, x: number, y: number, vx: number, vy: number, r: number, mass: number, spin: number): Ball | null {
    let b: Ball | null = null;
    for (let i = 0; i < MAX_BALLS; i++) if (!this.balls[i].alive) { b = this.balls[i]; break; }
    if (!b) {
      // Too many bodies: settle the first chunk to make room.
      for (let i = 0; i < MAX_BALLS; i++) if (this.balls[i].kind === CHUNK) { b = this.balls[i]; this.settleBall(b, b.x); break; }
      if (!b) return null;
    }
    b.alive = true; b.kind = kind; b.x = x; b.y = y; b.vx = vx; b.vy = vy; b.r = r; b.mass = mass;
    b.angle = 0; b.spin = spin; b.rest = 0; b.bounces = 0; b.roll = false; b.rolling = false;
    b.trailN = 0; b.trailHead = 0; b.skip = -1;
    return b;
  }

  private rollOnSurface(b: Ball, dt: number): boolean {
    const c = this.colAt(b.x);
    if (c < 0 || c >= this.cols) return false;
    const bottom = b.y + b.r, sy = this.top - this.h[c];
    if (!(sy >= bottom - b.r * 0.6 && sy <= bottom + 4)) return false;
    b.y = sy - b.r;
    b.vy = 0;
    b.vx *= Math.pow(ROLL_FRICTION, dt * 60);
    return true;
  }

  private settleBall(b: Ball, x: number): void {
    if (b.roll) for (let k = 0; k < 4; k++) this.puff(x, b.y + b.r, 0.45);
    if (x >= 0 && x < this.W) this.deposit(x, b.mass);
    b.mass = 0;
    b.alive = false;
  }

  private onBallContact(b: Ball, x: number, y: number, speed: number): void {
    if (b.kind === BALL) {
      if (b.roll && b.vy < SETTLE_SPEED && speed < SETTLE_SPEED * 6) {
        if (!b.rolling) { b.rolling = true; if (b.vy > 60) for (let k = 0; k < 2; k++) this.puff(x, y, 0.4); }
        b.vy = 0;
        return;
      }
      if (speed < SETTLE_SPEED) { for (let k = 0; k < 3; k++) this.puff(x, y, 0.4); this.settleBall(b, x); return; }
      // Fragmentation: 35 % packs into the drift, 45 % flies on as chunks, 20 % bursts into grains.
      const impactMul = 1.4;
      const total = b.mass, direct = total * 0.35, chunkMass = total * 0.45, grainMass = total - direct - chunkMass;
      this.deposit(x, direct);
      const n = clamp(Math.round((2 + b.r / 7) * impactMul), 2, 6);
      const lift = clamp(speed / 400, 0.5, 1.5);
      const bvx = b.vx, br = b.r;
      b.mass = 0; b.alive = false;
      for (let k = 0; k < n; k++) {
        const m = chunkMass / n, r = 1.6 + Math.sqrt(m) * 0.55;
        this.addBall(CHUNK, x + (this.rng() - 0.5) * br, y - r - 1, bvx * 0.25 + (this.rng() - 0.5) * 160 * impactMul,
          -(60 + this.rng() * 140) * impactMul * lift, r, m, (this.rng() - 0.5) * 10);
      }
      const ng = clamp(Math.round((6 + 14 * (impactMul - 0.5)) * Math.max(0.6, br / 15)), 4, 24);
      for (let k = 0; k < ng; k++) {
        const ang = -Math.PI + this.rng() * Math.PI, spd = (30 + this.rng() * 90) * impactMul;
        if (!this.addLoose(GRAIN, x + (this.rng() - 0.5) * br, y - 1, Math.cos(ang) * spd, -Math.abs(Math.sin(ang)) * spd * 0.6 - 20,
          0.7 + this.rng() * 1.3, grainMass / ng, 0.95)) this.deposit(x, grainMass / ng);
      }
      for (let k = 0; k < Math.round(5 * impactMul); k++) this.puff(x, y, impactMul);
      return;
    }
    if (speed > CHUNK_BREAK_SPEED) {
      for (let k = 0; k < 4; k++) {
        if (!this.addLoose(GRAIN, x, y - 1, (this.rng() - 0.5) * 120, -40 - this.rng() * 60, 0.8 + this.rng(), b.mass / 4, 0.95)) this.deposit(x, b.mass / 4);
      }
      this.puff(x, y, 0.6);
      b.mass = 0; b.alive = false;
    } else if (speed > 90 && b.bounces < 1) {
      b.bounces++;
      b.vy = -Math.abs(b.vy) * 0.35;
      b.vx *= 0.6;
      this.puff(x, y, 0.3);
    } else this.settleBall(b, x);
  }

  private stepBalls(dt: number): void {
    const drag = Math.pow(AIR_DRAG, dt * 60);
    const W = this.W, H = this.H;
    for (let i = 0; i < MAX_BALLS; i++) {
      const b = this.balls[i];
      if (!b.alive) continue;
      let onSnow = false;
      if (b.rolling) {
        b.x += b.vx * dt;
        b.angle += (b.vx / Math.max(1, b.r)) * dt;
        if (this.rollOnSurface(b, dt)) onSnow = true;
        else b.rolling = false;
      }
      if (!onSnow) {
        const prevBottom = b.y + b.r;
        b.vx *= drag;
        b.vy += GRAVITY * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.angle += b.spin * dt;
        if (b.vy > 0 && this.ledges.length) {
          const li = this.ledgeHit(b.x, prevBottom, b.y + b.r, b.skip);
          if (li >= 0) { this.burstOnLedge(b, li); continue; }
        }
        if (b.vy > 0) {
          const c = this.colAt(b.x);
          if (c >= 0 && c < this.cols) {
            const sy = this.top - this.h[c];
            if (prevBottom <= sy + 0.5 && b.y + b.r >= sy) { b.y = sy - b.r; this.onBallContact(b, b.x, sy, Math.hypot(b.vx, b.vy)); }
          }
        }
      }
      if (!b.alive) continue;
      if (b.x < -b.r - 60 || b.x > W + b.r + 60 || b.y > H + b.r + 40) { b.alive = false; b.mass = 0; continue; }
      if (b.kind === BALL) {
        b.trail[b.trailHead * 2] = b.x; b.trail[b.trailHead * 2 + 1] = b.y;
        b.trailHead = (b.trailHead + 1) % TRAIL_LEN;
        if (b.trailN < TRAIL_LEN) b.trailN++;
      }
      if (Math.abs(b.vx) + Math.abs(b.vy) < 18) b.rest += dt; else b.rest = 0;
      if (b.rest > (b.roll ? 1.2 : 0.4)) this.settleBall(b, b.x);
    }
  }

  private stepLoose(dt: number): void {
    const gDrag = Math.pow(0.985, dt * 60), pDrag = Math.pow(0.96, dt * 60);
    const W = this.W, H = this.H;
    let i = 0;
    while (i < this.ln) {
      const powder = this.lkind[i] === POWDER;
      const prevBottom = this.ly[i] + this.lsize[i] * 0.5;
      if (powder) {
        this.lvy[i] += POWDER_GRAVITY * dt; this.lvx[i] *= pDrag; this.lvy[i] *= pDrag;
        if (this.lmass[i] === 0) {
          this.llife[i] -= (0.018 + 0.028 * (i % 7) / 7) * dt * 60;
          if (this.llife[i] <= 0) { this.removeLoose(i); continue; }
        }
      } else { this.lvy[i] += (this.lkind[i] === DROP ? GRAVITY : LOOSE_GRAVITY) * dt; this.lvx[i] *= gDrag; }
      this.lx[i] += this.lvx[i] * dt;
      this.ly[i] += this.lvy[i] * dt;
      const x = this.lx[i];
      if (x < -40 || x > W + 40 || this.ly[i] > H + 40) { this.removeLoose(i); continue; }
      if (this.lvy[i] > 0) {
        const bottom = this.ly[i] + this.lsize[i] * 0.5;
        if (this.ledges.length && this.lkind[i] === GRAIN) {
          const li = this.ledgeHit(x, prevBottom, bottom, this.lskip[i]);
          if (li >= 0 && this.ledgeDeposit(this.ledges[li]!, x, this.lmass[i] * LEDGE_DEPOSIT * 2)) { this.removeLoose(i); continue; }
        }
        const c = this.colAt(x);
        if (c >= 0 && c < this.cols) {
          const sy = this.top - this.h[c];
          if (prevBottom <= sy + 0.5 && bottom >= sy) {
            if (this.lmass[i] > 0) this.deposit(x, this.lmass[i]);
            this.removeLoose(i); continue;
          }
        }
      }
      i++;
    }
  }

  // ── step ───────────────────────────────────────────────────────────────────
  step(dt: number): void {
    if (this.W <= 0) return;
    this.time += dt;
    this.steps++;
    const p = this.t;
    const speedMul = 0.3 + (p.speed / 100) * 1.7;
    const ws = p.windStrength / 100;
    const t = this.time;
    const raw = 10 * Math.sin(t * 0.07) + 6 * Math.sin(t * 0.19 + 1.7) + 3 * Math.sin(t * 0.43 + 4.1);
    this.windPx = raw * ws * 0.6 + (p.windDirection / 100) * ws * 60;
    this.windNorm = clamp(this.windPx / 45, -1, 1);

    this.stepFlakes(dt, speedMul);

    const melting = this.meltDur > 0;
    const rate = melting ? 0 : FINE_PRECIP * Math.pow(clamp(p.intensity, 0, 100) / 100, 1.5) * dt;
    if (melting) {
      this.meltT -= dt;
      const k = this.meltT > 0 ? Math.exp(-dt * 4.2) : 0;
      for (let c = 0; c < this.cols; c++) { this.h[c] *= k; this.fresh[c] *= k; }
      for (const L of this.ledges) if (L) for (let c = 0; c < L.n; c++) { L.h[c] *= this.meltT > 0 ? Math.exp(-dt * 3.2) : 0; L.fresh[c] = Math.min(L.fresh[c], L.h[c]); }
    } else {
      for (let c = 0; c < this.cols; c++) {
        if (this.h[c] < this.cap[c] * LAND_SLACK) { const a = Math.min(rate, this.cap[c] - this.h[c]); this.h[c] += a; this.fresh[c] += a; }
      }
    }
    if (this.ledges.length) this.stepLedges(dt, rate);
    this.relax();
    this.windDrift(this.windNorm * Math.min(1, ws * 1.5), dt);
    const k = Math.exp(-dt / COMPACTION_TAU);
    for (let c = 0; c < this.cols; c++) this.fresh[c] *= k;
    this.overflow();
    if (this.lastSlide > AVALANCHE_T) for (let n = 0; n < Math.min(3, Math.ceil(this.lastSlide)); n++) this.puff(this.colX(this.lastSlideCol), this.top - this.h[this.lastSlideCol], 0.8);

    if (this.carry) this.rollCarry();
    else if (this.cursorX > -100 && this.cursorX < this.W + 100) {
      this.computeVelocity();
      this.sweep(this.cursorX, this.cursorY, this.velX, this.velY, dt);
      if (this.ledges.length) this.sweepLedges(this.cursorX, this.cursorY, this.velX, this.velY, dt);
    }
    this.stepBalls(dt);
    this.stepLoose(dt);
  }

  private stepFlakes(dt: number, speedMul: number): void {
    const W = this.W, windPx = this.windPx, ws = this.t.windStrength / 100, t = this.time;
    const eddyAmp = 22 + 50 * ws, drift = windPx * t * 0.6;
    const pcx = this.cursorX, pcy = this.cursorY, PR = FLAKE_PUSH_RADIUS;
    this.computeVelocity();
    const pvx = this.velX, pvy = this.velY;
    const push = pvx * pvx + pvy * pvy > SWEEP_MIN_SPEED * SWEEP_MIN_SPEED;
    const pushK = Math.min(1, Math.hypot(pvx, pvy) / 600) * dt * 60;
    const top = this.top, cols = this.cols, nLedges = this.ledges.length;
    for (let i = 0; i < this.fn; i++) {
      if (push) {
        const dx = this.fx[i] - pcx, dy = this.fy[i] - pcy, d2 = dx * dx + dy * dy;
        if (d2 < PR * PR && d2 > 0.01) {
          const d = Math.sqrt(d2), k = (1 - d / PR) * (0.4 + 0.6 * this.depth[i]);
          this.fx[i] += (dx / d) * k * 12 * pushK;
          this.fy[i] += (dy / d) * k * 9 * pushK;
          this.fvx[i] += (pvx * 0.5 - this.fvx[i]) * k * 0.25;
        }
      }
      this.phase[i] += this.swayRate[i] * dt;
      const ph = this.phase[i], d = this.depth[i];
      const nx = (this.fx[i] - drift) / EDDY_PX, ny = this.fy[i] / EDDY_PX + d * 4.3;
      const ex = noise3(nx, ny, t * EDDY_TIME), ey = noise3(nx + 17.3, ny - 5.1, t * EDDY_TIME);
      const flutter = this.swayAmt[i] * (Math.cos(ph) + 0.35 * Math.cos(ph * 2.31 + 1.3)) * 14;
      const target = windPx + ex * eddyAmp * (0.55 + 0.9 * d) + flutter;
      this.fvx[i] += (target - this.fvx[i]) * Math.min(1, dt / this.tau[i]);
      this.fvy[i] = this.fall[i] * speedMul * (1 + 0.22 * ey) + this.size[i] * (1 + 0.12 * Math.sin(ph * 1.3)) * 0.08;
      this.rot[i] += (this.spin[i] + this.fvx[i] * 0.004) * dt;
      const prevY = this.fy[i];
      this.fx[i] += this.fvx[i] * dt;
      this.fy[i] += this.fvy[i] * dt * 60;
      if (this.fx[i] < -16) this.fx[i] = W + 14; else if (this.fx[i] > W + 16) this.fx[i] = -14;
      const half = this.size[i] * 0.5, x = this.fx[i];
      if (nLedges) {
        const li = this.ledgeHit(x, prevY + half, this.fy[i] + half, -1);
        if (li >= 0) {
          const L = this.ledges[li]!;
          this.ledgeDeposit(L, x, Math.PI * this.size[i] * this.size[i] * DEPOSITION * LEDGE_DEPOSIT / (COLUMN * COLUMN));
          this.respawn(i);
          continue;
        }
      }
      const c = Math.floor(x / COLUMN);
      if (c >= 0 && c < cols) {
        const sy = top - this.h[c];
        if (prevY + half <= sy + 0.5 && this.fy[i] + half >= sy) {
          if (this.h[c] < this.cap[c] * LAND_SLACK && this.meltDur === 0) this.depositPrecip(x, Math.PI * this.size[i] * this.size[i] * DEPOSITION / (COLUMN * COLUMN));
          this.respawn(i);
          continue;
        }
      }
      if (this.fy[i] > this.H + this.size[i]) this.respawn(i);
    }
  }

  /** A flake that landed or left: back to the top (or parked far below while melting). */
  private respawn(i: number): void {
    if (this.meltDur > 0) { this.fy[i] = 1e6; this.fvx[i] = 0; this.fall[i] = 0; this.size[i] = 0; return; }
    this.spawnFlake(i, false, false);
  }

  // ── draw (src/snow/render.ts) ──────────────────────────────────────────────
  private drawH(i: number): number {
    const h = this.h, n = this.cols;
    const a = h[i > 1 ? i - 2 : 0], b = h[i > 0 ? i - 1 : 0];
    const d = h[i < n - 1 ? i + 1 : n - 1], e = h[i < n - 2 ? i + 2 : n - 1];
    const v = (a + 4 * b + 6 * h[i] + 4 * d + e) / 16;
    return Math.min(v, h[i] + 0.5);
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.drawPile(ctx);
    for (const L of this.ledges) if (L) this.drawLedge(ctx, L);
    this.drawLoose(ctx);
    this.drawBalls(ctx);
    if (this.carry) this.drawSnowball(ctx, this.cx, this.cy, Math.max(3, this.cr), this.cangle);
    this.drawFlakes(ctx);
    ctx.globalAlpha = 1;
  }

  private drawPile(ctx: CanvasRenderingContext2D): void {
    const n = this.cols, top = this.top, h = this.h;
    let mh = 0;
    for (let c = 0; c < n; c++) if (h[c] > mh) mh = h[c];
    if (mh < 0.4) return;
    const key = Math.ceil(mh / 4) * 4 + top * 1000;
    if (key !== this.gradKey || !this.grad) {
      const g = ctx.createLinearGradient(0, top - Math.ceil(mh / 4) * 4, 0, top + 2);
      g.addColorStop(0, C.bodyTop); g.addColorStop(0.55, C.bodyMid); g.addColorStop(1, C.bodyBase);
      this.grad = g; this.gradKey = key;
    }
    ctx.globalAlpha = 1;
    // Body: smoothed top profile, closed along the ground line.
    ctx.beginPath();
    const xs = 0, xe = n * COLUMN;
    ctx.moveTo(xs, top + 0.5);
    ctx.lineTo(xs, top - this.drawH(0));
    for (let i = 0; i < n - 1; i++) {
      const x0 = this.colX(i), x1 = this.colX(i + 1), y0 = top - this.drawH(i), y1 = top - this.drawH(i + 1);
      ctx.quadraticCurveTo(x0, y0, (x0 + x1) * 0.5, (y0 + y1) * 0.5);
    }
    ctx.lineTo(xe, top - this.drawH(n - 1));
    ctx.lineTo(xe, top + 0.5);
    ctx.closePath();
    ctx.fillStyle = this.grad; ctx.fill();
    // Fresh layer.
    ctx.beginPath();
    ctx.moveTo(this.colX(0), top - this.drawH(0));
    for (let i = 1; i < n; i++) ctx.lineTo(this.colX(i), top - this.drawH(i));
    for (let i = n - 1; i >= 0; i--) { const t = this.drawH(i); ctx.lineTo(this.colX(i), top - t + Math.min(this.fresh[i], t)); }
    ctx.closePath();
    ctx.fillStyle = C.fresh; ctx.fill();
  }

  private drawLedge(ctx: CanvasRenderingContext2D, L: Ledge): void {
    const n = L.n, h = L.h, top = L.y;
    let mh = 0;
    for (let c = 0; c < n; c++) if (h[c] > mh) mh = h[c];
    if (mh < 0.35) return;
    const key = Math.ceil(mh) + top * 1000 + L.x0 * 1e-3;
    if (key !== L.gradKey || !L.grad) {
      const g = ctx.createLinearGradient(0, top - Math.ceil(mh), 0, top + 1);
      g.addColorStop(0, C.fresh); g.addColorStop(0.5, C.bodyTop); g.addColorStop(1, C.bodyMid);
      L.grad = g; L.gradKey = key;
    }
    const hAt = (i: number) => { const a = h[i > 0 ? i - 1 : 0], b = h[i], d = h[i < n - 1 ? i + 1 : n - 1]; return Math.min((a + 2 * b + d) / 4, b + 0.4); };
    ctx.globalAlpha = 1;
    ctx.beginPath();
    const x0 = L.x0;
    ctx.moveTo(x0, top + 0.5);
    ctx.lineTo(x0, top - hAt(0) * 0.6);
    for (let i = 0; i < n - 1; i++) {
      const xa = x0 + (i + 0.5) * COLUMN, xb = xa + COLUMN, ya = top - hAt(i), yb = top - hAt(i + 1);
      ctx.quadraticCurveTo(xa, ya, (xa + xb) * 0.5, (ya + yb) * 0.5);
    }
    ctx.lineTo(x0 + n * COLUMN, top - hAt(n - 1) * 0.6);
    ctx.lineTo(x0 + n * COLUMN, top + 0.5);
    ctx.closePath();
    ctx.fillStyle = L.grad; ctx.fill();
  }

  private drawFlakes(ctx: CanvasRenderingContext2D): void {
    if (!this.flakeAtlas) this.flakeAtlas = buildFlakeAtlas();
    const atlas = this.flakeAtlas;
    let lastAlpha = -1;
    const fade = this.meltDur > 0 ? clamp(this.meltT / this.meltDur, 0, 1) : 1;
    if (fade <= 0) return;
    for (let i = 0; i < this.fn; i++) {
      const d = this.depth[i], size = this.size[i];
      let cell: number, diam: number, alpha: number;
      if (d < 0.32) { cell = S_POINT; diam = Math.max(1.5, size * 1.7); alpha = 0.34 + 0.8 * d; }
      else if (d < 0.93) { cell = S_SOFT; diam = size * 1.95; alpha = (0.55 + 0.45 * d) * (0.9 + 0.1 * Math.sin(this.rot[i] * 2.7)); }
      else { cell = S_BOKEH; const k = (d - 0.93) / 0.07; diam = size * (2.2 + 1.8 * k); alpha = 0.22 - 0.1 * k; }
      if (size <= 0) continue;
      const qa = Math.round((alpha > 1 ? 1 : alpha) * fade * 32) / 32;
      if (qa !== lastAlpha) { ctx.globalAlpha = qa; lastAlpha = qa; }
      const hd = diam * 0.5;
      if (atlas) ctx.drawImage(atlas, cell * SPRITE, 0, SPRITE, SPRITE, this.fx[i] - hd, this.fy[i] - hd, diam, diam);
      else { ctx.fillStyle = '#f0f8ff'; ctx.beginPath(); ctx.arc(this.fx[i], this.fy[i], hd * 0.5, 0, Math.PI * 2); ctx.fill(); }
    }
    ctx.globalAlpha = 1;
  }

  private drawLoose(ctx: CanvasRenderingContext2D): void {
    if (this.ln === 0) return;
    ctx.globalAlpha = 1;
    ctx.fillStyle = C.grain;
    let drops = false;
    for (let i = 0; i < this.ln; i++) {
      if (this.lkind[i] !== GRAIN) { if (this.lkind[i] === DROP) drops = true; continue; }
      ctx.beginPath(); ctx.arc(this.lx[i], this.ly[i], this.lsize[i], 0, Math.PI * 2); ctx.fill();
    }
    if (drops) this.drawDrops(ctx);
    ctx.fillStyle = '#eef6ff';
    for (let i = 0; i < this.ln; i++) {
      if (this.lkind[i] !== POWDER) continue;
      ctx.globalAlpha = this.lalpha[i] * this.llife[i] * 0.75;
      ctx.beginPath(); ctx.arc(this.lx[i], this.ly[i], this.lsize[i], 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawDrops(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#d6ebff';
    for (let i = 0; i < this.ln; i++) {
      if (this.lkind[i] !== DROP) continue;
      const r = this.lsize[i], x = this.lx[i], y = this.ly[i];
      ctx.globalAlpha = this.lalpha[i];
      ctx.beginPath(); ctx.ellipse(x, y, r * 0.8, r * 1.35, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawSnowball(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number): void {
    if (!this.ballSprite) this.ballSprite = buildBallSprite();
    const sprite = this.ballSprite;
    ctx.globalAlpha = 1;
    if (sprite) { const k = r / BALL_R; ctx.drawImage(sprite, x - BALL_CX * k, y - BALL_CY * k, BALL_CELL * k, BALL_CELL * k); }
    else { ctx.fillStyle = C.ballMid; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill(); }
    if (r < 5) return;
    ctx.fillStyle = '#c6d2de';
    for (let i = 0; i < SPECKS.length; i += 3) {
      const a = angle + SPECKS[i], px = Math.cos(a) * SPECKS[i + 1], py = Math.sin(a) * SPECKS[i + 1];
      ctx.globalAlpha = 0.45 * (1 - (px * px + py * py));
      ctx.beginPath(); ctx.arc(x + px * r, y + py * r, Math.max(0.8, SPECKS[i + 2] * r), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }

  private drawBalls(ctx: CanvasRenderingContext2D): void {
    ctx.fillStyle = '#e4eef7';
    for (let j = 0; j < MAX_BALLS; j++) {
      const b = this.balls[j];
      if (!b.alive || b.kind !== BALL) continue;
      for (let k = 0; k < b.trailN; k++) {
        const idx = (b.trailHead - b.trailN + k + TRAIL_LEN) % TRAIL_LEN;
        ctx.globalAlpha = ((k + 1) / b.trailN) * 0.28;
        ctx.beginPath(); ctx.arc(b.trail[idx * 2], b.trail[idx * 2 + 1], b.r * (0.4 + (k / b.trailN) * 0.5), 0, Math.PI * 2); ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
    for (let j = 0; j < MAX_BALLS; j++) { const b = this.balls[j]; if (b.alive) this.drawSnowball(ctx, b.x, b.y, b.r, b.angle); }
  }

  // ── test / debug hooks ─────────────────────────────────────────────────────
  /** Total snow on the ground (h-units), for tests and the lab page. */
  pileMass(): number { let m = 0; for (let c = 0; c < this.cols; c++) m += this.h[c]; return m; }
  /** Live snowballs + the carried one. */
  ballCount(): number { let n = this.carry ? 1 : 0; for (let j = 0; j < MAX_BALLS; j++) if (this.balls[j].alive && this.balls[j].kind === BALL) n++; return n; }
  get carrying(): boolean { return this.carry; }
  get pileTop(): number { return this.top; }
  heightAt(x: number): number { const c = this.colAt(x); return c >= 0 && c < this.cols ? this.h[c] : 0; }
}
