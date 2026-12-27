/**
 * ATMOS Rain — atmospheric rainfall for the DESKTOP LAYER.
 *
 * Runs in the atmos-desktop window, which Windows composites behind the desktop
 * icons and every application window. Rain therefore never covers application
 * content: windows hide it naturally, and it is visible only over exposed
 * desktop. Pure TypeScript, fixed step, no DOM.
 *
 *   • Streaks in three depth bands (parallax speed, length, width, alpha), wind
 *     shared with the overlay through wall-clock time (windAt).
 *   • Faint mist (visual only).
 *   • Subtle ground splashes where rain meets the taskbar / Dock top or the screen bottom.
 *     A streak ends exactly where it meets that surface (rounded Dock ends included):
 *     only its part above is drawn, and it splashes where its head touches down.
 *   • Per-region suspension: no new rain spawns in a suspended region; drops
 *     already falling finish, so the rain settles instead of vanishing.
 */
import { MAX_STREAKS, GRAVITY } from './constants.ts';
import type { Rng } from '../snow/timestep.ts';
import { topAt, streakVisibleShare, type TopProfile } from './edges.ts';

export interface AtmosParams { intensity: number; speed: number; windStrength: number; windDirection: number; splashIntensity: number }

export const DEFAULT_ATMOS: AtmosParams = { intensity: 55, speed: 58, windStrength: 35, windDirection: 20, splashIntensity: 55 };

export interface Region { x: number; y: number; w: number; h: number }

/** Wind (px/s, + = to the right) at absolute time t (s). Same for desktop layer and overlay. */
export function windAt(t: number, p: { windStrength: number; windDirection: number }): number {
  const ws = p.windStrength / 100;
  const raw = Math.sin(t * 0.12) * 60 + Math.sin(t * 0.33 + 1.1) * 30 + Math.sin(t * 0.71 + 2.3) * 12;
  return raw * ws + (p.windDirection / 100) * ws * 200;
}

/** Wall-clock seconds (both layers agree on the wind). */
export const wallClock = (): number => (Date.now() / 1000) % 100000;

export function streakTarget(intensity: number): number {
  return intensity > 0 ? Math.min(MAX_STREAKS, Math.round(40 + (intensity / 100) * 240)) : 0;
}

const speedMul = (speed: number) => 0.4 + (speed / 100) * 2.2;
/** Mean fall speed of the streak population (px/s): E[0.4 + 0.9·u^1.2] · 360 · speedMul. */
const meanFall = (speed: number) => 360 * (0.4 + 0.9 / 2.2) * speedMul(speed);

/**
 * Raindrops crossing one horizontal px per second on a view of the given size —
 * the same flux the streaks show, used by the overlay to feed ledges and the
 * taskbar without needing the desktop layer's particles.
 */
export function rainFlux(p: { intensity: number; speed: number }, viewW: number, viewH: number): number {
  const n = streakTarget(p.intensity);
  if (n === 0 || viewW <= 0 || viewH <= 0) return 0;
  return (n * meanFall(p.speed) / viewH) / (viewW + 120);
}

export class StreakPool {
  n = 0;
  readonly x = new Float32Array(MAX_STREAKS); readonly y = new Float32Array(MAX_STREAKS);
  readonly vx = new Float32Array(MAX_STREAKS); readonly vy = new Float32Array(MAX_STREAKS);
  readonly len = new Float32Array(MAX_STREAKS); readonly width = new Float32Array(MAX_STREAKS);
  readonly alpha = new Float32Array(MAX_STREAKS); readonly depth = new Float32Array(MAX_STREAKS);
  /** 1 = parked (its spawn point is in a suspended region): not drawn, not moving. */
  readonly parked = new Uint8Array(MAX_STREAKS);
  /** Share of the streak (from its tail) above the ground: 1 = all of it is drawn. */
  readonly vis = new Float32Array(MAX_STREAKS).fill(1);
  /** 1 once its head has touched the ground (it has splashed; it ends when its tail does). */
  readonly landed = new Uint8Array(MAX_STREAKS);
}

const MAX_MIST = 120;
const MAX_SPLASH = 160;

export class SplashPool {
  n = 0;
  readonly x = new Float32Array(MAX_SPLASH); readonly y = new Float32Array(MAX_SPLASH);
  readonly vx = new Float32Array(MAX_SPLASH); readonly vy = new Float32Array(MAX_SPLASH);
  readonly r = new Float32Array(MAX_SPLASH); readonly a = new Float32Array(MAX_SPLASH);
  readonly kind = new Uint8Array(MAX_SPLASH);
  add(kind: number, x: number, y: number, vx: number, vy: number, r: number, a: number): void {
    if (this.n >= MAX_SPLASH) return;
    const i = this.n++;
    this.kind[i] = kind; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy; this.r[i] = r; this.a[i] = a;
  }
  remove(i: number): void {
    const j = --this.n;
    if (i === j) return;
    this.kind[i] = this.kind[j]; this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j];
    this.vy[i] = this.vy[j]; this.r[i] = this.r[j]; this.a[i] = this.a[j];
  }
}

export class Mist {
  readonly x = new Float32Array(MAX_MIST); readonly y = new Float32Array(MAX_MIST);
  readonly vx = new Float32Array(MAX_MIST); readonly vy = new Float32Array(MAX_MIST);
  readonly a = new Float32Array(MAX_MIST); readonly size = new Float32Array(MAX_MIST);
  readonly n = MAX_MIST;
  /** Overall opacity 0–1 (fades with intensity and suspension). */
  level = 0;
}

export class RainAtmosphere {
  readonly rng: Rng;
  params: AtmosParams = { ...DEFAULT_ATMOS };
  viewW = 0; viewH = 0;
  /** Screen y where rain meets the ground (taskbar top), CSS px; null = view bottom. */
  groundY: number | null = null;
  /**
   * The ground's own shape when it does not span the screen (the Mac Dock: a centred bar
   * with rounded ends). Beside it rain falls on to the bottom of the view.
   */
  groundBar: TopProfile | null = null;
  time: number;
  windPx = 0;
  readonly streaks = new StreakPool();
  readonly splashes = new SplashPool();
  readonly mist = new Mist();
  raining = true;
  steps = 0;
  private regions: Region[] = [];
  private mistReady = false;

  constructor(rng: Rng, startTime = 0) { this.rng = rng; this.time = startTime; }

  setParams(p: AtmosParams): void { this.params = p; }
  setViewport(w: number, h: number): void {
    if (w !== this.viewW || h !== this.viewH) { this.viewW = w; this.viewH = h; if (!this.mistReady && w > 0) this.seedMist(); }
  }
  setGround(y: number | null): void { this.groundY = y; this.groundBar = null; }
  /**
   * The taskbar / Dock as the ground (CSS px, `cornerR` = its rounded ends): rain ends on its
   * top, follows its rounded ends down and falls past it beside a Dock shorter than the view.
   */
  setGroundRect(r: { left: number; top: number; right: number; cornerR?: number } | null): void {
    if (!r) { this.groundY = null; this.groundBar = null; return; }
    this.groundY = r.top;
    const fullWidth = r.left <= 0.5 && r.right >= this.viewW - 0.5 && !(r.cornerR ?? 0);
    this.groundBar = fullWidth ? null : { left: r.left, top: r.top, width: r.right - r.left, cornerR: r.cornerR ?? 0 };
  }

  /** Highest point of the ground (nothing above it can touch it). */
  groundTop(): number { return Math.min(this.groundBar ? this.groundBar.top : this.groundY ?? this.viewH, this.viewH); }

  /** Where a drop at screen x meets the ground (CSS px). */
  groundAt = (x: number): number => {
    const bottom = this.viewH;
    const g = this.groundBar;
    if (g) return Math.min(bottom, topAt(g, x));
    return Math.min(this.groundY ?? bottom, bottom);
  };
  /** Regions (CSS px) where rainfall is suspended (large foreground window). */
  setSuspended(regions: readonly Region[]): void { this.regions = regions.slice(); }
  get suspendedRegions(): readonly Region[] { return this.regions; }

  /**
   * Whether (x, y) belongs to a suspended monitor. Drops spawn and wrap up to
   * 60 px beyond the view, so positions are clamped into the view first: the
   * off-screen margin next to a suspended monitor counts as that monitor.
   */
  private suspendedAt(x: number, y: number): boolean {
    const cx = Math.min(Math.max(x, 0), Math.max(0, this.viewW - 0.5));
    const cy = Math.min(Math.max(y, 0), Math.max(0, this.viewH - 0.5));
    for (const r of this.regions) if (cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h) return true;
    return false;
  }

  /** Fraction of the view that is suspended (0–1), for the mist fade. */
  private suspendedShare(): number {
    if (this.regions.length === 0 || this.viewW <= 0) return 0;
    let a = 0;
    for (const r of this.regions) {
      const w = Math.max(0, Math.min(this.viewW, r.x + r.w) - Math.max(0, r.x));
      const h = Math.max(0, Math.min(this.viewH, r.y + r.h) - Math.max(0, r.y));
      a += w * h;
    }
    return Math.min(1, a / (this.viewW * this.viewH));
  }

  /** Nothing in flight and nothing to draw (lets the renderer idle). */
  isIdle(): boolean {
    let live = 0;
    for (let i = 0; i < this.streaks.n; i++) if (!this.streaks.parked[i]) { live++; break; }
    return live === 0 && this.splashes.n === 0 && this.mist.level < 0.002;
  }

  activeStreaks(): number {
    let n = 0;
    for (let i = 0; i < this.streaks.n; i++) if (!this.streaks.parked[i]) n++;
    return n;
  }

  private seedMist(): void {
    const m = this.mist, r = this.rng;
    for (let i = 0; i < m.n; i++) {
      m.x[i] = r() * this.viewW; m.y[i] = r() * this.viewH;
      m.vx[i] = (r() - 0.5) * 8; m.vy[i] = 4 + r() * 12;
      m.a[i] = 0.012 + r() * 0.025; m.size[i] = 1.5 + r() * 3.5;
    }
    this.mistReady = true;
  }

  private spawn(i: number, scatter: boolean): void {
    const st = this.streaks, r = this.rng, p = this.params;
    const depth = Math.pow(r(), 1.2), ds = 0.4 + depth * 0.9;
    let x = r() * (this.viewW + 120) - 60;
    if (this.regions.length) {
      for (let k = 0; k < 4 && this.suspendedAt(x, 0); k++) x = r() * (this.viewW + 120) - 60;
      if (this.suspendedAt(x, 0)) { st.parked[i] = 1; return; }
    }
    st.parked[i] = 0;
    st.vis[i] = 1;
    st.landed[i] = 0;
    st.x[i] = x;
    st.y[i] = scatter ? r() * this.viewH : -r() * 200;
    st.vx[i] = this.windPx * ds * 0.8 + (r() - 0.5) * 15;
    st.vy[i] = (280 + r() * 160) * ds * speedMul(p.speed);
    st.len[i] = (12 + r() * 22) * ds;
    st.width[i] = (0.4 + r() * 0.9) * ds;
    st.alpha[i] = (0.06 + r() * 0.22) * ds;
    st.depth[i] = depth;
  }

  step(dt: number): void {
    this.time += dt;
    this.steps++;
    const p = this.params;
    this.windPx = windAt(this.time, p);
    const st = this.streaks;
    const target = this.raining ? streakTarget(p.intensity) : 0;
    const scatter = this.steps < 3;
    while (st.n < target) { this.spawn(st.n, scatter); st.n++; }
    if (st.n > target) st.n = target;
    const sp = p.splashIntensity / 100;
    const groundAt = this.groundAt;
    const r = this.rng;
    for (let i = 0; i < st.n; i++) {
      if (st.parked[i]) {
        // Parked drops come back from the top of the sky once the region resumes.
        if (this.regions.length === 0 || r() < 0.02) { this.spawn(i, false); }
        continue;
      }
      // Small (far) drops fall slower, so the same wind slants them more than big near drops.
      st.vx[i] += (this.windPx * (0.4 + st.depth[i] * 0.9) * 0.8 * (1.25 - 0.45 * st.depth[i]) - st.vx[i]) * Math.min(1, 2.5 * dt);
      st.x[i] += st.vx[i] * dt;
      st.y[i] += st.vy[i] * dt;
      // The streak runs from its tail to its head along its velocity; it meets the ground
      // with its head first and is gone once its tail has reached it too.
      const m = Math.hypot(st.vx[i], st.vy[i]) || 1, hx = st.vx[i] / m * st.len[i] / 2, hy = st.vy[i] / m * st.len[i] / 2;
      const x0 = st.x[i] - hx, y0 = st.y[i] - hy, x1 = st.x[i] + hx, y1 = st.y[i] + hy;
      const k = y1 < this.groundTop() ? 1 : streakVisibleShare(x0, y0, x1, y1, groundAt);
      st.vis[i] = k;
      if (k < 1 && !st.landed[i]) {
        st.landed[i] = 1;
        // Subtle ground splash (near drops more often) where the head touched down; the
        // overlay owns the taskbar splash.
        const sx = x0 + (x1 - x0) * k, sy = groundAt(sx);
        if (st.depth[i] > 0.45 && r() < 0.22 * sp) {
          this.splashes.add(0, sx, sy - 1, 0, 0, 0.8 + st.depth[i] * 1.2, 0.18 + 0.12 * sp);
          if (r() < 0.5) this.splashes.add(1, sx, sy - 1, (r() - 0.5) * 40, -(20 + r() * 35) * (0.5 + sp), 0.5 + st.depth[i] * 0.4, 0.3);
        }
      }
      if (k <= 0.02) { this.spawn(i, false); continue; }
      if (st.x[i] < -60 || st.x[i] > this.viewW + 60) {
        st.x[i] = st.x[i] < -60 ? this.viewW + 55 : -55;
        // Wrapping onto a suspended monitor would be new rain there.
        if (this.regions.length && this.suspendedAt(st.x[i], st.y[i])) st.parked[i] = 1;
      }
    }

    const f = this.splashes;
    for (let i = f.n - 1; i >= 0; i--) {
      if (f.kind[i] === 0) { f.r[i] += 18 * dt; f.a[i] -= 1.4 * dt; }
      else { f.vy[i] += GRAVITY * 0.5 * dt; f.x[i] += f.vx[i] * dt; f.y[i] += f.vy[i] * dt; f.a[i] -= 1.6 * dt; }
      if (f.a[i] <= 0) f.remove(i);
    }

    // Mist: drifts with the wind; fades out over suspended regions and with no rain.
    const m = this.mist;
    const want = (this.raining ? Math.min(p.intensity / 40, 1) : 0) * (1 - this.suspendedShare());
    m.level += (want - m.level) * Math.min(1, dt * 1.5);
    if (m.level > 0.002) {
      for (let i = 0; i < m.n; i++) {
        m.x[i] += (this.windPx * 0.15 + m.vx[i]) * dt;
        m.y[i] += m.vy[i] * dt;
        if (m.y[i] > this.viewH + 4) { m.y[i] = -4; m.x[i] = r() * this.viewW; }
        if (m.x[i] < 0) m.x[i] = this.viewW; else if (m.x[i] > this.viewW) m.x[i] = 0;
      }
    }
  }

  clear(): void { this.streaks.n = 0; this.splashes.n = 0; this.mist.level = 0; }
}
