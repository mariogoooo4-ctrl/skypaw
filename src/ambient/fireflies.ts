/**
 * Fireflies (EffectsState key 'fireflies').
 *
 * Modelled on Photinus fireflies:
 *   • light: a flash that rises in ~0.1 s and dies away exponentially
 *     (τ ≈ 0.25 s), once every few seconds per fly; between flashes the body is
 *     nearly dark (only a faint ember), so the scene twinkles instead of glowing;
 *   • flight: slow noise-driven wandering, a small dip just before each flash
 *     and a climb while it glows (the "J" flight of P. pyralis);
 *   • depth: far flies are smaller, dimmer and slower; near ones larger and softer;
 *   • now and then a synchronous wave (P. carolinus) sweeps across the screen
 *     and most flies it passes flash together a few times.
 * Glows are added with 'lighter' compositing so overlapping lights brighten.
 */
import { ParticlePool } from '../engine/pool.ts';
import type { SpriteAtlas } from '../engine/atlas.ts';
import type { Rng } from '../snow/timestep.ts';
import { AMBIENT_DEFAULTS, blit, inRegions, noise3, type AmbientParams, type AmbientSystem, type Region } from './common.ts';

const FIELDS = ['x', 'y', 'heading', 'speed', 'size', 'period', 'phase', 'seed', 'variant', 'level', 'z', 'sync'] as const;
type F = typeof FIELDS[number];
const SPRITE_CSS = 64;
const COLORS = ['200,255,128', '168,255,176', '255,232,128'];

export function fireflyTarget(intensity: number, particleScale: number): number {
  return Math.round((20 + (intensity / 100) * 70) * particleScale);
}

export class FireflySystem implements AmbientSystem {
  readonly key = 'fireflies';
  readonly pool: ParticlePool<F>;
  private p: AmbientParams = { ...AMBIENT_DEFAULTS };
  private vw = 0; private vh = 0;
  private regions: readonly Region[] = [];
  private readonly rng: Rng;
  private readonly particleScale: number;
  private readonly frames: Array<[number, number, number, number]> = [];
  private blocked = false;
  // Synchronous wave (scalars: no allocation).
  private waveX = -1; private waveDir = 1; private waveAge = 0; private nextWave = 0;

  constructor(rng: Rng, particleScale = 1) {
    this.rng = rng;
    this.particleScale = particleScale;
    this.pool = new ParticlePool(FIELDS, fireflyTarget(100, particleScale) + 4, 'drop');
    this.nextWave = 20 + rng() * 20;
  }

  defineSprites(atlas: SpriteAtlas, px: number): void {
    const s = SPRITE_CSS * px;
    COLORS.forEach((c, v) => atlas.define(`firefly:${v}`, s, s, (g, W) => {
      const r = W / 2, gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, `rgba(255,255,235,1)`);
      gr.addColorStop(0.04, `rgba(250,255,200,1)`);
      gr.addColorStop(0.1, `rgba(${c},0.85)`);
      gr.addColorStop(0.26, `rgba(${c},0.36)`);
      gr.addColorStop(0.55, `rgba(${c},0.1)`);
      gr.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = gr; g.fillRect(0, 0, W, W);
    }));
  }

  setParams(p: AmbientParams): void { this.p = p; }
  setViewport(w: number, h: number): void { this.vw = w; this.vh = h; }
  /** Suspended regions: no fireflies appear there and those inside are removed. */
  setSuspended(regions: readonly Region[]): void { this.regions = regions; }

  private spawn(): boolean {
    // Fireflies keep low: more of them in the lower part of the screen.
    const r = this.rng, x = r() * this.vw, y = this.vh * (0.18 + 0.82 * Math.sqrt(r()));
    if (inRegions(this.regions, x, y, this.vw, this.vh)) return false;
    const i = this.pool.spawn();
    if (i < 0) return false;
    const f = this.pool.f;
    f.x[i] = x; f.y[i] = y;
    f.heading[i] = r() * Math.PI * 2;
    const z = r();
    f.z[i] = z;
    f.speed[i] = (10 + r() * 16) * (0.6 + 0.7 * z);
    f.size[i] = (0.8 + r() * 0.35) * (0.75 + 0.7 * z);
    f.period[i] = 3.2 + r() * 3.6;
    f.sync[i] = -1;
    f.phase[i] = r() * 10;
    f.seed[i] = r() * 1000;
    f.variant[i] = Math.floor(r() * COLORS.length);
    f.level[i] = 0;
    return true;
  }

  step(dt: number, time: number): void {
    const pool = this.pool, f = pool.f;
    const target = this.p.enabled ? Math.min(pool.capacity, fireflyTarget(this.p.intensity, this.particleScale)) : 0;
    let tries = 0, made = 0;
    while (pool.n < target && tries < 4) { tries++; if (this.spawn()) made++; }
    this.blocked = tries > 0 && made === 0;
    pool.truncate(target);
    const speedMul = 0.25 + (this.p.speed / 100) * 1.3;
    const vw = this.vw, vh = this.vh, t = time * 0.25;
    // Synchronous wave: starts at one edge, crosses the screen at ~500 px/s.
    if (this.waveX < 0) {
      this.nextWave -= dt;
      if (this.nextWave <= 0 && vw > 0) {
        this.waveDir = this.rng() < 0.5 ? 1 : -1;
        this.waveX = this.waveDir > 0 ? 0.001 : vw;
        this.waveAge = 0;
        this.nextWave = 30 + this.rng() * 30;
      }
    } else {
      this.waveAge += dt;
      this.waveX += this.waveDir * 500 * dt;
      if (this.waveX > vw || this.waveX <= 0) this.waveX = -1;
    }
    for (let i = pool.n - 1; i >= 0; i--) {
      f.age[i] += dt;
      f.heading[i] += noise3(f.seed[i], t, 0) * 1.6 * dt;
      const sp = f.speed[i] * speedMul;
      // Where in its own flash cycle is this fly? (0 = flash starts)
      const ph = ((f.age[i] + f.phase[i]) % f.period[i]);
      // J flight: dip during the second before the flash, climb while glowing.
      const toFlash = f.period[i] - ph;
      const lift = toFlash < 0.9 ? 10 : ph < 0.8 ? -26 * (1 - ph / 0.8) : 0;
      f.x[i] += Math.cos(f.heading[i]) * sp * dt;
      f.y[i] += (Math.sin(f.heading[i]) * sp * 0.7 + lift * (0.5 + 0.5 * f.z[i])) * dt;
      if (f.x[i] < -20) f.x[i] = vw + 18; else if (f.x[i] > vw + 20) f.x[i] = -18;
      if (f.y[i] < -20) f.y[i] = vh + 18; else if (f.y[i] > vh + 20) f.y[i] = -18;
      if (this.regions.length && inRegions(this.regions, f.x[i], f.y[i], vw, vh)) { pool.kill(i); continue; }
      // Own flash: fast rise, exponential fall.
      let flash = ph < 0.1 ? ph / 0.1 : Math.exp(-(ph - 0.1) / 0.25);
      // Caught by the synchronous wave: three quick flashes ~0.5 s apart.
      if (this.waveX >= 0 && f.sync[i] < 0 && Math.abs(f.x[i] - this.waveX) < 30 && this.rng() < 0.7) f.sync[i] = 0;
      if (f.sync[i] >= 0) {
        f.sync[i] += dt;
        const k = f.sync[i] % 0.5;
        flash = Math.max(flash, f.sync[i] < 1.5 ? (k < 0.06 ? k / 0.06 : Math.exp(-(k - 0.06) / 0.12)) : 0);
        if (f.sync[i] > 1.5 && this.waveX < 0) f.sync[i] = -1;
        else if (f.sync[i] > 6) f.sync[i] = -1;
      }
      const fadeIn = Math.min(1, f.age[i] / 1.5);
      f.level[i] = fadeIn * (0.05 + 0.95 * flash) * (0.55 + 0.45 * f.z[i]);
    }
  }

  draw(ctx: CanvasRenderingContext2D, atlas: SpriteAtlas, scale: number): void {
    const img = atlas.canvas;
    if (!img || this.pool.n === 0) return;
    const fr = this.frames;
    if (fr.length === 0) for (let v = 0; v < COLORS.length; v++) { const q = atlas.frame(`firefly:${v}`); fr.push(q ? [q.sx, q.sy, q.sw, q.sh] : [0, 0, 1, 1]); }
    const f = this.pool.f;
    const glowA = 0.45 + (this.p.glowIntensity / 100) * 0.55;
    const glowS = 0.55 + (this.p.glowSize / 100) * 0.9;
    const prevOp = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.pool.n; i++) {
      const lv = f.level[i];
      if (lv < 0.01) continue;
      const q = fr[f.variant[i] | 0], s = SPRITE_CSS * 0.5 * glowS * f.size[i] * (0.7 + 0.45 * lv);
      blit(ctx, img as CanvasImageSource, q[0], q[1], q[2], q[3], f.x[i], f.y[i], s, s, 0, lv * glowA, scale);
    }
    ctx.globalCompositeOperation = prevOp;
  }

  invalidateFrames(): void { this.frames.length = 0; }
  /** Flies wander at 10–30 px/s and flash over ~0.3 s: the slow rate is enough. */
  slowMotion(): boolean { return true; }
  isIdle(): boolean { return this.pool.n === 0 && (!this.p.enabled || this.p.intensity <= 0 || this.blocked); }
  clear(): void { this.pool.clear(); }
}
