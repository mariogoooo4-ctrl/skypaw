/**
 * Shared contract and helpers for ambient effects (Blossom Petals, Spring
 * Pollen, Fireflies, Starfall).
 *
 * A system is pure TypeScript: it owns a fixed-capacity ParticlePool, steps on
 * the fixed 60 Hz clock, draws only pre-rendered atlas sprites, and allocates
 * nothing per frame. Coordinates are CSS px.
 */
import type { SpriteAtlas } from '../engine/atlas.ts';
import type { ParticlePool } from '../engine/pool.ts';
import type { Rng } from '../snow/timestep.ts';

export interface Region { x: number; y: number; w: number; h: number }

/** The EffectConfig fields ambient systems read. */
export interface AmbientParams {
  enabled: boolean;
  intensity: number; speed: number;
  windStrength: number; windDirection: number;
  glowIntensity: number; glowSize: number;
  trailLength: number; brightness: number;
}

export const AMBIENT_DEFAULTS: AmbientParams = {
  enabled: false, intensity: 50, speed: 45, windStrength: 20, windDirection: 8,
  glowIntensity: 60, glowSize: 55, trailLength: 65, brightness: 80,
};

export interface AmbientSystem {
  readonly key: string;
  readonly pool: ParticlePool<string>;
  /** Sprite keys this system draws; painted at `px` device px per CSS px. */
  defineSprites(atlas: SpriteAtlas, px: number): void;
  setParams(p: AmbientParams): void;
  setViewport(w: number, h: number): void;
  /** Regions where no new particles may appear (large-window suspension). */
  setSuspended(regions: readonly Region[]): void;
  step(dt: number, time: number, windPx: number): void;
  draw(ctx: CanvasRenderingContext2D, atlas: SpriteAtlas, scale: number): void;
  /** Nothing alive and nothing will spawn: drawing can stop. */
  isIdle(): boolean;
  /**
   * Everything on screen moves slowly right now, so drawing at the slow rate
   * (performance.ts SLOW_EFFECT_FPS, 30 fps) looks the same as at 60 fps.
   * Absent = always drawn at the full rate.
   */
  slowMotion?(): boolean;
  /** Forget cached atlas frames (the atlas was rebuilt). */
  invalidateFrames(): void;
  clear(): void;
}

export function inRegions(regions: readonly Region[], x: number, y: number, vw: number, vh: number): boolean {
  if (regions.length === 0) return false;
  // Off-screen margins count as the nearest monitor (see atmosphere.ts).
  const cx = x < 0 ? 0 : x >= vw ? vw - 0.5 : x, cy = y < 0 ? 0 : y >= vh ? vh - 0.5 : y;
  for (let i = 0; i < regions.length; i++) {
    const r = regions[i];
    if (cx >= r.x && cx < r.x + r.w && cy >= r.y && cy < r.y + r.h) return true;
  }
  return false;
}

/** Standard normal sample (Box–Muller). */
export function gaussian(rng: Rng): number {
  const u = Math.max(rng(), 1e-12), v = rng();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function hash3(x: number, y: number, z: number): number {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(z | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2147483647.5 - 1;   // −1…1
}
const fade = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: number, b: number, k: number) => a + (b - a) * k;

/** Smooth 3-D value noise in −1…1 (x, y in noise units, t in time units). */
export function noise3(x: number, y: number, t: number): number {
  const xi = Math.floor(x), yi = Math.floor(y), ti = Math.floor(t);
  const xf = fade(x - xi), yf = fade(y - yi), tf = fade(t - ti);
  const c0 = lerp(lerp(hash3(xi, yi, ti), hash3(xi + 1, yi, ti), xf), lerp(hash3(xi, yi + 1, ti), hash3(xi + 1, yi + 1, ti), xf), yf);
  const c1 = lerp(lerp(hash3(xi, yi, ti + 1), hash3(xi + 1, yi, ti + 1), xf), lerp(hash3(xi, yi + 1, ti + 1), hash3(xi + 1, yi + 1, ti + 1), xf), yf);
  return lerp(c0, c1, tf);
}

/** Draw a sprite frame centred at (x, y), rotated, scaled to w × h CSS px, with alpha. No save/restore. */
export function blit(ctx: CanvasRenderingContext2D, img: CanvasImageSource, sx: number, sy: number, sw: number, sh: number,
  x: number, y: number, w: number, h: number, rot: number, alpha: number, scale: number): void {
  ctx.globalAlpha = alpha;
  if (rot === 0) {
    ctx.setTransform(scale, 0, 0, scale, x * scale, y * scale);
  } else {
    const c = Math.cos(rot) * scale, s = Math.sin(rot) * scale;
    ctx.setTransform(c, s, -s, c, x * scale, y * scale);
  }
  ctx.drawImage(img, sx, sy, sw, sh, -w / 2, -h / 2, w, h);
}

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
