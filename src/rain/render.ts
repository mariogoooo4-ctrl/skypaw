/**
 * Rain Physics 2.0 renderer (Canvas 2D, CSS px; the canvas is DPR-scaled by
 * fitCanvasToDisplay). Restrained colours, no glow, no per-frame allocation.
 *
 *   Desktop layer : drawStreaks, drawMist, drawSplashes  (behind icons/windows)
 *   Overlay       : drawLedges, drawDrips, drawTaskbar, drawFx
 */
import { CELL } from './constants.ts';
import { beadRadius, beadSpread, beadHeight, type LedgeSurface } from './ledge.ts';
import type { RainSim, DripPool, FxPool } from './simulation.ts';
import type { StreakPool, Mist, SplashPool } from './atmosphere.ts';

type Ctx = CanvasRenderingContext2D;

// ── Falling rain: three depth buckets ───────────────────────────────────────
// Drawn from pre-rendered sprites: one thin round-capped line per depth band,
// painted at the canvas's device resolution (1:1 across the line, so the line
// width and anti-aliasing match the former stroke exactly) and stretched only
// along its length. Measured (TASK 041): stroking ~240 round-capped lines per
// frame on a 4K canvas cost ≈50 % of a GPU-process core; drawImage is cheap.
// Colour (r,g,b) and peak alpha per depth band; the streak is a motion-blurred drop:
// faint where the exposure starts, full along the body, tapering at both ends.
const BUCKET_RGB = ['196,214,232', '206,223,240', '218,233,248'];
const BUCKET_ALPHA = [0.13, 0.21, 0.33];
const BUCKET_WIDTH = [0.6, 0.9, 1.25];
const STREAK_SPRITE_LEN = 128;

let streakSprites: Array<{ img: CanvasImageSource; h: number; w: number }> = [];
let streakScale = 0;
function streakSprite(b: number, scale: number): { img: CanvasImageSource; h: number; w: number } {
  if (scale !== streakScale) { streakSprites = []; streakScale = scale; }
  let s = streakSprites[b];
  if (s) return s;
  const wDev = BUCKET_WIDTH[b] * scale;
  const H = Math.ceil(wDev) + 4;
  const c = makeCanvas(STREAK_SPRITE_LEN, H);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const rgb = BUCKET_RGB[b], a = BUCKET_ALPHA[b];
  const grad = g.createLinearGradient(0, 0, STREAK_SPRITE_LEN, 0) as CanvasGradient | undefined;
  if (grad) {
    grad.addColorStop(0, `rgba(${rgb},0)`);
    grad.addColorStop(0.3, `rgba(${rgb},${(a * 0.8).toFixed(3)})`);
    grad.addColorStop(0.82, `rgba(${rgb},${a})`);
    grad.addColorStop(1, `rgba(${rgb},0)`);
  }
  g.strokeStyle = grad ?? `rgba(${rgb},${a})`;
  g.lineWidth = wDev;
  g.lineCap = 'round';
  g.beginPath(); g.moveTo(wDev / 2, H / 2); g.lineTo(STREAK_SPRITE_LEN - wDev / 2, H / 2); g.stroke();
  s = { img: c as CanvasImageSource, h: H, w: wDev };
  streakSprites[b] = s;
  return s;
}

/** `scale` = canvas device px per CSS px (the transform fitCanvasToDisplay set). */
export function drawStreaks(ctx: Ctx, st: StreakPool, scale: number): void {
  for (let b = 0; b < 3; b++) {
    const spr = streakSprite(b, scale);
    const wCss = BUCKET_WIDTH[b], hCss = spr.h / scale;
    for (let i = 0; i < st.n; i++) {
      if (st.parked[i]) continue;
      const bucket = st.depth[i] < 0.33 ? 0 : st.depth[i] < 0.66 ? 1 : 2;
      if (bucket !== b) continue;
      const vx = st.vx[i], vy = st.vy[i], m = Math.hypot(vx, vy) || 1;
      const c = vx / m * scale, s = vy / m * scale;
      const L = st.len[i] + wCss;                     // stroke extent incl. round caps
      ctx.setTransform(c, s, -s, c, st.x[i] * scale, st.y[i] * scale);
      ctx.drawImage(spr.img, -L / 2, -hCss / 2, L, hCss);
    }
  }
  ctx.setTransform(scale, 0, 0, scale, 0, 0);
}

export function drawMist(ctx: Ctx, m: Mist): void {
  if (m.level < 0.002) return;
  ctx.fillStyle = 'rgba(190,220,255,1)';
  for (let i = 0; i < m.n; i++) {
    ctx.globalAlpha = m.a[i] * m.level;
    ctx.beginPath(); ctx.arc(m.x[i], m.y[i], m.size[i], 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// Ripples and splash droplets, also from sprites (they were one stroked
// ellipse / filled arc per particle). Ripple rings come in radius buckets so
// the 0.7 px outline keeps its thickness as a ring grows.
const RING_RADII = [2, 3, 4.5, 6.75, 10, 15, 22.5, 34];
let ringSprites: Array<{ img: CanvasImageSource; w: number; h: number }> = [];
let dotSprite: CanvasImageSource | null = null;
let fxScale = 0;
function fxSprites(scale: number): void {
  if (scale === fxScale && dotSprite) return;
  fxScale = scale;
  ringSprites = RING_RADII.map(R => {
    const w = Math.ceil((2 * R + 2) * scale), h = Math.ceil((0.9 * R + 2) * scale);
    const c = makeCanvas(w, h);
    const g = c.getContext('2d') as CanvasRenderingContext2D;
    g.strokeStyle = 'rgb(222,236,250)';
    g.lineWidth = 0.7 * scale;
    g.beginPath(); g.ellipse(w / 2, h / 2, R * scale, R * 0.45 * scale, 0, 0, Math.PI * 2); g.stroke();
    return { img: c as CanvasImageSource, w: w / scale, h: h / scale };
  });
  const D = 32, c = makeCanvas(D, D), g = c.getContext('2d') as CanvasRenderingContext2D;
  g.fillStyle = 'rgb(214,230,246)';
  g.beginPath(); g.arc(D / 2, D / 2, D / 2 - 1, 0, Math.PI * 2); g.fill();
  dotSprite = c as CanvasImageSource;
}

function drawFxPool(ctx: Ctx, f: FxPool | SplashPool, scale: number): void {
  if (f.n === 0) return;
  fxSprites(scale);
  for (let i = 0; i < f.n; i++) {
    const k = Math.max(0, Math.min(10, Math.round(f.a[i] * 10)));
    if (k === 0) continue;
    ctx.globalAlpha = k / 10;
    const r = f.r[i];
    if (f.kind[i] === 0) {
      let b = 0; while (b < RING_RADII.length - 1 && RING_RADII[b] < r) b++;
      const spr = ringSprites[b], k2 = r / RING_RADII[b];
      ctx.drawImage(spr.img, f.x[i] - spr.w * k2 / 2, f.y[i] - spr.h * k2 / 2, spr.w * k2, spr.h * k2);
    } else {
      const d = r * 2 * 32 / 30;                       // sprite disc radius is 15/16 of its half-size
      ctx.drawImage(dotSprite!, f.x[i] - d / 2, f.y[i] - d / 2, d, d);
    }
  }
  ctx.globalAlpha = 1;
}

/** Subtle ground splashes on the desktop layer. */
export function drawSplashes(ctx: Ctx, f: SplashPool, scale: number): void { drawFxPool(ctx, f, scale); }

/** Ripples and splash droplets on the overlay (taskbar and frames). */
export function drawFx(ctx: Ctx, f: FxPool, scale: number): void { drawFxPool(ctx, f, scale); }

// ── Water on top frames ──────────────────────────────────────────────────────
function makeCanvas(w: number, h: number): HTMLCanvasElement | OffscreenCanvas {
  if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
  const c = document.createElement('canvas'); c.width = w; c.height = h; return c;
}

/** Sprite drawn at SPRITE_PX device px; the droplet's radius is 1/SPRITE_EXTENT of half its size. */
const SPRITE_PX = 64, SPRITE_EXTENT = 1.15;
let sprite: HTMLCanvasElement | OffscreenCanvas | null = null;

/** A small water lens: faint body, dark refraction rim at the bottom, specular highlight top-left. */
function dropletSprite(): CanvasImageSource {
  if (sprite) return sprite as CanvasImageSource;
  const c = makeCanvas(SPRITE_PX, SPRITE_PX);
  const g = c.getContext('2d') as CanvasRenderingContext2D;
  const R = SPRITE_PX / 2 / SPRITE_EXTENT, m = SPRITE_PX / 2;
  g.fillStyle = 'rgba(178,198,220,0.30)';
  g.beginPath(); g.arc(m, m, R, 0, Math.PI * 2); g.fill();
  g.strokeStyle = 'rgba(18,28,42,0.36)';
  g.lineWidth = Math.max(1.2, R * 0.16);
  g.beginPath(); g.arc(m, m, R * 0.9, 0.15, Math.PI - 0.15); g.stroke();
  g.fillStyle = 'rgba(255,255,255,0.62)';
  g.beginPath(); g.arc(m - R * 0.35, m - R * 0.4, R * 0.27, 0, Math.PI * 2); g.fill();
  g.fillStyle = 'rgba(255,255,255,0.18)';
  g.beginPath(); g.arc(m + R * 0.25, m + R * 0.45, R * 0.18, 0, Math.PI * 2); g.fill();
  sprite = c;
  return c as CanvasImageSource;
}

const WET = Array.from({ length: 5 }, (_, k) => `rgba(214,228,242,${(0.05 + k * 0.05).toFixed(2)})`);

/**
 * Water sitting on each visible top frame: a faint wet line where water moved,
 * droplets as lenses resting on the edge (merged masses as wider, flat lenses,
 * sliding ones with a short sideways tail) and the drop gathering at a corner.
 * Only drawn at visible frame columns — never over the client area.
 */
export function drawLedges(ctx: Ctx, sim: RainSim, trails: boolean): void {
  const spr = dropletSprite(), k = SPRITE_EXTENT;
  for (const s of sim.ledgeList) {
    if (!s.anyVisible) continue;
    const L = s.left, T = s.top;
    if (trails) drawWet(ctx, s);
    // Sideways tails of moving water (one path).
    ctx.beginPath();
    let tails = false;
    const b = s.beads;
    for (let i = 0; i < b.n; i++) {
      if (!b.moving[i] || Math.abs(b.vx[i]) < 8) continue;
      const c = Math.floor(b.x[i] / CELL);
      if (c < 0 || c >= s.cols || !s.vis[c]) continue;
      const dir = Math.sign(b.vx[i]), half = beadSpread(b.vol[i]), h = beadHeight(b.vol[i]);
      const len = Math.min(16, Math.abs(b.vx[i]) * 0.12), x0 = L + b.x[i] - dir * half;
      ctx.moveTo(x0, T - h * 0.9); ctx.lineTo(x0 - dir * len, T - 0.3); ctx.lineTo(x0, T + 0.4); ctx.closePath();
      tails = true;
    }
    if (tails) { ctx.fillStyle = 'rgba(212,226,240,0.26)'; ctx.fill(); }
    for (let i = 0; i < b.n; i++) {
      const c = Math.floor(b.x[i] / CELL);
      if (c < 0 || c >= s.cols || !s.vis[c]) continue;
      const half = beadSpread(b.vol[i]), h = beadHeight(b.vol[i]);
      const stretch = b.moving[i] ? 1 + Math.min(0.35, Math.abs(b.vx[i]) / 300) : 1;
      const w = half * stretch;
      // The lens rests on the frame line: almost all of it above the edge.
      ctx.drawImage(spr, L + b.x[i] - w * k, T - h * 1.7 - h * (k - 1), 2 * w * k, 2 * h * k);
    }
    drawCorner(ctx, spr, s.cornerL, L - 0.5, T, s.vis[0] === 1);
    drawCorner(ctx, spr, s.cornerR, L + s.width + 0.5, T, s.vis[s.cols - 1] === 1);
  }
}

function drawWet(ctx: Ctx, s: LedgeSurface): void {
  for (let q = 1; q < 5; q++) {
    ctx.beginPath();
    let any = false;
    for (let c = 0; c < s.cols; c++) {
      const w = s.wet[c];
      if (!s.vis[c] || w < 0.08 || Math.min(4, Math.floor(w * 5)) !== q) continue;
      ctx.rect(s.left + c * CELL, s.top - 1, CELL, 1.1);
      any = true;
    }
    if (any) { ctx.fillStyle = WET[q]; ctx.fill(); }
  }
}

/** Water gathered at a corner hangs as a drop on the corner, beside (not over) the window. */
function drawCorner(ctx: Ctx, spr: CanvasImageSource, vol: number, x: number, top: number, visible: boolean): void {
  if (!visible || vol < 0.3) return;
  const r = Math.min(4.5, beadRadius(vol) * 0.85), k = SPRITE_EXTENT;
  ctx.drawImage(spr, x - r * k, top - r * 0.6 - r * k * 0.1, 2 * r * k, 2 * r * k * 1.2);
}

/** Falling drips are hidden behind windows in front of their source. */
function hiddenBehind(sim: RainSim, x: number, y: number, z: number): boolean {
  for (const b of sim.blockers) if (b.z < z && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return true;
  return false;
}

/** Falling runoff: elongated drops. */
export function drawDrips(ctx: Ctx, sim: RainSim): void {
  const d: DripPool = sim.drips;
  ctx.beginPath();
  for (let i = 0; i < d.n; i++) {
    const x = d.x[i], y = d.y[i];
    if (hiddenBehind(sim, x, y, d.z[i])) continue;
    const r = Math.min(4, beadRadius(d.vol[i]) * 0.7), len = Math.min(18, 3 + d.vy[i] * 0.02);
    ctx.moveTo(x + r, y);
    ctx.ellipse(x, y - len * 0.35, r * 0.75, r + len * 0.35, 0, 0, Math.PI * 2);
  }
  ctx.fillStyle = 'rgba(190,208,228,0.38)';
  ctx.fill();
}

/** Taskbar water: a thin strip along the top of the bar with a light top edge (unchanged look). */
export function drawTaskbar(ctx: Ctx, sim: RainSim): void {
  const t = sim.taskbar;
  if (!t) return;
  ctx.beginPath();
  let started = false;
  for (let c = 0; c < t.cols; c++) {
    const h = t.level[c] < 0.05 ? 0 : Math.min(5, 0.5 + t.level[c] * 0.55);
    const x = t.left + c * CELL;
    if (!started) { ctx.moveTo(x, t.top); started = true; }
    ctx.lineTo(x, t.top - h);
    ctx.lineTo(x + CELL, t.top - h);
  }
  ctx.lineTo(t.left + t.width, t.top);
  ctx.closePath();
  ctx.fillStyle = 'rgba(150,178,206,0.30)';
  ctx.fill();
  // Light top edge: thin rects in one fill (same 0.7 px line as before; fills
  // are much cheaper than stroking hundreds of separate segments).
  ctx.beginPath();
  for (let c = 0; c < t.cols; c++) {
    if (t.level[c] < 0.3) continue;
    const h = Math.min(5, 0.5 + t.level[c] * 0.55), x = t.left + c * CELL;
    ctx.rect(x, t.top - h - 0.35, CELL, 0.7);
  }
  ctx.fillStyle = 'rgba(230,240,250,0.45)';
  ctx.fill();
}
