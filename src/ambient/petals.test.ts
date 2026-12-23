// TASK 044 — Blossom Petals: motion, variety, layering and resource behaviour.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededRng } from '../snow/timestep.ts';
import { PetalSystem, PETAL_SHAPES, petalTarget } from './petals.ts';
import { AMBIENT_DEFAULTS, type AmbientParams } from './common.ts';
import { AmbientEngine } from './engine.ts';
import { ambientLayerOf, ambientParamsFor, ambientPauseWanted, desktopLayerWanted, DESKTOP_AMBIENT_KEYS } from './layers.ts';
import { EFFECT_DEFAULTS, type EffectsState } from '../data/effectsState.ts';

const DT = 1 / 60;
const on = (p: Partial<AmbientParams> = {}): AmbientParams => ({ ...AMBIENT_DEFAULTS, enabled: true, ...p });

function petals(p: Partial<AmbientParams> = {}, seed = 3, w = 1536, h = 960) {
  const s = new PetalSystem(seededRng(seed), 1);
  s.setViewport(w, h);
  s.setParams(on(p));
  return s;
}
function run(s: PetalSystem, sec: number, wind = 0, t0 = 1000) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) s.step(DT, t0 + i * DT, wind);
}
const live = (s: PetalSystem, k: 'x' | 'y' | 'size' | 'variant' | 'z' | 'vy0' | 'vx') => Array.from(s.pool.f[k].subarray(0, s.pool.n));

test('petals: several shapes, a wide size range and depth layers are all in use', () => {
  const s = petals({ intensity: 100 });
  run(s, 12);
  const shapes = new Set(live(s, 'variant').map(v => Math.floor(v / 4)));
  assert.equal(shapes.size, PETAL_SHAPES, `all ${PETAL_SHAPES} shapes present`);
  const sizes = live(s, 'size');
  assert.ok(Math.max(...sizes) - Math.min(...sizes) > 6, 'sizes vary from small (far) to large (near)');
  const z = live(s, 'z');
  assert.ok(z.filter(v => v < 0.3).length > z.filter(v => v > 0.7).length, 'more distant petals than near ones');
  // Bigger petals are nearer and fall faster on average (parallax).
  const near = live(s, 'vy0').filter((_, i) => z[i] > 0.6), far = live(s, 'vy0').filter((_, i) => z[i] < 0.3);
  const avg = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(avg(near) > avg(far) * 1.3, `near ${avg(near).toFixed(1)} > far ${avg(far).toFixed(1)}`);
});

test('petals: variable fall speeds and no lock-step motion', () => {
  const s = petals({ intensity: 80 });
  run(s, 8);
  const y0 = live(s, 'y');
  const x0 = live(s, 'x');
  run(s, 0.5);
  // Same slots may have been recycled; compare only survivors that moved down a little.
  const dy = live(s, 'y').map((y, i) => y - y0[i]).filter(d => d > 0 && d < 200);
  const dx = live(s, 'x').map((x, i) => x - x0[i]).filter(d => Math.abs(d) < 200);
  const sd = (a: number[]) => { const m = a.reduce((x, y) => x + y, 0) / a.length; return Math.sqrt(a.reduce((x, y) => x + (y - m) ** 2, 0) / a.length); };
  assert.ok(sd(dy) > 3, `fall distance spread ${sd(dy).toFixed(1)} px`);
  assert.ok(sd(dx) > 3, `sideways drift spread ${sd(dx).toFixed(1)} px`);
});

test('petals: gentle wind carries them downwind without sweeping them away', () => {
  const calm = petals({ intensity: 60 }, 5), windy = petals({ intensity: 60 }, 5);
  run(calm, 10, 0); run(windy, 10, 60);
  const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
  assert.ok(mean(live(windy, 'vx')) > mean(live(calm, 'vx')) + 15, 'wind pushes petals downwind');
  assert.ok(mean(live(windy, 'vx')) < 60, 'but slower than the air itself (light, draggy bodies)');
  assert.ok(windy.pool.n > petalTarget(60, 1) * 0.6, 'population kept up (petals also enter from the upwind edge)');
});

test('petals: an eddy turns the petals it meets (swirling)', () => {
  const s = petals({ intensity: 100 }, 9);
  run(s, 6);
  s.startSwirl(768, 480, 300, 110, 5);
  assert.ok(s.swirlActive);
  // Let the eddy build up (its strength ramps in), counting petals inside it.
  let near = 0;
  const f = s.pool.f;
  for (let k = 0; k < 90; k++) {
    s.step(DT, 1100 + k * DT, 0);
    for (let i = 0; i < s.pool.n; i++) {
      const dx = f.x[i] - 768, dy = f.y[i] - 480;
      if (dx * dx + dy * dy < 200 * 200) near++;
    }
  }
  // Rotation (positive strength): tangential flow (-dy, dx) — petals above the centre are pushed one way,
  // petals below it the other. Measured on their horizontal velocity (which also carries sway and turbulence).
  let above = 0, below = 0, na = 0, nb = 0;
  for (let i = 0; i < s.pool.n; i++) {
    const dx = f.x[i] - 768, dy = f.y[i] - 489;      // the eddy sinks slowly (6 px/s)
    if (Math.abs(dx) < 150 && Math.abs(dy) > 50 && Math.abs(dy) < 230) { if (dy < 0) { above += f.vx[i]; na++; } else { below += f.vx[i]; nb++; } }
  }
  assert.ok(near > 0 && na > 0 && nb > 0, 'petals inside the eddy');
  assert.ok(above / na > below / nb + 20, `rotation: above ${(above / na).toFixed(1)} px/s vs below ${(below / nb).toFixed(1)} px/s`);
  run(s, 3.6, 0, 1102);                                   // the rest of its 5 s life
  assert.ok(!s.swirlActive, 'eddies fade out');
});

test('petals: fixed pool, nothing grows over a long run', () => {
  const s = petals({ intensity: 100 });
  const cap = s.pool.capacity, bytes = s.pool.bytes;
  run(s, 120, 25);
  assert.equal(s.pool.capacity, cap);
  assert.equal(s.pool.bytes, bytes);
  assert.ok(s.pool.n <= cap);
  for (const v of live(s, 'x')) assert.ok(Number.isFinite(v));
  for (const v of live(s, 'y')) assert.ok(Number.isFinite(v));
});

test('layers: Blossom Petals are drawn on the desktop layer (behind icons and windows), never twice', () => {
  assert.equal(ambientLayerOf('sakura'), 'desktop');
  for (const k of ['fireflies', 'starfall'] as const) assert.equal(ambientLayerOf(k), 'overlay');
  const s = { ...(EFFECT_DEFAULTS as unknown as EffectsState) };
  s.sakura = { ...s.sakura, enabled: true };
  const desk = ambientParamsFor(s, true, 'desktop'), over = ambientParamsFor(s, true, 'overlay');
  assert.equal(desk.sakura.enabled, true);
  assert.equal(over.sakura.enabled, false, 'overlay does not draw petals');
  for (const k of DESKTOP_AMBIENT_KEYS) assert.ok(!(desk[k].enabled && over[k].enabled));
  // Paused / globally off: nothing on either layer, settings untouched.
  assert.equal(ambientParamsFor(s, false, 'desktop').sakura.enabled, false);
  assert.equal(s.sakura.enabled, true);
  assert.ok(desktopLayerWanted(s), 'petals keep the desktop layer running');
  assert.ok(ambientPauseWanted(s, 'desktop'));
  assert.ok(!ambientPauseWanted(s, 'overlay'));
  const none = { ...(EFFECT_DEFAULTS as unknown as EffectsState) };
  for (const k of Object.keys(none) as (keyof EffectsState)[]) none[k] = { ...none[k], enabled: false };
  assert.ok(!desktopLayerWanted(none));
  assert.ok(!desktopLayerWanted(null));
});

test('engine: petals on a desktop-layer engine, none on an overlay engine for the same settings', () => {
  const s = { ...(EFFECT_DEFAULTS as unknown as EffectsState) };
  s.sakura = { ...s.sakura, enabled: true, intensity: 70 };
  const mk = (layer: 'desktop' | 'overlay') => {
    const e = new AmbientEngine(seededRng(4), 1000);
    e.setQuality(1, 2.5); e.setViewport(1536, 960);
    const p = ambientParamsFor(s, true, layer);
    for (const k of Object.keys(p) as (keyof typeof p)[]) e.setEffect(k, p[k]);
    for (let i = 0; i < 300; i++) e.advance(DT);
    return e;
  };
  assert.ok(mk('desktop').stats().particles > 50);
  assert.equal(mk('overlay').stats().particles, 0);
});
