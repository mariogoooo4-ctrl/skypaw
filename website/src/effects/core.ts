/**
 * Shared pieces of the Skypaw website effects: deterministic RNG, smooth value
 * noise, the fixed-step clock, sprite canvases and the system contract.
 * Ported from the Skypaw app (src/snow/timestep.ts, src/ambient/common.ts).
 * No DOM access at import time; nothing here allocates per frame.
 */

/** The four ported from the app, then three light web previews (extras.ts). */
export type Kind = 'snow' | 'petals' | 'fireflies' | 'leaves' | 'rain' | 'pollen' | 'starfall';
export type Amount = 'light' | 'medium' | 'heavy';
export type Rng = () => number;

export const KINDS: readonly Kind[] = ['snow', 'petals', 'fireflies', 'leaves', 'rain', 'pollen', 'starfall'];
export const AMOUNTS: readonly Amount[] = ['light', 'medium', 'heavy'];

/** The app's mode table per Amount level (src/data/effectsState.ts, amount.ts §6). */
export interface Tuning {
  intensity: number; speed: number; windStrength: number; windDirection: number;
  glowIntensity: number; glowSize: number; leafSize: number; gusts: boolean;
}

const T = (intensity: number, speed: number, windStrength: number, windDirection: number, extra: Partial<Tuning> = {}): Tuning =>
  ({ intensity, speed, windStrength, windDirection, glowIntensity: 60, glowSize: 55, leafSize: 50, gusts: false, ...extra });

export const TUNING: Readonly<Record<Kind, Readonly<Record<Amount, Tuning>>>> = {
  snow: { light: T(20, 20, 10, 10), medium: T(48, 38, 30, 12), heavy: T(75, 65, 55, 25) },
  petals: { light: T(25, 25, 10, 5), medium: T(50, 40, 20, 8), heavy: T(80, 65, 45, 25) },
  fireflies: {
    light: T(25, 25, 0, 0, { glowIntensity: 45, glowSize: 40 }),
    medium: T(55, 45, 0, 0, { glowIntensity: 65, glowSize: 60 }),
    heavy: T(80, 70, 0, 0, { glowIntensity: 92, glowSize: 85 }),
  },
  leaves: {
    light: T(25, 25, 15, 5, { leafSize: 50 }),
    medium: T(50, 40, 30, 10, { leafSize: 55, gusts: true }),
    heavy: T(70, 60, 55, 20, { leafSize: 60, gusts: true }),
  },
  rain: { light: T(25, 40, 10, 10), medium: T(50, 55, 20, 15), heavy: T(80, 70, 40, 25) },
  pollen: { light: T(25, 20, 5, 5), medium: T(50, 30, 10, 8), heavy: T(80, 40, 15, 10) },
  starfall: { light: T(25, 50, 0, 0), medium: T(50, 50, 0, 0), heavy: T(80, 50, 0, 0) },
};

/** What the host tells a system about the pointer (CSS px, relative to the canvas). */
export type PointerPhase = 'move' | 'down' | 'up' | 'leave';

export interface EffectSystem {
  readonly kind: Kind;
  /** Canvas size and the y of the ground/pile line, CSS px. */
  resize(w: number, h: number, ground: number): void;
  setTuning(t: Tuning): void;
  step(dt: number): void;
  draw(ctx: CanvasRenderingContext2D, dpr: number): void;
  /** Pointer sample; returns true if the system takes the gesture (e.g. a press on the snow pile). */
  pointer(phase: PointerPhase, x: number, y: number, tSec: number): boolean;
  /** Would a press at (x, y) be taken? (decides whether a touch may scroll the page). */
  wantsPress(x: number, y: number): boolean;
  /** Fill the scene as if it had been running a while (static frames, first paint). */
  prime(): void;
  /** Optional: start empty, particles arriving from the top (a live season switch). */
  enter?(): void;
  /** Optional: ledges above the ground where the effect also settles (snow). */
  setLedges?(rects: readonly ({ x0: number; x1: number; y: number; maxH?: number } | null | undefined)[]): void;
  /** Optional: knock what settled on ledge i off it. */
  shakeLedge?(i: number, dir?: number): void;
  /** Optional: fade out what settled (season change); `finished` turns true when done. */
  melt?(seconds?: number): void;
  readonly finished?: boolean;
}

/** Deterministic PRNG (mulberry32), as in the app. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1;
}
const fade = (t: number) => t * t * (3 - 2 * t);
export const lerp = (a: number, b: number, k: number) => a + (b - a) * k;
export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);

/** Smooth 3-D value noise in −1…1. */
export function noise3(x: number, y: number, t: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), ti = Math.floor(t);
  const xf = fade(x - xi), yf = fade(y - yi), tf = fade(t - ti);
  const c0 = lerp(lerp(hash3(xi, yi, ti), hash3(xi + 1, yi, ti), xf), lerp(hash3(xi, yi + 1, ti), hash3(xi + 1, yi + 1, ti), xf), yf);
  const c1 = lerp(lerp(hash3(xi, yi, ti + 1), hash3(xi + 1, yi, ti + 1), xf), lerp(hash3(xi, yi + 1, ti + 1), hash3(xi + 1, yi + 1, ti + 1), xf), yf);
  return lerp(c0, c1, tf);
}

export const FIXED_DT = 1 / 60;
export const MAX_SUBSTEPS = 5;

/** Fixed-timestep accumulator (render at display rate, simulate at 60 Hz). */
export class FixedStepper {
  accumulator = 0;
  advance(frameDt: number, sys: EffectSystem): number {
    if (!(frameDt > 0)) return 0;
    this.accumulator += Math.min(frameDt, 0.25);
    let n = 0;
    while (this.accumulator >= FIXED_DT && n < MAX_SUBSTEPS) {
      sys.step(FIXED_DT);
      this.accumulator -= FIXED_DT;
      n++;
    }
    if (n === MAX_SUBSTEPS && this.accumulator >= FIXED_DT) this.accumulator = 0;
    return n;
  }
}

export type SpriteCanvas = HTMLCanvasElement | OffscreenCanvas;
export type Ctx2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** A scratch canvas for pre-rendered sprites (OffscreenCanvas where available). */
export function makeSprite(w: number, h: number, paint: (g: Ctx2D, w: number, h: number) => void): SpriteCanvas | null {
  const W = Math.max(1, Math.ceil(w)), H = Math.max(1, Math.ceil(h));
  let cv: SpriteCanvas;
  if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(W, H);
  else if (typeof document !== 'undefined') { cv = document.createElement('canvas'); cv.width = W; cv.height = H; }
  else return null;
  const g = cv.getContext('2d') as Ctx2D | null;
  if (!g) return null;
  paint(g, W, H);
  return cv;
}

/** Draw a sprite centred at (x, y), rotated, w × h CSS px. Leaves a transform set (caller resets). */
export function blit(ctx: CanvasRenderingContext2D, img: CanvasImageSource, x: number, y: number,
  w: number, h: number, rot: number, alpha: number, dpr: number): void {
  ctx.globalAlpha = alpha;
  if (rot === 0) ctx.setTransform(dpr, 0, 0, dpr, x * dpr, y * dpr);
  else {
    const c = Math.cos(rot) * dpr, s = Math.sin(rot) * dpr;
    ctx.setTransform(c, s, -s, c, x * dpr, y * dpr);
  }
  ctx.drawImage(img, -w / 2, -h / 2, w, h);
}
