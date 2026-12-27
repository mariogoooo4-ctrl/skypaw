/**
 * Edge geometry for rain on windows, the taskbar and the Mac Dock.
 *
 * Every surface rain meets has a flat top with rounded ends: Windows 11 windows about 8 px,
 * macOS windows about 10 px, maximized windows and the Windows taskbar 0, the Dock
 * min(20, height · 0.2). The corner curve is the one snow rests on (roundedCornerDrop in
 * snow/surface.ts), so rain and snow agree on where a frame really is.
 *
 * Pure functions, CSS px, no allocation on the hot paths.
 */
import { roundedCornerDrop } from '../snow/surface.ts';
import type { VisibleRect } from '../data/occlusion.ts';

export { roundedCornerDrop };

/** A surface's top: [left, left + width] at `top`, with rounded ends of radius `cornerR`. */
export interface TopProfile { left: number; top: number; width: number; cornerR: number }

/** Corner radius a surface can actually have: never more than half its width. */
export function effectiveRadius(width: number, cornerR: number): number {
  return Math.max(0, Math.min(cornerR, width / 2));
}

/** How far the top lies below `top` at local x (0 on the flat part, R at the very ends). */
export function dropAt(width: number, cornerR: number, lx: number): number {
  const r = effectiveRadius(width, cornerR);
  if (r <= 0) return 0;
  return roundedCornerDrop(Math.min(lx, width - lx), r);
}

/** Screen y of the surface top at screen x; Infinity beside the surface. */
export function topAt(p: TopProfile, x: number): number {
  const lx = x - p.left;
  if (lx < 0 || lx > p.width) return Infinity;
  return p.top + dropAt(p.width, p.cornerR, lx);
}

/**
 * Downhill slope of the rounded ends at local x (+ = toward the right end): 0 on the flat
 * part, steepening toward the ends, capped at `cap` so a droplet on the curve runs off.
 */
export function cornerSlope(width: number, cornerR: number, lx: number, cap = 3): number {
  const r = effectiveRadius(width, cornerR);
  if (r <= 0) return 0;
  const left = lx < width / 2;
  const dx = left ? lx : width - lx;
  if (dx >= r) return 0;
  const d = r - Math.max(0, dx);
  const k = Math.min(cap, d / Math.max(1e-3, Math.sqrt(Math.max(0, r * r - d * d))));
  return left ? -k : k;
}

/** Output of cornerPoint: a point on the rounded end and the outward normal there. */
export interface EdgePoint { x: number; y: number; nx: number; ny: number }

/**
 * Point on the rounded end of a surface at angle `theta` (0 = where the arc leaves the flat
 * top, π/2 = the vertical side), left end for side < 0, right end otherwise. Square ends
 * give the corner point itself, with the normal still turning from up to sideways.
 */
export function cornerPoint(p: TopProfile, side: number, theta: number, out: EdgePoint): EdgePoint {
  const r = effectiveRadius(p.width, p.cornerR);
  const s = Math.sin(theta), c = Math.cos(theta);
  const cx = side < 0 ? p.left + r : p.left + p.width - r;
  out.nx = side < 0 ? -s : s;
  out.ny = -c;
  out.x = cx + out.nx * r;
  out.y = p.top + r + out.ny * r;
  return out;
}

/**
 * Exact end of a straight streak that falls onto a surface.
 * The streak runs from its tail (x0, y0) to its head (x1, y1) (y grows downward). Returns
 * the share of its length, from the tail, that lies above `groundAt` (1 = untouched, 0 =
 * entirely below), so the drawn streak ends exactly where it meets the surface. The first
 * crossing is bracketed on four samples (a slanted streak can clip a rounded end and come
 * out beside it) and refined by bisection (8 steps, < 0.2 % of the length).
 */
export function streakVisibleShare(
  x0: number, y0: number, x1: number, y1: number, groundAt: (x: number) => number,
): number {
  if (y0 >= groundAt(x0)) return 0;
  let lo = 0, hi = -1;
  for (let i = 1; i <= 4; i++) {
    const t = i / 4;
    if (y0 + (y1 - y0) * t >= groundAt(x0 + (x1 - x0) * t)) { hi = t; break; }
    lo = t;
  }
  if (hi < 0) return 1;
  for (let k = 0; k < 8; k++) {
    const m = (lo + hi) / 2;
    if (y0 + (y1 - y0) * m < groundAt(x0 + (x1 - x0) * m)) lo = m; else hi = m;
  }
  return (lo + hi) / 2;
}

/** True when (x, y) lies inside the rect with all four corners rounded by r. */
export function inRoundedRect(x: number, y: number, rx: number, ry: number, w: number, h: number, r: number): boolean {
  if (x < rx || x >= rx + w || y < ry || y >= ry + h) return false;
  const rr = Math.min(r, w / 2, h / 2);
  if (rr <= 0) return true;
  const dx = x < rx + rr ? rx + rr - x : x > rx + w - rr ? x - (rx + w - rr) : 0;
  const dy = y < ry + rr ? ry + rr - y : y > ry + h - rr ? y - (ry + h - rr) : 0;
  return dx * dx + dy * dy <= rr * rr;
}

/** A window that can hide what lies behind it (CSS px; z: 0 = frontmost). */
export interface Blocker { x: number; y: number; w: number; h: number; z: number; r: number }

/**
 * How a disc of radius `rad` at (x, y) belonging to depth `z` is covered by windows in
 * front of it: -1 = not covered, -2 = fully hidden, otherwise the index of the one
 * blocker whose edge it straddles (the caller clips the disc to that blocker's outside).
 */
export function coverOf(blockers: readonly Blocker[], x: number, y: number, rad: number, z: number): number {
  let edge = -1;
  for (let i = 0; i < blockers.length; i++) {
    const b = blockers[i];
    if (b.z >= z) continue;
    if (x + rad <= b.x || x - rad >= b.x + b.w || y + rad <= b.y || y - rad >= b.y + b.h) continue;
    const d = roundedRectDistance(x, y, b.x, b.y, b.w, b.h, b.r);
    if (d <= -rad) return -2;                       // the whole disc is behind this window
    if (d < rad && edge < 0) edge = i;              // it straddles this window's edge
  }
  return edge;
}

/** Signed distance from (x, y) to the rect with all corners rounded by r (< 0 inside). */
export function roundedRectDistance(x: number, y: number, rx: number, ry: number, w: number, h: number, r: number): number {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  const qx = Math.abs(x - (rx + w / 2)) - (w / 2 - rr), qy = Math.abs(y - (ry + h / 2)) - (h / 2 - rr);
  const ox = Math.max(qx, 0), oy = Math.max(qy, 0);
  return Math.sqrt(ox * ox + oy * oy) + Math.min(Math.max(qx, qy), 0) - rr;
}

/** True when the band rects leave the whole top line (and its corners) of the window open. */
export function edgeFullyOpen(edge: readonly VisibleRect[]): boolean {
  return edge.length === 1;
}

/** Smoothstep 0 → 1 over [0, 1]. */
export const smooth01 = (u: number): number => {
  const t = u <= 0 ? 0 : u >= 1 ? 1 : u;
  return t * t * (3 - 2 * t);
};
