// Virtual desktop / Space switches: windows that are only hidden keep their snow.
// Run with: npm test   (Node's built-in runner, native TypeScript stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnowSim, PARK_TTL_S, DESK_SWITCH_MIN, CALM_S, type SnowSimParams } from './simulation.ts';
import { seededRng } from './timestep.ts';
import { surfaceMass, type SnowSurface } from './surface.ts';
import { computeOcclusion } from '../data/occlusion.ts';
import { FIXED_DT } from './constants.ts';
import { LargeWindowDetector, EXIT_DELAY_MS, ENTER_DELAY_MS, type DisplayInfo, type WindowSample } from '../data/largeWindow.ts';
import { splitTracked, type TrackedWindow } from '../hooks/useWindowTracker.ts';

function win(hwnd: number, left: number, top: number, right: number, bottom: number, zOrder: number): TrackedWindow {
  return { hwnd, title: `w${hwnd}`, className: 'Test', left, top, right, bottom, isMinimized: false, isMaximized: false, zOrder, occluderOnly: false };
}

function makeSim(params: Partial<SnowSimParams> = {}, seed = 1): SnowSim {
  const sim = new SnowSim(seededRng(seed));
  sim.setParams({
    intensity: 0, speed: 38, windStrength: 0, windDirection: 0,
    accumulation: true, meltingEnabled: false, snowflakeSize: 50, snowDepth: 50, ...params,
  });
  sim.setViewport(1600, 1000);
  return sim;
}

function sync(sim: SnowSim, tracked: TrackedWindow[], t: number, parked: number[] = []): void {
  const occ = computeOcclusion(tracked, 1);
  sim.syncWindows(
    occ.map(w => ({ id: w.hwnd, left: w.left, top: w.top, right: w.right, bottom: w.bottom, z: w.zOrder, cornerR: 8, clip: w.edgeRects })),
    tracked.map(w => ({ x: w.left, y: w.top, w: w.right - w.left, h: w.bottom - w.top })),
    t, parked,
  );
}

/** A natural, uneven drift (below the cap: nothing overflows by itself). */
function snowOn(s: SnowSurface, seed: number): void {
  for (let c = s.ov; c < s.ov + s.inner; c++) {
    const v = 4 + 6 * Math.abs(Math.sin(c * 0.37 + seed));
    s.h[c] = v; s.fresh[c] = v * 0.5;
  }
}

function accounted(sim: SnowSim): number {
  const st = sim.stats;
  return sim.totalMass() + st.massLost + st.massRemoved + st.massMelted - st.massAdded;
}

/** Steps the sim; returns the most loose particles (grains + puffs) seen at once. */
function run(sim: SnowSim, steps: number): number {
  let most = sim.loose.n;
  for (let i = 0; i < steps; i++) { sim.step(FIXED_DT); most = Math.max(most, sim.loose.n); }
  return most;
}

// Desktop 1: three windows. Desktop 2: one big window.
const DESK1 = [win(1, 100, 300, 600, 700, 0), win(2, 700, 250, 1200, 650, 1), win(3, 1250, 400, 1550, 800, 2)];
const DESK2 = [win(9, 0, 40, 1600, 940, 0)];
const ids = (ws: TrackedWindow[]) => ws.map(w => w.hwnd);

test('a window parked by a desktop switch keeps its snow exactly and gets it back', () => {
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  const before = new Map(DESK1.map(w => [w.hwnd, Float32Array.from(sim.surfaces.get(w.hwnd)!.h)]));
  const surfacesBefore = new Map(DESK1.map(w => [w.hwnd, sim.surfaces.get(w.hwnd)!]));
  const m0 = sim.totalMass();

  // Switch to desktop 2: the backend lists desktop 1's windows as parked.
  sync(sim, DESK2, 1, ids(DESK1));
  assert.equal(sim.loose.n, 0, 'nothing falls off the windows of the old desktop');
  for (const w of DESK1) {
    assert.equal(sim.surfaces.has(w.hwnd), false, 'parked: not a live surface');
    assert.ok(sim.parked.has(w.hwnd));
  }
  assert.ok(sim.surfaceList.every(s => !DESK1.some(w => w.hwnd === s.id)), 'parked surfaces are not drawn or simulated');
  assert.ok(Math.abs(sim.totalMass() - m0) < 1e-6, 'parked snow is still counted');

  // Snow falls on desktop 2 for a while: parked ledges get none of it.
  sim.setParams({ ...sim.params, intensity: 90, windStrength: 40, windDirection: 30 });
  run(sim, 600);
  sim.setParams({ ...sim.params, intensity: 0, windStrength: 0, windDirection: 0 });
  for (const w of DESK1) assert.deepEqual(Float32Array.from(sim.parked.get(w.hwnd)!.s.h), before.get(w.hwnd), `window ${w.hwnd} untouched while away`);

  // Back to desktop 1: same surfaces, same profile, nothing released.
  const looseBefore = sim.loose.n;
  sync(sim, DESK1, 20, ids(DESK2));
  assert.equal(sim.loose.n, looseBefore, 'restoring releases nothing');
  for (const w of DESK1) {
    const s = sim.surfaces.get(w.hwnd)!;
    assert.equal(s, surfacesBefore.get(w.hwnd), 'the same surface comes back (same id)');
    assert.deepEqual(Float32Array.from(s.h), before.get(w.hwnd), `window ${w.hwnd}: exact profile`);
    assert.ok(sim.surfaceList.includes(s));
  }
  assert.equal(sim.parked.size, 1, 'desktop 2\'s window is parked now');
});

test('switching desktops back and forth 20 times releases no snow and conserves mass', () => {
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  sync(sim, DESK2, 0.05, ids(DESK1));
  sim.step(FIXED_DT);
  snowOn(sim.surfaces.get(9)!, 9);
  sync(sim, DESK1, 0.1, ids(DESK2));
  const m0 = sim.totalMass();
  const a0 = accounted(sim);
  const removed0 = sim.stats.massRemoved;
  let most = 0, t = 0.1;
  for (let k = 0; k < 20; k++) {
    // Fast switching: a few frames on each desktop.
    t += 0.08; sync(sim, DESK2, t, ids(DESK1)); most = Math.max(most, run(sim, 5));
    t += 0.08; sync(sim, DESK1, t, ids(DESK2)); most = Math.max(most, run(sim, 5));
  }
  assert.equal(most, 0, 'no grain, clump or spray at any switch');
  assert.ok(Math.abs(sim.totalMass() - m0) < 1e-3, `mass ${sim.totalMass()} vs ${m0}`);
  assert.ok(Math.abs(accounted(sim) - a0) < 1e-3);
  assert.equal(sim.stats.massRemoved, removed0, 'nothing silently dropped either');
});

test('many windows vanishing in one sync is a desktop switch even without parked ids', () => {
  assert.ok(DESK1.length >= DESK_SWITCH_MIN);
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  const m0 = sim.totalMass();
  sync(sim, [], 1);                                  // no parked list from the backend
  assert.equal(sim.loose.n, 0);
  assert.equal(sim.parked.size, DESK1.length);
  sync(sim, DESK1, 2);
  assert.ok(Math.abs(sim.totalMass() - m0) < 1e-6, 'all of it is back');
  assert.equal(sim.parked.size, 0);
});

test('a window that really closes still releases its snow as grains', () => {
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  const a0 = accounted(sim);
  sync(sim, DESK1.slice(1), 1);                      // window 1 closed, not parked
  assert.equal(sim.surfaces.has(1), false);
  assert.equal(sim.parked.has(1), false);
  assert.ok(sim.loose.n > 0, 'snow falls as grains');
  run(sim, 240);
  assert.ok(Math.abs(accounted(sim) - a0) < 1e-2 * a0);
});

test('a parked window that closes on the other desktop, or stays away too long, is dropped quietly', () => {
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  const a0 = accounted(sim);
  sync(sim, DESK2, 1, ids(DESK1));
  // Window 2 closes while on desktop 1 (the user is on desktop 2): the backend stops listing it.
  sync(sim, DESK2, 2, [1, 3]);
  assert.equal(sim.parked.has(2), false);
  assert.equal(sim.loose.n, 0, 'it was not visible: nothing falls');
  assert.ok(Math.abs(accounted(sim) - a0) < 1e-6, 'its snow is counted as removed');
  // The others stay parked until the time limit.
  sync(sim, DESK2, 1 + PARK_TTL_S - 1, [1, 3]);
  assert.equal(sim.parked.size, 2);
  sync(sim, DESK2, 1 + PARK_TTL_S + 1, [1, 3]);
  assert.equal(sim.parked.size, 0, 'bounded memory');
  assert.ok(Math.abs(accounted(sim) - a0) < 1e-6);
  // Coming back after that: a bare window, like a new one.
  sync(sim, DESK1, PARK_TTL_S + 5, [9]);
  assert.equal(surfaceMass(sim.surfaces.get(1)!), 0);
});

test('a window resized while away is re-shaped on its return without shedding', () => {
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  sync(sim, DESK2, 1, ids(DESK1));
  const narrower = [win(1, 200, 320, 500, 700, 0), DESK1[1], DESK1[2]];
  sync(sim, narrower, 2, ids(DESK2));
  const s = sim.surfaces.get(1)!;
  assert.equal(s.left, 200);
  assert.equal(sim.loose.n, 0, 'snow beyond the new edges leaves quietly');
  assert.ok(surfaceMass(s) > 0, 'the rest is still there');
});

test('a restored ledge with snow above its cap stays calm for a moment', () => {
  const sim = makeSim();
  sync(sim, DESK1, 0);
  sim.step(FIXED_DT);
  const s = sim.surfaces.get(1)!;
  for (let c = s.ov; c < s.ov + s.inner; c++) { s.h[c] = s.cap[c] * 2.2; s.fresh[c] = 1; }   // way over the cap
  sync(sim, DESK2, 1, ids(DESK1));
  sync(sim, DESK1, 2, ids(DESK2));
  const most = run(sim, Math.floor((CALM_S - 0.1) / FIXED_DT));
  assert.equal(most, 0, 'no calving or spray right after the switch');
});

test('parked windows from the backend never reach the surfaces, the occlusion or the large-window rule', () => {
  const payload: TrackedWindow[] = [
    { ...win(1, 0, 0, 800, 600, 0), isForeground: true },
    { ...win(7, 0, 0, 1600, 1000, 1), isMaximized: true, isForeground: true, parked: true },
    { ...win(8, 0, 0, 400, 400, 2), isMinimized: true },
  ];
  const { windows, parked } = splitTracked(payload);
  assert.deepEqual(windows.map(w => w.hwnd), [1]);
  assert.deepEqual(parked, [7]);
  const d = new LargeWindowDetector(0, 0);
  const displays: DisplayInfo[] = [{ rect: [0, 0, 1600, 1000], work: [0, 0, 1600, 960], primary: true }];
  const only7: WindowSample[] = [payload[1]];
  assert.deepEqual(d.update(only7, displays, 0).suspended, [], 'a parked maximized window suspends nothing');
});

// ── Large-window suspension across fast desktop switches ────────────────────
test('rapid switching between a maximized-window desktop and an empty one never flips suspension', () => {
  const displays: DisplayInfo[] = [{ rect: [0, 0, 1600, 1000], work: [0, 0, 1600, 960], primary: true }];
  const maxed: WindowSample[] = [{ hwnd: 9, left: -8, top: -8, right: 1608, bottom: 968, isMinimized: false, isMaximized: true, occluderOnly: false, isForeground: true }];
  const empty: WindowSample[] = [];

  // Start on desktop 2, suspended.
  const d = new LargeWindowDetector();
  d.update(maxed, displays, 0);
  assert.deepEqual(d.update(maxed, displays, ENTER_DELAY_MS + 1).suspended, [0]);
  // Switch every 150 ms (< EXIT_DELAY_MS): stays suspended the whole time, no strobe.
  let flips = 0, last = true, t = ENTER_DELAY_MS + 1;
  for (let k = 0; k < 40; k++) {
    t += 150;
    const r = d.update(k % 2 === 0 ? empty : maxed, displays, t);
    const now = r.suspended.length > 0;
    if (now !== last) flips++;
    last = now;
    // The overlay re-checks when asked to: that must not flip it either.
    if (r.recheckAt !== null && r.recheckAt < t + 150) {
      const again = d.update(k % 2 === 0 ? empty : maxed, displays, r.recheckAt - 1).suspended.length > 0;
      if (again !== last) flips++;
      last = again;
    }
  }
  assert.equal(flips, 0);

  // Staying on the empty desktop: resumes once, after the debounce.
  t += 150;
  d.update(empty, displays, t);
  assert.deepEqual(d.update(empty, displays, t + EXIT_DELAY_MS - 20).suspended, [0], 'still waiting');
  assert.deepEqual(d.update(empty, displays, t + EXIT_DELAY_MS + 1).suspended, [], 'resumed');
});

test('resuming from suspension does not burst: no flakes restart at the top, piles stay', () => {
  const sim = makeSim({ intensity: 60 });
  sync(sim, DESK1, 0);
  run(sim, 600);                                     // flakes spread over the screen, some snow on ledges
  for (const w of DESK1) snowOn(sim.surfaces.get(w.hwnd)!, w.hwnd);
  run(sim, 240);                                     // let the drifts settle as they would
  sim.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);
  const ys = Array.from(sim.flakes.y.subarray(0, sim.flakes.n));
  const piles = DESK1.map(w => Float32Array.from(sim.surfaces.get(w.hwnd)!.h));
  run(sim, 300);
  assert.deepEqual(Array.from(sim.flakes.y.subarray(0, sim.flakes.n)), ys, 'flakes hold still while suspended');
  sim.setSuspended([]);
  const looseAt = sim.loose.n;
  sim.step(FIXED_DT);
  // After one step every flake moved by at most one step's fall: nothing jumped back to the top.
  const after = Array.from(sim.flakes.y.subarray(0, sim.flakes.n));
  let respawned = 0;
  for (let i = 0; i < after.length; i++) if (after[i] < ys[i] - 1) respawned++;
  assert.ok(respawned <= Math.ceil(after.length * 0.02), `${respawned} of ${after.length} flakes jumped to the top`);
  DESK1.forEach((w, k) => {
    const h = sim.surfaces.get(w.hwnd)!.h;
    let diff = 0;
    for (let c = 0; c < h.length; c++) diff = Math.max(diff, Math.abs(h[c] - piles[k][c]));
    assert.ok(diff < 0.5, `window ${w.hwnd}: pile unchanged on resume (${diff})`);
  });
  assert.ok(sim.loose.n <= looseAt, 'no burst of grains on resume');
});
