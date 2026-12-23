/**
 * Fireflies for the Skypaw website: a port of the app's src/ambient/fireflies.ts.
 * Photinus-style flashes (fast rise, exponential decay, dark between flashes),
 * slow noise-driven wandering with the "J" dip-and-climb, depth, and now and
 * then a synchronous wave that sweeps across the screen. Glows add up with
 * 'lighter' compositing. A moving pointer startles nearby flies: they veer away
 * and flash. No per-frame allocation.
 */
import { blit, clamp, makeSprite, noise3, seededRng, type EffectSystem, type PointerPhase, type Rng, type SpriteCanvas, type Tuning } from './core.ts';

const CAP = 110;
const SPRITE_CSS = 64;
const COLORS = ['200,255,128', '168,255,176', '255,232,128'];
const REF_AREA = 1920 * 1080;
const STARTLE_R = 120;

export function fireflyTarget(intensity: number): number { return Math.round(20 + (intensity / 100) * 70); }

export class FireflySystem implements EffectSystem {
  readonly kind = 'fireflies' as const;
  private readonly rng: Rng;
  private t: Tuning;
  private W = 0; private H = 0; private ground = 0;
  private n = 0;
  private readonly x = new Float32Array(CAP); private readonly y = new Float32Array(CAP);
  private readonly heading = new Float32Array(CAP); private readonly speed = new Float32Array(CAP);
  private readonly size = new Float32Array(CAP); private readonly period = new Float32Array(CAP);
  private readonly phase = new Float32Array(CAP); private readonly seed = new Float32Array(CAP);
  private readonly variant = new Uint8Array(CAP); private readonly level = new Float32Array(CAP);
  private readonly z = new Float32Array(CAP); private readonly sync = new Float32Array(CAP);
  private readonly age = new Float32Array(CAP); private readonly startle = new Float32Array(CAP);
  private time = 0;
  private waveX = -1; private waveDir = 1; private nextWave: number;
  private px = -9999; private py = -9999; private pt = 0; private pspeed = 0;
  private sprites: (SpriteCanvas | null)[] | null = null;

  constructor(tuning: Tuning, seed = 23) {
    this.rng = seededRng(seed);
    this.t = tuning;
    this.nextWave = 14 + this.rng() * 12;
  }

  setTuning(t: Tuning): void { this.t = t; }
  resize(w: number, h: number, ground: number): void { this.W = w; this.H = h; this.ground = Math.min(h, ground); }
  wantsPress(): boolean { return false; }

  pointer(phase: PointerPhase, x: number, y: number, tSec: number): boolean {
    if (phase === 'leave') { this.px = -9999; this.pspeed = 0; return false; }
    const dt = tSec - this.pt;
    if (this.px > -9000 && dt > 0.004 && dt < 0.2) this.pspeed += (Math.hypot(x - this.px, y - this.py) / dt - this.pspeed) * 0.5;
    this.px = x; this.py = y; this.pt = tSec;
    return false;
  }

  private target(): number {
    const area = clamp((this.W * this.H) / REF_AREA, 0.4, 1.2);
    return Math.min(CAP, Math.round(fireflyTarget(this.t.intensity) * area));
  }

  private spawn(i: number): void {
    // Fireflies keep low: more of them in the lower part of the scene (above the ground line).
    const r = this.rng, g = this.ground > 0 ? this.ground : this.H;
    this.x[i] = r() * this.W; this.y[i] = g * (0.18 + 0.8 * Math.sqrt(r()));
    this.heading[i] = r() * Math.PI * 2;
    const z = r();
    this.z[i] = z;
    this.speed[i] = (10 + r() * 16) * (0.6 + 0.7 * z);
    this.size[i] = (0.8 + r() * 0.35) * (0.75 + 0.7 * z);
    this.period[i] = 3.2 + r() * 3.6;
    this.sync[i] = -1;
    this.phase[i] = r() * 10;
    this.seed[i] = r() * 1000;
    this.variant[i] = Math.floor(r() * COLORS.length);
    this.level[i] = 0; this.age[i] = 0; this.startle[i] = 0;
  }

  prime(): void {
    this.n = this.target();
    for (let i = 0; i < this.n; i++) { this.spawn(i); this.age[i] = 2 + this.rng() * 4; }
    this.step(1 / 60);
  }

  step(dt: number): void {
    if (this.W <= 0) return;
    this.time += dt;
    const target = this.target();
    while (this.n < target) this.spawn(this.n++);
    if (this.n > target) this.n = target;
    const speedMul = 0.25 + (this.t.speed / 100) * 1.3;
    const vw = this.W, vh = this.H, t = this.time * 0.25;
    if (this.waveX < 0) {
      this.nextWave -= dt;
      if (this.nextWave <= 0) {
        this.waveDir = this.rng() < 0.5 ? 1 : -1;
        this.waveX = this.waveDir > 0 ? 0.001 : vw;
        this.nextWave = 30 + this.rng() * 30;
      }
    } else {
      this.waveX += this.waveDir * 500 * dt;
      if (this.waveX > vw || this.waveX <= 0) this.waveX = -1;
    }
    this.pspeed *= Math.pow(0.05, dt);
    const startling = this.pspeed > 120;
    for (let i = this.n - 1; i >= 0; i--) {
      this.age[i] += dt;
      this.heading[i] += noise3(this.seed[i], t, 0) * 1.6 * dt;
      let sp = this.speed[i] * speedMul;
      if (startling) {
        const dx = this.x[i] - this.px, dy = this.y[i] - this.py, d2 = dx * dx + dy * dy;
        if (d2 < STARTLE_R * STARTLE_R && d2 > 1) {
          // Turn away from the pointer and light up.
          const away = Math.atan2(dy, dx);
          let diff = away - this.heading[i];
          diff -= Math.round(diff / (Math.PI * 2)) * Math.PI * 2;
          this.heading[i] += diff * Math.min(1, dt * 6);
          this.startle[i] = 1;
        }
      }
      if (this.startle[i] > 0) { sp *= 1 + 2.5 * this.startle[i]; this.startle[i] = Math.max(0, this.startle[i] - dt * 0.8); }
      const ph = (this.age[i] + this.phase[i]) % this.period[i];
      const toFlash = this.period[i] - ph;
      const lift = toFlash < 0.9 ? 10 : ph < 0.8 ? -26 * (1 - ph / 0.8) : 0;
      this.x[i] += Math.cos(this.heading[i]) * sp * dt;
      this.y[i] += (Math.sin(this.heading[i]) * sp * 0.7 + lift * (0.5 + 0.5 * this.z[i])) * dt;
      if (this.x[i] < -20) this.x[i] = vw + 18; else if (this.x[i] > vw + 20) this.x[i] = -18;
      if (this.y[i] < -20) this.y[i] = vh + 18; else if (this.y[i] > vh + 20) this.y[i] = -18;
      let flash = ph < 0.1 ? ph / 0.1 : Math.exp(-(ph - 0.1) / 0.25);
      if (this.waveX >= 0 && this.sync[i] < 0 && Math.abs(this.x[i] - this.waveX) < 30 && this.rng() < 0.7) this.sync[i] = 0;
      if (this.sync[i] >= 0) {
        this.sync[i] += dt;
        const k = this.sync[i] % 0.5;
        flash = Math.max(flash, this.sync[i] < 1.5 ? (k < 0.06 ? k / 0.06 : Math.exp(-(k - 0.06) / 0.12)) : 0);
        if ((this.sync[i] > 1.5 && this.waveX < 0) || this.sync[i] > 6) this.sync[i] = -1;
      }
      flash = Math.max(flash, this.startle[i] * 0.9);
      const fadeIn = Math.min(1, this.age[i] / 1.5);
      this.level[i] = fadeIn * (0.05 + 0.95 * flash) * (0.55 + 0.45 * this.z[i]);
    }
  }

  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    if (!this.sprites) {
      this.sprites = COLORS.map(c => makeSprite(SPRITE_CSS * 2, SPRITE_CSS * 2, (g, W) => {
        const r = W / 2, gr = g.createRadialGradient(r, r, 0, r, r, r);
        gr.addColorStop(0, 'rgba(255,255,235,1)'); gr.addColorStop(0.04, 'rgba(250,255,200,1)');
        gr.addColorStop(0.1, `rgba(${c},0.85)`); gr.addColorStop(0.26, `rgba(${c},0.36)`);
        gr.addColorStop(0.55, `rgba(${c},0.1)`); gr.addColorStop(1, `rgba(${c},0)`);
        g.fillStyle = gr; g.fillRect(0, 0, W, W);
      }));
    }
    const glowA = 0.45 + (this.t.glowIntensity / 100) * 0.55;
    const glowS = 0.55 + (this.t.glowSize / 100) * 0.9;
    const prev = ctx.globalCompositeOperation;
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.n; i++) {
      const lv = this.level[i];
      if (lv < 0.01) continue;
      const img = this.sprites[this.variant[i]];
      if (!img) continue;
      const s = SPRITE_CSS * 0.5 * glowS * this.size[i] * (0.7 + 0.45 * lv);
      blit(ctx, img, this.x[i], this.y[i], s, s, 0, Math.min(1, lv * glowA), dpr);
    }
    ctx.globalCompositeOperation = prev;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalAlpha = 1;
  }

  get count(): number { return this.n; }
}
