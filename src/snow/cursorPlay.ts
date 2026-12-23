/**
 * Cursor play in normal (click-through) mode: the cursor sweeps snow aside,
 * and pressing on a drift rolls a snowball. Pure helpers and tuning values;
 * the simulation (simulation.ts) applies them.
 *
 * The overlay never takes a click. Rust reads the primary mouse button in the
 * existing cursor poll and sends it with the cursor position, plus `desk`:
 * whether the window that received the press is the desktop or a taskbar.
 */

import { COLUMN } from './constants.ts';
import { colAt, colX, take, type SnowSurface } from './surface.ts';
import type { VisibleRect } from '../data/occlusion.ts';

/** Sweep: half-width of the cursor's footprint in a drift (CSS px). */
export const SWEEP_RADIUS = 34;
/** The cursor must move at least this fast to move snow (px/s). */
export const SWEEP_MIN_SPEED = 40;
/** Fraction of the snow under the footprint centre moved per step, at and above SWEEP_FULL_SPEED. */
export const SWEEP_MAX_RATE = 0.45;
export const SWEEP_FULL_SPEED = 900;
/** Share of swept snow thrown into the air as grains (the rest is banked beside the path). */
export const SWEEP_AIRBORNE = 0.22;
/** Falling flakes part around a moving cursor within this radius (px). */
export const FLAKE_PUSH_RADIUS = 70;

/** Snowball radius: area grows with mass, r = √(R0² + K·mass). */
export const ROLL_R0 = 3;
export const ROLL_K = 2;
export const ROLL_MAX_R = 28;
/** Snow scooped from the drift at the press (h-units): the ball appears at once. */
export const ROLL_SCOOP = 5;
/** Fraction of the snow under the contact patch picked up per ball diameter rolled. */
export const ROLL_PICKUP = 0.6;
/** Release: cursor velocity → ball velocity, and the fastest a ball may leave the cursor. */
export const ROLL_THROW = 0.7;
export const ROLL_MAX_SPEED = 900;

/** A press counts as "on the pile" within this reach of a column with real snow. */
export const PRESS_REACH_X = 10;
export const PRESS_ABOVE = 14;   // px above the snow surface
export const PRESS_BELOW = 3;    // px below the ledge line (taskbar top strip)
export const PRESS_MIN_H = 1.5;  // h-units: a dusting is not a pile

export function rollRadius(mass: number): number {
  return Math.min(ROLL_MAX_R, Math.sqrt(ROLL_R0 * ROLL_R0 + ROLL_K * Math.max(0, mass)));
}

/** Mass at which a snowball is full size. */
export function rollMaxMass(): number {
  return (ROLL_MAX_R * ROLL_MAX_R - ROLL_R0 * ROLL_R0) / ROLL_K;
}

/** Inputs of the snowball start rule (see mayStartSnowball). */
export interface PressContext {
  /** "Play with snow" setting. */
  cursorPlay: boolean;
  /** Snow Play mode handles its own (captured) clicks. */
  snowPlayMode: boolean;
  /** The primary button went down in this sample (not held from before). */
  pressBegan: boolean;
  /** Rust: the window that received the press is the desktop or a taskbar. */
  desk: boolean;
  /** The press point lies inside a tracked application window rect (incl. ATMOS UI). */
  insideAppWindow: boolean;
  /** The press point is in a large-window suspension region. */
  suspended: boolean;
  /** The press point is on a visible snow pile (see pileAt). */
  onPile: boolean;
}

/**
 * When may a press start a snowball? Only when ALL of these hold:
 *  - the setting is on and Snow Play mode is off (Snow Play has its own input);
 *  - the press BEGAN now: dragging a window, selecting text or holding the
 *    button from anywhere else never turns into a snowball when the cursor
 *    then passes over snow;
 *  - Windows delivered the press to the desktop or a taskbar (Rust `desk`),
 *    and the point is not inside any tracked application window: a click in
 *    an app, its title bar or an ATMOS window never makes a snowball;
 *  - the point is on a visible pile of real snow, not suspended.
 * The click itself is never blocked or changed: the overlay stays click-through.
 */
export function mayStartSnowball(p: PressContext): boolean {
  return p.cursorPlay && !p.snowPlayMode && p.pressBegan && p.desk && !p.insideAppWindow
    && !p.suspended && p.onPile;
}

/** Point inside any of the rects (allocation-free). */
export function insideAny(rects: readonly VisibleRect[], x: number, y: number): boolean {
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    if (x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h) return true;
  }
  return false;
}

/** Is (x, y) on this surface's visible pile? */
export function onPile(s: SnowSurface, x: number, y: number): boolean {
  if (y > s.top + PRESS_BELOW) return false;
  const c0 = Math.max(0, colAt(s, x - PRESS_REACH_X)), c1 = Math.min(s.cols - 1, colAt(s, x + PRESS_REACH_X));
  for (let c = c0; c <= c1; c++) {
    if (!s.vis[c] || s.h[c] < PRESS_MIN_H) continue;
    if (y >= s.top - s.h[c] - PRESS_ABOVE) return true;
  }
  return false;
}

/**
 * Snow a rolling snowball picks up from one surface in one step: a share of
 * the snow under its contact patch, proportional to the distance rolled (none
 * while the ball rests). Lowers the drift; returns the mass taken (≤ room).
 * `bottom` is the ball's lowest point (screen y).
 */
export function rollPickup(s: SnowSurface, x: number, y: number, r: number, rolled: number, room: number): number {
  if (!(rolled > 0) || !(room > 0)) return 0;
  const bottom = y + r;
  if (y - r > s.top + 2) return 0;                 // the ball is below this ledge
  const reach = Math.max(COLUMN, r * 0.85);
  const f = Math.min(1, rolled / (2 * r)) * ROLL_PICKUP;
  const c0 = Math.max(0, colAt(s, x - reach)), c1 = Math.min(s.cols - 1, colAt(s, x + reach));
  let got = 0;
  for (let c = c0; c <= c1 && got < room; c++) {
    if (!s.vis[c] || s.h[c] <= 0.05) continue;
    if (bottom < s.top - s.h[c] - 3) continue;     // the ball is above the snow here
    const d = (colX(s, c) - x) / reach;
    if (d <= -1 || d >= 1) continue;
    got += take(s, c, Math.min(s.h[c] * f * (1 - d * d), room - got));
  }
  return got;
}
