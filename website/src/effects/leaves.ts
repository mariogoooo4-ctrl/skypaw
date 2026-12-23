/**
 * Autumn leaves for the Skypaw website: a simplified port of the app's
 * src/components/AutumnLeavesCanvas.tsx. Six botanical outlines (maple, oak,
 * birch, ginkgo, poplar, elm) in warm autumn tones; each leaf either flutters
 * (falling-plate pendulum: rocks, glides, nearly hangs at each turn) or
 * tumbles end over end; multi-frequency wind with gusts; leaves settle on the
 * ground line and the pointer kicks settled leaves back up into the air.
 * Sprites are painted once per shape × colour × side. No per-frame allocation.
 */
import { clamp, makeSprite, seededRng, type Ctx2D, type EffectSystem, type PointerPhase, type Rng, type SpriteCanvas, type Tuning } from './core.ts';

const CAP = 340;                // falling + settled slots
const MAX_SETTLED = 140;
const MAX_FALLING = 180;
const FREE = 0, FALLING = 1, SETTLED = 2;
const SCATTER_R = 110, SCATTER_F = 5.0;
const MAX_VY = 220;
const SPR = 96, SPR_SCALE = 0.42;
const REF_AREA = 1920 * 1080;

const LEAF_COLORS: [string, string][] = [
  ['#c94040', '#8b1a1a'], ['#d85a20', '#8b3010'], ['#e07015', '#954800'], ['#d4a010', '#8b6500'],
  ['#b88020', '#6b4800'], ['#a05020', '#5a2808'], ['#c86010', '#7a3600'], ['#dcc020', '#8a7000'],
  ['#e08830', '#955000'], ['#b04030', '#601818'],
];
const SHAPES = 6;

export function leafTarget(intensity: number): number { return Math.round(15 + (intensity / 100) * 165); }

function blade(ctx: Ctx2D, s: number, top: number, bot: number, w: (t: number) => number, n = 40): void {
  ctx.moveTo(0, top * s);
  for (let i = 1; i <= n; i++) { const t = i / n; ctx.lineTo(w(t) * s, (top + (bot - top) * t) * s); }
  for (let i = n - 1; i >= 1; i--) { const t = i / n; ctx.lineTo(-w(t) * s * 0.97, (top + (bot - top) * t) * s); }
  ctx.closePath();
}

function leafPath(ctx: Ctx2D, shape: number, s: number): void {
  ctx.beginPath();
  switch (shape) {
    case 0: {
      const lobes = [-90, -35, -145, 15, -195].map(d => d * Math.PI / 180), len = [0.86, 0.78, 0.78, 0.5, 0.5];
      const N = 96;
      for (let i = 0; i <= N; i++) {
        const th = -Math.PI / 2 + (i / N) * Math.PI * 2;
        let r = 0.26;
        for (let k = 0; k < 5; k++) { const c = Math.cos(th - lobes[k]); if (c > 0) r = Math.max(r, 0.26 + (len[k] - 0.26) * Math.pow(c, 9)); }
        r += 0.035 * Math.abs(Math.sin(th * 11));
        const down = Math.cos(th - Math.PI / 2);
        if (down > 0.9) r *= 0.55 + 0.45 * (1 - (down - 0.9) / 0.1);
        const x = Math.cos(th) * r * s, y = Math.sin(th) * r * s + s * 0.08;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case 1: blade(ctx, s, -0.9, 0.5, t => 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.7) * (0.6 + 0.4 * Math.abs(Math.cos(t * Math.PI * 4.5))) + 0.02, 60); break;
    case 2: blade(ctx, s, -0.92, 0.48, t => 0.4 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.9) + (t > 0.08 && t < 0.92 ? 0.025 * ((Math.floor(t * 26) % 2) ? 1 : -0.4) : 0), 52); break;
    case 3: {
      ctx.moveTo(0, s * 0.42);
      for (let i = 0; i <= 30; i++) {
        const t = i / 30, a = (-160 + 140 * t) * Math.PI / 180;
        const notch = 1 - 0.18 * Math.exp(-Math.pow((t - 0.5) / 0.05, 2));
        const r = s * 0.86 * notch * (1 + 0.03 * Math.sin(t * 40));
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r + s * 0.42);
      }
      ctx.closePath();
      break;
    }
    case 4: blade(ctx, s, -0.78, 0.46, t => 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.75) + 0.018 * Math.sin(t * 60), 48); break;
    default:
      ctx.moveTo(0, -s * 0.85);
      ctx.bezierCurveTo(s * 0.5, -s * 0.25, s * 0.52, s * 0.28, 0, s * 0.46);
      ctx.bezierCurveTo(-s * 0.42, s * 0.28, -s * 0.44, -s * 0.30, 0, -s * 0.85);
      ctx.closePath();
  }
}

function paintLeaf(g: Ctx2D, shape: number, colorIdx: number, back: boolean): void {
  const s = SPR * SPR_SCALE;
  g.translate(SPR / 2, SPR / 2);
  const [c1, c2] = LEAF_COLORS[colorIdx];
  const grad = g.createRadialGradient(-s * 0.1, -s * 0.3, s * 0.06, 0, 0, s * 0.95);
  grad.addColorStop(0, c1); grad.addColorStop(0.7, c2); grad.addColorStop(1, c2);
  g.fillStyle = grad; leafPath(g, shape, s); g.fill();
  g.fillStyle = back ? 'rgba(255,236,200,0.28)' : 'rgba(255,255,255,0.06)'; leafPath(g, shape, s); g.fill();
  g.strokeStyle = 'rgba(60,24,4,0.28)'; g.lineWidth = Math.max(1, s * 0.035); leafPath(g, shape, s); g.stroke();
  if ((shape * 7 + colorIdx * 3) % 4 === 0) {
    g.fillStyle = 'rgba(70,30,8,0.22)';
    for (let k = 0; k < 3; k++) { g.beginPath(); g.arc(Math.sin(k * 2.4 + shape) * s * 0.3, Math.cos(k * 1.7 + colorIdx) * s * 0.25, s * (0.04 + k * 0.015), 0, Math.PI * 2); g.fill(); }
  }
  g.strokeStyle = back ? 'rgba(255,240,210,0.42)' : 'rgba(0,0,0,0.16)';
  g.lineWidth = Math.max(1, s * 0.03);
  g.beginPath();
  const top = shape === 2 ? -0.9 : -0.65, bot = shape === 3 ? 0.4 : 0.45;
  g.moveTo(0, s * top); g.lineTo(0, s * bot);
  for (let k = 1; k <= 3; k++) {
    const y = s * (bot - (bot - top) * k / 4.2);
    g.moveTo(0, y); g.lineTo(-s * 0.32, y - s * 0.2);
    g.moveTo(0, y); g.lineTo(s * 0.32, y - s * 0.2);
  }
  g.stroke();
  g.strokeStyle = back ? 'rgba(150,110,60,0.8)' : 'rgba(90,50,20,0.8)';
  g.lineWidth = Math.max(1, s * 0.04);
  g.beginPath(); g.moveTo(0, s * bot); g.lineTo(s * 0.04, s * (bot + 0.22)); g.stroke();
}

export class LeafSystem implements EffectSystem {
  readonly kind = 'leaves' as const;
  private readonly rng: Rng;
  private t: Tuning;
  private W = 0; private H = 0; private ground = 0;
  private readonly state = new Uint8Array(CAP);
  private readonly x = new Float32Array(CAP); private readonly y = new Float32Array(CAP);
  private readonly vx = new Float32Array(CAP); private readonly vy = new Float32Array(CAP);
  private readonly size = new Float32Array(CAP); private readonly rotation = new Float32Array(CAP);
  private readonly rotSpd = new Float32Array(CAP); private readonly color = new Uint8Array(CAP);
  private readonly shape = new Uint8Array(CAP); private readonly alpha = new Float32Array(CAP);
  private readonly depth = new Float32Array(CAP); private readonly phase = new Float32Array(CAP);
  private readonly phaseRate = new Float32Array(CAP); private readonly tilt = new Float32Array(CAP);
  private readonly tiltSpd = new Float32Array(CAP); private readonly tumble = new Uint8Array(CAP);
  private readonly fall = new Float32Array(CAP); private readonly decay = new Float32Array(CAP);
  private falling = 0; private settled = 0;
  private time = 0;
  private gust = 0; private gustTimer = 0; private gustNext = 3;
  private px = -9999; private py = -9999; private pt = 0; private pspeed = 0;
  private readonly sprites: (SpriteCanvas | null | undefined)[] = new Array(SHAPES * LEAF_COLORS.length * 2);

  constructor(tuning: Tuning, seed = 31) {
    this.rng = seededRng(seed);
    this.t = tuning;
  }

  setTuning(t: Tuning): void { this.t = t; }
  resize(w: number, h: number, ground: number): void {
    const dy = ground - this.ground;
    this.W = w; this.H = h; this.ground = ground;
    if (dy !== 0) for (let i = 0; i < CAP; i++) if (this.state[i] === SETTLED) this.y[i] += dy;
  }
  wantsPress(): boolean { return false; }

  pointer(phase: PointerPhase, x: number, y: number, tSec: number): boolean {
    if (phase === 'leave') { this.px = -9999; this.pspeed = 0; return false; }
    const dt = tSec - this.pt;
    if (this.px > -9000 && dt > 0.004 && dt < 0.2) this.pspeed += (Math.hypot(x - this.px, y - this.py) / dt - this.pspeed) * 0.5;
    this.px = x; this.py = y; this.pt = tSec;
    return false;
  }

  private target(): number {
    const area = clamp((this.W * this.H) / REF_AREA, 0.35, 1.2);
    return Math.min(MAX_FALLING, Math.round(leafTarget(this.t.intensity) * area));
  }

  private spawn(i: number, scatter: boolean): void {
    const r = this.rng;
    const sm = 0.5 + (this.t.leafSize / 100);
    const depth = Math.pow(r(), 1.3);
    const size = (12 + r() * 15) * sm * (0.55 + depth * 0.9);
    this.state[i] = FALLING;
    this.x[i] = r() * (this.W + 60) - 30;
    this.y[i] = scatter ? (0.04 + r() * 0.86) * this.ground : -size * 2 - r() * 400;
    this.vx[i] = (r() - 0.5) * 20; this.vy[i] = 10 + r() * 30;
    this.size[i] = size;
    this.rotation[i] = r() * Math.PI * 2; this.rotSpd[i] = (r() - 0.5) * 2.8;
    this.color[i] = Math.floor(r() * LEAF_COLORS.length);
    this.shape[i] = Math.floor(r() * SHAPES);
    this.alpha[i] = 0.72 + r() * 0.28;
    this.depth[i] = depth;
    this.phase[i] = r() * Math.PI * 2; this.phaseRate[i] = 0.6 + r() * 1.4;
    const tumble = r() < 0.45;
    this.tumble[i] = tumble ? 1 : 0;
    this.tilt[i] = r() * Math.PI * 2;
    this.tiltSpd[i] = tumble ? (r() < 0.5 ? -1 : 1) * (5 + r() * 7) : 0;
    this.fall[i] = (42 + depth * 70) * (0.8 + r() * 0.4) * (tumble ? 1.15 : 1);
    this.decay[i] = 0;
  }

  private freeSlot(): number {
    for (let i = 0; i < CAP; i++) if (this.state[i] === FREE) return i;
    return -1;
  }

  prime(): void {
    const target = this.target();
    for (let k = 0; k < target; k++) { const i = this.freeSlot(); if (i < 0) break; this.spawn(i, true); this.falling++; }
    // A few leaves already on the ground.
    const n = Math.min(MAX_SETTLED, Math.round(this.W / 40));
    for (let k = 0; k < n; k++) {
      const i = this.freeSlot(); if (i < 0) break;
      this.spawn(i, true);
      this.state[i] = SETTLED; this.settled++;
      this.y[i] = this.ground - this.size[i] * 0.1 - this.rng() * 3;
      this.vx[i] = 0; this.vy[i] = 0; this.tilt[i] = 0;
      this.decay[i] = 0.004 + this.rng() * 0.01;
    }
  }

  step(dt: number): void {
    if (this.W <= 0) return;
    this.time += dt;
    const p = this.t, T = this.time;
    const speedMul = 0.4 + (p.speed / 100) * 1.6;
    const ws = p.windStrength / 100;
    const rawWind = Math.sin(T * 0.08) * 8 + Math.sin(T * 0.21 + 1.1) * 5 + Math.sin(T * 0.47 + 3.1) * 2;
    if (p.gusts) {
      this.gustTimer += dt;
      if (this.gustTimer >= this.gustNext) { this.gust = (this.rng() - 0.3) * 80 * ws; this.gustTimer = 0; this.gustNext = 2 + this.rng() * 6; }
      this.gust *= Math.pow(0.985, dt * 1000);
    } else this.gust = 0;
    const totalWind = (rawWind * ws + (p.windDirection / 100) * 2 + this.gust / 60) * speedMul;

    // Keep the falling count at the target.
    const target = this.target();
    let tries = 0;
    while (this.falling < target && tries++ < 4) { const i = this.freeSlot(); if (i < 0) break; this.spawn(i, false); this.falling++; }

    // Pointer kicks settled leaves (only when it moves).
    this.pspeed *= Math.pow(0.05, dt);
    const kick = this.pspeed > 60 && this.px > -9000;
    const cx = this.px, cy = this.py;
    const ground = this.ground;

    for (let i = 0; i < CAP; i++) {
      const st = this.state[i];
      if (st === FREE) continue;
      if (st === SETTLED) {
        if (kick) {
          const dx = this.x[i] - cx, dy = this.y[i] - cy, dist = Math.sqrt(dx * dx + dy * dy);
          if (dist < SCATTER_R && dist > 0.5 && this.falling < MAX_FALLING + 20) {
            const force = (1 - dist / SCATTER_R) * SCATTER_F * Math.min(1.6, this.pspeed / 500 + 0.4);
            this.vx[i] = (dx / dist) * force * 60;
            this.vy[i] = (dy / dist) * force * 60 - 90 - this.rng() * 60;
            this.rotSpd[i] = (this.rng() - 0.5) * 6;
            this.tumble[i] = 1; this.tiltSpd[i] = (this.rng() < 0.5 ? -1 : 1) * (5 + this.rng() * 7);
            this.state[i] = FALLING; this.settled--; this.falling++;
            continue;
          }
        }
        this.alpha[i] -= this.decay[i] * dt * (this.settled > MAX_SETTLED * 0.8 ? 4 : 1);
        if (this.alpha[i] <= 0) { this.state[i] = FREE; this.settled--; continue; }
        if (Math.abs(totalWind) > 1.2) this.rotation[i] += totalWind * 0.0004 * Math.sin(T * 2 + this.phase[i]);
        continue;
      }
      // Falling.
      this.phase[i] += this.phaseRate[i] * dt;
      let glide: number, fallNow: number;
      if (this.tumble[i]) {
        this.tilt[i] += this.tiltSpd[i] * dt;
        glide = Math.sign(this.tiltSpd[i]) * this.fall[i] * 0.3;
        fallNow = this.fall[i] * (0.9 + 0.22 * Math.cos(2 * this.tilt[i]));
      } else {
        this.tilt[i] = 1.05 * Math.sin(this.phase[i]);
        glide = Math.cos(this.phase[i]) * (26 + 22 * this.depth[i]);
        fallNow = this.fall[i] * (1 - 0.7 * Math.cos(2 * this.phase[i]));
      }
      const targetVx = (totalWind * 60) * (0.35 + 0.65 * this.depth[i]) + glide * (1 + 0.4 * ws);
      this.vx[i] += (targetVx - this.vx[i]) * Math.min(1, dt * 2.4);
      this.vy[i] += (fallNow * speedMul - this.vy[i]) * Math.min(1, dt * 3);
      if (this.vy[i] > MAX_VY * speedMul) this.vy[i] = MAX_VY * speedMul;
      this.x[i] += this.vx[i] * dt;
      this.y[i] += this.vy[i] * dt;
      this.rotation[i] += this.rotSpd[i] * dt * (this.tumble[i] ? 0.6 : 0.35) + (this.tumble[i] ? 0 : Math.cos(this.phase[i]) * this.phaseRate[i] * dt * 0.5);
      if (this.x[i] < -this.size[i] * 2) this.x[i] = this.W + this.size[i];
      else if (this.x[i] > this.W + this.size[i]) this.x[i] = -this.size[i] * 2;
      if (this.vy[i] > 0 && this.y[i] + this.size[i] * 0.4 >= ground) {
        this.falling--;
        if (this.settled < MAX_SETTLED) {
          this.state[i] = SETTLED; this.settled++;
          this.y[i] = ground - this.size[i] * 0.1 - this.rng() * 3;
          this.vx[i] = 0; this.vy[i] = 0; this.tilt[i] = 0;
          this.decay[i] = 0.012 + this.rng() * 0.018;
        } else this.state[i] = FREE;
      }
    }
  }

  private sprite(shape: number, color: number, back: boolean): SpriteCanvas | null {
    const k = (shape * LEAF_COLORS.length + color) * 2 + (back ? 1 : 0);
    let s = this.sprites[k];
    if (s === undefined) { s = makeSprite(SPR, SPR, g => paintLeaf(g, shape, color, back)); this.sprites[k] = s; }
    return s;
  }

  private drawLeaf(ctx: CanvasRenderingContext2D, i: number, dpr: number): void {
    const settled = this.state[i] === SETTLED;
    const ct = settled ? 1 : Math.cos(this.tilt[i]);
    const flip = Math.max(0.07, Math.abs(ct));
    const img = this.sprite(this.shape[i], this.color[i], ct < 0);
    if (!img) return;
    ctx.globalAlpha = Math.max(0, this.alpha[i] * (0.65 + this.depth[i] * 0.35) * (0.8 + 0.2 * flip));
    const c = Math.cos(this.rotation[i]) * dpr, sn = Math.sin(this.rotation[i]) * dpr;
    ctx.setTransform(c * flip, sn * flip, -sn, c, this.x[i] * dpr, this.y[i] * dpr);
    const d = this.size[i] / SPR_SCALE;
    ctx.drawImage(img, -d / 2, -d / 2, d, d);
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    for (let i = 0; i < CAP; i++) if (this.state[i] === SETTLED) this.drawLeaf(ctx, i, dpr);
    // Far → near in three depth bands (no per-frame sort).
    for (let band = 0; band < 3; band++) {
      const lo = band / 3, hi = (band + 1) / 3;
      for (let i = 0; i < CAP; i++) {
        if (this.state[i] !== FALLING) continue;
        const d = this.depth[i];
        if (d < lo || (d >= hi && band < 2)) continue;
        this.drawLeaf(ctx, i, dpr);
      }
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
  }

  get count(): number { return this.falling + this.settled; }
  get settledCount(): number { return this.settled; }
}
