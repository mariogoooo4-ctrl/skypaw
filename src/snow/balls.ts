import { AIR_DRAG, GRAVITY } from './constants.ts';
import { colAt, surfaceY, type SnowSurface } from './surface.ts';
import type { SurfaceIndex } from './exposure.ts';

export const BALL  = 0;  // thrown / dropped snowball
export const CHUNK = 1;  // fragment of a broken snowball

export const TRAIL_LEN = 7;

export interface Ball {
  kind: number;
  x: number; y: number; vx: number; vy: number;
  r: number;
  /** Snow mass carried (h-units); returned to the heightfield on settling. */
  mass: number;
  angle: number; spin: number;
  trail: Float32Array; trailN: number; trailHead: number;
  alive: boolean;
  bounces: number;
  /** Set when the contact handler changed velocity (backend must re-apply). */
  velChanged: boolean;
  /** Seconds spent nearly at rest (settling). */
  rest: number;
  /** Backend-specific handle. */
  handle: number;
  /** A snowball rolled with the cursor: lands gently and rolls on instead of bursting. */
  roll: boolean;
  /** Currently rolling along a snow surface (simple backend follows the surface). */
  rolling: boolean;
}

export function makeBall(kind: number, x: number, y: number, vx: number, vy: number,
                         r: number, mass: number, spin: number): Ball {
  return {
    kind, x, y, vx, vy, r, mass, angle: 0, spin,
    trail: new Float32Array(TRAIL_LEN * 2), trailN: 0, trailHead: 0,
    alive: true, bounces: 0, velChanged: false, rest: 0, handle: -1, roll: false, rolling: false,
  };
}

export function pushTrail(b: Ball): void {
  b.trail[b.trailHead * 2] = b.x;
  b.trail[b.trailHead * 2 + 1] = b.y;
  b.trailHead = (b.trailHead + 1) % TRAIL_LEN;
  if (b.trailN < TRAIL_LEN) b.trailN++;
}

/** What a physics backend needs from the snow simulation. */
export interface BallHost {
  readonly index: SurfaceIndex;
  readonly viewW: number;
  readonly viewH: number;
  readonly surfaceList: readonly SnowSurface[];
  /** Ball touched a snow surface from above. Handler may kill, bounce or keep the ball. */
  onBallContact(ball: Ball, s: SnowSurface, x: number, y: number, speed: number): void;
  /** Ball left the screen: its mass is accounted as lost. */
  onBallLost(ball: Ball): void;
}

export interface BallPhysics {
  readonly name: string;
  /** Live bodies held by the backend (must return to 0 once everything settled). */
  readonly bodyCount: number;
  add(ball: Ball): void;
  remove(ball: Ball): void;
  step(balls: readonly Ball[], dt: number, host: BallHost): void;
  /** Surface geometry or heights changed significantly. */
  markStaticDirty(): void;
  dispose(): void;
}

/** Surface hit along a vertical sweep of the ball's bottom; null if none. */
export function sweepSurface(index: SurfaceIndex, x: number, prevBottom: number, bottom: number): { s: SnowSurface; c: number; y: number } | null {
  for (const s of index.query(x)) {
    const c = colAt(s, x);
    if (c < 0 || c >= s.cols || !s.vis[c]) continue;
    const sy = surfaceY(s, c);
    if (prevBottom <= sy + 0.5 && bottom >= sy) return { s, c, y: sy };
  }
  return null;
}

/** Rolling friction per 1/60 s on snow. */
export const ROLL_FRICTION = 0.975;

/**
 * Keep a rolling ball on the snow under it: the highest visible surface whose
 * top is within reach of the ball's bottom (it may climb a little onto a
 * drift, and follows the surface down a short step). Returns false when
 * there is no surface under it (it rolled off a ledge and falls).
 */
export function rollOnSurface(b: Ball, index: SurfaceIndex, dt: number): boolean {
  const bottom = b.y + b.r;
  let bestY = Infinity;
  for (const s of index.query(b.x)) {
    const c = colAt(s, b.x);
    if (c < 0 || c >= s.cols || !s.vis[c]) continue;
    const sy = surfaceY(s, c);
    if (sy >= bottom - b.r * 0.6 && sy <= bottom + 4 && sy < bestY) bestY = sy;
  }
  if (bestY === Infinity) return false;
  b.y = bestY - b.r;
  b.vy = 0;
  b.vx *= Math.pow(ROLL_FRICTION, dt * 60);
  return true;
}

/**
 * Deterministic analytic backend (original parabolic snowball model with
 * swept, one-way surface contacts). Always available; used when Rapier is
 * not loaded and by the automated tests.
 */
export class SimplePhysics implements BallPhysics {
  readonly name = 'simple';
  readonly bodyCount = 0;
  add(): void {}
  remove(): void {}
  markStaticDirty(): void {}
  dispose(): void {}

  step(balls: readonly Ball[], dt: number, host: BallHost): void {
    const drag = Math.pow(AIR_DRAG, dt * 60);
    for (const b of balls) {
      if (!b.alive) continue;
      if (b.rolling) {
        b.x += b.vx * dt;
        b.angle += (b.vx / Math.max(1, b.r)) * dt;
        if (rollOnSurface(b, host.index, dt)) {
          if (b.x < -b.r - 60 || b.x > host.viewW + b.r + 60) host.onBallLost(b);
          continue;
        }
        b.rolling = false;                       // off the edge: it falls from here
      }
      const prevBottom = b.y + b.r;
      b.vx *= drag;
      b.vy += GRAVITY * dt;
      b.x += b.vx * dt;
      b.y += b.vy * dt;
      b.angle += b.spin * dt;
      if (b.vy > 0) {
        const hit = sweepSurface(host.index, b.x, prevBottom, b.y + b.r);
        if (hit) {
          b.y = hit.y - b.r;
          host.onBallContact(b, hit.s, b.x, hit.y, Math.hypot(b.vx, b.vy));
          b.velChanged = false;
        }
      }
      if (b.alive && (b.x < -b.r - 60 || b.x > host.viewW + b.r + 60 || b.y > host.viewH + b.r + 40)) {
        host.onBallLost(b);
      }
    }
  }
}
