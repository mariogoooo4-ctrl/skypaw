/**
 * Blossom Petals (EffectsState key 'sakura') — TASK 044.
 *
 * Each petal is a light, flat body falling through moving air:
 *   • depth: every petal has a depth z (0 far … 1 near) that sets its size,
 *     fall speed, opacity and tint (far petals are smaller, slower, paler), so
 *     the scene has parallax instead of one flat sheet of identical particles;
 *   • flutter: the petal rolls about its long axis (3-D flip: the sprite is
 *     squashed by |cos roll| and shows its paler back when facing away). Seen
 *     edge-on it slips down faster, face-on it hangs in the air and glides
 *     sideways — the drag behaviour of real petals;
 *   • rocking: a slow pendulum sway, with the petal tilting into each swing;
 *   • air: the shared wind (gentle blow, stronger for light petals) plus a smooth
 *     turbulence field (3-D value noise), so neighbours drift differently;
 *   • swirls: now and then a slow eddy drifts across the screen with the wind
 *     and turns the petals it meets;
 *   • organic emission: petals enter in loose drifts (noise-weighted positions,
 *     slowly breathing density) and from the upwind edge when there is wind.
 * Shapes: 3 petal outlines (classic notched, slender, broad cupped) × 4 soft
 * colours × front/back = 24 pre-rendered atlas sprites. Everything runs on the
 * shared fixed 60 Hz step, in one preallocated pool; nothing is allocated per
 * frame. (The fall/blow/sway layering idea comes from jhammann/sakura, MIT, and
 * the roll flip from tsparticles, MIT — both re-implemented.)
 */
import { ParticlePool } from '../engine/pool.ts';
import type { SpriteAtlas } from '../engine/atlas.ts';
import type { Rng } from '../snow/timestep.ts';
import { AMBIENT_DEFAULTS, blit, inRegions, noise3, type AmbientParams, type AmbientSystem, type Region } from './common.ts';

const FIELDS = ['x', 'y', 'vx', 'z', 'vy0', 'size', 'rot', 'rotSpd', 'roll', 'rollSpd', 'sway', 'swaySpd', 'swayAmp', 'alpha', 'variant', 'seed', 'tumble', 'kind'] as const;
type F = typeof FIELDS[number];

// [front (light), back (deeper), base (deepest)] — soft, natural blossom tones (no saturated pinks).
const COLORS: [string, string, string][] = [
  ['#f9c4cf', '#eca7b6', '#dc8da0'],
  ['#fbd3dc', '#f0b6c3', '#e39cad'],
  ['#fde5eb', '#f3cad4', '#e8b1bf'],
  ['#fff3f5', '#f8dbe2', '#eec3cf'],
];
export const PETAL_SHAPES = 3;
const SPRITE_CSS = 28;          // sprite long axis in CSS px (largest petal)
const SPRITES = PETAL_SHAPES * COLORS.length;
const keyOf = (v: number, back: number) => `petal:${v}:${back}`;
const blurKey = (v: number, back: number) => `petal:${v}:${back}:dof`;
const GLINT_KEY = (shape: number) => `petal:glint:${shape}`;
const BLOSSOM_KEY = 'petal:blossom';
/** Share of petals that tumble end over end instead of fluttering (Andersen–Pesavento–Wang regimes). */
const TUMBLE_SHARE = 0.2;
/** Share of whole five-petal blossoms that spin down now and then. */
const BLOSSOM_SHARE = 0.025;
/** Petals nearer than this are out of focus (depth-of-field sprites). */
const DOF_Z = 0.84;

export function petalTarget(intensity: number, particleScale: number): number {
  return Math.round((30 + (intensity / 100) * 120) * particleScale);
}

/** Paint one petal outline into a w × h box (long axis = x, base on the left). */
function petalPath(g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, shape: number, W: number, H: number): void {
  const my = H * 0.5;
  g.beginPath();
  if (shape === 0) {
    // Classic cherry petal: rounded body, narrow base, notched tip.
    g.moveTo(W * 0.04, my);
    g.bezierCurveTo(W * 0.25, H * 0.02, W * 0.72, H * 0.0, W * 0.94, H * 0.22);
    g.lineTo(W * 0.83, my);
    g.lineTo(W * 0.94, H * 0.78);
    g.bezierCurveTo(W * 0.72, H * 1.0, W * 0.25, H * 0.98, W * 0.04, my);
  } else if (shape === 1) {
    // Slender petal: long oval, shallow notch, slightly asymmetric.
    g.moveTo(W * 0.03, my);
    g.bezierCurveTo(W * 0.3, H * 0.14, W * 0.78, H * 0.1, W * 0.97, H * 0.36);
    g.lineTo(W * 0.9, H * 0.52);
    g.lineTo(W * 0.97, H * 0.66);
    g.bezierCurveTo(W * 0.78, H * 0.94, W * 0.32, H * 0.86, W * 0.03, my);
  } else {
    // Broad cupped petal: wide rounded blade, one edge curled in (asymmetric heart).
    g.moveTo(W * 0.06, my);
    g.bezierCurveTo(W * 0.12, H * -0.04, W * 0.7, H * -0.02, W * 0.96, H * 0.3);
    g.quadraticCurveTo(W * 0.86, H * 0.46, W * 0.9, H * 0.6);
    g.bezierCurveTo(W * 0.86, H * 0.98, W * 0.4, H * 1.04, W * 0.06, my);
  }
  g.closePath();
}

export class PetalSystem implements AmbientSystem {
  readonly key = 'sakura';
  readonly pool: ParticlePool<F>;
  private p: AmbientParams = { ...AMBIENT_DEFAULTS };
  private vw = 0; private vh = 0;
  private regions: readonly Region[] = [];
  private readonly rng: Rng;
  private readonly particleScale: number;
  private steps = 0;
  private blocked = false;
  private readonly frames: Array<[number, number, number, number]> = [];
  // One drifting eddy at a time (scalars: no allocation).
  private swirlX = 0; private swirlY = 0; private swirlR = 0; private swirlStr = 0;
  private swirlAge = 0; private swirlLife = 0; private nextSwirl = 0;

  constructor(rng: Rng, particleScale = 1) {
    this.rng = rng;
    this.particleScale = particleScale;
    this.pool = new ParticlePool(FIELDS, petalTarget(100, particleScale) + 4, 'drop');
    this.nextSwirl = 6 + rng() * 10;
  }

  defineSprites(atlas: SpriteAtlas, px: number): void {
    const w = SPRITE_CSS * px, h = SPRITE_CSS * 0.62 * px;
    const paintPetal = (g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, W: number, H: number, v: number, back: number) => {
      const shape = Math.floor(v / COLORS.length), [front, deep, base] = COLORS[v % COLORS.length];
      const my = H * 0.5;
      // Body: deeper at the base, lighter toward the tip (back side: flatter, deeper).
      const grad = g.createLinearGradient(0, my, W, my);
      grad.addColorStop(0, base);
      grad.addColorStop(0.42, back ? deep : front);
      grad.addColorStop(1, back ? deep : front);
      g.fillStyle = grad;
      g.globalAlpha = 0.93;
      petalPath(g, shape, W, H);
      g.fill();
      // Soft shading across the blade: petals are cupped like a spoon, never flat colour.
      const shade = g.createLinearGradient(0, 0, 0, H);
      shade.addColorStop(0, 'rgba(255,255,255,0)');
      shade.addColorStop(1, back ? 'rgba(150,70,95,0.16)' : 'rgba(170,80,105,0.12)');
      g.fillStyle = shade;
      g.globalAlpha = 1;
      petalPath(g, shape, W, H);
      g.fill();
      // Light through the thin tip (translucency).
      const tip = g.createRadialGradient(W * 0.78, my, 0, W * 0.78, my, W * 0.4);
      tip.addColorStop(0, back ? 'rgba(255,236,242,0.20)' : 'rgba(255,246,248,0.34)');
      tip.addColorStop(1, 'rgba(255,246,248,0)');
      g.fillStyle = tip;
      petalPath(g, shape, W, H);
      g.fill();
      // Faint veins fanning from the base.
      g.globalAlpha = back ? 0.08 : 0.15;
      g.strokeStyle = '#ffffff';
      g.lineWidth = Math.max(1, H * 0.035);
      g.beginPath();
      g.moveTo(W * 0.1, my); g.quadraticCurveTo(W * 0.5, my - H * 0.04, W * 0.8, my);
      g.moveTo(W * 0.14, my); g.quadraticCurveTo(W * 0.45, my - H * 0.2, W * 0.72, my - H * 0.28);
      g.moveTo(W * 0.14, my); g.quadraticCurveTo(W * 0.45, my + H * 0.2, W * 0.72, my + H * 0.28);
      g.stroke();
      g.globalAlpha = 1;
    };
    for (let v = 0; v < SPRITES; v++) for (let back = 0; back < 2; back++) {
      atlas.define(keyOf(v, back), w, h, (g, W, H) => paintPetal(g, W, H, v, back));
      // Out-of-focus copy for the nearest petals: smaller cell, painted blurred (scaled up when drawn).
      const pad = 0.18;
      atlas.define(blurKey(v, back), w * 0.5 * (1 + pad * 2), h * 0.5 * (1 + pad * 2), (g, W, H) => {
        const iw = W / (1 + pad * 2), ih = H / (1 + pad * 2);
        if ('filter' in g) g.filter = `blur(${Math.max(1, iw * 0.05).toFixed(1)}px)`;
        g.translate(iw * pad, ih * pad);
        paintPetal(g, iw, ih, v, back);
        g.translate(-iw * pad, -ih * pad);
        if ('filter' in g) g.filter = 'none';
      });
    }
    // Glint: the sheen of a petal turned exactly toward the light.
    for (let sh = 0; sh < PETAL_SHAPES; sh++) atlas.define(GLINT_KEY(sh), w, h, (g, W, H) => {
      const gr = g.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, 'rgba(255,255,255,0)');
      gr.addColorStop(0.5, 'rgba(255,255,255,0.9)');
      gr.addColorStop(1, 'rgba(255,255,255,0.15)');
      g.fillStyle = gr;
      petalPath(g, sh, W, H);
      g.fill();
    });
    // A whole blossom: five notched petals around a pale-green centre with stamens.
    const bs = SPRITE_CSS * 1.25 * px;
    atlas.define(BLOSSOM_KEY, bs, bs, (g, W, H) => {
      const cx = W / 2, cy = H / 2, pl = W * 0.46, pw = pl * 0.66;
      for (let k = 0; k < 5; k++) {
        g.save();
        g.translate(cx, cy);
        g.rotate(-Math.PI / 2 + (k / 5) * Math.PI * 2);
        g.translate(pl * 0.06, -pw / 2);
        paintPetal(g, pl, pw, (k % 2) * 1 + 1, 0);
        g.restore();
      }
      const c = g.createRadialGradient(cx, cy, 0, cx, cy, W * 0.13);
      c.addColorStop(0, '#f2e7b5'); c.addColorStop(0.6, '#e8b9c4'); c.addColorStop(1, 'rgba(232,185,196,0)');
      g.fillStyle = c;
      g.beginPath(); g.arc(cx, cy, W * 0.13, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#d9a441';
      for (let k = 0; k < 9; k++) {
        const a = (k / 9) * Math.PI * 2, r = W * (0.07 + (k % 3) * 0.018);
        g.beginPath(); g.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, Math.max(0.8, W * 0.012), 0, Math.PI * 2); g.fill();
      }
    });
  }

  setParams(p: AmbientParams): void { this.p = p; }
  setViewport(w: number, h: number): void { this.vw = w; this.vh = h; }
  setSuspended(regions: readonly Region[]): void { this.regions = regions; }

  /** Start an eddy now (also used by tests). */
  startSwirl(x: number, y: number, radius = 260, strength = 90, life = 4.5): void {
    this.swirlX = x; this.swirlY = y; this.swirlR = radius;
    this.swirlStr = strength; this.swirlAge = 0; this.swirlLife = life;
  }
  get swirlActive(): boolean { return this.swirlAge < this.swirlLife; }

  private spawn(scatter: boolean, time: number, windPx: number): boolean {
    const r = this.rng, vw = this.vw, vh = this.vh;
    let x: number, y: number;
    // With wind, some petals blow in from the upwind side (not only from the top).
    if (!scatter && Math.abs(windPx) > 12 && r() < Math.min(0.45, Math.abs(windPx) / 160)) {
      x = windPx > 0 ? -24 : vw + 24;
      y = r() * vh * 0.75;
    } else {
      // Loose drifts: positions weighted by a slowly moving noise field.
      x = r() * (vw + 80) - 40;
      const w = 0.5 + 0.5 * noise3(x * 0.0028, 7.3, time * 0.05);
      if (r() > 0.25 + 0.75 * w) x = r() * (vw + 80) - 40;   // one retry, still never empty columns
      y = scatter ? r() * vh : -14 - r() * 70;
    }
    if (inRegions(this.regions, x, Math.max(0, y), vw, vh)) return false;
    const i = this.pool.spawn();
    if (i < 0) return false;
    const f = this.pool.f;
    const z = Math.pow(r(), 1.5);                          // more distant petals than near ones
    f.x[i] = x; f.y[i] = y; f.z[i] = z;
    f.size[i] = 3.6 + z * 10 + r() * 1.8;
    f.vy0[i] = (24 + z * 46) * (0.78 + r() * 0.44);
    f.vx[i] = windPx * 0.4;
    f.rot[i] = r() * Math.PI * 2; f.rotSpd[i] = (r() - 0.5) * 2.2;
    f.roll[i] = r() * Math.PI * 2; f.rollSpd[i] = (r() < 0.5 ? -1 : 1) * (1.0 + r() * 2.4);
    f.sway[i] = r() * Math.PI * 2; f.swaySpd[i] = 0.55 + r() * 1.2; f.swayAmp[i] = (14 + r() * 50) * (0.6 + z * 0.6);
    f.alpha[i] = Math.min(0.92, 0.42 + z * 0.42 + r() * 0.1);
    // Regime: most petals flutter (rock and glide); some tumble end over end and fall a little faster.
    const tumbler = r() < TUMBLE_SHARE;
    f.tumble[i] = tumbler ? 1 : 0;
    if (tumbler) {
      f.rollSpd[i] = (r() < 0.5 ? -1 : 1) * (7 + r() * 9);      // 1–2.5 turns per second
      f.vy0[i] *= 1.18;
      f.swayAmp[i] *= 0.35;                                      // little rocking, a steady sideways glide instead
    }
    f.kind[i] = r() < BLOSSOM_SHARE && z > 0.3 ? 1 : 0;
    // Far petals take the paler tones (aerial perspective); near ones any tone.
    const tone = z < 0.35 ? 2 + Math.floor(r() * 2) : Math.floor(r() * COLORS.length);
    f.variant[i] = Math.floor(r() * PETAL_SHAPES) * COLORS.length + tone;
    f.seed[i] = r() * 100;
    return true;
  }

  private stepSwirl(dt: number, windPx: number): void {
    if (this.swirlAge < this.swirlLife) {
      this.swirlAge += dt;
      this.swirlX += windPx * 0.5 * dt;
      this.swirlY += 6 * dt;
      return;
    }
    this.nextSwirl -= dt;
    if (this.nextSwirl > 0 || this.vw <= 0) return;
    const r = this.rng;
    this.nextSwirl = 12 + r() * 18;
    this.startSwirl(this.vw * (0.15 + r() * 0.7), this.vh * (0.15 + r() * 0.55),
      200 + r() * 220, (r() < 0.5 ? -1 : 1) * (55 + r() * 60), 3.5 + r() * 2.5);
  }

  step(dt: number, time: number, windPx: number): void {
    this.steps++;
    const pool = this.pool, f = pool.f;
    // Density breathes slowly (±15 %): petals come in loose waves, not a constant sheet.
    const breathe = 0.87 + 0.13 * noise3(1.7, 3.1, time * 0.04);
    const target = this.p.enabled ? Math.min(pool.capacity, Math.round(petalTarget(this.p.intensity, this.particleScale) * breathe)) : 0;
    // First steps: fill the whole screen at once (no empty screen while petals arrive from the top).
    const scatter = this.steps < 3, maxTries = scatter ? target * 2 : 8;
    let tries = 0, made = 0;
    while (pool.n < target && tries < maxTries) { tries++; if (this.spawn(scatter, time, windPx)) made++; }
    this.blocked = tries > 0 && made === 0;
    if (pool.n > target + 6 || !this.p.enabled) pool.truncate(target);
    this.stepSwirl(dt, windPx);
    const speedMul = 0.4 + (this.p.speed / 100) * 1.6;
    const vw = this.vw, vh = this.vh;
    const sw = this.swirlAge < this.swirlLife;
    const ramp = sw ? Math.sin(Math.PI * this.swirlAge / this.swirlLife) : 0;
    const sx = this.swirlX, sy = this.swirlY, sr = this.swirlR, sStr = this.swirlStr * ramp;
    const ta = time * 0.11;
    for (let i = pool.n - 1; i >= 0; i--) {
      f.age[i] += dt;
      const x = f.x[i], y = f.y[i], z = f.z[i], seed = f.seed[i];
      f.sway[i] += f.swaySpd[i] * dt;
      f.roll[i] += f.rollSpd[i] * dt * (0.75 + 0.5 * noise3(seed, 0.5, ta));
      f.rot[i] += f.rotSpd[i] * dt;
      const face = Math.abs(Math.cos(f.roll[i]));           // 1 face-on … 0 edge-on
      // Air: wind (light, far petals follow it more), turbulence, rocking sway.
      const nx = noise3(x * 0.0021 + seed, y * 0.0021, ta);
      const ny = noise3(x * 0.0021 + 41.7, y * 0.0021 + seed, ta);
      let tx: number, ty: number;
      if (f.tumble[i] > 0) {
        // Tumbling: steady glide to one side (sign of the spin), fall pulses twice per turn.
        tx = windPx * (0.38 + (1 - z) * 0.14) + nx * 34 + Math.sign(f.rollSpd[i]) * f.vy0[i] * 0.32;
        ty = f.vy0[i] * (0.9 + 0.25 * Math.cos(2 * f.roll[i])) + ny * 12;
      } else {
        // Fluttering (falling-plate pendulum): fastest at mid-swing, it nearly stops — even lifts —
        // at each turning point, gliding sideways as it swings.
        const sw2 = Math.cos(2 * f.sway[i]);
        tx = windPx * (0.38 + (1 - z) * 0.14) + nx * 34 + Math.sin(f.sway[i]) * f.swayAmp[i] * (0.55 + 0.45 * face);
        ty = f.vy0[i] * (0.62 + 0.62 * (1 - face)) * (1 - 0.62 * sw2) + ny * 12;
      }
      if (sw) {
        const dx = x - sx, dy = y - sy, d2 = dx * dx + dy * dy;
        if (d2 < sr * sr && d2 > 1) {
          const d = Math.sqrt(d2), k = (1 - d / sr) * (1 - d / sr);
          tx += (-dy / d) * sStr * k * 1.6;
          ty += (dx / d) * sStr * k * 1.6;
        }
      }
      // Petals respond to the air with a little inertia (smooth, never jerky).
      f.vx[i] += (tx - f.vx[i]) * Math.min(1, dt * 2.2);
      f.x[i] = x + f.vx[i] * dt;
      f.y[i] = y + ty * speedMul * dt;
      const m = 40 + f.size[i] * 2;
      if (f.y[i] > vh + f.size[i] * 2 || f.x[i] < -m - 30 || f.x[i] > vw + m + 30) pool.kill(i);
      // Never drawn over a large foreground window: petals entering a suspended region are removed.
      else if (this.regions.length && inRegions(this.regions, f.x[i], f.y[i], vw, vh)) pool.kill(i);
    }
  }

  draw(ctx: CanvasRenderingContext2D, atlas: SpriteAtlas, scale: number): void {
    const img = atlas.canvas;
    if (!img || this.pool.n === 0) return;
    const fr = this.frames;
    if (fr.length === 0) {
      // Layout: [sharp v×2+back] [blurred v×2+back] [glint per shape] [blossom].
      const put = (key: string) => { const k = atlas.frame(key); fr.push(k ? [k.sx, k.sy, k.sw, k.sh] : [0, 0, 1, 1]); };
      for (let v = 0; v < SPRITES; v++) for (let b = 0; b < 2; b++) put(keyOf(v, b));
      for (let v = 0; v < SPRITES; v++) for (let b = 0; b < 2; b++) put(blurKey(v, b));
      for (let sh = 0; sh < PETAL_SHAPES; sh++) put(GLINT_KEY(sh));
      put(BLOSSOM_KEY);
    }
    const f = this.pool.f;
    for (let i = 0; i < this.pool.n; i++) {
      const cr = Math.cos(f.roll[i]), acr = Math.abs(cr);
      const z = f.z[i];
      // Tilt into each swing of the rocking motion.
      const rot = f.rot[i] + (f.tumble[i] > 0 ? 0 : 0.45 * Math.cos(f.sway[i]));
      // Soft fade-in for petals that blow in from the side or the top edge.
      const fade = f.age[i] < 0.6 ? f.age[i] / 0.6 : 1;
      if (f.kind[i] > 0) {
        const k = fr[SPRITES * 4 + PETAL_SHAPES];
        const d = f.size[i] * 3.2;
        blit(ctx, img as CanvasImageSource, k[0], k[1], k[2], k[3], f.x[i], f.y[i], d, d * Math.max(0.3, acr), rot, f.alpha[i] * fade, scale);
        continue;
      }
      const v = f.variant[i] | 0, back = cr < 0 ? 1 : 0;
      // Edge-on petals are thinner and a little darker (less light reaches the eye).
      const shadeA = 0.78 + 0.22 * acr;
      let len = f.size[i] * 2.1, wid = f.size[i] * 1.3 * Math.max(0.08, acr);
      if (z > DOF_Z) {
        // Out of focus: a soft, larger, fainter shape.
        const k = fr[SPRITES * 2 + v * 2 + back], grow = 1.36;
        len *= grow; wid *= grow;
        blit(ctx, img as CanvasImageSource, k[0], k[1], k[2], k[3], f.x[i], f.y[i], len, wid, rot, f.alpha[i] * shadeA * fade * 0.72, scale);
        continue;
      }
      const k = fr[v * 2 + back];
      const a = f.alpha[i] * shadeA * fade;
      blit(ctx, img as CanvasImageSource, k[0], k[1], k[2], k[3], f.x[i], f.y[i], len, wid, rot, a, scale);
      // A front face turned straight at the light flashes briefly.
      if (!back && acr > 0.93) {
        const g = fr[SPRITES * 4 + Math.floor(v / COLORS.length)];
        blit(ctx, img as CanvasImageSource, g[0], g[1], g[2], g[3], f.x[i], f.y[i], len, wid, rot, a * (acr - 0.93) * 6, scale);
      }
    }
  }

  /** Sprite frames are cached per atlas build; call after the atlas was rebuilt. */
  invalidateFrames(): void { this.frames.length = 0; }

  isIdle(): boolean { return this.pool.n === 0 && (!this.p.enabled || this.blocked || this.p.intensity <= 0); }
  clear(): void { this.pool.clear(); }
}
