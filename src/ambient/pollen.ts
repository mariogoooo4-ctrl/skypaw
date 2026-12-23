/**
 * Spring Pollen (EffectsState key 'pollen') — TASK 045.
 *
 * Very small grains hanging in the air, seen mostly where light catches them:
 *   • tiny: a 0.5–1.9 CSS px core with a short, soft halo (no glowing blobs);
 *   • sparse: a low population spread over the whole screen — never a haze;
 *   • air currents: a slow, large-scale flow (low-frequency 3-D value noise)
 *     carries the grains together, a weaker small-scale turbulence makes each
 *     one wander, the shared wind adds a gentle drift (after gnist's Turbulence
 *     modifier, MIT, re-implemented);
 *   • inertia: grains respond to the air smoothly (velocity relaxes toward the
 *     local flow), each with its own mobility and slight buoyancy — some rise,
 *     most sink very slowly;
 *   • depth: far grains are smaller, dimmer and slower (parallax);
 *   • sunlight: visibility follows a broad, slowly moving diagonal band of light
 *     and a per-grain glint, so pollen sparkles faintly where the sun falls and
 *     almost disappears in shade.
 * Three pre-rendered sprites (warm gold, pale cream, near white); one fixed
 * pool; nothing allocated per frame.
 */
import { ParticlePool } from '../engine/pool.ts';
import type { SpriteAtlas } from '../engine/atlas.ts';
import type { Rng } from '../snow/timestep.ts';
import { AMBIENT_DEFAULTS, blit, inRegions, noise3, type AmbientParams, type AmbientSystem, type Region } from './common.ts';

const FIELDS = ['x', 'y', 'vx', 'vy', 'z', 'size', 'life', 'seed', 'mob', 'buoy', 'glint', 'variant'] as const;
type F = typeof FIELDS[number];
const SPRITE_CSS = 8;
const TINTS = ['255,226,150', '255,243,205', '255,252,238'];

export function pollenTarget(intensity: number, particleScale: number): number {
  return Math.round((18 + (intensity / 100) * 92) * particleScale);
}

/** Sunlight visibility 0.25…1 at a point: a broad diagonal band drifting slowly across the screen. */
export function sunlightAt(x: number, y: number, vw: number, vh: number, time: number): number {
  const d = (x / Math.max(1, vw)) * 0.8 + (y / Math.max(1, vh)) * 0.6;           // along the light direction
  const c = 0.45 + 0.35 * Math.sin(time * 0.021);                               // band centre wanders
  const band = Math.exp(-((d - c) * (d - c)) / 0.09);
  return 0.25 + 0.75 * band;
}

export class PollenSystem implements AmbientSystem {
  readonly key = 'pollen';
  readonly pool: ParticlePool<F>;
  private p: AmbientParams = { ...AMBIENT_DEFAULTS };
  private vw = 0; private vh = 0;
  private regions: readonly Region[] = [];
  private readonly rng: Rng;
  private readonly particleScale: number;
  private blocked = false;
  private time = 0;
  private readonly frames: Array<[number, number, number, number]> = [];

  constructor(rng: Rng, particleScale = 1) {
    this.rng = rng;
    this.particleScale = particleScale;
    this.pool = new ParticlePool(FIELDS, pollenTarget(100, particleScale) + 4, 'drop');
  }

  defineSprites(atlas: SpriteAtlas, px: number): void {
    const s = SPRITE_CSS * px;
    TINTS.forEach((tint, v) => atlas.define(`pollen:${v}`, s, s, (g, W, H) => {
      // Small solid grain + short soft halo (the halo is only ~2.5× the core).
      const r = W / 2, gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, `rgba(${tint},1)`);
      gr.addColorStop(0.2, `rgba(${tint},0.9)`);
      gr.addColorStop(0.38, `rgba(${tint},0.28)`);
      gr.addColorStop(0.7, `rgba(${tint},0.05)`);
      gr.addColorStop(1, `rgba(${tint},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    }));
    // Out of focus: a mote right in front of the eye is a large, faint, soft disc.
    const d = SPRITE_CSS * 4 * px;
    atlas.define('pollen:dof', d, d, (g, W, H) => {
      const r = W / 2, gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, 'rgba(255,246,215,0.9)');
      gr.addColorStop(0.55, 'rgba(255,240,200,0.7)');
      gr.addColorStop(0.85, 'rgba(255,236,190,0.25)');
      gr.addColorStop(1, 'rgba(255,236,190,0)');
      g.fillStyle = gr; g.fillRect(0, 0, W, H);
    });
  }

  setParams(p: AmbientParams): void { this.p = p; }
  setViewport(w: number, h: number): void { this.vw = w; this.vh = h; }
  setSuspended(regions: readonly Region[]): void { this.regions = regions; }

  private spawn(): boolean {
    const r = this.rng, x = r() * this.vw, y = r() * this.vh;
    if (inRegions(this.regions, x, y, this.vw, this.vh)) return false;
    const i = this.pool.spawn();
    if (i < 0) return false;
    const f = this.pool.f;
    const z = Math.pow(r(), 1.3);
    f.x[i] = x; f.y[i] = y; f.z[i] = z;
    f.vx[i] = 0; f.vy[i] = 0;
    f.size[i] = 0.5 + z * 1.1 + r() * 0.35;
    f.life[i] = 9 + r() * 14;
    f.seed[i] = r() * 1000;
    f.mob[i] = 0.55 + r() * 0.75;                          // how readily it follows the air
    f.buoy[i] = r() < 0.3 ? -(1 + r() * 3) : 1 + r() * 4; // px/s: some rise, most sink slowly
    f.glint[i] = r() < 0.35 ? 1.5 + r() * 3.5 : 0;        // a third catch the light now and then
    f.variant[i] = r() < 0.45 ? 0 : r() < 0.7 ? 1 : 2;
    return true;
  }

  step(dt: number, time: number, windPx: number): void {
    this.time = time;
    const pool = this.pool, f = pool.f;
    const target = this.p.enabled ? Math.min(pool.capacity, pollenTarget(this.p.intensity, this.particleScale)) : 0;
    let tries = 0, made = 0;
    // Gradual fill (a few per step) so grains fade in instead of popping in together.
    while (pool.n < target && tries < 3) { tries++; if (this.spawn()) made++; }
    this.blocked = tries > 0 && made === 0;
    pool.truncate(target);
    const flow = 6 + (this.p.speed / 100) * 26;            // large-scale current px/s
    const drift = windPx * 0.16;
    const tl = time * 0.035, ts = time * 0.16;
    const vw = this.vw, vh = this.vh;
    const k = Math.min(1, dt * 1.6);
    for (let i = pool.n - 1; i >= 0; i--) {
      const age = (f.age[i] += dt);
      if (age >= f.life[i]) { pool.kill(i); continue; }
      const x = f.x[i], y = f.y[i], s = f.seed[i], z = f.z[i];
      // Slow air current shared by neighbours + weak personal turbulence.
      const cx = noise3(x * 0.0012, y * 0.0012, tl), cy = noise3(y * 0.0012 + 19.7, x * 0.0012 + 5.3, tl);
      const tx = noise3(x * 0.011 + s, y * 0.011, ts), ty = noise3(y * 0.011 + 61.1, x * 0.011 + s, ts);
      const m = f.mob[i] * (0.55 + 0.45 * z);
      const ax = (cx * flow + tx * flow * 0.35) * m + drift * (0.6 + 0.4 * z);
      const ay = (cy * flow * 0.6 + ty * flow * 0.3) * m + f.buoy[i];
      f.vx[i] += (ax - f.vx[i]) * k;
      f.vy[i] += (ay - f.vy[i]) * k;
      f.x[i] = x + f.vx[i] * dt;
      f.y[i] = y + f.vy[i] * dt;
      if (f.x[i] < -10) f.x[i] = vw + 8; else if (f.x[i] > vw + 10) f.x[i] = -8;
      if (f.y[i] < -10 || f.y[i] > vh + 10) pool.kill(i);
      else if (this.regions.length && inRegions(this.regions, f.x[i], f.y[i], vw, vh)) pool.kill(i);
    }
  }

  draw(ctx: CanvasRenderingContext2D, atlas: SpriteAtlas, scale: number): void {
    const img = atlas.canvas;
    if (!img || this.pool.n === 0) return;
    const fr = this.frames;
    if (fr.length === 0) {
      for (let v = 0; v < TINTS.length; v++) { const k = atlas.frame(`pollen:${v}`); fr.push(k ? [k.sx, k.sy, k.sw, k.sh] : [0, 0, 1, 1]); }
      const k = atlas.frame('pollen:dof'); fr.push(k ? [k.sx, k.sy, k.sw, k.sh] : [0, 0, 1, 1]);
    }
    const f = this.pool.f;
    const bright = 0.3 + (this.p.brightness / 100) * 0.45;
    const vw = this.vw, vh = this.vh, t = this.time;
    for (let i = 0; i < this.pool.n; i++) {
      const life = f.life[i], a = f.age[i], z = f.z[i];
      let alpha = Math.sin(Math.PI * Math.min(1, a / life)) * bright * (0.55 + 0.45 * z);
      alpha *= sunlightAt(f.x[i], f.y[i], vw, vh, t);
      // Glint: a brief brightening when the grain turns toward the light.
      if (f.glint[i] > 0) { const gl = Math.sin(a * f.glint[i] + f.seed[i]); if (gl > 0.82) alpha *= 1 + (gl - 0.82) * 5; }
      if (alpha < 0.01) continue;
      if (z > 0.93) {
        // Nearest motes: blurred discs, big and faint (same light, spread over a larger area).
        const k = fr[TINTS.length], s = 16 + (z - 0.93) * 260;
        blit(ctx, img as CanvasImageSource, k[0], k[1], k[2], k[3], f.x[i], f.y[i], s, s, 0, Math.min(0.16, alpha * 0.2), scale);
        continue;
      }
      const k = fr[f.variant[i] | 0], s = f.size[i] * 4.2;
      blit(ctx, img as CanvasImageSource, k[0], k[1], k[2], k[3], f.x[i], f.y[i], s, s, 0, alpha > 1 ? 1 : alpha, scale);
    }
  }

  invalidateFrames(): void { this.frames.length = 0; }
  /** Grains drift at a few px/s: the slow rate is enough. */
  slowMotion(): boolean { return true; }
  isIdle(): boolean { return this.pool.n === 0 && (!this.p.enabled || this.blocked || this.p.intensity <= 0); }
  clear(): void { this.pool.clear(); }
}
