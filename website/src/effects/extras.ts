/**
 * Light web previews of the three effects the website does not port from the app:
 * rain, spring pollen and starfall. They are drawn live (never a video) and follow the
 * same contract as the ported systems, but they are simplified stand-ins for the card
 * previews on the landing page, not the app's own engines (src/rain, src/ambient).
 * Sprites are painted once; nothing allocates per frame.
 */
import { clamp, makeSprite, noise3, seededRng, type EffectSystem, type PointerPhase, type Rng, type SpriteCanvas, type Tuning } from './core.ts';

const REF_AREA = 1920 * 1080;
const areaK = (w: number, h: number) => clamp((w * h) / REF_AREA, 0.12, 1.25);

function glowSprite(rgb: string): SpriteCanvas | null {
  return makeSprite(64, 64, (g) => {
    const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, `rgba(${rgb},1)`); gr.addColorStop(0.18, `rgba(${rgb},0.85)`);
    gr.addColorStop(0.45, `rgba(${rgb},0.22)`); gr.addColorStop(1, `rgba(${rgb},0)`);
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  });
}

// ── rain ─────────────────────────────────────────────────────────────────────
const RAIN_CAP = 360, DROPS = 18;

export class RainSystem implements EffectSystem {
  readonly kind = 'rain' as const;
  private rng: Rng; private t: Tuning;
  private W = 0; private H = 0; private n = 0;
  private x = new Float32Array(RAIN_CAP); private y = new Float32Array(RAIN_CAP);
  private v = new Float32Array(RAIN_CAP); private len = new Float32Array(RAIN_CAP); private z = new Uint8Array(RAIN_CAP);
  // drops on the glass
  private dx = new Float32Array(DROPS); private dy = new Float32Array(DROPS); private dr = new Float32Array(DROPS);
  private dv = new Float32Array(DROPS); private dwait = new Float32Array(DROPS);
  private time = 0;
  constructor(t: Tuning, seed = 11) { this.rng = seededRng(seed); this.t = t; }
  setTuning(t: Tuning): void { this.t = t; this.n = this.target(); }
  private target(): number { return Math.min(RAIN_CAP, Math.round((60 + this.t.intensity * 2.6) * areaK(this.W, this.H))); }
  resize(w: number, h: number): void { this.W = w; this.H = h; this.n = this.target(); }
  private spawn(i: number, scatter: boolean): void {
    const r = this.rng;
    this.z[i] = r() < 0.5 ? 0 : r() < 0.7 ? 1 : 2;
    this.v[i] = (700 + r() * 500) * (0.6 + 0.25 * this.z[i]) * (0.6 + this.t.speed / 100);
    this.len[i] = 10 + this.z[i] * 9 + r() * 8;
    this.x[i] = r() * (this.W + 120) - 60;
    this.y[i] = scatter ? r() * this.H : -this.len[i] - r() * 80;
  }
  private spawnDrop(i: number): void {
    const r = this.rng;
    this.dx[i] = r() * this.W; this.dy[i] = r() * this.H * 0.85; this.dr[i] = 1.5 + r() * 3.2;
    this.dv[i] = 0; this.dwait[i] = 0.5 + r() * 5;
  }
  prime(): void { for (let i = 0; i < RAIN_CAP; i++) this.spawn(i, true); for (let i = 0; i < DROPS; i++) this.spawnDrop(i); }
  step(dt: number): void {
    this.time += dt;
    const slant = (this.t.windDirection / 100) * 0.35 + 0.08;
    for (let i = 0; i < this.n; i++) {
      this.y[i] += this.v[i] * dt; this.x[i] += this.v[i] * slant * dt;
      if (this.y[i] > this.H + this.len[i]) this.spawn(i, false);
    }
    for (let i = 0; i < DROPS; i++) {
      if (this.dwait[i] > 0) { this.dwait[i] -= dt; continue; }
      this.dv[i] = Math.min(this.dv[i] + 140 * dt, 90 + this.dr[i] * 20);
      this.dy[i] += this.dv[i] * dt;
      this.dx[i] += Math.sin(this.time * 3 + i) * 6 * dt;
      if (this.dy[i] > this.H + 8) this.spawnDrop(i);
    }
  }
  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const slant = (this.t.windDirection / 100) * 0.35 + 0.08;
    ctx.lineCap = 'round';
    for (let z = 0; z < 3; z++) {
      ctx.strokeStyle = z === 0 ? 'rgba(190,210,240,0.22)' : z === 1 ? 'rgba(205,222,248,0.36)' : 'rgba(225,236,255,0.5)';
      ctx.lineWidth = 0.8 + z * 0.45;
      ctx.beginPath();
      for (let i = 0; i < this.n; i++) {
        if (this.z[i] !== z) continue;
        const l = this.len[i];
        ctx.moveTo(this.x[i], this.y[i]); ctx.lineTo(this.x[i] - l * slant, this.y[i] - l);
      }
      ctx.stroke();
    }
    for (let i = 0; i < DROPS; i++) {
      const r = this.dr[i], x = this.dx[i], y = this.dy[i];
      if (this.dv[i] > 0) { ctx.strokeStyle = 'rgba(220,235,255,0.16)'; ctx.lineWidth = r * 0.7; ctx.beginPath(); ctx.moveTo(x, y - r); ctx.lineTo(x, y - r - Math.min(60, this.dv[i] * 0.4)); ctx.stroke(); }
      ctx.fillStyle = 'rgba(210,228,255,0.22)'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.beginPath(); ctx.arc(x - r * 0.35, y - r * 0.35, r * 0.32, 0, Math.PI * 2); ctx.fill();
    }
  }
  pointer(_p: PointerPhase, _x: number, _y: number, _t: number): boolean { return false; }
  wantsPress(): boolean { return false; }
}

// ── spring pollen ────────────────────────────────────────────────────────────
const POLLEN_CAP = 160;

export class PollenSystem implements EffectSystem {
  readonly kind = 'pollen' as const;
  private rng: Rng; private t: Tuning;
  private W = 0; private H = 0; private n = 0; private time = 0;
  private x = new Float32Array(POLLEN_CAP); private y = new Float32Array(POLLEN_CAP);
  private s = new Float32Array(POLLEN_CAP); private ph = new Float32Array(POLLEN_CAP);
  private sprite: SpriteCanvas | null = null;
  private px = -9999; private py = -9999;
  constructor(t: Tuning, seed = 13) { this.rng = seededRng(seed); this.t = t; }
  setTuning(t: Tuning): void { this.t = t; this.n = this.target(); }
  private target(): number { return Math.min(POLLEN_CAP, Math.round((30 + this.t.intensity * 1.2) * areaK(this.W, this.H) * 1.6)); }
  resize(w: number, h: number): void { this.W = w; this.H = h; this.n = this.target(); }
  prime(): void {
    const r = this.rng;
    for (let i = 0; i < POLLEN_CAP; i++) { this.x[i] = r() * this.W; this.y[i] = r() * this.H; this.s[i] = 0.8 + Math.pow(r(), 2) * 2.6; this.ph[i] = r() * 6.28; }
  }
  step(dt: number): void {
    this.time += dt;
    const sp = 0.4 + this.t.speed / 100;
    for (let i = 0; i < this.n; i++) {
      const nx = this.x[i] / 260, ny = this.y[i] / 260;
      this.x[i] += (noise3(nx, ny, this.time * 0.08) * 22 + 6) * sp * dt;
      this.y[i] += (noise3(nx + 9.1, ny - 3.7, this.time * 0.08) * 16 - 3) * sp * dt;
      const dx = this.x[i] - this.px, dy = this.y[i] - this.py, d2 = dx * dx + dy * dy;
      if (d2 < 6400 && d2 > 1) { const d = Math.sqrt(d2), k = (1 - d / 80) * 60 * dt; this.x[i] += dx / d * k; this.y[i] += dy / d * k; }
      if (this.x[i] > this.W + 10) this.x[i] = -10; else if (this.x[i] < -10) this.x[i] = this.W + 10;
      if (this.y[i] > this.H + 10) this.y[i] = -10; else if (this.y[i] < -10) this.y[i] = this.H + 10;
    }
  }
  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    if (!this.sprite) this.sprite = glowSprite('255,232,160');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.globalCompositeOperation = 'lighter';
    for (let i = 0; i < this.n; i++) {
      const a = 0.35 + 0.3 * Math.sin(this.time * 0.9 + this.ph[i]);
      const d = this.s[i] * 6;
      ctx.globalAlpha = clamp(a, 0.08, 0.7);
      if (this.sprite) ctx.drawImage(this.sprite, this.x[i] - d / 2, this.y[i] - d / 2, d, d);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  pointer(phase: PointerPhase, x: number, y: number): boolean {
    if (phase === 'leave') { this.px = -9999; this.py = -9999; } else { this.px = x; this.py = y; }
    return false;
  }
  wantsPress(): boolean { return false; }
}

// ── starfall ─────────────────────────────────────────────────────────────────
const METEORS = 10, STARS = 90, TAIL = 10;

export class StarfallSystem implements EffectSystem {
  readonly kind = 'starfall' as const;
  private rng: Rng; private t: Tuning;
  private W = 0; private H = 0; private time = 0; private next = 0.3;
  private mx = new Float32Array(METEORS); private my = new Float32Array(METEORS);
  private vx = new Float32Array(METEORS); private vy = new Float32Array(METEORS);
  private age = new Float32Array(METEORS); private life = new Float32Array(METEORS);
  private big = new Uint8Array(METEORS); private alive = new Uint8Array(METEORS);
  private sx = new Float32Array(STARS); private sy = new Float32Array(STARS); private sp = new Float32Array(STARS);
  private head: SpriteCanvas | null = null; private fire: SpriteCanvas | null = null;
  constructor(t: Tuning, seed = 17) { this.rng = seededRng(seed); this.t = t; }
  setTuning(t: Tuning): void { this.t = t; }
  resize(w: number, h: number): void { this.W = w; this.H = h; }
  prime(): void {
    const r = this.rng;
    for (let i = 0; i < STARS; i++) { this.sx[i] = r() * this.W; this.sy[i] = r() * this.H * 0.8; this.sp[i] = r() * 6.28; }
    this.launch();
  }
  private launch(): void {
    let i = 0;
    while (i < METEORS && this.alive[i]) i++;
    if (i === METEORS) return;
    const r = this.rng;
    const dir = r() < 0.5 ? -1 : 1, ang = (0.45 + r() * 0.35);
    const speed = 520 + r() * 420;
    this.mx[i] = this.W * (0.15 + r() * 0.7); this.my[i] = this.H * (r() * 0.35);
    this.vx[i] = Math.cos(ang) * speed * dir; this.vy[i] = Math.sin(ang) * speed;
    this.age[i] = 0; this.life[i] = 0.55 + r() * 0.7; this.big[i] = r() < 0.07 ? 1 : 0; this.alive[i] = 1;
  }
  step(dt: number): void {
    this.time += dt;
    this.next -= dt;
    if (this.next <= 0) { this.launch(); this.next = (2.4 - this.t.intensity / 55) * (0.4 + this.rng() * 1.2); }
    for (let i = 0; i < METEORS; i++) {
      if (!this.alive[i]) continue;
      this.age[i] += dt; this.mx[i] += this.vx[i] * dt; this.my[i] += this.vy[i] * dt;
      if (this.age[i] > this.life[i]) this.alive[i] = 0;
    }
  }
  draw(ctx: CanvasRenderingContext2D, dpr: number): void {
    if (!this.head) { this.head = glowSprite('235,242,255'); this.fire = glowSprite('255,196,120'); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = '#e8efff';
    for (let i = 0; i < STARS; i++) {
      ctx.globalAlpha = 0.25 + 0.2 * Math.sin(this.time * 0.6 + this.sp[i]);
      ctx.fillRect(this.sx[i], this.sy[i], 1.2, 1.2);
    }
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < METEORS; i++) {
      if (!this.alive[i]) continue;
      const k = this.age[i] / this.life[i], b = Math.sin(Math.PI * Math.min(1, k)) ** 0.7;
      const big = this.big[i] === 1, w = big ? 3.2 : 1.6;
      const ux = this.vx[i] * 0.022, uy = this.vy[i] * 0.022;
      ctx.strokeStyle = big ? '#ffd2a0' : '#dfe8ff';
      for (let s = 0; s < TAIL; s++) {
        ctx.globalAlpha = b * (1 - s / TAIL) * 0.55;
        ctx.lineWidth = w * (1 - s / TAIL * 0.8);
        ctx.beginPath();
        ctx.moveTo(this.mx[i] - ux * s, this.my[i] - uy * s);
        ctx.lineTo(this.mx[i] - ux * (s + 1), this.my[i] - uy * (s + 1));
        ctx.stroke();
      }
      const spr = big ? this.fire : this.head, d = big ? 26 : 14;
      ctx.globalAlpha = b;
      if (spr) ctx.drawImage(spr, this.mx[i] - d / 2, this.my[i] - d / 2, d, d);
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
  }
  pointer(_p: PointerPhase, _x: number, _y: number, _t: number): boolean { return false; }
  wantsPress(): boolean { return false; }
}
