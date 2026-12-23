// Realism pass: the physical behaviours the new effects rely on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { seededRng } from '../snow/timestep.ts';
import { SnowSim } from '../snow/simulation.ts';
import { PetalSystem } from './petals.ts';
import { meteorBrightness } from './starfall.ts';
import { AMBIENT_DEFAULTS } from './common.ts';

test('snow: neighbouring flakes ride the same eddies; the mean drift stays the wind', () => {
  const sim = new SnowSim(seededRng(11));
  sim.setParams({ intensity: 100, speed: 38, windStrength: 60, windDirection: 0, accumulation: false,
    meltingEnabled: false, snowflakeSize: 50, snowDepth: 50 });
  sim.setViewport(1600, 1000);
  for (let i = 0; i < 600; i++) sim.step(1 / 60);
  const f = sim.flakes;
  // Pairs of mid-depth flakes: velocity difference of close pairs vs far pairs.
  let near = 0, nn = 0, far = 0, nf = 0, sum = 0;
  for (let i = 0; i < f.n; i++) {
    sum += f.vx[i];
    for (let j = i + 1; j < f.n; j++) {
      if (Math.abs(f.depth[i] - f.depth[j]) > 0.05) continue;
      const d = Math.hypot(f.x[i] - f.x[j], f.y[i] - f.y[j]), dv = (f.vx[i] - f.vx[j]) ** 2;
      if (d < 60) { near += dv; nn++; } else if (d > 600) { far += dv; nf++; }
    }
  }
  assert.ok(nn > 5 && nf > 5);
  assert.ok(near / nn < (far / nf) * 0.8, `close flakes move alike (${(near / nn).toFixed(0)} vs ${(far / nf).toFixed(0)})`);
  assert.ok(Math.abs(sum / f.n - sim.windPx) < 12, `mean drift ${(sum / f.n).toFixed(1)} ≈ wind ${sim.windPx.toFixed(1)}`);
  for (let i = 0; i < f.n; i++) assert.ok(Number.isFinite(f.rot[i]) && f.tau[i] > 0);
});

test('petals: about a fifth tumble; flutterers hang at the turning points and fall fastest mid-swing', () => {
  const s = new PetalSystem(seededRng(5));
  s.setViewport(1536, 960);
  s.setParams({ ...AMBIENT_DEFAULTS, enabled: true, intensity: 100 });
  let tumblers = 0, total = 0, turnV = 0, turnN = 0, midV = 0, midN = 0;
  const f = s.pool.f;
  for (let k = 0; k < 900; k++) {
    const y0 = Float32Array.from(f.y.subarray(0, s.pool.n)), n0 = s.pool.n;
    s.step(1 / 60, 100 + k / 60, 0);
    if (k < 300) continue;
    for (let i = 0; i < Math.min(n0, s.pool.n); i++) {
      if (f.age[i] < 1 || f.tumble[i] > 0) continue;
      const c2 = Math.cos(2 * f.sway[i]), dy = (f.y[i] - y0[i]) * 60;
      if (Math.abs(dy) > 400) continue;
      if (c2 > 0.8) { turnV += dy; turnN++; } else if (c2 < -0.8) { midV += dy; midN++; }
    }
  }
  for (let i = 0; i < s.pool.n; i++) { total++; if (f.tumble[i] > 0) tumblers++; }
  assert.ok(tumblers / total > 0.08 && tumblers / total < 0.35, `tumbling share ${(tumblers / total).toFixed(2)}`);
  assert.ok(midV / midN > (turnV / turnN) * 1.8, `mid-swing ${(midV / midN).toFixed(0)} px/s vs turning ${(turnV / turnN).toFixed(0)} px/s`);
});

test('meteors: dark at the ends, peak late (about two thirds along), quick burn-out', () => {
  assert.equal(meteorBrightness(0), 0);
  assert.equal(meteorBrightness(1), 0);
  let best = 0, at = 0;
  for (let u = 0; u <= 1; u += 0.01) { const b = meteorBrightness(u); if (b > best) { best = b; at = u; } }
  assert.ok(at > 0.55 && at < 0.75, `peak at ${at.toFixed(2)}`);
  assert.ok(meteorBrightness(0.2) < meteorBrightness(0.5), 'it brightens');
  assert.ok(meteorBrightness(0.9) < 0.2, 'and fades fast at the end');
});
