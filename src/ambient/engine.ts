/**
 * AmbientEngine — hosts the ambient systems of one rendering surface.
 *
 *   • creates a system only when its effect is enabled and drops it (and its
 *     pool) when disabled — disabled effects cost nothing;
 *   • one FixedStepper (60 Hz simulation, frame-rate independent);
 *   • one shared SpriteAtlas, rebuilt only when the set of sprites, the device
 *     pixel ratio or the texture quality changes;
 *   • per-effect suspension regions (large-window pause);
 *   • reports idle when every system is idle so the scheduler can slow down.
 * Pure TypeScript apart from the atlas canvas; drawing uses one 2D context.
 */
import { SpriteAtlas } from '../engine/atlas.ts';
import { FixedStepper, type Rng } from '../snow/timestep.ts';
import { windAt } from '../rain/atmosphere.ts';
import type { AmbientParams, AmbientSystem, Region } from './common.ts';
import { PetalSystem } from './petals.ts';
import { PollenSystem } from './pollen.ts';
import { FireflySystem } from './fireflies.ts';
import { StarfallSystem } from './starfall.ts';

export const AMBIENT_KEYS = ['sakura', 'pollen', 'fireflies', 'starfall'] as const;
export type AmbientKey = typeof AMBIENT_KEYS[number];

const FACTORY: Record<AmbientKey, (rng: Rng, scale: number) => AmbientSystem> = {
  sakura: (r, s) => new PetalSystem(r, s),
  pollen: (r, s) => new PollenSystem(r, s),
  fireflies: (r, s) => new FireflySystem(r, s),
  starfall: (r, s) => new StarfallSystem(r, s),
};
/** Draw order: far/background first. */
const ORDER: readonly AmbientKey[] = ['starfall', 'pollen', 'fireflies', 'sakura'];

export interface AmbientStats { systems: number; particles: number; capacity: number; poolBytes: number; atlasBytes: number; steps: number }

export class AmbientEngine {
  private readonly rng: Rng;
  private readonly systems = new Map<AmbientKey, AmbientSystem>();
  private readonly params = new Map<AmbientKey, AmbientParams>();
  private readonly regions = new Map<AmbientKey, readonly Region[]>();
  private particleScale = 1;
  private texturePx = 0;
  readonly atlas = new SpriteAtlas(1024);
  private readonly stepper = new FixedStepper();
  private vw = 0; private vh = 0;
  time: number;
  steps = 0;
  /** True when something visible may have changed since the last draw. */
  dirty = true;
  private readonly stepFn = (dt: number) => this.stepOnce(dt);

  constructor(rng: Rng, startTime = 0) { this.rng = rng; this.time = startTime; }

  /** Performance mode: capacity scale (systems are rebuilt) and sprite resolution (device px per CSS px). */
  setQuality(particleScale: number, texturePx: number): void {
    if (particleScale !== this.particleScale) {
      this.particleScale = particleScale;
      for (const k of [...this.systems.keys()]) { this.systems.delete(k); this.ensure(k); }
      this.relist();
    }
    if (Math.abs(texturePx - this.texturePx) > 1e-3) {
      this.texturePx = texturePx;
      this.atlas.reset();
      for (const s of this.systems.values()) { s.defineSprites(this.atlas, texturePx); s.invalidateFrames(); }
    }
    this.dirty = true;
  }

  /** Enable/disable + settings for one effect. */
  setEffect(key: AmbientKey, p: AmbientParams): void {
    this.params.set(key, p);
    if (p.enabled) this.ensure(key);
    const s = this.systems.get(key);
    if (s) s.setParams(p);
    this.dirty = true;
  }

  setSuspended(key: AmbientKey, regions: readonly Region[]): void {
    this.regions.set(key, regions);
    this.systems.get(key)?.setSuspended(regions);
    this.dirty = true;
  }

  setViewport(w: number, h: number): void {
    if (w === this.vw && h === this.vh) return;
    this.vw = w; this.vh = h;
    for (const s of this.systems.values()) s.setViewport(w, h);
    this.dirty = true;
  }

  private ensure(key: AmbientKey): AmbientSystem {
    let s = this.systems.get(key);
    if (s) return s;
    s = FACTORY[key](this.rng, this.particleScale);
    s.setViewport(this.vw, this.vh);
    const p = this.params.get(key);
    if (p) s.setParams(p);
    s.setSuspended(this.regions.get(key) ?? []);
    if (this.texturePx > 0) { s.defineSprites(this.atlas, this.texturePx); s.invalidateFrames(); }
    this.systems.set(key, s);
    this.relist();
    return s;
  }

  // Plain arrays for the per-step loop (no Map iterator/entry allocation per frame).
  private live: AmbientSystem[] = [];
  private liveKeys: AmbientKey[] = [];
  private drawList: AmbientSystem[] = [];
  private relist(): void {
    this.liveKeys = [...this.systems.keys()];
    this.live = this.liveKeys.map(k => this.systems.get(k)!);
    this.drawList = ORDER.filter(k => this.systems.has(k)).map(k => this.systems.get(k)!);
  }

  /** Advance by a frame's elapsed time (fixed 60 Hz substeps). */
  advance(frameDt: number): void { this.stepper.advance(frameDt, this.stepFn); }

  private stepOnce(dt: number): void {
    this.time += dt;
    this.steps++;
    let dropped = false;
    for (let i = 0; i < this.live.length; i++) {
      const k = this.liveKeys[i], s = this.live[i];
      const p = this.params.get(k);
      s.step(dt, this.time, p ? windAt(this.time, p) : 0);
      // A disabled system is dropped once its last particle is gone.
      if (!p?.enabled && s.isIdle()) { this.systems.delete(k); dropped = true; }
    }
    if (dropped) this.relist();
    this.dirty = true;
  }

  /** Draw every live system (caller cleared the canvas). `scale` = canvas px per CSS px. */
  draw(ctx: CanvasRenderingContext2D, scale: number): void {
    if (this.systems.size === 0) return;
    const before = this.atlas.canvas;
    this.atlas.build();
    if (this.atlas.canvas !== before) for (const s of this.systems.values()) s.invalidateFrames();
    for (let i = 0; i < this.drawList.length; i++) this.drawList[i].draw(ctx, this.atlas, scale);
    ctx.globalAlpha = 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.dirty = false;
  }

  /**
   * Every live system moves slowly right now (Fireflies, Pollen, Starfall
   * without a meteor): the surface can be drawn at the scheduler's slow rate.
   * Blossom Petals (and any system without slowMotion) keep the full rate.
   */
  isSlowMotion(): boolean {
    if (this.live.length === 0) return false;
    for (let i = 0; i < this.live.length; i++) {
      const s = this.live[i];
      if (!s.slowMotion || !s.slowMotion()) return false;
    }
    return true;
  }

  /** Nothing alive and nothing will appear: no stepping or drawing needed. */
  isIdle(): boolean {
    for (let i = 0; i < this.live.length; i++) if (!this.live[i].isIdle()) return false;
    return true;
  }

  activeKeys(): AmbientKey[] { return [...this.systems.keys()]; }

  stats(): AmbientStats {
    let particles = 0, capacity = 0, poolBytes = 0;
    for (const s of this.systems.values()) {
      particles += s.pool.n; capacity += s.pool.capacity; poolBytes += s.pool.bytes;
      const extra = (s as unknown as { meteors?: { n: number; capacity: number; bytes: number } }).meteors;
      if (extra) { particles += extra.n; capacity += extra.capacity; poolBytes += extra.bytes; }
    }
    return { systems: this.systems.size, particles, capacity, poolBytes, atlasBytes: this.atlas.bytes, steps: this.steps };
  }

  /** Free everything (pools, atlas texture). */
  dispose(): void {
    for (const s of this.systems.values()) s.clear();
    this.systems.clear();
    this.relist();
    this.atlas.reset();
  }
}
