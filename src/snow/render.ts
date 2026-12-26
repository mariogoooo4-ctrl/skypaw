import { COLUMN } from './constants.ts';
import { colX, hasFreeEnds, maxHeight, undersideY, type SnowSurface } from './surface.ts';
import type { FlakePool, LoosePool } from './particles.ts';
import { LOOSE_GRAIN } from './particles.ts';
import { BALL, TRAIL_LEN, type Ball } from './balls.ts';
import type { CarryState } from './simulation.ts';

/**
 * Settled snow palette. Every colour is fully opaque: wallpaper and window
 * content never show through accumulated snow. Shading comes from colour,
 * not from transparency. Neutral whites with only a faint cool tone.
 */
export const SNOW_COLORS = {
  fresh:    '#ffffff',   // newly deposited, uncompacted top layer
  bodyTop:  '#f7f9fc',   // compacted snow just under the surface
  bodyMid:  '#e7edf4',
  bodyBase: '#cfd9e5',   // stable, shaded base of the drift (cool, like snow in shade)
  rim:      '#b7c3d0',   // contact line where snow meets the frame
  grain:    '#f3f6f9',   // airborne fragments of solid snow
  ballLit:  '#ffffff',
  ballMid:  '#eef2f6',
  ballDark: '#d3dbe3',
} as const;

/** Opacity of all settled snow, chunks and snowballs. */
export const SETTLED_ALPHA = 1;

const ICE_RATIO = 0.5, ICE_MIN = 1.5;

/**
 * Drawn top profile: the column heights with a light 5-tap smoothing, so a
 * drift reads as soft rounded snow rather than a saw of single columns. Mass
 * and physics use the raw heights; this only shapes the outline.
 */
function drawH(s: SnowSurface, i: number): number {
  const h = s.h, n = s.cols;
  const a = h[i > 1 ? i - 2 : 0], b = h[i > 0 ? i - 1 : 0];
  const d = h[i < n - 1 ? i + 1 : n - 1], e = h[i < n - 2 ? i + 2 : n - 1];
  const v = (a + 4 * b + 6 * h[i] + 4 * d + e) / 16;
  // Never lift a column above its real height by more than a hair, never sink an end column.
  return Math.min(v, h[i] + 0.5);
}

/**
 * Where the drawn pile sits at column c. Window ledges and the Windows taskbar: on the flat
 * top line, the underside wrapping the frame corners. A free-standing Dock: the snow rests
 * ON the glass, so where the glass rounds off at its ends the whole layer follows it down
 * and the thin tip drapes over the corner instead of hanging in the air beside it.
 */
function topY(s: SnowSurface, c: number): number {
  return hasFreeEnds(s) ? s.top + s.base[c] - drawH(s, c) : s.top - drawH(s, c);
}
function underY(s: SnowSurface, c: number): number {
  return hasFreeEnds(s) ? s.top + s.base[c] : undersideY(s, c);
}

/**
 * Closed outline of a pile: smoothed top profile, then back along the
 * underside, which wraps the rounded frame corners and curls the cornice
 * down beside the frame (corner mounds read as one continuous drift).
 */
function tracePile(ctx: CanvasRenderingContext2D, s: SnowSurface): void {
  const n = s.cols;
  const xs = colX(s, 0) - COLUMN * 0.5, xe = colX(s, n - 1) + COLUMN * 0.5;
  // Outer ends of the cornice are rounded (the edge of the same snow volume,
  // not extra geometry): the bulge is at most half the end thickness.
  const u0 = underY(s, 0) + 0.5, un = underY(s, n - 1) + 0.5;
  const t0 = topY(s, 0), tn = topY(s, n - 1);
  const r0 = Math.min(6, (u0 - t0) * 0.5), rn = Math.min(6, (un - tn) * 0.5);
  ctx.moveTo(xs, u0);
  ctx.bezierCurveTo(xs - r0, u0, xs - r0, t0, xs, t0);
  for (let i = 0; i < n - 1; i++) {
    const x0 = colX(s, i), x1 = colX(s, i + 1);
    const y0 = topY(s, i), y1 = topY(s, i + 1);
    ctx.quadraticCurveTo(x0, y0, (x0 + x1) * 0.5, (y0 + y1) * 0.5);
  }
  ctx.lineTo(xe, tn);
  ctx.bezierCurveTo(xe + rn, tn, xe + rn, un, xe, un);
  for (let c = n - 1; c >= 0; c--) {
    const b = s.base[c];
    if (c === 0 || c === n - 1 || b !== 0 || s.base[c - 1] !== 0) ctx.lineTo(colX(s, c), underY(s, c) + 0.5);
  }
  ctx.closePath();
}

/** Fresh layer: band between the surface and `fresh` below it. */
function traceFresh(ctx: CanvasRenderingContext2D, s: SnowSurface): void {
  const n = s.cols, f = s.fresh;
  ctx.moveTo(colX(s, 0), topY(s, 0));
  for (let i = 1; i < n; i++) ctx.lineTo(colX(s, i), topY(s, i));
  for (let i = n - 1; i >= 0; i--) ctx.lineTo(colX(s, i), topY(s, i) + Math.min(f[i], drawH(s, i)));
  ctx.closePath();
}

/** Contact line along the underside where the snow rests on the frame. */
function traceBase(ctx: CanvasRenderingContext2D, s: SnowSurface): void {
  const n = s.cols, h = s.h;
  let pen = false;
  for (let c = 0; c < n; c++) {
    if (h[c] < 0.3) { pen = false; continue; }
    const x = colX(s, c), y = underY(s, c) + 0.5;
    if (!pen) { ctx.moveTo(x, y); pen = true; } else ctx.lineTo(x, y);
  }
}

/**
 * Draw one surface's accumulated snow, fully opaque, clipped to its exact
 * visible region (windows in front are never painted over).
 */
export function drawSurface(
  ctx: CanvasRenderingContext2D, s: SnowSurface, iceDensity: number,
): void {
  if (s.clip.length === 0) return;
  const mh = maxHeight(s);
  if (mh < 0.4) return;
  ctx.save();
  ctx.beginPath();
  for (const r of s.clip) ctx.rect(r.x, r.y, r.w, r.h);
  ctx.clip();
  ctx.globalAlpha = SETTLED_ALPHA;

  let maxBase = 0;
  for (let c = 0; c < s.cols; c++) if (s.base[c] > maxBase) maxBase = s.base[c];
  const g = ctx.createLinearGradient(0, s.top - mh, 0, s.top + Math.max(2, maxBase));
  g.addColorStop(0,    SNOW_COLORS.bodyTop);
  g.addColorStop(0.55, SNOW_COLORS.bodyMid);
  g.addColorStop(1,    SNOW_COLORS.bodyBase);
  ctx.beginPath(); tracePile(ctx, s);
  ctx.fillStyle = g; ctx.fill();

  ctx.beginPath(); traceFresh(ctx, s);
  ctx.fillStyle = SNOW_COLORS.fresh; ctx.fill();

  ctx.beginPath(); traceBase(ctx, s);
  ctx.strokeStyle = SNOW_COLORS.rim; ctx.lineWidth = 1; ctx.stroke();

  if (iceDensity > 0 && s.kind === 'window') drawIcicles(ctx, s, iceDensity);
  ctx.restore();
}

/** Icicles are ice, not settled snow: they keep their translucent look. */
function drawIcicles(ctx: CanvasRenderingContext2D, s: SnowSurface, density: number): void {
  for (let i = 0; i < s.inner; i++) {
    const c = i + s.ov;
    if (s.h[c] < ICE_MIN || !s.vis[c]) continue;
    const hash = Math.abs(Math.sin(i * 127.1 + 311.7) * 43758.5453) % 1;
    if (hash > density) continue;
    const x = colX(s, c);
    const y0 = undersideY(s, c);
    const len = s.h[c] * ICE_RATIO * (0.5 + hash);
    if (len < 1) continue;
    const a0 = 0.28 + hash * 0.32;
    const ig = ctx.createLinearGradient(0, y0, 0, y0 + len);
    ig.addColorStop(0,   `rgba(210,238,255,${a0.toFixed(2)})`);
    ig.addColorStop(0.5, `rgba(225,245,255,${(a0 * 0.55).toFixed(2)})`);
    ig.addColorStop(1,   'rgba(240,252,255,0)');
    ctx.beginPath();
    ctx.moveTo(x - 1 - hash * 1.5, y0);
    ctx.lineTo(x + 1 + hash * 1.5, y0);
    ctx.lineTo(x, y0 + len);
    ctx.closePath(); ctx.fillStyle = ig; ctx.fill();
  }
  ctx.globalAlpha = SETTLED_ALPHA;
}

/** Diagnostics: per-column exposure (green = open sky, red = sheltered). */
export function drawExposure(ctx: CanvasRenderingContext2D, s: SnowSurface): void {
  for (const pass of [0, 1]) {
    ctx.beginPath();
    for (let c = 0; c < s.cols; c++) {
      if (!s.vis[c]) continue;
      const open = s.exposure[c] >= 0.5;
      if ((pass === 0) !== open) continue;
      ctx.rect(colX(s, c) - COLUMN * 0.5, s.top - 3, COLUMN, 2);
    }
    ctx.fillStyle = pass === 0 ? 'rgba(60,220,110,0.9)' : 'rgba(240,70,70,0.9)';
    ctx.fill();
  }
}

// ── Falling flakes ─────────────────────────────────────────────────────────
// Falling snow, as it reads on a real desktop at a glance: soft round dots.
// Far flakes are tiny crisp points, flakes at mid distance are soft dots with
// a bright core and a gentle glow, and the nearest few are out of focus: large,
// faint, almost uniform discs. Every sprite is round, so a flake is one
// drawImage at its position: no rotation, no per-flake transform, no gradient
// or path per frame. A very faint cool rim keeps mid flakes readable over white
// windows and bright skies; on a dark sky it is invisible.

const SPRITE = 64;                 // sprite cell, device px
const S_POINT = 0, S_SOFT = 1, S_BOKEH = 2;
const CELLS = 3;

let flakeAtlas: HTMLCanvasElement | OffscreenCanvas | null = null;
let atlasFailed = false;

type G2D = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

function softDisc(g: G2D, x: number, y: number, r: number, stops: [number, string][]): void {
  const gr = g.createRadialGradient(x, y, 0, x, y, r);
  for (const [o, c] of stops) gr.addColorStop(o, c);
  g.fillStyle = gr;
  g.beginPath();
  g.arc(x, y, r, 0, Math.PI * 2);
  g.fill();
}

function buildFlakeAtlas(): HTMLCanvasElement | OffscreenCanvas | null {
  let cv: HTMLCanvasElement | OffscreenCanvas;
  if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(SPRITE * CELLS, SPRITE);
  else if (typeof document !== 'undefined') {
    cv = document.createElement('canvas');
    cv.width = SPRITE * CELLS; cv.height = SPRITE;
  } else return null;
  const g = cv.getContext('2d') as G2D | null;
  if (!g) return null;
  const R = SPRITE / 2;
  // Far: a crisp bright point with a short falloff.
  softDisc(g, R, R, R, [[0, 'rgba(255,255,255,1)'], [0.42, 'rgba(252,253,255,0.96)'], [0.7, 'rgba(240,246,255,0.30)'], [1, 'rgba(232,242,255,0)']]);
  // Mid: faint cool rim (reads on white), then a soft glow around a bright core.
  const mx = SPRITE + R;
  softDisc(g, mx, R, R, [[0, 'rgba(36,52,74,0)'], [0.55, 'rgba(36,52,74,0.10)'], [0.8, 'rgba(36,52,74,0.06)'], [1, 'rgba(36,52,74,0)']]);
  softDisc(g, mx, R, R * 0.92, [[0, 'rgba(255,255,255,1)'], [0.3, 'rgba(255,255,255,0.96)'], [0.5, 'rgba(246,250,255,0.5)'], [0.72, 'rgba(236,244,255,0.12)'], [1, 'rgba(232,242,255,0)']]);
  // Near: out of focus, a faint even disc with a soft edge.
  softDisc(g, 2 * SPRITE + R, R, R, [[0, 'rgba(255,255,255,0.86)'], [0.5, 'rgba(250,252,255,0.74)'], [0.78, 'rgba(242,248,255,0.36)'], [1, 'rgba(236,244,255,0)']]);
  return cv;
}

function getFlakeAtlas(): HTMLCanvasElement | OffscreenCanvas | null {
  if (!flakeAtlas && !atlasFailed) {
    try { flakeAtlas = buildFlakeAtlas(); } catch { flakeAtlas = null; }
    if (!flakeAtlas) atlasFailed = true;
  }
  return flakeAtlas;
}

/**
 * Flakes, back to front (slots are kept depth-sorted, so no per-frame sort).
 * The context keeps its DPR transform; `dpr` is accepted for API stability.
 */
export function drawFlakes(ctx: CanvasRenderingContext2D, f: FlakePool, _dpr = 1): void {
  const atlas = getFlakeAtlas();
  if (!atlas) { drawFlakeCircles(ctx, f); return; }
  const n = f.n;
  let lastAlpha = -1;
  for (let i = 0; i < n; i++) {
    const d = f.depth[i];
    const size = f.size[i];
    let cell: number, diam: number, alpha: number;
    if (d < 0.32) {
      cell = S_POINT;
      diam = Math.max(1.5, size * 1.7);
      alpha = 0.34 + 0.8 * d;
    } else if (d < 0.93) {
      cell = S_SOFT;
      diam = size * 1.95;
      // A slow shimmer as the flake turns and catches the light.
      alpha = (0.55 + 0.45 * d) * (0.9 + 0.1 * Math.sin(f.rot[i] * 2.7));
    } else {
      cell = S_BOKEH;
      const k = (d - 0.93) / 0.07;
      diam = size * (2.2 + 1.8 * k);
      alpha = 0.22 - 0.1 * k;
    }
    // Quantise alpha so runs of similar flakes skip the state change.
    const qa = Math.round((alpha > 1 ? 1 : alpha) * 32) / 32;
    if (qa !== lastAlpha) { ctx.globalAlpha = qa; lastAlpha = qa; }
    const h = diam * 0.5;
    ctx.drawImage(atlas, cell * SPRITE, 0, SPRITE, SPRITE, f.x[i] - h, f.y[i] - h, diam, diam);
  }
  ctx.globalAlpha = 1;
}

/** Fallback when no sprite canvas can be made: one circle fill per flake (GPU fast path). */
function drawFlakeCircles(ctx: CanvasRenderingContext2D, f: FlakePool): void {
  const n = f.n;
  let bucket = -1;
  for (let i = 0; i < n; i++) {
    const b = Math.min(7, Math.floor(f.depth[i] * 8));
    if (b !== bucket) {
      bucket = b;
      const bd = (b + 0.5) / 8;
      ctx.globalAlpha = 0.30 + 0.60 * bd;
      ctx.fillStyle = bd > 0.5 ? '#f0f8ff' : '#dcecfc';
    }
    ctx.beginPath();
    ctx.arc(f.x[i], f.y[i], f.size[i] * 0.5, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

/** Grains: opaque solid fragments. Powder: translucent puffs. One circle per fill (GPU fast path). */
export function drawLoose(ctx: CanvasRenderingContext2D, L: LoosePool): void {
  ctx.globalAlpha = SETTLED_ALPHA;
  ctx.fillStyle = SNOW_COLORS.grain;
  for (let i = 0; i < L.n; i++) {
    if (L.kind[i] !== LOOSE_GRAIN) continue;
    ctx.beginPath();
    ctx.arc(L.x[i], L.y[i], L.size[i], 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#eef6ff';
  for (let i = 0; i < L.n; i++) {
    if (L.kind[i] === LOOSE_GRAIN) continue;
    ctx.globalAlpha = L.alpha[i] * L.life[i] * 0.75;
    ctx.beginPath();
    ctx.arc(L.x[i], L.y[i], L.size[i], 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

// ── Snowballs ───────────────────────────────────────────────────────────────
// One pre-rendered sprite (soft contact shadow + lit, shaded sphere), drawn
// scaled; only the packed-snow speckles rotate with the ball. No gradient,
// shadow blur or object per frame.

const BALL_CELL = 160, BALL_CX = 80, BALL_CY = 74, BALL_R = 56;
let ballSprite: HTMLCanvasElement | OffscreenCanvas | null = null;
let ballSpriteFailed = false;

function buildBallSprite(): HTMLCanvasElement | OffscreenCanvas | null {
  let cv: HTMLCanvasElement | OffscreenCanvas;
  if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(BALL_CELL, BALL_CELL);
  else if (typeof document !== 'undefined') {
    cv = document.createElement('canvas');
    cv.width = BALL_CELL; cv.height = BALL_CELL;
  } else return null;
  const g = cv.getContext('2d') as G2D | null;
  if (!g) return null;
  const R = BALL_R, x = BALL_CX, y = BALL_CY;
  // Contact shadow on the snow just under the ball.
  g.save();
  g.translate(x, y + R * 0.9);
  g.scale(1, 0.26);
  const sh = g.createRadialGradient(0, 0, 0, 0, 0, R * 1.05);
  sh.addColorStop(0, 'rgba(46,66,92,0.30)');
  sh.addColorStop(0.6, 'rgba(46,66,92,0.12)');
  sh.addColorStop(1, 'rgba(46,66,92,0)');
  g.fillStyle = sh;
  g.beginPath(); g.arc(0, 0, R * 1.05, 0, Math.PI * 2); g.fill();
  g.restore();
  // Body: key light from the top-left, cool shade on the far side.
  const body = g.createRadialGradient(x - R * 0.38, y - R * 0.42, R * 0.05, x, y, R);
  body.addColorStop(0,    SNOW_COLORS.ballLit);
  body.addColorStop(0.45, SNOW_COLORS.ballMid);
  body.addColorStop(0.82, SNOW_COLORS.ballDark);
  body.addColorStop(1,    '#bfcbd8');
  g.fillStyle = body;
  g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.fill();
  // Bounce light from the snow below along the lower rim.
  g.save();
  g.beginPath(); g.arc(x, y, R, 0, Math.PI * 2); g.clip();
  const bounce = g.createRadialGradient(x + R * 0.15, y + R * 1.25, R * 0.3, x, y + R * 0.9, R * 1.1);
  bounce.addColorStop(0, 'rgba(246,250,255,0.55)');
  bounce.addColorStop(1, 'rgba(246,250,255,0)');
  g.fillStyle = bounce;
  g.fillRect(x - R, y, R * 2, R);
  g.restore();
  // Soft sheen.
  const sheen = g.createRadialGradient(x - R * 0.42, y - R * 0.46, 0, x - R * 0.42, y - R * 0.46, R * 0.36);
  sheen.addColorStop(0, 'rgba(255,255,255,0.9)');
  sheen.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = sheen;
  g.beginPath(); g.arc(x - R * 0.42, y - R * 0.46, R * 0.36, 0, Math.PI * 2); g.fill();
  // Fine contour so the ball reads on a white window.
  g.strokeStyle = 'rgba(120,140,160,0.35)';
  g.lineWidth = 1.5;
  g.beginPath(); g.arc(x, y, R - 0.75, 0, Math.PI * 2); g.stroke();
  return cv;
}

function getBallSprite(): HTMLCanvasElement | OffscreenCanvas | null {
  if (!ballSprite && !ballSpriteFailed) {
    try { ballSprite = buildBallSprite(); } catch { ballSprite = null; }
    if (!ballSprite) ballSpriteFailed = true;
  }
  return ballSprite;
}

/** Packed-snow clumps in the ball's own frame (angle, distance / r, size / r). */
const SPECKS = [0.4, 0.55, 0.11, 1.9, 0.35, 0.08, 3.1, 0.62, 0.1, 4.3, 0.5, 0.07, 5.4, 0.2, 0.09] as const;

/** Opaque snowball, lit from the top-left; its texture turns with `angle` (rolling). */
export function drawSnowball(ctx: CanvasRenderingContext2D, x: number, y: number, r: number, angle: number): void {
  const sprite = getBallSprite();
  ctx.globalAlpha = SETTLED_ALPHA;
  if (sprite) {
    const k = r / BALL_R;
    ctx.drawImage(sprite, x - BALL_CX * k, y - BALL_CY * k, BALL_CELL * k, BALL_CELL * k);
  } else {
    ctx.fillStyle = SNOW_COLORS.ballMid;
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
  }
  if (r < 5) return;
  // Clumps on the visible face; they fade towards the rim as they roll round.
  ctx.fillStyle = '#c6d2de';
  for (let i = 0; i < SPECKS.length; i += 3) {
    const a = angle + SPECKS[i];
    const px = Math.cos(a) * SPECKS[i + 1], py = Math.sin(a) * SPECKS[i + 1];
    ctx.globalAlpha = 0.45 * (1 - (px * px + py * py));
    ctx.beginPath();
    ctx.arc(x + px * r, y + py * r, Math.max(0.8, SPECKS[i + 2] * r), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
}

export function drawBalls(ctx: CanvasRenderingContext2D, balls: readonly Ball[], trails: boolean): void {
  if (trails) {
    ctx.fillStyle = '#e4eef7';
    for (const b of balls) {
      if (!b.alive || b.kind !== BALL) continue;
      for (let k = 0; k < b.trailN; k++) {
        const idx = (b.trailHead - b.trailN + k + TRAIL_LEN) % TRAIL_LEN;
        ctx.globalAlpha = ((k + 1) / b.trailN) * 0.28;
        ctx.beginPath();
        ctx.arc(b.trail[idx * 2], b.trail[idx * 2 + 1], b.r * (0.4 + (k / b.trailN) * 0.5), 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1;
  }
  for (const b of balls) if (b.alive) drawSnowball(ctx, b.x, b.y, b.r, b.angle);
}

export function drawCarry(ctx: CanvasRenderingContext2D, c: CarryState): void {
  if (!c.active) return;
  // Cursor play: the ball rolls under the cursor (no Snow Play "gathering" ring).
  if (c.rolling) { drawSnowball(ctx, c.x, c.y, Math.max(3, c.r), c.angle); return; }
  ctx.save();
  ctx.fillStyle = SNOW_COLORS.grain;
  for (let k = 0; k < 5; k++) {
    const a = c.orbit + (k / 5) * Math.PI * 2;
    const orR = c.r * 1.6 + 4;
    ctx.beginPath();
    ctx.arc(c.x + Math.cos(a) * orR, c.y + Math.sin(a) * orR * 0.5, 1.6, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
  drawSnowball(ctx, c.x, c.y, Math.max(3, c.r), c.orbit * 0.3);
}

/**
 * Snow Play tool cursor: a brush ring for Clear Snow (solid while shovelling),
 * a small snowball reticle for Snowball mode. Makes the active tool obvious.
 */
export function drawToolCursor(
  ctx: CanvasRenderingContext2D, x: number, y: number, tool: 'snowball' | 'shovel', radius: number, active: boolean,
): void {
  if (x < -50 || y < -50) return;
  ctx.save();
  if (tool === 'shovel') {
    ctx.beginPath();
    ctx.arc(x, y, radius, 0, Math.PI * 2);
    ctx.fillStyle = active ? 'rgba(200,230,255,0.10)' : 'rgba(200,230,255,0.05)';
    ctx.fill();
    ctx.lineWidth = active ? 2 : 1.25;
    ctx.setLineDash(active ? [] : [6, 5]);
    ctx.strokeStyle = active ? 'rgba(235,246,255,0.85)' : 'rgba(235,246,255,0.55)';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(x - 5, y); ctx.lineTo(x + 5, y); ctx.moveTo(x, y - 5); ctx.lineTo(x, y + 5);
    ctx.stroke();
  } else {
    ctx.beginPath();
    ctx.arc(x, y, 11, 0, Math.PI * 2);
    ctx.lineWidth = 1.25;
    ctx.strokeStyle = 'rgba(235,246,255,0.6)';
    ctx.stroke();
    ctx.beginPath(); ctx.arc(x, y, 2.2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(245,250,255,0.9)'; ctx.fill();
  }
  ctx.restore();
}
