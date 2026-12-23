// TASK 045 — Spring Pollen: tiny, sparse, drifting grains that show where the light falls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededRng } from '../snow/timestep.ts';
import { PollenSystem, pollenTarget, sunlightAt } from './pollen.ts';
import { AMBIENT_DEFAULTS, type AmbientParams } from './common.ts';
import { ambientLayerOf } from './layers.ts';

const DT = 1 / 60;
const W = 1536, H = 960;
const on = (p: Partial<AmbientParams> = {}): AmbientParams => ({ ...AMBIENT_DEFAULTS, enabled: true, ...p });
function pollen(p: Partial<AmbientParams> = {}, seed = 11) {
  const s = new PollenSystem(seededRng(seed), 1);
  s.setViewport(W, H); s.setParams(on(p));
  return s;
}
function run(s: PollenSystem, sec: number, wind = 0, t0 = 500) {
  const n = Math.round(sec / DT);
  for (let i = 0; i < n; i++) s.step(DT, t0 + i * DT, wind);
}
const live = (s: PollenSystem, k: 'x' | 'y' | 'vx' | 'vy' | 'size' | 'z' | 'mob') => Array.from(s.pool.f[k].subarray(0, s.pool.n));
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;

test('pollen: very small grains with a range of sizes', () => {
  const s = pollen({ intensity: 100 });
  run(s, 20);
  const sz = live(s, 'size');
  assert.ok(sz.length > 50);
  assert.ok(Math.max(...sz) <= 2, `largest grain core ≤ 2 CSS px (${Math.max(...sz).toFixed(2)})`);
  assert.ok(Math.min(...sz) >= 0.5);
  assert.ok(Math.max(...sz) - Math.min(...sz) > 0.8, 'sizes vary');
});

test('pollen: low density — never a screen-wide haze', () => {
  // At full intensity: about one grain per 13 000 CSS px² of screen and a tiny total covered area.
  const n = pollenTarget(100, 1);
  assert.ok(n <= 115, `${n} grains at 100 %`);
  assert.ok(pollenTarget(30, 1) < 50);
  const s = pollen({ intensity: 100 });
  run(s, 25);
  const halo = live(s, 'size').reduce((a, r) => a + Math.PI * (r * 4.2 / 2) ** 2, 0);
  assert.ok(halo / (W * H) < 0.004, `sprites cover ${(100 * halo / (W * H)).toFixed(2)} % of the screen`);
});

test('pollen: gentle floating with variable velocities (air currents + turbulence)', () => {
  const s = pollen({ intensity: 80, speed: 45 });
  run(s, 20);
  const sp = live(s, 'vx').map((vx, i) => Math.hypot(vx, live(s, 'vy')[i]));
  assert.ok(Math.max(...sp) < 45, `slow drift (max ${Math.max(...sp).toFixed(1)} px/s)`);
  assert.ok(mean(sp) > 1.5, `but always moving (mean ${mean(sp).toFixed(1)} px/s)`);
  const sd = Math.sqrt(mean(sp.map(v => (v - mean(sp)) ** 2)));
  assert.ok(sd > 1, 'velocities differ between grains');
  // Neighbours share the large-scale current: velocity correlation is higher for close pairs than for distant ones.
  const x = live(s, 'x'), y = live(s, 'y'), vx = live(s, 'vx');
  let close = 0, nc = 0, far = 0, nf = 0;
  for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) {
    const d = Math.hypot(x[i] - x[j], y[i] - y[j]), dv = Math.abs(vx[i] - vx[j]);
    if (d < 150) { close += dv; nc++; } else if (d > 700) { far += dv; nf++; }
  }
  assert.ok(nc > 0 && close / nc < far / nf, `air currents: close pairs move alike (${(close / nc).toFixed(1)} vs ${(far / nf).toFixed(1)} px/s)`);
});

test('pollen: wind adds a gentle drift', () => {
  const calm = pollen({ intensity: 80 }, 3), windy = pollen({ intensity: 80 }, 3);
  run(calm, 15, 0); run(windy, 15, 60);
  assert.ok(mean(live(windy, 'vx')) > mean(live(calm, 'vx')) + 4);
  assert.ok(mean(live(windy, 'vx')) < 20, 'grains drift, they are not blown away');
});

test('pollen: sunlight band sets visibility (0.25 in shade … 1 in the light)', () => {
  let lo = 1, hi = 0;
  for (let x = 0; x <= W; x += 64) for (let y = 0; y <= H; y += 64) {
    const v = sunlightAt(x, y, W, H, 100);
    lo = Math.min(lo, v); hi = Math.max(hi, v);
  }
  assert.ok(lo >= 0.25 && lo < 0.4, `shade ${lo.toFixed(2)}`);
  assert.ok(hi > 0.95 && hi <= 1, `light ${hi.toFixed(2)}`);
  // The band moves slowly.
  assert.notEqual(sunlightAt(400, 300, W, H, 0).toFixed(3), sunlightAt(400, 300, W, H, 60).toFixed(3));
});

test('pollen: drawn on the desktop layer, fixed pool', () => {
  assert.equal(ambientLayerOf('pollen'), 'desktop');
  const s = pollen({ intensity: 100 });
  const cap = s.pool.capacity;
  run(s, 90, 30);
  assert.equal(s.pool.capacity, cap);
  assert.ok(s.pool.n <= cap);
  for (const v of live(s, 'x')) assert.ok(Number.isFinite(v));
});
