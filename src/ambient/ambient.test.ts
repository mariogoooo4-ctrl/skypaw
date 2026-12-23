import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededRng } from '../snow/timestep.ts';
import { AmbientEngine, AMBIENT_KEYS, type AmbientKey } from './engine.ts';
import { AMBIENT_DEFAULTS, type AmbientParams } from './common.ts';
import { petalTarget } from './petals.ts';
import { pollenTarget } from './pollen.ts';
import { fireflyTarget } from './fireflies.ts';
import { starTarget } from './starfall.ts';
import { SpriteAtlas } from '../engine/atlas.ts';

const DT = 1 / 60;
const on = (p: Partial<AmbientParams> = {}): AmbientParams => ({ ...AMBIENT_DEFAULTS, enabled: true, ...p });

function makeEngine(keys: AmbientKey[], p: Partial<AmbientParams> = {}, scale = 1, seed = 1) {
  const e = new AmbientEngine(seededRng(seed), 1000);
  e.setQuality(scale, 2.5);
  e.setViewport(1536, 960);
  for (const k of keys) e.setEffect(k, on(p));
  return e;
}
const run = (e: AmbientEngine, s: number, frameDt = DT) => { const n = Math.round(s / frameDt); for (let i = 0; i < n; i++) e.advance(frameDt); };

test('only enabled effects get a system; disabled effects cost nothing', () => {
  const e = makeEngine(['sakura']);
  assert.deepEqual(e.activeKeys(), ['sakura']);
  run(e, 1);
  e.setEffect('sakura', { ...on(), enabled: false });
  run(e, 30);                                       // petals fall out of view, then the system is dropped
  assert.deepEqual(e.activeKeys(), []);
  assert.equal(e.stats().poolBytes, 0);
  assert.ok(e.isIdle());
});

test('particle counts follow intensity and the performance mode, within fixed capacity', () => {
  for (const scale of [0.6, 1, 1.4]) {
    const e = makeEngine(['sakura', 'pollen', 'fireflies', 'starfall'], { intensity: 100 }, scale);
    run(e, 12);
    const st = e.stats();
    assert.ok(st.particles <= st.capacity, `scale ${scale}: ${st.particles} ≤ ${st.capacity}`);
    const expected = petalTarget(100, scale) + pollenTarget(100, scale) + fireflyTarget(100, scale) + starTarget(100, scale);
    assert.ok(st.particles >= expected * 0.8 && st.particles <= expected + 30, `scale ${scale}: ${st.particles} ≈ ${expected}`);
  }
});

test('frame-rate independence: 30 fps and 144 fps give the same population', () => {
  const a = makeEngine(['sakura', 'fireflies', 'pollen'], { intensity: 60 }, 1, 7);
  const b = makeEngine(['sakura', 'fireflies', 'pollen'], { intensity: 60 }, 1, 7);
  run(a, 10, 1 / 30); run(b, 10, 1 / 144);
  assert.ok(Math.abs(a.stats().particles - b.stats().particles) <= 3, `${a.stats().particles} vs ${b.stats().particles}`);
  assert.ok(Math.abs(a.stats().steps - b.stats().steps) <= 2, 'fixed 60 Hz simulation steps');
});

test('suspension: no spawning in the region, particles there are removed, engine goes idle; resume refills', () => {
  const full = [{ x: 0, y: 0, w: 1536, h: 960 }];
  const e = makeEngine([...AMBIENT_KEYS], { intensity: 70 });
  run(e, 6);
  assert.ok(e.stats().particles > 100);
  for (const k of AMBIENT_KEYS) e.setSuspended(k, full);
  run(e, 8);
  assert.equal(e.stats().particles, 0, 'nothing drawn over the large window');
  assert.ok(e.isIdle(), 'idle → the scheduler can slow down');
  for (const k of AMBIENT_KEYS) e.setSuspended(k, []);
  run(e, 6);
  assert.ok(e.stats().particles > 100, 'resumed');
  assert.ok(!e.isIdle());
});

test('per-monitor: suspending half the screen keeps the other half alive', () => {
  const e = makeEngine(['pollen', 'fireflies'], { intensity: 80 });
  e.setViewport(3072, 960);
  for (const k of ['pollen', 'fireflies'] as const) e.setSuspended(k, [{ x: 0, y: 0, w: 1536, h: 960 }]);
  run(e, 10);
  assert.ok(e.stats().particles > 50, 'monitor 2 still has particles');
  assert.ok(!e.isIdle());
});

test('drawing uses only atlas sprites (no gradients/paths per frame)', () => {
  const e = makeEngine([...AMBIENT_KEYS], { intensity: 60 });
  run(e, 5);
  // Fake atlas texture: every defined sprite gets a frame.
  const atlas = e.atlas as unknown as { canvas: unknown; frames: Map<string, unknown>; pending: Array<{ key: string }>; dirty: boolean };
  for (const p of atlas.pending) atlas.frames.set(p.key, { sx: 0, sy: 0, sw: 8, sh: 8 });
  atlas.pending.length = 0; atlas.dirty = false; atlas.canvas = { width: 1024, height: 256 };
  const calls: Record<string, number> = {};
  const ctx = new Proxy({ globalAlpha: 1, globalCompositeOperation: 'source-over' } as Record<string, unknown>, {
    get(t, k) { if (k in t) return t[k as string]; return (..._a: unknown[]) => { calls[k as string] = (calls[k as string] ?? 0) + 1; }; },
    set(t, k, v) { t[k as string] = v; return true; },
  });
  e.draw(ctx as unknown as CanvasRenderingContext2D, 2.5);
  assert.ok((calls.drawImage ?? 0) > 100, `sprites drawn (${calls.drawImage})`);
  for (const bad of ['createLinearGradient', 'createRadialGradient', 'arc', 'ellipse', 'fill', 'stroke', 'save', 'restore']) {
    assert.equal(calls[bad] ?? 0, 0, `no ${bad} in the per-frame draw`);
  }
});

test('performance mode change rebuilds systems with the new capacity', () => {
  const e = makeEngine(['sakura'], { intensity: 100 }, 1);
  const cap1 = e.stats().capacity;
  e.setQuality(0.6, 2.5 * 0.75);
  assert.ok(e.stats().capacity < cap1);
  assert.deepEqual(e.activeKeys(), ['sakura']);
});

test('atlas: sprites are defined once per key and memory is reported', () => {
  const a = new SpriteAtlas(512);
  let painted = 0;
  a.define('x', 10, 10, () => { painted++; });
  a.define('x', 10, 10, () => { painted++; });
  assert.equal((a as unknown as { pending: unknown[] }).pending.length, 1, 'duplicate keys ignored');
  assert.equal(a.bytes, 0, 'no texture until built');
  assert.equal(painted, 0);
});

test('determinism with a seeded RNG', () => {
  const a = makeEngine([...AMBIENT_KEYS], { intensity: 50 }, 1, 42);
  const b = makeEngine([...AMBIENT_KEYS], { intensity: 50 }, 1, 42);
  run(a, 5); run(b, 5);
  assert.deepEqual(a.stats(), b.stats());
});

test('slow motion: fireflies / pollen / stars between meteors may be drawn at the slow rate; petals and meteors may not', () => {
  assert.equal(new AmbientEngine(seededRng(1)).isSlowMotion(), false, 'nothing live');
  const slow = makeEngine(['fireflies', 'pollen']);
  run(slow, 2);
  assert.ok(slow.isSlowMotion());
  const petals = makeEngine(['fireflies', 'sakura']);
  run(petals, 2);
  assert.ok(!petals.isSlowMotion(), 'petals keep the full rate');
  // Starfall: slow while no meteor flies, full rate while one does.
  const sky = makeEngine(['starfall'], { intensity: 100 });
  let sawMeteor = false, sawQuiet = false;
  for (let i = 0; i < 60 * 30; i++) {
    sky.advance(DT);
    const meteors = (sky.stats().particles > 0) && !sky.isSlowMotion();
    if (meteors) sawMeteor = true; else if (sky.isSlowMotion()) sawQuiet = true;
  }
  assert.ok(sawMeteor && sawQuiet, `meteor → full rate, quiet sky → slow (${sawMeteor}, ${sawQuiet})`);
});
