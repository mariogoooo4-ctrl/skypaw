/**
 * Starfall (EffectsState key 'starfall').
 *
 * Twinkling background stars and meteors at an intensity-dependent rate.
 * Meteors behave like real ones: they appear anywhere in the upper sky and
 * fly away from a common radiant (a shower), light up, peak about two thirds
 * along their path, then burn out quickly in mid-sky. Most are white or bluish,
 * some green or orange; about one in forty is a slower, brighter fireball that
 * breaks into sparks at the end. Drawn from pre-rendered sprites (head + fading
 * tail stretched along the velocity) — no gradient is created per frame.
 */
import { ParticlePool } from '../engine/pool.ts';
import type { SpriteAtlas } from '../engine/atlas.ts';
import type { Rng } from '../snow/timestep.ts';
import { AMBIENT_DEFAULTS, blit, inRegions, type AmbientParams, type AmbientSystem, type Region } from './common.ts';

const STAR_FIELDS = ['x', 'y', 'r', 'base', 'phase', 'spd'] as const;
const METEOR_FIELDS = ['x', 'y', 'vx', 'vy', 'trail', 'size', 'alpha', 'life', 'travel', 'tint', 'kind'] as const;
const MAX_METEORS = 32;
const TINTS = ['255,255,255', '200,225,255', '190,255,205', '255,214,170'];
const KIND_METEOR = 0, KIND_FIREBALL = 1, KIND_SPARK = 2;

/** Meteor brightness over its life u = 0…1: rises, peaks at ~65 %, then drops sharply. */
export function meteorBrightness(u: number): number {
  if (u <= 0 || u >= 1) return 0;
  return u < 0.65 ? Math.pow(Math.sin((u / 0.65) * Math.PI / 2), 1.4) : Math.pow(1 - (u - 0.65) / 0.35, 2);
}

export function starTarget(intensity: number, particleScale: number): number {
  return Math.round((30 + (intensity / 100) * 90) * particleScale);
}
/** Seconds between meteors (the old canvas used frames at 60 fps). */
export function meteorInterval(intensity: number, rng: Rng): number {
  const base = (300 - (intensity / 100) * 230) / 60;
  return base + rng() * base * 0.8;
}

export class StarfallSystem implements AmbientSystem {
  readonly key = 'starfall';
  readonly pool: ParticlePool<typeof STAR_FIELDS[number]>;
  readonly meteors: ParticlePool<typeof METEOR_FIELDS[number]>;
  private p: AmbientParams = { ...AMBIENT_DEFAULTS };
  private vw = 0; private vh = 0;
  private regions: readonly Region[] = [];
  private readonly rng: Rng;
  private readonly particleScale: number;
  private cooldown = 1;
  private star: [number, number, number, number] | null = null;
  private met: Array<[number, number, number, number]> = [];
  /** Radiant of the current shower (meteors fly away from it); drifts slowly. */
  private radX = 0; private radY = 0; private radAng = 0;

  constructor(rng: Rng, particleScale = 1) {
    this.rng = rng;
    this.particleScale = particleScale;
    this.pool = new ParticlePool(STAR_FIELDS, starTarget(100, particleScale) + 4, 'drop');
    this.meteors = new ParticlePool(METEOR_FIELDS, MAX_METEORS, 'drop');
  }

  defineSprites(atlas: SpriteAtlas, px: number): void {
    const d = 8 * px;
    atlas.define('star:dot', d, d, (g, W) => {
      const r = W / 2, gr = g.createRadialGradient(r, r, 0, r, r, r);
      gr.addColorStop(0, 'rgba(240,246,255,1)'); gr.addColorStop(0.35, 'rgba(232,240,255,0.6)'); gr.addColorStop(1, 'rgba(232,240,255,0)');
      g.fillStyle = gr; g.fillRect(0, 0, W, W);
    });
    // Meteor: head on the right, tail fading to the left. Drawn rotated to the velocity.
    const mw = 220 * px, mh = 12 * px;
    TINTS.forEach((c, v) => atlas.define(`star:meteor:${v}`, mw, mh, (g, W, H) => {
      // Tail: tapered, white-hot near the head, tinted and fading behind.
      const lg = g.createLinearGradient(W, 0, 0, 0);
      lg.addColorStop(0, 'rgba(255,255,255,1)'); lg.addColorStop(0.12, `rgba(${c},0.75)`);
      lg.addColorStop(0.45, `rgba(${c},0.22)`); lg.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = lg;
      g.beginPath(); g.moveTo(W - H / 2, H * 0.3); g.lineTo(0, H * 0.49); g.lineTo(0, H * 0.51); g.lineTo(W - H / 2, H * 0.7); g.closePath(); g.fill();
      // Head: a bright point with a small glow.
      const hg = g.createRadialGradient(W - H / 2, H / 2, 0, W - H / 2, H / 2, H / 2);
      hg.addColorStop(0, 'rgba(255,255,255,1)'); hg.addColorStop(0.3, `rgba(${c},0.8)`); hg.addColorStop(1, `rgba(${c},0)`);
      g.fillStyle = hg; g.fillRect(W - H, 0, H, H);
    }));
  }

  setParams(p: AmbientParams): void { this.p = p; }
  setViewport(w: number, h: number): void { this.vw = w; this.vh = h; }
  setSuspended(regions: readonly Region[]): void { this.regions = regions; }

  private spawnStar(): boolean {
    const r = this.rng, x = r() * this.vw, y = r() * this.vh;
    if (inRegions(this.regions, x, y, this.vw, this.vh)) return false;
    const i = this.pool.spawn();
    if (i < 0) return false;
    const f = this.pool.f;
    f.x[i] = x; f.y[i] = y; f.r[i] = 0.4 + r() * 1.1; f.base[i] = 0.25 + r() * 0.45;
    f.phase[i] = r() * Math.PI * 2; f.spd[i] = (0.008 + r() * 0.02) * 60;
    return true;
  }

  private spawnMeteor(): void {
    const r = this.rng, vw = this.vw, vh = this.vh;
    // Appear anywhere in the upper sky; fly away from the radiant.
    const x = r() * vw, y = r() * vh * 0.55;
    if (inRegions(this.regions, x, y, vw, vh)) return;
    const i = this.meteors.spawn();
    if (i < 0) return;
    const m = this.meteors.f, speedMul = 0.5 + (this.p.speed / 100) * 1.8;
    let dx = x - this.radX, dy = y - this.radY;
    const d = Math.hypot(dx, dy) || 1;
    dx /= d; dy /= d;
    if (dy < 0.15) { dy = 0.15 + r() * 0.2; dx = Math.sign(dx || 1) * Math.sqrt(1 - dy * dy); }   // never upward
    const fireball = r() < 0.025;
    const sp = (fireball ? 260 + r() * 160 : 420 + r() * 520) * speedMul;
    m.x[i] = x; m.y[i] = y; m.vx[i] = dx * sp; m.vy[i] = dy * sp;
    m.kind[i] = fireball ? KIND_FIREBALL : KIND_METEOR;
    m.life[i] = fireball ? 1.6 + r() * 1.0 : 0.35 + r() * 0.75;
    m.trail[i] = fireball ? 200 + r() * 120 : 70 + r() * 110;
    m.size[i] = fireball ? 3.2 + r() * 1.2 : 1.1 + r() * 1.6;
    m.alpha[i] = fireball ? 1 : 0.7 + r() * 0.3;
    const tr = r();
    m.tint[i] = fireball ? (tr < 0.5 ? 2 : 3) : tr < 0.55 ? 0 : tr < 0.85 ? 1 : tr < 0.93 ? 2 : 3;
    m.travel[i] = 0;
  }

  /** A fireball breaks up: a few short sparks continue along its path. */
  private sparks(x: number, y: number, vx: number, vy: number, tint: number): void {
    const r = this.rng;
    for (let k = 0; k < 4; k++) {
      const i = this.meteors.spawn();
      if (i < 0) return;
      const m = this.meteors.f, a = (r() - 0.5) * 0.7, c = Math.cos(a), s = Math.sin(a), sp = 0.5 + r() * 0.4;
      m.x[i] = x; m.y[i] = y;
      m.vx[i] = (vx * c - vy * s) * sp; m.vy[i] = (vx * s + vy * c) * sp + 20;
      m.kind[i] = KIND_SPARK; m.life[i] = 0.3 + r() * 0.4; m.trail[i] = 18 + r() * 26;
      m.size[i] = 0.9 + r() * 0.8; m.alpha[i] = 0.9; m.tint[i] = tint; m.travel[i] = 0;
    }
  }

  step(dt: number): void {
    const pool = this.pool, f = pool.f;
    const on = this.p.enabled && this.p.intensity > 0;
    const target = on ? Math.min(pool.capacity, starTarget(this.p.intensity, this.particleScale)) : 0;
    let tries = 0;
    while (pool.n < target && tries < 16) { tries++; this.spawnStar(); }
    pool.truncate(target);
    // Stars inside a suspended region fade out (they do not move away).
    for (let i = pool.n - 1; i >= 0; i--) {
      f.phase[i] += f.spd[i] * dt;
      if (this.regions.length && inRegions(this.regions, f.x[i], f.y[i], this.vw, this.vh)) pool.kill(i);
    }
    // The shower's radiant sits above the screen and wanders slowly.
    this.radAng += dt * 0.004;
    this.radX = this.vw * (0.5 + 0.55 * Math.cos(this.radAng * 2.1 + 1.3));
    this.radY = -this.vh * (0.35 + 0.15 * Math.sin(this.radAng * 1.7));
    if (on) {
      this.cooldown -= dt;
      if (this.cooldown <= 0) { this.spawnMeteor(); this.cooldown = meteorInterval(this.p.intensity, this.rng); }
    }
    const m = this.meteors.f, trailMul = 0.4 + (this.p.trailLength / 100) * 1.6;
    for (let i = this.meteors.n - 1; i >= 0; i--) {
      m.age[i] += dt;
      m.x[i] += m.vx[i] * dt; m.y[i] += m.vy[i] * dt;
      m.travel[i] += Math.hypot(m.vx[i], m.vy[i]) * dt;
      const t = m.trail[i] * trailMul;
      if (m.age[i] >= m.life[i]) {
        if (m.kind[i] === KIND_FIREBALL) {
          const x = m.x[i], y = m.y[i], vx = m.vx[i], vy = m.vy[i], tint = m.tint[i];
          this.meteors.kill(i);
          this.sparks(x, y, vx, vy, tint);
        } else this.meteors.kill(i);
      } else if (m.x[i] < -t - 20 || m.x[i] > this.vw + t + 20 || m.y[i] > this.vh + t + 20) this.meteors.kill(i);
    }
  }

  draw(ctx: CanvasRenderingContext2D, atlas: SpriteAtlas, scale: number): void {
    const img = atlas.canvas as CanvasImageSource | null;
    if (!img) return;
    if (!this.star) { const q = atlas.frame('star:dot'); if (q) this.star = [q.sx, q.sy, q.sw, q.sh]; }
    if (this.met.length === 0) for (let v = 0; v < TINTS.length; v++) { const q = atlas.frame(`star:meteor:${v}`); this.met.push(q ? [q.sx, q.sy, q.sw, q.sh] : [0, 0, 1, 1]); }
    const bright = 0.3 + (this.p.brightness / 100) * 0.8;
    const f = this.pool.f, s = this.star;
    if (s) for (let i = 0; i < this.pool.n; i++) {
      const a = Math.max(0.03, (f.base[i] + Math.sin(f.phase[i]) * 0.18) * bright);
      const d = f.r[i] * 4;
      blit(ctx, img, s[0], s[1], s[2], s[3], f.x[i], f.y[i], d, d, 0, Math.min(1, a), scale);
    }
    const m = this.meteors.f, trailMul = 0.4 + (this.p.trailLength / 100) * 1.6;
    if (this.meteors.n > 0) {
      const prevOp = ctx.globalCompositeOperation;
      ctx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < this.meteors.n; i++) {
        const q = this.met[m.tint[i] | 0];
        const b = meteorBrightness(m.age[i] / m.life[i]);
        if (b < 0.01) continue;
        // The tail grows from nothing as the meteor enters, and never exceeds the path flown.
        const len = Math.min(m.trail[i] * trailMul, m.travel[i]) + m.size[i] * 3, th = m.size[i] * 3.6;
        const ang = Math.atan2(m.vy[i], m.vx[i]);
        // Sprite head is on its right edge: centre the sprite half a length behind the head.
        const cx = m.x[i] - Math.cos(ang) * len / 2, cy = m.y[i] - Math.sin(ang) * len / 2;
        blit(ctx, img, q[0], q[1], q[2], q[3], cx, cy, len, th, ang, Math.min(1, m.alpha[i] * bright * b), scale);
      }
      ctx.globalCompositeOperation = prevOp;
    }
  }

  invalidateFrames(): void { this.star = null; this.met.length = 0; }
  /** Twinkling stars alone are slow; a meteor in flight (400–900 px/s) gets the full rate. */
  slowMotion(): boolean { return this.meteors.n === 0; }
  isIdle(): boolean {
    return this.pool.n === 0 && this.meteors.n === 0
      && (!this.p.enabled || this.p.intensity <= 0 || (this.regions.length > 0 && inRegions(this.regions, this.vw / 2, this.vh / 2, this.vw, this.vh)));
  }
  clear(): void { this.pool.clear(); this.meteors.clear(); }
}
