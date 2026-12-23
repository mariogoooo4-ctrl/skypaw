import { test } from 'node:test';
import assert from 'node:assert/strict';

// Minimal canvas stand-ins: count calls on the frame context; sprites get their own stub contexts.
type Calls = Record<string, number>;
function mockCtx(calls: Calls) {
  const t: Record<string, unknown> = { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt' };
  return new Proxy(t, {
    get(o, k) { if (k in o) return o[k as string]; return (..._a: unknown[]) => { calls[k as string] = (calls[k as string] ?? 0) + 1; }; },
    set(o, k, v) { o[k as string] = v; return true; },
  });
}
const spriteCalls: Calls = {};
(globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = class { width: number; height: number; constructor(w: number, h: number) { this.width = w; this.height = h; } getContext() { return mockCtx(spriteCalls); } };

const { drawStreaks, drawSplashes, drawTaskbar } = await import('./render.ts');
const { RainAtmosphere } = await import('./atmosphere.ts');
const { RainSim } = await import('./simulation.ts');
const { seededRng } = await import('../snow/timestep.ts');

test('desktop rain streaks are drawn from sprites: one drawImage per streak, no per-frame stroke', () => {
  const a = new RainAtmosphere(seededRng(1));
  a.setViewport(1536, 960);
  a.setParams({ intensity: 70, speed: 58, windStrength: 35, windDirection: 20, splashIntensity: 70 });
  for (let i = 0; i < 120; i++) a.step(1 / 60);
  const calls: Calls = {};
  drawStreaks(mockCtx(calls) as unknown as CanvasRenderingContext2D, a.streaks, 2.5);
  assert.equal(calls.drawImage, a.activeStreaks(), 'one sprite blit per visible streak');
  assert.equal(calls.stroke ?? 0, 0, 'no stroke on the frame canvas');
  assert.equal(calls.beginPath ?? 0, 0);
  assert.ok((calls.setTransform ?? 0) >= a.activeStreaks());
  const before = spriteCalls.stroke ?? 0;
  drawStreaks(mockCtx({}) as unknown as CanvasRenderingContext2D, a.streaks, 2.5);
  assert.equal(spriteCalls.stroke ?? 0, before, 'sprites are painted once, not every frame');
});

test('splashes, ripples and the taskbar strip use sprites / fills only', () => {
  const sim = new RainSim(seededRng(2));
  sim.setViewport(1536, 960);
  sim.setParams({ ...sim.params, intensity: 90, splashIntensity: 90 });
  sim.setTaskbar({ left: 0, top: 912, right: 1536, bottom: 960 });
  for (let i = 0; i < 240; i++) sim.step(1 / 60);
  assert.ok(sim.fx.n > 0);
  const calls: Calls = {};
  const ctx = mockCtx(calls) as unknown as CanvasRenderingContext2D;
  drawSplashes(ctx, sim.fx as never, 2.5);
  assert.ok((calls.drawImage ?? 0) > 0);
  assert.equal(calls.stroke ?? 0, 0, 'no stroked ellipse per ripple');
  assert.equal(calls.arc ?? 0, 0);
  drawTaskbar(ctx, sim);
  assert.equal(calls.stroke ?? 0, 0, 'taskbar highlight is a fill, not a stroke');
  assert.ok((calls.fill ?? 0) >= 1);
});
