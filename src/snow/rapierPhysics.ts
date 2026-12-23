import RAPIER from '@dimforge/rapier2d-compat';
import type { Collider, PhysicsHooks, RigidBody } from '@dimforge/rapier2d-compat';
import { BALL, type Ball, type BallHost, type BallPhysics } from './balls.ts';
import { colAt, colX, surfaceY, type SnowSurface } from './surface.ts';
import { GRAVITY } from './constants.ts';

/** Pixels per physics unit (keeps Rapier in its well-conditioned range). */
const S = 50;
/** Snow-profile vertex spacing for ledge colliders, in columns. */
const VERTEX_STRIDE = 3;
/** Rebuild ledge colliders this often (steps) while bodies are in flight. */
const STATIC_REFRESH = 12;

let initPromise: Promise<void> | null = null;

/** Loads the Rapier WASM module once (base64-embedded compat build). */
export async function createRapierPhysics(): Promise<BallPhysics> {
  if (!initPromise) initPromise = RAPIER.init();
  await initPromise;
  return new RapierPhysics();
}

/**
 * Rapier2D backend for snowballs and snow chunks only.
 * - Dynamic bodies: balls with CCD; ball-ball / ball-chunk collisions are
 *   resolved by Rapier.
 * - Static bodies: one-way polyline "ledges" following the current snow
 *   surface of every visible surface, rebuilt periodically while bodies fly.
 *   A contact-filter hook only lets bodies land from above, so a snowball
 *   flying in front of a window face is never caught by its top edge.
 * - Contact events are forwarded to the snow simulation, which decides
 *   whether the body settles, bounces or fragments (mass preserving).
 */
class RapierPhysics implements BallPhysics {
  readonly name: string;
  private readonly world: RAPIER.World;
  private readonly events: RAPIER.EventQueue;
  private readonly ballByCollider = new Map<number, Ball>();
  private readonly bodyByBall = new Map<Ball, RigidBody>();
  private readonly ledgeSurface = new Map<number, SnowSurface>();
  private ledges: Collider[] = [];
  private staticDirty = true;
  private sinceRefresh = 0;
  private draining = false;
  private readonly pendingAdd: Ball[] = [];
  private readonly pendingRemove: Ball[] = [];
  private readonly preSpeed = new Map<Ball, number>();
  private readonly hooks: PhysicsHooks;

  constructor() {
    const v = (RAPIER as unknown as { version?: () => string }).version;
    this.name = `rapier2d ${typeof v === 'function' ? v() : ''}`.trim();
    this.world = new RAPIER.World({ x: 0, y: -GRAVITY / S });
    this.events = new RAPIER.EventQueue(true);
    this.hooks = {
      filterContactPair: (c1, c2) => this.filter(c1, c2),
      filterIntersectionPair: () => true,
    };
  }

  private filter(c1: number, c2: number): RAPIER.SolverFlags | null {
    const s = this.ledgeSurface.get(c1) ?? this.ledgeSurface.get(c2);
    const b = this.ballByCollider.get(c1) ?? this.ballByCollider.get(c2);
    if (!s) return RAPIER.SolverFlags.COMPUTE_IMPULSE;  // body vs body
    if (!b) return null;
    return this.landsFromAbove(b, s) ? RAPIER.SolverFlags.COMPUTE_IMPULSE : null;
  }

  private landsFromAbove(b: Ball, s: SnowSurface): boolean {
    const c = colAt(s, b.x);
    if (c < 0 || c >= s.cols || !s.vis[c]) return false;
    return b.y <= surfaceY(s, c) - b.r * 0.4 + 2 && b.vy > -40;
  }

  add(ball: Ball): void {
    if (this.draining) { this.pendingAdd.push(ball); return; }
    const body = this.world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(ball.x / S, -ball.y / S)
        .setLinvel(ball.vx / S, -ball.vy / S)
        .setAngvel(-ball.spin)
        .setLinearDamping(0.12)
        .setCcdEnabled(true),
    );
    const col = this.world.createCollider(
      RAPIER.ColliderDesc.ball(Math.max(0.5, ball.r) / S)
        .setRestitution(ball.kind === BALL ? 0.1 : 0.3)
        .setFriction(0.8)
        .setDensity(1)
        .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
        .setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS),
      body,
    );
    ball.handle = body.handle;
    this.bodyByBall.set(ball, body);
    this.ballByCollider.set(col.handle, ball);
  }

  remove(ball: Ball): void {
    if (this.draining) { this.pendingRemove.push(ball); return; }
    const body = this.bodyByBall.get(ball);
    if (!body) return;
    for (let i = 0; i < body.numColliders(); i++) this.ballByCollider.delete(body.collider(i).handle);
    this.world.removeRigidBody(body);
    this.bodyByBall.delete(ball);
    this.preSpeed.delete(ball);
  }

  get bodyCount(): number { return this.world.bodies.len(); }

  markStaticDirty(): void { this.staticDirty = true; }

  private rebuildLedges(host: BallHost): void {
    for (const c of this.ledges) this.world.removeCollider(c, false);
    this.ledges = [];
    this.ledgeSurface.clear();
    for (const s of host.surfaceList) {
      if (!s.anyVisible) continue;
      let c = 0;
      while (c < s.cols) {
        while (c < s.cols && !s.vis[c]) c++;
        const start = c;
        while (c < s.cols && s.vis[c]) c++;
        const end = c - 1;
        if (end - start < 1) continue;
        const pts: number[] = [];
        for (let k = start; k <= end; k += VERTEX_STRIDE) pts.push(colX(s, k) / S, -surfaceY(s, k) / S);
        if ((end - start) % VERTEX_STRIDE !== 0) pts.push(colX(s, end) / S, -surfaceY(s, end) / S);
        if (pts.length < 4) continue;
        const col = this.world.createCollider(
          RAPIER.ColliderDesc.polyline(new Float32Array(pts))
            .setFriction(0.9)
            .setRestitution(0.1)
            .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
            .setActiveHooks(RAPIER.ActiveHooks.FILTER_CONTACT_PAIRS),
        );
        this.ledges.push(col);
        this.ledgeSurface.set(col.handle, s);
      }
    }
  }

  step(balls: readonly Ball[], dt: number, host: BallHost): void {
    if (this.bodyByBall.size === 0) { this.sinceRefresh = STATIC_REFRESH; return; }  // idle: no work
    if (this.staticDirty || ++this.sinceRefresh >= STATIC_REFRESH) {
      this.rebuildLedges(host);
      this.staticDirty = false;
      this.sinceRefresh = 0;
    }
    for (const b of balls) {
      const body = this.bodyByBall.get(b);
      if (!body || !b.alive) continue;
      if (b.velChanged) { body.setLinvel({ x: b.vx / S, y: -b.vy / S }, true); b.velChanged = false; }
      this.preSpeed.set(b, Math.hypot(b.vx, b.vy));
    }

    this.world.timestep = dt;
    this.world.step(this.events, this.hooks);

    for (const [b, body] of this.bodyByBall) {
      const t = body.translation(), v = body.linvel();
      b.x = t.x * S; b.y = -t.y * S;
      b.vx = v.x * S; b.vy = -v.y * S;
      b.angle = -body.rotation();
    }

    this.draining = true;
    this.events.drainCollisionEvents((h1, h2, started) => {
      if (!started) return;
      const s = this.ledgeSurface.get(h1) ?? this.ledgeSurface.get(h2);
      const b = this.ballByCollider.get(h1) ?? this.ballByCollider.get(h2);
      if (!s || !b || !b.alive) return;
      const c = colAt(s, b.x);
      if (c < 0 || c >= s.cols || !s.vis[c]) return;
      host.onBallContact(b, s, b.x, surfaceY(s, c), this.preSpeed.get(b) ?? Math.hypot(b.vx, b.vy));
    });
    this.draining = false;
    for (const b of this.pendingRemove.splice(0)) this.remove(b);
    for (const b of this.pendingAdd.splice(0)) if (b.alive) this.add(b);
    for (const [b, body] of this.bodyByBall) {
      if (b.velChanged) { body.setLinvel({ x: b.vx / S, y: -b.vy / S }, true); b.velChanged = false; }
    }

    for (const b of balls) {
      if (b.alive && (b.x < -b.r - 60 || b.x > host.viewW + b.r + 60 || b.y > host.viewH + b.r + 40)) {
        host.onBallLost(b);
      }
    }
  }

  dispose(): void {
    this.events.free();
    this.world.free();
    this.bodyByBall.clear();
    this.ballByCollider.clear();
  }
}
