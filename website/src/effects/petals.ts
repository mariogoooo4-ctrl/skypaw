/**
 * Blossom petals for the Skypaw website: a simplified port of the app's
 * src/ambient/petals.ts (TASK 044). Depth (size, speed, opacity, tint),
 * flutter (3-D roll shown as a squash, paler back side), rocking pendulum
 * sway or end-over-end tumbling, shared wind plus value-noise turbulence and
 * an occasional drifting eddy. The pointer leaves a gentle wake.
 * 3 outlines × 4 tones × front/back = 24 pre-rendered sprites. No per-frame allocation.
 */
import { blit, clamp, makeSprite, noise3, seededRng, type Ctx2D, type EffectSystem, type PointerPhase, type Rng, type SpriteCanvas, type Tuning } from './core.ts';

const CAP = 190;
const COLORS: [string, string, string][] = [
  ['#f9c4cf', '#eca7b6', '#dc8da0'],
  ['#fbd3dc', '#f0b6c3', '#e39cad'],
  ['#fde5eb', '#f3cad4', '#e8b1bf'],
  ['#fff3f5', '#f8dbe2', '#eec3cf'],
];
const SHAPES = 3;
const VARIANTS = SHAPES * COLORS.length;
const SPRITE_PX = 56;          // long axis of a sprite, device px (sharp at DPR 2)
const TUMBLE_SHARE = 0.2;
const REF_AREA = 1920 * 1080;
const WAKE_R = 110;

export function petalTarget(intensity: number): number { return Math.round(30 + (intensity / 100) * 120); }

function petalPath(g: Ctx2D, shape: number, W: number, H: number): void {
  const my = H * 0.5;
  g.beginPath();
  if (shape === 0) {
    g.moveTo(W * 0.04, my);
    g.bezierCurveTo(W * 0.25, H * 0.02, W * 0.72, H * 0.0, W * 0.94, H * 0.22);
    g.lineTo(W * 0.83, my); g.lineTo(W * 0.94, H * 0.78);
    g.bezierCurveTo(W * 0.72, H * 1.0, W * 0.25, H * 0.98, W * 0.04, my);
  } else if (shape === 1) {
    g.moveTo(W * 0.03, my);
    g.bezierCurveTo(W * 0.3, H * 0.14, W * 0.78, H * 0.1, W * 0.97, H * 0.36);
    g.lineTo(W * 0.9, H * 0.52); g.lineTo(W * 0.97, H * 0.66);
    g.bezierCurveTo(W * 0.78, H * 0.94, W * 0.32, H * 0.86, W * 0.03, my);
  } else {
    g.moveTo(W * 0.06, my);
    g.bezierCurveTo(W * 0.12, H * -0.04, W * 0.7, H * -0.02, W * 0.96, H * 0.3);
    g.quadraticCurveTo(W * 0.86, H * 0.46, W * 0.9, H * 0.6);
    g.bezierCurveTo(W * 0.86, H * 0.98, W * 0.4, H * 1.04, W * 0.06, my);
  }
  g.closePath();
}

function paintPetal(g: Ctx2D, W: number, H: number, v: number, back: number): void {
  const shape = Math.floor(v / COLORS.length), [front, deep, base] = COLORS[v % COLORS.length];
  const my = H * 0.5;
  const grad = g.createLinearGradient(0, my, W, my);
  grad.addColorStop(0, base); grad.addColorStop(0.42, back ? deep : front); grad.addColorStop(1, back ? deep : front);
  g.fillStyle = grad; g.globalAlpha = 0.93; petalPath(g, shape, W, H); g.fill();
  const shade = g.createLinearGradient(0, 0, 0, H);
  shade.addColorStop(0, 'rgba(255,255,255,0)'); shade.addColorStop(1, back ? 'rgba(150,70,95,0.16)' : 'rgba(170,80,105,0.12)');
  g.fillStyle = shade; g.globalAlpha = 1; petalPath(g, shape, W, H); g.fill();
  const tip = g.createRadialGradient(W * 0.78, my, 0, W * 0.78, my, W * 0.4);
  tip.addColorStop(0, back ? 'rgba(255,236,242,0.20)' : 'rgba(255,246,248,0.34)'); tip.addColorStop(1, 'rgba(255,246,248,0)');
  g.fillStyle = tip; petalPath(g, shape, W, H); g.fill();
  g.globalAlpha = back ? 0.08 : 0.15;
  g.strokeStyle = '#ffffff'; g.lineWidth = Math.max(1, H * 0.035);
  g.beginPath();
  g.moveTo(W * 0.1, my); g.quadraticCurveTo(W * 0.5, my - H * 0.04, W * 0.8, my);
  g.moveTo(W * 0.14, my); g.quadraticCurveTo(W * 0.45, my - H * 0.2, W * 0.72, my - H * 0.28);
  g.moveTo(W * 0.14, my); g.quadraticCurveTo(W * 0.45, my + H * 0.2, W * 0.72, my + H * 0.28);
  g.stroke();
  g.globalAlpha = 1;
}

export class PetalSystem implements EffectSystem {
  readonly kind = 'petals' as const;
  private readonly rng: Rng;
  private t: Tuning;
  private W = 0; private H = 0;
  private n = 0;
  private readonly x = new Float32Array(CAP); private readonly y = new Float32Array(CAP);
  private readonly vx = new Float32Array(CAP); private readonly z = new Float32Array(CAP);
  private readonly vy0 = new Float32Array(CAP); private readonly size = new Float32Array(CAP);
  private readonly rot = new Float32Array(CAP); private readonly rotSpd = new Float32Array(CAP);
  private readonly roll = new Float32Array(CAP); private readonly rollSpd = new Float32Array(CAP);
  private readonly sway = new Float32Array(CAP); private readonly swaySpd = new Float32Array(CAP);
  private readonly swayAmp = new Float32Array(CAP); private readonly alpha = new Float32Array(CAP);
  private readonly variant = new Uint8Array(CAP); private readonly seed = new Float32Array(CAP);
  private readonly tumble = new Uint8Array(CAP); private readonly age = new Float32Array(CAP);
  private time = 0; private steps = 0;
  private swirlX = 0; private swirlY = 0; private swirlR = 0; private swirlStr = 0; private swirlAge = 1; private swirlLife = 0; private nextSwirl: number;
  private px = -9999; private py = -9999; private pvx = 0; private pvy = 0; private pt = 0;
  private sprites: (SpriteCanvas | null)[] | null = null;

  constructor(tuning: Tuning, seed = 11) {
    this.rng = seededRng(seed);
    this.t = tuning;
    this.nextSwirl = 6 + this.rng() * 10;
  }

  setTuning(t: Tuning): void { this.t = t; }
  resize(w: number, h: number): void { this.W = w; this.H = h; }
  wantsPress(): boolean { return false; }

  pointer(phase: PointerPhase, x: number, y: number, tSec: number): boolean {
    if (phase === 'leave') { this.px = -9999; this.pvx = this.pvy = 0; return false; }
    const dt = tSec - this.pt;
    if (this.px > -9000 && dt > 0.004 && dt < 0.2) {
      this.pvx += ((x - this.px) / dt - this.pvx) * 0.5;
      this.pvy += ((y - this.py) / dt - this.pvy) * 0.5;
    }
    this.px = x; this.py = y; this.pt = tSec;
    return false;
  }

  private target(): number {
    const area = clamp((this.W * this.H) / REF_AREA, 0.35, 1.2);
    return Math.min(CAP, Math.round(petalTarget(this.t.intensity) * area));
  }

  private windPx(): number {
    const ws = this.t.windStrength / 100, t = this.time;
    const raw = 10 * Math.sin(t * 0.07) + 6 * Math.sin(t * 0.19 + 1.7) + 3 * Math.sin(t * 0.43 + 4.1);
    return raw * ws * 0.9 + (this.t.windDirection / 100) * ws * 90;
  }

  private spawn(i: number, scatter: boolean, windPx: number): void {
    const r = this.rng, vw = this.W, vh = this.H;
    let x: number, y: number;
    if (!scatter && Math.abs(windPx) > 12 && r() < Math.min(0.45, Math.abs(windPx) / 160)) {
      x = windPx > 0 ? -24 : vw + 24; y = r() * vh * 0.75;
    } else {
      x = r() * (vw + 80) - 40;
      const w = 0.5 + 0.5 * noise3(x * 0.0028, 7.3, this.time * 0.05);
      if (r() > 0.25 + 0.75 * w) x = r() * (vw + 80) - 40;
      y = scatter ? r() * vh : -14 - r() * 70;
    }
    const z = Math.pow(r(), 1.5);
    this.x[i] = x; this.y[i] = y; this.z[i] = z;
    this.size[i] = 3.6 + z * 10 + r() * 1.8;
    this.vy0[i] = (24 + z * 46) * (0.78 + r() * 0.44);
    this.vx[i] = windPx * 0.4;
    this.rot[i] = r() * Math.PI * 2; this.rotSpd[i] = (r() - 0.5) * 2.2;
    this.roll[i] = r() * Math.PI * 2; this.rollSpd[i] = (r() < 0.5 ? -1 : 1) * (1.0 + r() * 2.4);
    this.sway[i] = r() * Math.PI * 2; this.swaySpd[i] = 0.55 + r() * 1.2; this.swayAmp[i] = (14 + r() * 50) * (0.6 + z * 0.6);
    this.alpha[i] = Math.min(0.92, 0.42 + z * 0.42 + r() * 0.1);
    const tumbler = r() < TUMBLE_SHARE;
    this.tumble[i] = tumbler ? 1 : 0;
    if (tumbler) { this.rollSpd[i] = (r() < 0.5 ? -1 : 1) * (7 + r() * 9); this.vy0[i] *= 1.18; this.swayAmp[i] *= 0.35; }
    const tone = z < 0.35 ? 2 + Math.floor(r() * 2) : Math.floor(r() * COLORS.length);
    this.variant[i] = Math.floor(r() * SHAPES) * COLORS.length + tone;
    this.seed[i] = r() * 100;
    this.age[i] = scatter ? 10 : 0;
  }

  private kill(i: number): void {
    const j = --this.n;
    if (i === j) return;
    this.x[i] = this.x[j]; this.y[i] = this.y[j]; this.vx[i] = this.vx[j]; this.z[i] = this.z[j];
    this.vy0[i] = this.vy0[j]; this.size[i] = this.size[j]; this.rot[i] = this.rot[j]; this.rotSpd[i] = this.rotSpd[j];
    this.roll[i] = this.roll[j]; this.rollSpd[i] = this.rollSpd[j]; this.sway[i] = this.sway[j]; this.swaySpd[i] = this.swaySpd[j];
    this.swayAmp[i] = this.swayAmp[j]; this.alpha[i] = this.alpha[j]; this.variant[i] = this.variant[j]; this.seed[i] = this.seed[j];
    this.tumble[i] = this.tumble[j]; this.age[i] = this.age[j];
  }

  prime(): void {
    const target = this.target(), w = this.windPx();
    this.n = target;
    for (let i = 0; i < target; i++) this.spawn(i, true, w);
  }

  step(dt: number): void {
    if (this.W <= 0) return;
    this.time += dt; this.steps++;
    const windPx = this.windPx();
    const breathe = 0.87 + 0.13 * noise3(1.7, 3.1, this.time * 0.04);
    const target = Math.round(this.target() * breathe);
    let tries = 0;
    while (this.n < target && tries < 6) { this.spawn(this.n++, this.steps < 3, windPx); tries++; }
    if (this.n > target + 6) this.n = target;
    this.stepSwirl(dt, windPx);
    const speedMul = 0.4 + (this.t.speed / 100) * 1.6;
    const sw = this.swirlAge < this.swirlLife;
    const ramp = sw ? Math.sin(Math.PI * this.swirlAge / this.swirlLife) : 0;
    const sx = this.swirlX, sy = this.swirlY, sr = this.swirlR, sStr = this.swirlStr * ramp;
    const ta = this.time * 0.11;
    this.pvx *= Math.pow(0.02, dt); this.pvy *= Math.pow(0.02, dt);
    const wake = this.pvx * this.pvx + this.pvy * this.pvy > 1600;
    for (let i = this.n - 1; i >= 0; i--) {
      this.age[i] += dt;
      const x = this.x[i], y = this.y[i], z = this.z[i], seed = this.seed[i];
      this.sway[i] += this.swaySpd[i] * dt;
      this.roll[i] += this.rollSpd[i] * dt * (0.75 + 0.5 * noise3(seed, 0.5, ta));
      this.rot[i] += this.rotSpd[i] * dt;
      const face = Math.abs(Math.cos(this.roll[i]));
      const nx = noise3(x * 0.0021 + seed, y * 0.0021, ta), ny = noise3(x * 0.0021 + 41.7, y * 0.0021 + seed, ta);
      let tx: number, ty: number;
      if (this.tumble[i] > 0) {
        tx = windPx * (0.38 + (1 - z) * 0.14) + nx * 34 + Math.sign(this.rollSpd[i]) * this.vy0[i] * 0.32;
        ty = this.vy0[i] * (0.9 + 0.25 * Math.cos(2 * this.roll[i])) + ny * 12;
      } else {
        const sw2 = Math.cos(2 * this.sway[i]);
        tx = windPx * (0.38 + (1 - z) * 0.14) + nx * 34 + Math.sin(this.sway[i]) * this.swayAmp[i] * (0.55 + 0.45 * face);
        ty = this.vy0[i] * (0.62 + 0.62 * (1 - face)) * (1 - 0.62 * sw2) + ny * 12;
      }
      if (sw) {
        const dx = x - sx, dy = y - sy, d2 = dx * dx + dy * dy;
        if (d2 < sr * sr && d2 > 1) { const d = Math.sqrt(d2), k = (1 - d / sr) * (1 - d / sr); tx += (-dy / d) * sStr * k * 1.6; ty += (dx / d) * sStr * k * 1.6; }
      }
      if (wake) {
        const dx = x - this.px, dy = y - this.py, d2 = dx * dx + dy * dy;
        if (d2 < WAKE_R * WAKE_R) { const k = 1 - Math.sqrt(d2) / WAKE_R; tx += this.pvx * 0.6 * k; ty += this.pvy * 0.4 * k; this.rollSpd[i] += (this.rng() - 0.5) * k * 0.6; }
      }
      this.vx[i] += (tx - this.vx[i]) * Math.min(1, dt * 2.2);
      this.x[i] = x + this.vx[i] * dt;
      this.y[i] = y + ty * speedMul * dt;
      const m = 40 + this.size[i] * 2;
      if (this.y[i] > this.H + this.size[i] * 2 || this.x[i] < -m - 30 || this.x[i] > this.W + m + 30) this.kill(i);
    }
  }

  private stepSwirl(dt: number, windPx: number): void {
    if (this.swirlAge < this.swirlLife) { this.swirlAge += dt; this.swirlX += windPx * 0.5 * dt; this.swirlY += 6 * dt; return; }
    this.nextSwirl -= dt;
    if (this.nextSwirl > 0) return;
    const r = this.rng;
    this.nextSwirl = 12 + r() * 18;
    this.swirlX = this.W * (0.15 + r() * 0.7); this.swirlY = this.H * (0.15 + r() * 0.55);
    this.swirlR = 200 + r() * 220; this.swirlStr = (r() < 0.5 ? -1 : 1) * (55 + r() * 60);
    this.swirlAge = 0; this.swirlLife = 3.5 + r() * 2.5;
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    if (!this.sprites) {
      this.sprites = [];
      for (let v = 0; v < VARIANTS; v++) for (let b = 0; b < 2; b++)
        this.sprites.push(makeSprite(SPRITE_PX, SPRITE_PX * 0.62, (g, W, H) => paintPetal(g, W, H, v, b)));
    }
    const sp = this.sprites;
    for (let i = 0; i < this.n; i++) {
      const cr = Math.cos(this.roll[i]), acr = Math.abs(cr);
      const rot = this.rot[i] + (this.tumble[i] > 0 ? 0 : 0.45 * Math.cos(this.sway[i]));
      const fadeIn = this.age[i] < 0.6 ? this.age[i] / 0.6 : 1;
      const img = sp[this.variant[i] * 2 + (cr < 0 ? 1 : 0)];
      if (!img) continue;
      const len = this.size[i] * 2.1, wid = this.size[i] * 1.3 * Math.max(0.08, acr);
      blit(ctx, img, this.x[i], this.y[i], len, wid, rot, this.alpha[i] * (0.78 + 0.22 * acr) * fadeIn, dpr);
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
  }

  get count(): number { return this.n; }
}
