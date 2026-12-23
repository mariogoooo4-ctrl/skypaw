/**
 * Performance modes — one user setting that every rendering surface reads.
 *
 *   particleScale  multiplies particle capacities / counts of ambient effects
 *   fpsCap         frame-rate cap of the window's FrameScheduler (0 = display rate)
 *   slowFps        cap for slow-moving effects (Fireflies, Spring Pollen, Starfall
 *                  between meteors); 0 = same as fpsCap
 *   idleHz         update frequency while nothing visible changes
 *   textureScale   resolution of pre-rendered particle sprites
 *   renderScale    canvas backing-store resolution relative to the device pixel ratio
 *
 * 'balanced' is the default and keeps today's visual quality (full resolution,
 * same particle counts) with a 60 fps cap. 'efficiency' is an explicit opt-in
 * that trades resolution and frame rate for lower GPU/CPU use. Snow and Rain
 * physics are never changed by the mode: only frame rate and render scale apply
 * to them. 'ultra' is the opt-in "max / smooth" option: display rate, no slow cap
 * and no battery reduction.
 */
export type PerfMode = 'efficiency' | 'balanced' | 'ultra';

/** Default frame rate of slow-moving ambient effects (Fireflies, Pollen, Starfall between meteors). */
export const SLOW_EFFECT_FPS = 30;
/** Frame-rate ceiling while the PC runs on battery (or Windows energy saver is on). 0 = no reduction. */
export const BATTERY_FPS_CAP = 30;
/** Slow-effect rate on battery. */
export const BATTERY_SLOW_FPS = 24;
/** Idle polling rate on battery. */
export const BATTERY_IDLE_HZ = 2;

export interface PerfProfile {
  mode: PerfMode;
  particleScale: number;
  fpsCap: number;
  slowFps: number;
  idleHz: number;
  textureScale: number;
  renderScale: number;
}

export const PERF_PROFILES: Record<PerfMode, PerfProfile> = {
  efficiency: { mode: 'efficiency', particleScale: 0.6, fpsCap: 30, slowFps: 24, idleHz: 2, textureScale: 0.75, renderScale: 0.75 },
  balanced:   { mode: 'balanced',   particleScale: 1.0, fpsCap: 60, slowFps: SLOW_EFFECT_FPS, idleHz: 4, textureScale: 1.0,  renderScale: 1.0 },
  ultra:      { mode: 'ultra',      particleScale: 1.4, fpsCap: 0,  slowFps: 0,  idleHz: 8, textureScale: 1.25, renderScale: 1.0 },
};

export const PERF_DEFAULT: PerfMode = 'balanced';
export const LS_PERF = 'atmos-performance';

export function isPerfMode(x: unknown): x is PerfMode {
  return x === 'efficiency' || x === 'balanced' || x === 'ultra';
}

export function loadPerfMode(): PerfMode {
  try {
    const raw = localStorage.getItem(LS_PERF);
    if (raw) { const m = JSON.parse(raw)?.mode; if (isPerfMode(m)) return m; }
  } catch { /* ignore */ }
  return PERF_DEFAULT;
}

export function persistPerfMode(mode: PerfMode): void {
  try { localStorage.setItem(LS_PERF, JSON.stringify({ mode })); } catch { /* ignore */ }
}

export function perfProfile(mode: PerfMode): PerfProfile { return PERF_PROFILES[mode] ?? PERF_PROFILES[PERF_DEFAULT]; }

/** Power state reported by the Rust side (atmos://power-state). */
export interface PowerState {
  /** False while the session is locked or the display is off: nothing can be seen. */
  screenActive: boolean;
  /** Running on battery (AC unplugged). */
  onBattery: boolean;
  /** Windows battery / energy saver is on. */
  saver: boolean;
}

export const POWER_DEFAULT: PowerState = { screenActive: true, onBattery: false, saver: false };

export interface FramePolicy { fpsCap: number; slowFps: number; idleHz: number; paused: boolean }

const capMin = (a: number, b: number) => (a <= 0 ? b : b <= 0 ? a : Math.min(a, b));

/**
 * Scheduler settings for a rendering surface: the performance profile, reduced
 * on battery / energy saver (except in 'ultra', the explicit max option), and
 * paused while the screen cannot be seen.
 */
export function framePolicy(p: PerfProfile, power: PowerState = POWER_DEFAULT): FramePolicy {
  const reduce = (power.onBattery || power.saver) && p.mode !== 'ultra' && BATTERY_FPS_CAP > 0;
  const fpsCap = reduce ? capMin(p.fpsCap, BATTERY_FPS_CAP) : p.fpsCap;
  let slowFps = reduce ? capMin(p.slowFps, BATTERY_SLOW_FPS) : p.slowFps;
  if (slowFps > 0 && fpsCap > 0 && slowFps >= fpsCap) slowFps = 0;   // no lower than the window rate
  const idleHz = reduce ? Math.min(p.idleHz, BATTERY_IDLE_HZ) : p.idleHz;
  return { fpsCap, slowFps, idleHz, paused: !power.screenActive };
}

export function isPowerState(x: unknown): x is PowerState {
  const o = x as Partial<PowerState> | null;
  return !!o && typeof o.screenActive === 'boolean' && typeof o.onBattery === 'boolean' && typeof o.saver === 'boolean';
}
