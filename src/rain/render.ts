/**
 * Rain Physics 2.0 renderer (Canvas 2D, CSS px; the canvas is DPR-scaled by
 * fitCanvasToDisplay). Restrained colours, no glow, no per-frame allocation.
 *
 *   Desktop layer : drawStreaks, drawMist, drawSplashes  (behind icons/windows)
 *   Overlay       : drawLedges, drawDrips, drawTaskbar, drawFx
 */
import { CELL } from './constants.ts';
import { beadRadius, beadSpread, beadHeight, type LedgeSurface } from './ledge.ts';
import { dropAt, effectiveRadius, cornerPoint, coverOf, smooth01, type Blocker, type EdgePoint, type TopProfile } from './edges.ts';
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
      // A drop meeting the taskbar / Dock ends exactly at its top: only the part above is drawn.
      const k = st.vis[i];
      if (k >= 0.999) ctx.drawImage(spr.img, -L / 2, -hCss / 2, L, hCss);
      else ctx.drawImage(spr.img, 0, 0, STREAK_SPRITE_LEN * k, spr.h, -L / 2, -hCss / 2, L * k, hCss);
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

function drawFxPool(ctx: Ctx, f: FxPool | SplashPool, scale: number, blockers?: readonly Blocker[]): void {
  if (f.n === 0) return;
  fxSprites(scale);
  const zs = blockers && blockers.length && 'z' in f ? f.z : null;
  for (let i = 0; i < f.n; i++) {
    const k = Math.max(0, Math.min(10, Math.round(f.a[i] * 10)));
    if (k === 0) continue;
    // A splash from a window's frame stays behind the windows in front of that window.
    if (zs && zs[i] >= 0 && coverOf(blockers!, f.x[i], f.y[i], 0, zs[i]) !== -1) continue;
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

/** Ripples and splash droplets on the overlay (taskbar and frames); `blockers` hide frame splashes behind windows in front. */
export function drawFx(ctx: Ctx, f: FxPool, scale: number, blockers?: readonly Blocker[]): void { drawFxPool(ctx, f, scale, blockers); }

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

/** True when any frame column under [lx - half, lx + half] is visible. */
function visibleNear(s: LedgeSurface, lx: number, half: number): boolean {
  const c0 = Math.max(0, Math.floor((lx - half) / CELL)), c1 = Math.min(s.cols - 1, Math.floor((lx + half) / CELL));
  for (let c = c0; c <= c1; c++) if (s.vis[c]) return true;
  return false;
}

/** Clip to the visible parts of a window's edge band (exact window edges, no CELL steps). */
function clipToEdge(ctx: Ctx, s: LedgeSurface): void {
  ctx.save();
  ctx.beginPath();
  for (const r of s.edge) ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
}

/**
 * Water sitting on each visible top frame: a faint wet line where water moved,
 * droplets as lenses resting on the edge (merged masses as wider, flat lenses,
 * sliding ones with a short sideways tail) and the drop gathering at a corner.
 * Everything follows the frame's real shape (its rounded corners), and where a
 * window in front covers part of the frame the drawing is clipped to the exact
 * visible part of the edge band: never over the client area or a window in front.
 */
export function drawLedges(ctx: Ctx, sim: RainSim, trails: boolean): void {
  const spr = dropletSprite(), k = SPRITE_EXTENT;
  for (const s of sim.ledgeList) {
    if (!s.anyVisible) continue;
    const L = s.left, T = s.top, W = s.width, CR = s.radius;
    const clipped = !s.open;
    if (clipped) clipToEdge(ctx, s);
    if (trails) drawWet(ctx, s);
    // Sideways tails of moving water (one path).
    ctx.beginPath();
    let tails = false;
    const b = s.beads;
    for (let i = 0; i < b.n; i++) {
      if (!b.moving[i] || Math.abs(b.vx[i]) < 8) continue;
      const half = beadSpread(b.vol[i]);
      if (!visibleNear(s, b.x[i], half)) continue;
      const dir = Math.sign(b.vx[i]), h = beadHeight(b.vol[i]);
      const len = Math.min(16, Math.abs(b.vx[i]) * 0.12), lx0 = b.x[i] - dir * half, x0 = L + lx0;
      const y = T + dropAt(W, CR, lx0), yt = T + dropAt(W, CR, lx0 - dir * len);
      ctx.moveTo(x0, y - h * 0.9); ctx.lineTo(x0 - dir * len, yt - 0.3); ctx.lineTo(x0, y + 0.4); ctx.closePath();
      tails = true;
    }
    if (tails) { ctx.fillStyle = 'rgba(212,226,240,0.26)'; ctx.fill(); }
    for (let i = 0; i < b.n; i++) {
      const half = beadSpread(b.vol[i]);
      if (!visibleNear(s, b.x[i], half)) continue;
      const h = beadHeight(b.vol[i]);
      const stretch = b.moving[i] ? 1 + Math.min(0.35, Math.abs(b.vx[i]) / 300) : 1;
      // A wide mass close to an end hugs it: its lens never reaches out past the frame into the air.
      const w = Math.max(0.6, Math.min(half * stretch, (b.x[i] + 1) / k, (W - b.x[i] + 1) / k));
      // The lens rests on the frame line (on the curve near a rounded corner): almost all of it above the edge.
      const y = T + dropAt(W, CR, b.x[i]);
      ctx.drawImage(spr, L + b.x[i] - w * k, y - h * 1.7 - h * (k - 1), 2 * w * k, 2 * h * k);
    }
    drawCorner(ctx, spr, s, -1, s.cornerL, s.nextL, s.vis[0] === 1);
    drawCorner(ctx, spr, s, 1, s.cornerR, s.nextR, s.vis[s.cols - 1] === 1);
    if (clipped) ctx.restore();
  }
}

/**
 * The wet line: per column a short rect on the frame's top, its alpha smoothed over the
 * neighbours (no blocky steps where the trace starts and ends); on a rounded corner it is
 * cut into 1 px slanted slices that follow the curve down instead of floating beside it.
 */
function drawWet(ctx: Ctx, s: LedgeSurface): void {
  const R = effectiveRadius(s.width, s.radius), w = s.wet, n = s.cols;
  for (let q = 1; q < 5; q++) {
    ctx.beginPath();
    let any = false;
    for (let c = 0; c < n; c++) {
      if (!s.vis[c]) continue;
      const v = (w[c > 0 ? c - 1 : c] + 2 * w[c] + w[c < n - 1 ? c + 1 : c]) / 4;
      if (v < 0.08 || Math.min(4, Math.floor(v * 5)) !== q) continue;
      const x0 = c * CELL, x1 = Math.min(s.width, x0 + CELL);
      if (R > 0 && (x0 < R || x1 > s.width - R)) {
        // 1 px slanted slices along the curve (a smooth band, not stair steps).
        for (let x = x0; x < x1; x += 1) {
          const xe = Math.min(x1, x + 1);
          const ya = s.top - 1 + dropAt(s.width, s.radius, x), yb = s.top - 1 + dropAt(s.width, s.radius, xe);
          ctx.moveTo(s.left + x, ya); ctx.lineTo(s.left + xe, yb); ctx.lineTo(s.left + xe, yb + 1.1); ctx.lineTo(s.left + x, ya + 1.1); ctx.closePath();
        }
      } else ctx.rect(s.left + x0, s.top - 1, x1 - x0, 1.1);
      any = true;
    }
    if (any) { ctx.fillStyle = WET[q]; ctx.fill(); }
  }
}

const corner: EdgePoint = { x: 0, y: 0, nx: 0, ny: 0 };
const frame: TopProfile = { left: 0, top: 0, width: 0, cornerR: 0 };

/**
 * Water gathered at a corner clings to it, beside (not over) the window: a small drop on
 * the rounded corner that slides down the curve as it fills, until it hangs at the side
 * and lets go (the drip starts there, see RainSim.cornerReleaseY).
 */
function drawCorner(ctx: Ctx, spr: CanvasImageSource, s: LedgeSurface, side: number, vol: number, next: number, visible: boolean): void {
  if (!visible || vol < 0.3) return;
  const r = Math.min(4.5, beadRadius(vol) * 0.85), k = SPRITE_EXTENT;
  const fill = Math.min(1, vol / Math.max(0.5, next));
  frame.left = s.left; frame.top = s.top; frame.width = s.width; frame.cornerR = s.radius;
  cornerPoint(frame, side, Math.PI * (0.2 + 0.28 * smooth01(fill)), corner);
  const cx = corner.x + corner.nx * r * 0.55, cy = corner.y + corner.ny * r * 0.55 + r * 0.15 * fill;
  ctx.drawImage(spr, cx - r * k, cy - r * k * 1.1, 2 * r * k, 2 * r * k * (1.1 + 0.15 * fill));
}

/** Drip outline into the current path (an elongated drop, its head at y). */
function dripPath(ctx: Ctx, x: number, y: number, r: number, len: number): void {
  ctx.moveTo(x + r * 0.75, y - len * 0.35);
  ctx.ellipse(x, y - len * 0.35, r * 0.75, r + len * 0.35, 0, 0, Math.PI * 2);
}

const DRIP_FILL = 'rgba(190,208,228,0.38)';

/**
 * Falling runoff: elongated drops. Windows in front of the drip's source hide it exactly
 * (rounded corners included): a drip passing a window's edge slides behind it instead of
 * popping out of sight as a whole.
 */
export function drawDrips(ctx: Ctx, sim: RainSim): void {
  const d: DripPool = sim.drips, bl = sim.blockers;
  let straddling = 0;
  ctx.beginPath();
  for (let i = 0; i < d.n; i++) {
    const x = d.x[i], y = d.y[i];
    const r = Math.min(4, beadRadius(d.vol[i]) * 0.7), len = Math.min(18, 3 + d.vy[i] * 0.02);
    const cov = coverOf(bl, x, y - len * 0.35, r + len * 0.35, d.z[i]);
    if (cov === -2) continue;
    if (cov >= 0) { straddling++; continue; }
    dripPath(ctx, x, y, r, len);
  }
  ctx.fillStyle = DRIP_FILL;
  ctx.fill();
  if (straddling === 0) return;
  // The few drips crossing a window's edge: each clipped to the outside of the windows in front.
  for (let i = 0; i < d.n; i++) {
    const x = d.x[i], y = d.y[i];
    const r = Math.min(4, beadRadius(d.vol[i]) * 0.7), len = Math.min(18, 3 + d.vy[i] * 0.02);
    const rad = r + len * 0.35, cy = y - len * 0.35;
    if (coverOf(bl, x, cy, rad, d.z[i]) < 0) continue;
    ctx.save();
    ctx.beginPath();
    ctx.rect(x - rad - 2, cy - rad - 2, 2 * rad + 4, 2 * rad + 4);
    for (const b of bl) {
      if (b.z >= d.z[i] || x + rad <= b.x || x - rad >= b.x + b.w || cy + rad <= b.y || cy - rad >= b.y + b.h) continue;
      roundRectPath(ctx, b.x, b.y, b.w, b.h, b.r);
    }
    ctx.clip('evenodd');
    ctx.beginPath();
    dripPath(ctx, x, y, r, len);
    ctx.fillStyle = DRIP_FILL;
    ctx.fill();
    ctx.restore();
  }
}

function roundRectPath(ctx: Ctx, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr <= 0) { ctx.rect(x, y, w, h); return; }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Height of the taskbar water strip for a (smoothed) column level. */
function stripHeight(level: number): number {
  return level <= 0 ? 0 : Math.min(5, 0.5 + level * 0.55) * smooth01(level / 0.12);
}

/**
 * Taskbar water: a thin strip along the top of the bar with a light top edge. The strip's
 * top is a smooth line through the column centres (levels smoothed over neighbours, no
 * 4 px stair steps). On the Mac Dock it follows the rounded ends down and thins out to
 * nothing on them (the water runs off there, RainSim.stepTaskbarEnds) instead of
 * overhanging the corners in mid-air.
 */
export function drawTaskbar(ctx: Ctx, sim: RainSim): void {
  const t = sim.taskbar;
  if (!t) return;
  const n = t.cols, Lv = t.level, CR = t.cornerR, R = effectiveRadius(t.width, CR), W = t.width;
  const lvl = (c: number) => (Lv[c > 0 ? c - 1 : c] + 2 * Lv[c] + Lv[c < n - 1 ? c + 1 : c]) / 4;
  const xAt = (c: number) => Math.min(W, (c + 0.5) * CELL);
  const endFade = (lx: number) => (R > 0 ? smooth01((Math.min(lx, W - lx) - R * 0.6) / (R * 0.4)) : 1);
  const hAt = (c: number) => stripHeight(lvl(c)) * endFade(xAt(c));
  ctx.beginPath();
  ctx.moveTo(t.left, t.top + dropAt(W, CR, 0));
  for (let c = 0; c < n; c++) { const lx = xAt(c); ctx.lineTo(t.left + lx, t.top + dropAt(W, CR, lx) - hAt(c)); }
  ctx.lineTo(t.left + W, t.top + dropAt(W, CR, W));
  // Back along the bar's own top (only the rounded ends are not flat).
  if (R > 0) {
    for (let c = n - 1; c >= 0; c--) {
      const lx = xAt(c);
      if (lx < R || lx > W - R) ctx.lineTo(t.left + lx, t.top + dropAt(W, CR, lx));
    }
  }
  ctx.closePath();
  ctx.fillStyle = 'rgba(150,178,206,0.30)';
  ctx.fill();
  // Light top edge: a thin band along the strip's top where it is wet enough (one fill).
  ctx.beginPath();
  const yTop = (k: number) => t.top + dropAt(W, CR, xAt(k)) - hAt(k);
  let c = 0;
  while (c < n) {
    if (lvl(c) < 0.3 || hAt(c) < 0.6) { c++; continue; }
    const c0 = c;
    while (c < n && lvl(c) >= 0.3 && hAt(c) >= 0.6) c++;
    const c1 = c - 1, xa = t.left + c0 * CELL, xb = t.left + Math.min(W, (c1 + 1) * CELL);
    ctx.moveTo(xa, yTop(c0) - 0.35);
    for (let k = c0; k <= c1; k++) ctx.lineTo(t.left + xAt(k), yTop(k) - 0.35);
    ctx.lineTo(xb, yTop(c1) - 0.35); ctx.lineTo(xb, yTop(c1) + 0.35);
    for (let k = c1; k >= c0; k--) ctx.lineTo(t.left + xAt(k), yTop(k) + 0.35);
    ctx.lineTo(xa, yTop(c0) + 0.35);
    ctx.closePath();
  }
  ctx.fillStyle = 'rgba(230,240,250,0.45)';
  ctx.fill();
}
