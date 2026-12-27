import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RainSim, type RainParams, type RainWindowInput } from './simulation.ts';
import { RainAtmosphere, rainFlux, streakTarget, windAt } from './atmosphere.ts';
import { ledgeVolume, beadSpread, type LedgeSurface } from './ledge.ts';
import { CELL } from './constants.ts';
import { seededRng } from '../snow/timestep.ts';
import { computeOcclusion } from '../data/occlusion.ts';
import type { TrackedWindow } from '../hooks/useWindowTracker';

const DT = 1 / 60;

function win(hwnd: number, left: number, top: number, right: number, bottom: number, zOrder: number): TrackedWindow {
  return { hwnd, title: `w${hwnd}`, className: 'Test', left, top, right, bottom, isMinimized: false, isMaximized: false, zOrder, occluderOnly: false };
}

function makeSim(params: Partial<RainParams> = {}, seed = 1): RainSim {
  const sim = new RainSim(seededRng(seed));
  sim.setParams({
    intensity: 70, speed: 58, windStrength: 0, windDirection: 0,
    dropletSize: 50, trailDensity: 50, mergeFrequency: 50, splashIntensity: 55,
    surfaceDroplets: true, windowTrails: true, cursorInteraction: true, evaporation: true, ...params,
  });
  sim.setViewport(1600, 1000);
  return sim;
}

function sync(sim: RainSim, tracked: TrackedWindow[]): void {
  const occ = computeOcclusion(tracked, 1);
  const input: RainWindowInput[] = occ.map(w => ({
    id: w.hwnd, left: w.left, top: w.top, right: w.right, bottom: w.bottom, z: w.zOrder,
    edge: w.edgeRects, fullyOccluded: w.fullyOccluded,
  }));
  sim.syncWindows(input);
}

const run = (sim: RainSim, seconds: number, each?: () => void) => {
  for (let i = 0; i < Math.round(seconds / DT); i++) { sim.step(DT); each?.(); }
};
/** added = held + evaporated + lost + removed */
const ledger = (sim: RainSim) => { const s = sim.stats; return s.added - (sim.totalVolume() + s.evaporated + s.lost + s.removed); };
const ledge = (sim: RainSim, id: number): LedgeSurface => sim.ledges.get(id)!;
const movers = (s: LedgeSurface) => { let n = 0; for (let i = 0; i < s.beads.n; i++) n += s.beads.moving[i]; return n; };

// ── Atmosphere (desktop layer) ───────────────────────────────────────────────
test('atmosphere: streak population follows intensity; intensity 0 means no rain', () => {
  const a = new RainAtmosphere(seededRng(3));
  a.setViewport(1600, 1000);
  a.setParams({ intensity: 0, speed: 58, windStrength: 30, windDirection: 20, splashIntensity: 55 });
  for (let i = 0; i < 120; i++) a.step(DT);
  assert.equal(a.activeStreaks(), 0);
  a.setParams({ intensity: 55, speed: 58, windStrength: 30, windDirection: 20, splashIntensity: 55 });
  for (let i = 0; i < 120; i++) a.step(DT);
  assert.equal(a.activeStreaks(), streakTarget(55));
  a.setParams({ intensity: 100, speed: 58, windStrength: 30, windDirection: 20, splashIntensity: 55 });
  for (let i = 0; i < 60; i++) a.step(DT);
  assert.equal(a.activeStreaks(), streakTarget(100));
});

test('atmosphere: rain ends at the ground line (taskbar top) with subtle splashes', () => {
  const a = new RainAtmosphere(seededRng(4));
  a.setViewport(1600, 1000);
  a.setGround(952);
  a.setParams({ intensity: 80, speed: 60, windStrength: 0, windDirection: 0, splashIntensity: 80 });
  let maxSplash = 0, belowGround = 0;
  for (let i = 0; i < 600; i++) {
    a.step(DT);
    maxSplash = Math.max(maxSplash, a.splashes.n);
    // The drawn part of a streak runs from its tail to `vis` of its length (render.drawStreaks).
    const st = a.streaks;
    for (let k = 0; k < st.n; k++) {
      if (st.parked[k]) continue;
      const m = Math.hypot(st.vx[k], st.vy[k]) || 1, hy = st.vy[k] / m * st.len[k] / 2;
      if (st.y[k] - hy + 2 * hy * st.vis[k] > 952.5) belowGround++;
    }
  }
  assert.equal(belowGround, 0, 'no streak is drawn below the ground line');
  assert.ok(maxSplash > 0, 'ground splashes appear');
  for (let k = 0; k < a.splashes.n; k++) assert.ok(a.splashes.a[k] <= 0.45, 'ground splashes stay subtle');
});

test('atmosphere: the overlay flux matches the streaks actually crossing a line', () => {
  const a = new RainAtmosphere(seededRng(5));
  a.setViewport(1600, 1000);
  a.setParams({ intensity: 60, speed: 58, windStrength: 0, windDirection: 0, splashIntensity: 55 });
  for (let i = 0; i < 300; i++) a.step(DT);                      // settle
  const line = 600;
  let crossings = 0;
  const prevY = new Float32Array(a.streaks.n);
  for (let k = 0; k < a.streaks.n; k++) prevY[k] = a.streaks.y[k];
  const steps = 1800;
  for (let i = 0; i < steps; i++) {
    a.step(DT);
    for (let k = 0; k < a.streaks.n; k++) {
      const y = a.streaks.y[k];
      if (prevY[k] < line && y >= line) crossings++;
      prevY[k] = y;
    }
  }
  const measured = crossings / (steps * DT) / (1600 + 120);
  const predicted = rainFlux({ intensity: 60, speed: 58 }, 1600, 1000);
  assert.ok(Math.abs(measured - predicted) / predicted < 0.25, `flux ${measured.toFixed(4)} vs ${predicted.toFixed(4)}`);
});

test('atmosphere: a suspended region spawns no new rain; drops in flight finish; resume restores it', () => {
  const a = new RainAtmosphere(seededRng(6));
  a.setViewport(1600, 1000);
  a.setParams({ intensity: 70, speed: 58, windStrength: 0, windDirection: 0, splashIntensity: 55 });
  for (let i = 0; i < 120; i++) a.step(DT);
  const before = a.activeStreaks();
  a.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);         // exactly the monitor (as the detector reports it)
  a.step(DT);
  assert.ok(a.activeStreaks() > before * 0.8, 'existing drops are not deleted');
  for (let i = 0; i < 540; i++) a.step(DT);                      // slowest far drops need ~6 s
  assert.equal(a.activeStreaks(), 0, 'rain settled: nothing new spawns');
  for (let i = 0; i < 240; i++) a.step(DT);
  assert.ok(a.isIdle(), 'idle once settled (mist faded)');
  a.setSuspended([]);
  for (let i = 0; i < 60; i++) a.step(DT);
  assert.equal(a.activeStreaks(), streakTarget(70), 'rain resumes');
});

test('atmosphere: half-screen suspension keeps the other monitor raining', () => {
  const a = new RainAtmosphere(seededRng(7));
  a.setViewport(3200, 1000);
  a.setParams({ intensity: 70, speed: 58, windStrength: 0, windDirection: 0, splashIntensity: 55 });
  a.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);
  for (let i = 0; i < 400; i++) a.step(DT);
  let left = 0, right = 0;
  for (let k = 0; k < a.streaks.n; k++) if (!a.streaks.parked[k]) { if (a.streaks.x[k] < 1500) left++; else right++; }
  assert.ok(right > 100, `monitor 2 keeps its rain (${right})`);
  assert.ok(left < right * 0.1, `monitor 1 is nearly clear (${left})`);
});

test('wind is shared: both layers derive it from the same clock', () => {
  const p = { windStrength: 60, windDirection: 40 };
  assert.equal(windAt(1234.5, p), windAt(1234.5, p));
  const sim = new RainSim(seededRng(1), 1000);
  sim.setParams({ ...sim.params, ...p });
  sim.step(DT);
  assert.equal(sim.windPx, windAt(1000 + DT, sim.params));
});

// ── Top-frame water ──────────────────────────────────────────────────────────
test('rain lands only on visible top frames and the taskbar — never on the client area', () => {
  const sim = makeSim({ intensity: 90 });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  // Window 2's top edge is partly covered by window 1 (in front).
  sync(sim, [win(1, 200, 150, 900, 650, 0), win(2, 600, 300, 1300, 800, 1)]);
  const hits: Array<[string, number, number]> = [];
  sim.onDeposit = (t, id, v) => hits.push([t, id, v]);
  run(sim, 10);
  assert.ok(hits.some(h => h[0] === 'ledge' && h[1] === 1) && hits.some(h => h[0] === 'ledge' && h[1] === 2), 'both frames catch rain');
  assert.ok(hits.some(h => h[0] === 'taskbar'), 'taskbar catches rain');
  const s2 = ledge(sim, 2);
  // Window 1 covers x < 900 of window 2's top edge (y = 300 lies inside 150..650).
  for (let c = 0; c < s2.cols; c++) {
    const x = s2.left + c * CELL + CELL / 2;
    if (x < 895) assert.equal(s2.vis[c], 0, `hidden frame column at ${x}`);
    if (x > 905) assert.equal(s2.vis[c], 1, `visible frame column at ${x}`);
  }
  assert.equal(sim.depositLedge(s2, 700, 1), false, 'hidden frame part receives nothing');
  assert.equal(sim.depositLedge(s2, 1000, 1), true, 'visible frame part receives water');
  // The model has no water on glass at all: every droplet belongs to a frame.
  assert.ok(Object.keys(s2).every(k => k !== 'film'), 'no glass film grid');
});

test('small droplets stay pinned; touching droplets merge with volume conserved', () => {
  const sim = makeSim({ intensity: 0, evaporation: false });
  sync(sim, [win(1, 200, 300, 1000, 800, 0)]);
  const s = ledge(sim, 1);
  sim.addLedgeWater(s, 395, 1);
  sim.addLedgeWater(s, 520, 1.5);
  run(sim, 3);
  assert.equal(s.beads.n, 2);
  assert.equal(movers(s), 0, 'single raindrops do not move');
  const x0 = s.beads.x[0], x1 = s.beads.x[1];
  run(sim, 3);
  assert.equal(s.beads.x[0], x0); assert.equal(s.beads.x[1], x1);
  // A drop arriving next to one merges into it.
  const v = ledgeVolume(s);
  sim.addLedgeWater(s, 520 + beadSpread(1.5) * 0.8, 1.2);
  run(sim, DT);
  assert.equal(s.beads.n, 2, 'merged on contact');
  assert.ok(Math.abs(ledgeVolume(s) - (v + 1.2)) < 1e-6, 'volume conserved');
});

test('merged masses travel SIDEWAYS along the frame and gather at a corner', () => {
  const sim = makeSim({ intensity: 0, evaporation: false });
  sync(sim, [win(1, 200, 300, 1000, 800, 0)]);
  const s = ledge(sim, 1);
  // A row of touching droplets right of centre merges into a mass that slides right.
  for (let x = 560; x < 640; x += 2) sim.addLedgeWater(s, x, 1.5);
  let maxVol = 0, maxX = 0;
  run(sim, 2.5, () => { for (let i = 0; i < s.beads.n; i++) maxVol = Math.max(maxVol, s.beads.vol[i]); });
  assert.ok(maxVol >= 20, `droplets merged into a mass (largest ${maxVol.toFixed(1)})`);
  run(sim, 12, () => { for (let i = 0; i < s.beads.n; i++) maxX = Math.max(maxX, s.beads.x[i]); });
  assert.ok(maxX > 700 || s.cornerR > 0, 'the mass moved sideways toward the right corner');
  assert.ok(s.cornerR > 0 || sim.drips.n > 0 || sim.stats.lost > 0, 'water reached the corner');
});

test('water leaves only at the corners: drips start beside the window, never over its client area', () => {
  const sim = makeSim({ intensity: 95, windStrength: 40, windDirection: 30, evaporation: false });
  sync(sim, [win(1, 300, 260, 1100, 760, 0)]);
  const starts: number[] = [];
  let seen = 0;
  run(sim, 40, () => {
    for (let i = seen; i < sim.drips.n; i++) starts.push(sim.drips.x[i]);
    seen = sim.drips.n;
  });
  assert.ok(starts.length > 5, `corner drips were released (${starts.length})`);
  for (const x of starts) assert.ok(x < 300 + 1 || x > 1100 - 1, `drip at x=${x.toFixed(1)} is outside the client area`);
  // Droplets never leave the frame line (the model is 1-D along the top edge).
  const s = ledge(sim, 1);
  for (let i = 0; i < s.beads.n; i++) assert.ok(s.beads.x[i] >= 0 && s.beads.x[i] <= s.width);
});

test('wind pushes frame water in its direction', () => {
  const outflow = (dir: number) => {
    const sim = makeSim({ intensity: 90, windStrength: 100, windDirection: dir, evaporation: false }, 11);
    sync(sim, [win(1, 300, 300, 1300, 800, 0)]);
    let L = 0, R = 0;
    run(sim, 40, () => { for (let i = 0; i < sim.drips.n; i++) { if (sim.drips.y[i] < 304) { if (sim.drips.x[i] < 800) L++; else R++; } } });
    const s = ledge(sim, 1);
    return { L: L + s.cornerL, R: R + s.cornerR };
  };
  const right = outflow(100), left = outflow(-100);
  assert.ok(right.R > right.L * 1.5, `wind to the right: R ${right.R.toFixed(0)} vs L ${right.L.toFixed(0)}`);
  assert.ok(left.L > left.R * 1.5, `wind to the left: L ${left.L.toFixed(0)} vs R ${left.R.toFixed(0)}`);
});

test('corner drips land on the next visible frame below or on the taskbar (no pass-through)', () => {
  const sim = makeSim({ intensity: 0, evaporation: false });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  // Window 2 sits below window 1's right corner.
  sync(sim, [win(1, 300, 200, 900, 500, 0), win(2, 700, 650, 1400, 900, 1)]);
  const s1 = ledge(sim, 1), s2 = ledge(sim, 2);
  s1.cornerR = 10;                                     // right corner full → drips at x ≈ 901
  run(sim, 2);
  assert.ok(ledgeVolume(s2) > 0, 'the drip landed on window 2’s frame');
  const t = sim.taskbar!; let tv = 0; for (const v of t.level) tv += v;
  assert.equal(tv, 0, 'nothing passed through window 2 onto the taskbar');
  s1.cornerL = 10;                                     // left corner → nothing below → taskbar
  run(sim, 2);
  tv = 0; for (const v of t.level) tv += v;
  assert.ok(tv > 0, 'left-corner drips reached the taskbar');
  assert.ok(Math.abs(ledger(sim)) < 1e-6 || sim.stats.added === 0);
});

test('taskbar: impacts keep the approved splash and fill the water strip', () => {
  const sim = makeSim({ intensity: 60, splashIntensity: 55 });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  let impacts = 0, splashes = 0, prevFx = 0;
  sim.onDeposit = t => { if (t === 'taskbar') impacts++; };
  run(sim, 5, () => { if (sim.fx.n > prevFx) splashes += sim.fx.n - prevFx; prevFx = sim.fx.n; });
  const expected = rainFlux(sim.params, 1600, 1000) * 0.65 * 1600 * 5;
  assert.ok(Math.abs(impacts - expected) / expected < 0.2, `impacts ${impacts} ≈ ${expected.toFixed(0)}`);
  assert.ok(splashes > impacts * 0.15 && splashes < impacts * 0.5, `splash share ${(splashes / impacts).toFixed(2)} (approved: 0.6 × splash)`);
  for (let i = 0; i < sim.fx.n; i++) {
    assert.equal(sim.fx.kind[i], 1, 'splash droplets');
    assert.ok(sim.fx.a[i] <= 0.4 * 0.55 + 0.1 + 1e-6, 'same restrained alpha as before');
  }
  let tv = 0; for (const v of sim.taskbar!.level) tv += v;
  assert.ok(tv > 0, 'water collects on the taskbar');
});

test('volume ledger: added = held + evaporated + lost + removed', () => {
  const sim = makeSim({ intensity: 85, windStrength: 50, windDirection: 30 });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  sync(sim, [win(1, 200, 150, 900, 650, 0), win(2, 600, 300, 1300, 800, 1), win(3, 100, 700, 700, 940, 2)]);
  run(sim, 30);
  assert.ok(sim.stats.added > 100);
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added, `ledger ${ledger(sim)}`);
  sync(sim, [win(1, 260, 180, 960, 680, 0), win(3, 100, 700, 500, 940, 1)]);   // move 1, resize 3, close 2
  run(sim, 10);
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added, `ledger after move/resize/close ${ledger(sim)}`);
});

test('puddles stay bounded: an oversized mass overflows downhill instead of growing in place', () => {
  const sim = makeSim({ intensity: 100, evaporation: false, mergeFrequency: 100 }, 9);
  sync(sim, [win(1, 300, 300, 1100, 800, 0)]);
  const s = ledge(sim, 1);
  sim.depositLedge(s, 700, 150);                        // far above the limit, near the frame middle (counted in the ledger)
  run(sim, 2);                                          // the oversized mass breaks up
  let maxVol = 0;
  run(sim, 28, () => { for (let i = 0; i < s.beads.n; i++) maxVol = Math.max(maxVol, s.beads.vol[i]); });
  assert.ok(maxVol <= 60 * 1.25, `largest puddle ${maxVol.toFixed(1)}`);
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added + 1e-6);
});

test('puddles at the frame end drain into the corner instead of piling up', () => {
  const sim = makeSim({ intensity: 100, windStrength: 100, windDirection: 100, evaporation: false }, 12);
  sync(sim, [win(1, 300, 300, 820, 800, 0)]);
  const s = ledge(sim, 1);
  sim.depositLedge(s, 815, 400);                        // a huge mass right at the right end
  let maxVol = 0;
  run(sim, 2);
  run(sim, 40, () => { for (let i = 0; i < s.beads.n; i++) maxVol = Math.max(maxVol, s.beads.vol[i]); });
  assert.ok(maxVol <= 60 * 1.25, `largest puddle ${maxVol.toFixed(1)} (wind pushes everything to the right end)`);
  assert.ok(s.cornerR < 40, `right corner keeps draining (${s.cornerR.toFixed(1)})`);
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added + 1e-6);
});

test('water stays attached when the window moves; resizing keeps it', () => {
  const sim = makeSim({ intensity: 0, evaporation: false });
  sync(sim, [win(1, 200, 300, 1000, 800, 0)]);
  const s = ledge(sim, 1);
  sim.addLedgeWater(s, 120, 2); sim.addLedgeWater(s, 300, 2); sim.addLedgeWater(s, 760, 2);
  const local = Array.from(s.beads.x.subarray(0, s.beads.n)).sort((a, b) => a - b);
  sync(sim, [win(1, 500, 120, 1300, 620, 0)]);                      // move
  const after = Array.from(s.beads.x.subarray(0, s.beads.n)).sort((a, b) => a - b);
  assert.deepEqual(after, local, 'window-local positions unchanged');
  assert.equal(s.left, 500); assert.equal(s.top, 120);
  const v = ledgeVolume(s);
  sync(sim, [win(1, 500, 120, 1000, 620, 0)]);                      // shrink to 500 px
  assert.ok(Math.abs(ledgeVolume(s) - v) < 1e-6, 'resize conserves the water');
  assert.ok(s.cornerR >= 2 - 1e-6, 'the droplet beyond the new edge gathered at the right corner');
});

test('closing or minimizing a window releases its water as drips', () => {
  const sim = makeSim({ intensity: 0, evaporation: false });
  sync(sim, [win(1, 200, 300, 1000, 800, 0)]);
  const s = ledge(sim, 1);
  sim.addLedgeWater(s, 200, 3); sim.addLedgeWater(s, 600, 4); s.cornerL = 1;
  sync(sim, []);
  assert.equal(sim.ledges.size, 0);
  assert.ok(Math.abs(sim.drips.total() - 8) < 1e-6, 'all water falls as drips');
});

test('fully hidden windows keep their frame water frozen', () => {
  const sim = makeSim({ intensity: 90 });
  sync(sim, [win(1, 300, 300, 900, 700, 0)]);
  run(sim, 6);
  const s = ledge(sim, 1);
  const v = ledgeVolume(s), n = s.beads.n;
  sync(sim, [win(9, 0, 0, 1600, 1000, 0), win(1, 300, 300, 900, 700, 1)]);   // covered entirely
  assert.ok(sim.isFrozen(s));
  run(sim, 5);
  assert.equal(ledgeVolume(s), v); assert.equal(s.beads.n, n);
  sync(sim, [win(1, 300, 300, 900, 700, 0)]);
  assert.ok(!sim.isFrozen(s), 'resumes from the previous state');
  assert.equal(ledgeVolume(s), v);
});

test('large-window suspension: no new rain, existing water preserved and settles, resume continues', () => {
  const sim = makeSim({ intensity: 90 });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  sync(sim, [win(1, 200, 200, 900, 700, 0), win(2, 1000, 300, 1500, 800, 1)]);
  run(sim, 10);
  const added = sim.stats.added;
  const tb = () => { let v = 0; for (const x of sim.taskbar!.level) v += x; return v; };
  sim.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);
  const tb0 = tb();
  run(sim, 8);
  assert.equal(sim.stats.added, added, 'no new deposition while suspended');
  assert.ok(tb() >= tb0 - 1e-6, 'taskbar water kept (no evaporation, drips may add)');
  for (const s of sim.ledgeList) assert.equal(movers(s) > 0 && Math.max(...Array.from(s.beads.vx.subarray(0, s.beads.n), Math.abs)) > 60, false, 'moving water settled');
  const held = ledgeVolume(ledge(sim, 1)) + ledgeVolume(ledge(sim, 2));
  assert.ok(held > 0, 'frame water preserved');
  run(sim, 20);
  assert.equal(sim.stats.added, added);
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * added);
  sim.setSuspended([]);
  run(sim, 3);
  assert.ok(sim.stats.added > added, 'rain resumes on the frames and the taskbar');
});

test('per-monitor suspension: only the covered monitor stops receiving rain', () => {
  const sim = makeSim({ intensity: 90 });
  sim.setViewport(3200, 1000);
  sync(sim, [win(1, 200, 300, 900, 700, 0), win(2, 1800, 300, 2600, 700, 1)]);
  sim.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);
  const got = new Map<number, number>();
  sim.onDeposit = (t, id, v) => { if (t === 'ledge') got.set(id, (got.get(id) ?? 0) + v); };
  run(sim, 6);
  assert.equal(got.get(1) ?? 0, 0, 'monitor 1 window gets no rain');
  assert.ok((got.get(2) ?? 0) > 0, 'monitor 2 window keeps receiving rain');
});

test('cursor: a sweep along a frame pushes the water sideways; a resting cursor does nothing', () => {
  const sim = makeSim({ intensity: 0, evaporation: false });
  sync(sim, [win(1, 200, 300, 1000, 800, 0)]);
  const s = ledge(sim, 1);
  for (let x = 380; x <= 420; x += 20) sim.addLedgeWater(s, x, 2);
  const x0 = Array.from(s.beads.x.subarray(0, s.beads.n));
  for (let k = 0; k <= 20; k++) { sim.setCursor(560 + k * 12, 296, sim.time); sim.step(DT); }   // sweep right
  run(sim, 0.6);
  const x1 = Array.from(s.beads.x.subarray(0, s.beads.n));
  assert.ok(x1.some((x, i) => x > x0[Math.min(i, x0.length - 1)] + 3), 'water pushed to the right');
  const rest = Array.from(s.beads.x.subarray(0, s.beads.n));
  sim.setCursor(620, 296, sim.time);
  run(sim, 2);
  // At rest: nothing pushes (droplets may only settle).
  const after = Array.from(s.beads.x.subarray(0, s.beads.n));
  assert.ok(after.length <= rest.length);
});

test('clear removes all water; seeded runs are deterministic', () => {
  const runOnce = () => {
    const sim = makeSim({ intensity: 80, windStrength: 30, windDirection: 20 }, 42);
    sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
    sync(sim, [win(1, 200, 150, 900, 650, 0), win(2, 600, 300, 1300, 800, 1)]);
    run(sim, 15);
    return sim;
  };
  const a = runOnce(), b = runOnce();
  assert.equal(a.totalVolume(), b.totalVolume());
  assert.equal(a.drips.n, b.drips.n);
  a.clear();
  assert.equal(a.totalVolume(), 0);
  assert.ok(Math.abs(ledger(a)) < 1e-3 * a.stats.added);
});

test('performance budget: a heavy minute on six windows stays cheap', () => {
  const sim = makeSim({ intensity: 100, windStrength: 60, windDirection: 30 });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  sync(sim, [0, 1, 2, 3, 4, 5].map(i => win(i + 1, 80 + i * 220, 100 + (i % 3) * 230, 680 + i * 220, 500 + (i % 3) * 230, i)));
  const t0 = performance.now();
  run(sim, 60);
  const ms = (performance.now() - t0) / (60 / DT);
  assert.ok(ms < 0.5, `${ms.toFixed(3)} ms per step`);
  let beads = 0; for (const s of sim.ledgeList) beads += s.beads.n;
  assert.ok(beads < 6 * 240, 'pools bounded');
});
