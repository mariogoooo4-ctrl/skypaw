// Cursor play in normal (click-through) mode: sweeping drifts and rolling snowballs.
// Run with: npm test   (Node's built-in runner, native TypeScript stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnowSim } from './simulation.ts';
import { seededRng } from './timestep.ts';
import { createSurface, colAt, surfaceMass, type SnowSurface } from './surface.ts';
import { FIXED_DT, SURFACE_ID_TASKBAR } from './constants.ts';
import { BALL } from './balls.ts';
import {
  mayStartSnowball, rollPickup, rollRadius, rollMaxMass, onPile, insideAny,
  ROLL_MAX_R, ROLL_R0, type PressContext,
} from './cursorPlay.ts';

// ── helpers ──────────────────────────────────────────────────────────────────
const TB_TOP = 952;

/** 1600×1000 view, bottom taskbar with a 12 px drift, cursor play on. */
function deskSim(opts: { cursorPlay?: boolean; seed?: number } = {}) {
  const sim = new SnowSim(seededRng(opts.seed ?? 3));
  sim.setParams({
    intensity: 0, speed: 38, windStrength: 0, windDirection: 0,
    accumulation: true, meltingEnabled: false, snowflakeSize: 50, snowDepth: 50,
  });
  sim.setViewport(1600, 1000);
  sim.setTaskbar({ left: 0, top: TB_TOP, right: 1600, bottom: 1000 });
  sim.setCursorPlay(opts.cursorPlay ?? true);
  sim.step(FIXED_DT);
  const tb = sim.surfaces.get(SURFACE_ID_TASKBAR)!;
  for (let c = 0; c < tb.cols; c++) { tb.h[c] = 12; tb.fresh[c] = 0; }
  return { sim, tb };
}

/** A window whose top ledge carries a 14 px drift. */
function addWindow(sim: SnowSim, left: number, top: number, right: number, bottom: number): SnowSurface {
  sim.syncWindows([{ id: 7, left, top, right, bottom, z: 0, cornerR: 8, clip: [{ x: left - 20, y: top - 96, w: right - left + 40, h: 96 }] }],
    [{ x: left, y: top, w: right - left, h: bottom - top }], 0);
  sim.step(FIXED_DT);
  const s = sim.surfaces.get(7)!;
  for (let c = s.ov; c < s.ov + s.inner; c++) { s.h[c] = 14; s.fresh[c] = 0; }
  return s;
}

function accounted(sim: SnowSim): number {
  const st = sim.stats;
  return sim.totalMass() + st.massLost + st.massRemoved + st.massMelted - st.massAdded;
}

function meanH(s: SnowSurface, x0: number, x1: number): number {
  let sum = 0, n = 0;
  for (let c = colAt(s, x0); c <= colAt(s, x1); c++) { sum += s.h[c]; n++; }
  return sum / n;
}

/** Drive the pointer like the 16 ms Rust poll: one sample per step. */
class Pointer {
  t = 1;
  readonly sim: SnowSim;
  constructor(sim: SnowSim) { this.sim = sim; }
  at(x: number, y: number, down: boolean, desk: boolean): void {
    this.t += FIXED_DT;
    this.sim.setPointer(x, y, down, desk, this.t);
    this.sim.step(FIXED_DT);
  }
  idle(steps: number): void { for (let i = 0; i < steps; i++) { this.t += FIXED_DT; this.sim.step(FIXED_DT); } }
}

const onDrift = TB_TOP - 6;   // 6 px above the taskbar: inside its 12 px drift

// ── the start rule ───────────────────────────────────────────────────────────
test('snowball start rule: every condition is required', () => {
  const ok: PressContext = { cursorPlay: true, snowPlayMode: false, pressBegan: true, desk: true, insideAppWindow: false, suspended: false, onPile: true };
  assert.equal(mayStartSnowball(ok), true);
  assert.equal(mayStartSnowball({ ...ok, cursorPlay: false }), false, 'setting off');
  assert.equal(mayStartSnowball({ ...ok, snowPlayMode: true }), false, 'Snow Play has its own input');
  assert.equal(mayStartSnowball({ ...ok, pressBegan: false }), false, 'a held button never starts one');
  assert.equal(mayStartSnowball({ ...ok, desk: false }), false, 'press delivered to an application');
  assert.equal(mayStartSnowball({ ...ok, insideAppWindow: true }), false, 'inside a tracked window rect');
  assert.equal(mayStartSnowball({ ...ok, suspended: true }), false, 'large-window suspension');
  assert.equal(mayStartSnowball({ ...ok, onPile: false }), false, 'not on snow');
});

test('onPile / insideAny: geometry of a press', () => {
  const s = createSurface(1, 'taskbar', 0, 500, 400, 0);
  for (let c = 0; c < s.cols; c++) s.h[c] = c < 100 ? 10 : c < 150 ? 1 : 0;
  assert.ok(onPile(s, 50, 495), 'inside the drift');
  assert.ok(onPile(s, 50, 500 - 10 - 12), 'just above the drift');
  assert.ok(!onPile(s, 50, 500 - 10 - 30), 'well above the drift');
  assert.ok(onPile(s, 50, 502), 'top strip of the taskbar');
  assert.ok(!onPile(s, 50, 510), 'inside the taskbar');
  assert.ok(!onPile(s, 250, 498), 'a dusting is not a pile');
  assert.ok(!onPile(s, 350, 498), 'no snow');
  assert.ok(insideAny([{ x: 10, y: 10, w: 10, h: 10 }], 15, 15));
  assert.ok(!insideAny([{ x: 10, y: 10, w: 10, h: 10 }], 20, 15), 'right edge is exclusive');
});

test('a press that begins on a desktop/taskbar drift starts a snowball', () => {
  const { sim, tb } = deskSim();
  const p = new Pointer(sim);
  const h0 = meanH(tb, 790, 810);
  p.at(800, onDrift, false, false);
  p.at(800, onDrift, true, true);
  assert.ok(sim.carry.active && sim.carry.rolling, 'rolling snowball under the cursor');
  assert.ok(sim.carry.mass > 0 && sim.carry.r > ROLL_R0, `scooped ${sim.carry.mass}`);
  assert.ok(meanH(tb, 790, 810) < h0, 'the scoop came out of the drift');
});

test('no snowball: press in an app, held button, off the pile, setting off, Snow Play', () => {
  const cases: Array<[string, (sim: SnowSim, p: Pointer) => void]> = [
    ['press delivered to an application (desk=false)', (sim, p) => { p.at(800, onDrift, true, false); }],
    ['button already held when reaching the drift', (sim, p) => {
      p.at(800, 300, true, false);                 // e.g. dragging a window
      for (let i = 0; i < 20; i++) p.at(800, 300 + i * 33, true, false);
      p.at(800, onDrift, true, true);
    }],
    ['press above the snow', (sim, p) => { p.at(800, TB_TOP - 80, true, true); }],
    ['inside a tracked window rect', (sim, p) => {
      sim.syncWindows([], [{ x: 600, y: 400, w: 400, h: 600 }], 0);
      p.at(800, onDrift, true, true);
    }],
    ['setting off', (sim, p) => { sim.setCursorPlay(false); p.at(800, onDrift, true, true); }],
    ['Snow Play mode', (sim, p) => { sim.setPlay(undefined, true); p.at(800, onDrift, true, true); }],
  ];
  for (const [name, run] of cases) {
    const { sim } = deskSim();
    const p = new Pointer(sim);
    p.at(800, onDrift, false, false);
    run(sim, p);
    assert.equal(sim.carry.active, false, name);
  }
});

test('the snowball grows only while it rolls, and the drift it rolls over gets lower', () => {
  const { sim, tb } = deskSim();
  const p = new Pointer(sim);
  const m0 = accounted(sim);
  p.at(400, onDrift, false, false);
  p.at(400, onDrift, true, true);
  // Held still: no growth.
  const still = sim.carry.mass;
  for (let i = 0; i < 30; i++) p.at(400, onDrift, true, true);
  assert.ok(Math.abs(sim.carry.mass - still) < 1e-6, 'a ball held still does not grow');
  // Roll 200 px to the right.
  const path0 = meanH(tb, 480, 560);
  let prevR = sim.carry.r;
  let grew = 0;
  for (let i = 1; i <= 50; i++) {
    p.at(400 + i * 4, onDrift, true, true);
    if (sim.carry.r > prevR) grew++;
    prevR = sim.carry.r;
  }
  assert.ok(grew > 30, `radius grew on most steps (${grew}/50)`);
  assert.ok(sim.carry.r > 12, `r = ${sim.carry.r.toFixed(1)} after 200 px`);
  assert.ok(meanH(tb, 480, 560) < path0 - 2.5, `drift along the path ${path0.toFixed(1)} → ${meanH(tb, 480, 560).toFixed(1)}`);
  assert.ok(sim.carry.y + sim.carry.r <= TB_TOP + sim.carry.r * 0.4, 'rides on the snow, not inside the taskbar');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-3 * m0, 'picked-up snow is carried, not created or lost');
});

test('the snowball stops growing at full size', () => {
  const { sim } = deskSim();
  const p = new Pointer(sim);
  p.at(100, onDrift, false, false);
  p.at(100, onDrift, true, true);
  for (let i = 1; i <= 300; i++) p.at(100 + i * 4.5, onDrift, true, true);
  assert.ok(sim.carry.r <= ROLL_MAX_R + 1e-9);
  assert.ok(sim.carry.mass <= rollMaxMass() + 1e-6);
  assert.ok(sim.carry.r > ROLL_MAX_R - 0.5, `full size reached (${sim.carry.r.toFixed(1)})`);
});

test('release on the drift: the ball rests on the snow, then packs into it (mass kept)', () => {
  const { sim, tb } = deskSim();
  const p = new Pointer(sim);
  const m0 = accounted(sim);
  p.at(600, onDrift, false, false);
  p.at(600, onDrift, true, true);
  for (let i = 1; i <= 40; i++) p.at(600 + i * 3, onDrift, true, true);
  p.idle(20);                                       // cursor stops (no samples), still held
  p.at(720, onDrift, false, true);                  // slow release
  assert.equal(sim.carry.active, false);
  assert.equal(sim.balls.length, 1);
  const b = sim.balls[0];
  assert.equal(b.kind, BALL);
  assert.ok(b.roll && b.rolling, 'starts resting on the drift');
  const sy = TB_TOP - tb.h[colAt(tb, b.x)];
  assert.ok(Math.abs(b.y + b.r - sy) < 0.5, 'sits on top of the snow');
  p.idle(30);
  assert.equal(sim.balls.length, 1, 'stays a ball for a moment');
  p.idle(120);
  assert.equal(sim.balls.length, 0, 'then packs into the drift');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-3 * m0);
});

test('a flicked ball rolls along the drift before it stops', () => {
  const { sim } = deskSim();
  const p = new Pointer(sim);
  p.at(300, onDrift, false, false);
  p.at(300, onDrift, true, true);
  for (let i = 1; i <= 30; i++) p.at(300 + i * 8, onDrift, true, true);   // ~480 px/s
  p.at(548, onDrift, false, true);
  const b = sim.balls[0];
  assert.ok(b && b.rolling && b.vx > 100, `rolling at ${b?.vx.toFixed(0)} px/s`);
  const x0 = b.x;
  p.idle(60);
  assert.ok(b.x > x0 + 100, `rolled ${(b.x - x0).toFixed(0)} px`);
  p.idle(60 * 5);
  assert.equal(sim.balls.length, 0, 'came to rest and settled');
});

test('dropped from above a window ledge, the ball bursts into powder on the drift below', () => {
  const { sim, tb } = deskSim();
  const p = new Pointer(sim);
  const m0 = accounted(sim);
  p.at(800, onDrift, false, false);
  p.at(800, onDrift, true, true);
  for (let i = 1; i <= 40; i++) p.at(800 + i * 3, onDrift, true, true);
  // Lift it high above the taskbar and let go.
  for (let i = 1; i <= 20; i++) p.at(920, onDrift - i * 30, true, true);
  p.idle(20);
  p.at(920, onDrift - 600, false, true);
  const b = sim.balls[0];
  assert.ok(b && !b.rolling, 'falls');
  let burst = false;
  for (let i = 0; i < 120 && !burst; i++) { p.idle(1); burst = sim.balls.length !== 1 || !b.alive; }
  assert.ok(burst, 'hit the drift');
  assert.ok(sim.loose.n > 4, `burst into grains and powder (${sim.loose.n})`);
  p.idle(60 * 8);
  assert.equal(sim.loose.n, 0);
  assert.equal(sim.balls.length, 0);
  assert.ok(surfaceMass(tb) > 0);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'mass kept through the burst');
});

test('rollPickup: lowers the drift under the contact patch, nothing when not rolling or full', () => {
  const s = createSurface(1, 'taskbar', 0, 500, 400, 0);
  for (let c = 0; c < s.cols; c++) s.h[c] = 10;
  const r = 10, y = 500 - 10 - r * 0.7;
  assert.equal(rollPickup(s, 200, y, r, 0, 100), 0, 'resting ball');
  assert.equal(rollPickup(s, 200, y, r, 5, 0), 0, 'full ball');
  assert.equal(rollPickup(s, 200, 500 - 10 - r - 20, r, 5, 100), 0, 'ball above the snow');
  const got = rollPickup(s, 200, y, r, 5, 100);
  assert.ok(got > 0);
  assert.ok(s.h[colAt(s, 200)] < 10, 'centre column lowered');
  assert.equal(s.h[colAt(s, 230)], 10, 'outside the contact patch untouched');
  assert.ok(Math.abs(surfaceMass(s) + got - 10 * s.cols) < 1e-3, 'what is taken is what is carried');
  assert.ok(rollPickup(s, 200, y, r, 5, 0.25) <= 0.25 + 1e-9, 'never more than the room left');
  assert.ok(rollRadius(0) === ROLL_R0 && rollRadius(50) > rollRadius(10) && rollRadius(1e6) === ROLL_MAX_R);
});

// ── sweep ────────────────────────────────────────────────────────────────────
test('sweep: a moving cursor clears a path through a window-top drift and sprays powder', () => {
  const { sim } = deskSim();
  const s = addWindow(sim, 300, 500, 1100, 900);
  const p = new Pointer(sim);
  const m0 = accounted(sim);
  const before = meanH(s, 560, 840);
  let maxLoose = 0;
  for (let i = 0; i <= 40; i++) { p.at(500 + i * 10, s.top - 8, false, false); maxLoose = Math.max(maxLoose, sim.loose.n); }
  assert.ok(meanH(s, 560, 840) < before * 0.6, `path ${before.toFixed(1)} → ${meanH(s, 560, 840).toFixed(1)}`);
  assert.ok(maxLoose > 10, `powder and grains in the air (${maxLoose})`);
  assert.equal(sim.carry.active, false, 'moving over snow without a press never makes a snowball');
  p.idle(60 * 6);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'swept snow is moved, not destroyed');
});

test('sweep: the taskbar drift, vertical motion, and a parked cursor', () => {
  const { sim, tb } = deskSim();
  const p = new Pointer(sim);
  const before = meanH(tb, 790, 810);
  for (let i = 0; i <= 12; i++) p.at(800, TB_TOP - 40 + i * 3.5, false, false);   // straight down into it
  assert.ok(meanH(tb, 790, 810) < before - 1, 'parted by a downward stroke');
  p.idle(60 * 4);
  const h = meanH(tb, 770, 830);
  let launched = 0;
  for (let i = 0; i < 120; i++) { p.idle(1); launched = Math.max(launched, sim.loose.n); }   // parked: no samples arrive
  assert.ok(Math.abs(meanH(tb, 770, 830) - h) < 0.3, 'a parked cursor moves no snow');
  assert.equal(launched, 0, 'and throws none up');
});

test('sweep is off with the setting off (only the legacy ground push remains)', () => {
  const { sim } = deskSim({ cursorPlay: false });
  const s = addWindow(sim, 300, 500, 1100, 900);
  const p = new Pointer(sim);
  const before = meanH(s, 560, 840);
  for (let i = 0; i <= 40; i++) p.at(500 + i * 10, s.top - 8, false, false);
  assert.ok(Math.abs(meanH(s, 560, 840) - before) < 0.5);
});

test('falling flakes part around a moving cursor', () => {
  const sim = new SnowSim(seededRng(5));
  sim.setParams({ intensity: 100, speed: 38, windStrength: 0, windDirection: 0, accumulation: false, meltingEnabled: false, snowflakeSize: 50, snowDepth: 50 });
  sim.setViewport(1600, 1000);
  sim.setCursorPlay(true);
  for (let i = 0; i < 30; i++) sim.step(FIXED_DT);
  const near = (cx: number, cy: number) => {
    let n = 0;
    for (let i = 0; i < sim.flakes.n; i++) if (Math.hypot(sim.flakes.x[i] - cx, sim.flakes.y[i] - cy) < 22) n++;
    return n;
  };
  // Sweep a cursor back and forth across the middle of the screen.
  let t = 1, cleared = 0, base = 0;
  const ref = new SnowSim(seededRng(5));
  ref.setParams({ ...sim.params });
  ref.setViewport(1600, 1000);
  for (let i = 0; i < 30; i++) ref.step(FIXED_DT);
  for (let i = 0; i < 120; i++) {
    t += FIXED_DT;
    const x = 400 + (i % 60) * 13 * (Math.floor(i / 60) % 2 ? -1 : 1) + (Math.floor(i / 60) % 2 ? 780 : 0);
    sim.setPointer(x, 500, false, false, t);
    sim.step(FIXED_DT); ref.step(FIXED_DT);
    cleared += near(x, 500); base += (() => { let n = 0; for (let k = 0; k < ref.flakes.n; k++) if (Math.hypot(ref.flakes.x[k] - x, ref.flakes.y[k] - 500) < 22) n++; return n; })();
  }
  assert.ok(base > 20, `reference has flakes there (${base})`);
  assert.ok(cleared < base * 0.5, `cursor parts the snowfall (${cleared} vs ${base})`);
});
