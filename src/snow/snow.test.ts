// Run with: npm test   (Node's built-in runner, native TypeScript stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnowSim, type SnowSimParams } from './simulation.ts';
import { seededRng, FixedStepper } from './timestep.ts';
import {
  createSurface, buildCaps, deposit, reshape, surfaceMass, maxHeight, colAt, colX, ledgeProfile,
  END_TIP, endTaperCols,
  type Spill, type SnowSurface,
} from './surface.ts';
import { computeExposure, updateVisibility, driftReach } from './exposure.ts';
import { computeOcclusion } from '../data/occlusion.ts';
import { SNOW_COLORS, SETTLED_ALPHA, drawSurface } from './render.ts';
import { COLUMN, FIXED_DT, MAX_SUBSTEPS, REPOSE } from './constants.ts';
import { CHUNK } from './balls.ts';
import type { TrackedWindow } from '../hooks/useWindowTracker';

// ── helpers ──────────────────────────────────────────────────────────────────
function win(hwnd: number, left: number, top: number, right: number, bottom: number, zOrder: number, occluderOnly = false): TrackedWindow {
  return { hwnd, title: `w${hwnd}`, className: 'Test', left, top, right, bottom, isMinimized: false, isMaximized: false, zOrder, occluderOnly };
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

function sync(sim: SnowSim, tracked: TrackedWindow[], t = 0): void {
  const occ = computeOcclusion(tracked, 1);
  sim.syncWindows(
    occ.map(w => ({ id: w.hwnd, left: w.left, top: w.top, right: w.right, bottom: w.bottom, z: w.zOrder,
      cornerR: SnowSim.cornerRadiusFor(w.isMaximized), clip: w.edgeRects })),
    tracked.map(w => ({ x: w.left, y: w.top, w: w.right - w.left, h: w.bottom - w.top })),
    t,
  );
}

function fill(s: SnowSurface, v: number): void {
  for (let c = 0; c < s.cols; c++) { s.h[c] = v; s.fresh[c] = v; }
}

/** Mass balance: everything that exists + everything that left − everything that fell. */
function accounted(sim: SnowSim): number {
  const st = sim.stats;
  return sim.totalMass() + st.massLost + st.massRemoved + st.massMelted - st.massAdded;
}

function meanH(s: SnowSurface, x0: number, x1: number): number {
  let sum = 0, n = 0;
  for (let c = colAt(s, x0); c <= colAt(s, x1); c++) { sum += s.h[c]; n++; }
  return sum / n;
}

/** Minimal CanvasRenderingContext2D recorder for opacity checks. */
function mockCtx() {
  const fills: Array<{ colors: string[]; alpha: number }> = [];
  const strokes: Array<{ color: string; alpha: number }> = [];
  const ctx = {
    fillStyle: '' as unknown, strokeStyle: '' as unknown, globalAlpha: 1, lineWidth: 1,
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, closePath() {}, arc() {},
    createLinearGradient() {
      const g = { stops: [] as string[], addColorStop(_o: number, c: string) { g.stops.push(c); } };
      return g;
    },
    fill() {
      const fs = this.fillStyle as string | { stops: string[] };
      fills.push({ colors: typeof fs === 'string' ? [fs] : fs.stops, alpha: this.globalAlpha });
    },
    stroke() { strokes.push({ color: this.strokeStyle as string, alpha: this.globalAlpha }); },
  };
  return { ctx: ctx as unknown as CanvasRenderingContext2D, fills, strokes };
}

function isOpaque(color: string): boolean {
  if (/^#[0-9a-f]{6}$/i.test(color)) return true;
  const m = /^rgba\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*,\s*([\d.]+)\s*\)$/.exec(color);
  return m !== null && Number(m[1]) === 1;
}

// ── 1. Opacity ───────────────────────────────────────────────────────────────
test('settled snow palette and renderer are fully opaque', () => {
  assert.equal(SETTLED_ALPHA, 1);
  for (const [name, c] of Object.entries(SNOW_COLORS)) assert.ok(isOpaque(c), `${name} ${c} must be opaque`);

  const s = createSurface(1, 'window', 100, 300, 400, 8);
  s.clip = [{ x: 0, y: 0, w: 2000, h: 2000 }];
  buildCaps(s, 20, 0);
  for (const [height, freshFrac] of [[2, 1], [12, 0.5], [40, 0]] as const) {
    fill(s, height);
    for (let c = 0; c < s.cols; c++) s.fresh[c] = s.h[c] * freshFrac;
    const { ctx, fills, strokes } = mockCtx();
    drawSurface(ctx, s, 0);
    assert.ok(fills.length >= 2, 'body and fresh layer drawn');
    for (const f of fills) {
      assert.equal(f.alpha, 1, `fill alpha at height ${height}`);
      for (const col of f.colors) assert.ok(isOpaque(col), `fill colour ${col} at height ${height}`);
    }
    for (const st of strokes) { assert.equal(st.alpha, 1); assert.ok(isOpaque(st.color)); }
  }
});

// ── 2. Per-window identity ───────────────────────────────────────────────────
test('each window keeps its own persistent surface keyed by HWND', () => {
  const sim = makeSim();
  sync(sim, [win(101, 100, 200, 500, 600, 0), win(202, 600, 300, 900, 700, 1), win(303, 1000, 250, 1400, 650, 2)]);
  const a = sim.surfaces.get(101)!, b = sim.surfaces.get(202)!, c = sim.surfaces.get(303)!;
  assert.ok(a && b && c);
  deposit(a, 300, 50);
  assert.ok(surfaceMass(a) > 49.9);
  assert.equal(surfaceMass(b), 0);
  assert.equal(surfaceMass(c), 0);
  // Re-sync with changed z-order and list order: same objects, snow intact.
  sync(sim, [win(303, 1000, 250, 1400, 650, 0), win(101, 100, 200, 500, 600, 1), win(202, 600, 300, 900, 700, 2)], 1);
  assert.equal(sim.surfaces.get(101), a);
  assert.equal(sim.surfaces.get(202), b);
  assert.ok(Math.abs(surfaceMass(a) - 50) < 1e-3);
  assert.equal(a.z, 1);
});

// ── 3. Occlusion / visibility ────────────────────────────────────────────────
test('covered parts of a top edge are invisible, exposed parts visible', () => {
  // A (front) overlaps the middle of B's top edge.
  const occ = computeOcclusion([win(1, 400, 150, 800, 600, 0), win(2, 200, 300, 1000, 700, 1)], 1);
  const B = occ.find(w => w.hwnd === 2)!;
  const s = createSurface(2, 'window', 200, 300, 800, 8);
  updateVisibility(s, B.edgeRects);
  assert.equal(s.vis[colAt(s, 600)], 0, 'under A');
  assert.equal(s.vis[colAt(s, 300)], 1, 'left of A');
  assert.equal(s.vis[colAt(s, 900)], 1, 'right of A');
  assert.equal(B.edgeHidden, false);
});

// ── 4. Shelter ───────────────────────────────────────────────────────────────
function shelterPair(zA: number, zB: number) {
  // A higher (top 200), B lower (top 500); A's bottom is above B's edge.
  const tracked = [win(1, 400, 200, 800, 450, zA), win(2, 200, 500, 1000, 800, zB)].sort((p, q) => p.zOrder - q.zOrder);
  const occ = computeOcclusion(tracked, 1);
  const surf = occ.map(w => {
    const s = createSurface(w.hwnd, 'window', w.left, w.top, w.right - w.left, 8);
    s.z = w.zOrder;
    updateVisibility(s, w.edgeRects);
    return s;
  });
  return { A: surf.find(s => s.id === 1)!, B: surf.find(s => s.id === 2)!, all: surf };
}

test('a front window shelters the window behind it from vertical snowfall', () => {
  const { A, B, all } = shelterPair(0, 1);
  computeExposure(all, 0);
  assert.equal(B.exposure[colAt(B, 600)], 0, 'under A: sheltered');
  assert.equal(B.exposure[colAt(B, 300)], 1, 'outside A: open');
  assert.equal(B.exposure[colAt(B, 900)], 1, 'outside A: open');
  assert.equal(A.exposure[colAt(A, 600)], 1, 'A itself is open');
});

test('a window further back never shelters a window in front of it', () => {
  const { B, all } = shelterPair(1, 0);
  computeExposure(all, 0);
  assert.equal(B.exposure[colAt(B, 600)], 1);
});

test('wind shifts the sheltered region downwind', () => {
  const { B, all } = shelterPair(0, 1);
  computeExposure(all, 0.5);          // 0.5 px sideways per px of fall, dy = 300 → shift 150 px
  assert.equal(B.exposure[colAt(B, 430)], 1, 'upwind edge now exposed');
  assert.equal(B.exposure[colAt(B, 900)], 0, 'downwind of A now sheltered');
  assert.equal(B.exposure[colAt(B, 600)], 0, 'still sheltered');
  computeExposure(all, -0.5);
  assert.equal(B.exposure[colAt(B, 300)], 0, 'wind to the left shelters the left side');
  assert.equal(B.exposure[colAt(B, 780)], 1);
});

test('hidden columns get zero exposure', () => {
  const occ = computeOcclusion([win(1, 400, 150, 800, 600, 0), win(2, 200, 300, 1000, 700, 1)], 1);
  const surf = occ.map(w => { const s = createSurface(w.hwnd, 'window', w.left, w.top, w.right - w.left, 8); s.z = w.zOrder; updateVisibility(s, w.edgeRects); return s; });
  computeExposure(surf, 0);
  const B = surf.find(s => s.id === 2)!;
  assert.equal(B.exposure[colAt(B, 600)], 0);
});

// ── 5. Multiple simultaneous surfaces ───────────────────────────────────────
test('several windows accumulate at once; the sheltered part stays clear', () => {
  const sim = makeSim({ intensity: 100 });
  sync(sim, [win(1, 400, 200, 800, 450, 0), win(2, 200, 500, 1000, 800, 1), win(3, 1100, 300, 1500, 700, 2)]);
  for (let i = 0; i < 60 * 60; i++) sim.step(FIXED_DT);
  const A = sim.surfaces.get(1)!, B = sim.surfaces.get(2)!, C = sim.surfaces.get(3)!;
  const open = meanH(B, 230, 370), sheltered = meanH(B, 540, 660);
  assert.ok(meanH(A, 450, 750) > 1, `A accumulates (${meanH(A, 450, 750)})`);
  assert.ok(meanH(C, 1150, 1450) > 1, 'C accumulates');
  assert.ok(open > 1, `B exposed part accumulates (${open})`);
  assert.ok(sheltered < open * 0.15, `B sheltered part stays clear (${sheltered} vs ${open})`);
});

test('direct precipitation never reaches sheltered columns', () => {
  const sim = makeSim({ intensity: 100 });
  sim.flakesEnabled = false;               // isolate sub-pixel (direct) precipitation
  sync(sim, [win(1, 400, 200, 800, 450, 0), win(2, 200, 500, 1000, 800, 1)]);
  for (let i = 0; i < 60 * 60; i++) sim.step(FIXED_DT);
  const B = sim.surfaces.get(2)!;
  // Only the angle-of-repose slide of B's own exposed pile may creep over the
  // shelter boundary (a pile ≤ cap high spreads ≤ cap / (REPOSE·COLUMN) columns).
  const slideMarginPx = (B.capScale * 2 / (REPOSE * COLUMN)) * COLUMN;
  let deepMass = 0, nDeep = 0, sheltered = 0, exposed = 0;
  for (let c = 0; c < B.cols; c++) {
    if (!B.vis[c]) continue;
    if (B.exposure[c] > 0) { exposed += B.h[c]; continue; }
    sheltered += B.h[c];
    if (B.drift[c] > slideMarginPx) { deepMass += B.h[c]; nDeep++; }
  }
  assert.ok(nDeep > 100, `a deep sheltered band exists under A (${nDeep} columns)`);
  assert.equal(deepMass, 0, 'no direct snowfall under the front window');
  assert.ok(sheltered < exposed * 0.05, `only the slide margin holds snow (${sheltered} vs ${exposed})`);
  assert.ok(meanH(B, 230, 370) > 1, 'exposed part of B still accumulates');
  assert.ok(meanH(sim.surfaces.get(1)!, 450, 750) > 1, 'A accumulates');
});

test('wind-driven drift reaches only the shelter margin, scaled by wind', () => {
  assert.equal(driftReach(0, 0), 1);
  assert.ok(driftReach(20, 0) < 0.15, 'calm: 20 px under the overhang is mostly sheltered');
  assert.ok(driftReach(20, 1) > driftReach(20, 0) * 3, 'wind carries snow further in');
  assert.ok(driftReach(150, 1) < 0.1, 'even full wind does not fill a deep shelter');

  const sim = makeSim({ intensity: 100, windStrength: 70, windDirection: 100, snowDepth: 100 }, 5);
  sync(sim, [win(1, 400, 200, 800, 450, 0), win(2, 200, 500, 1000, 800, 1)]);
  sim.step(FIXED_DT);
  const B = sim.surfaces.get(2)!;
  // Attribute every deposit on B to its source, per column class.
  // Deep = over 70 px under A (A shelters exactly its own frame width now: no cornice past it).
  const cls = (c: number) => !B.vis[c] ? 'hidden' : B.exposure[c] > 0 ? 'open' : B.drift[c] < 16 ? 'margin' : B.drift[c] > 70 ? 'deep' : 'mid';
  const got: Record<string, Record<string, number>> = {};
  sim.onDeposit = (s, x, amount, source) => {
    if (s !== B) return;
    const k = cls(colAt(B, x));
    (got[k] ??= {})[source] = (got[k][source] ?? 0) + amount;
  };
  // Compare arrival rates before any column saturates (a full ledge stops accepting snow).
  for (let i = 0; i < 60 * 15; i++) sim.step(FIXED_DT);
  let saturated = 0;   // full-height ledge only: the small tips of the tapered ends fill first by design
  for (let c = 0; c < B.cols; c++) if (B.cap[c] >= B.capScale * 0.5 && B.h[c] >= B.cap[c] * 0.98) saturated++;
  assert.ok(saturated < B.cols * 0.02, `measured before saturation (${saturated} full columns)`);
  const n: Record<string, number> = {};
  for (let c = 0; c < B.cols; c++) n[cls(c)] = (n[cls(c)] ?? 0) + 1;
  const per = (k: string, src: string) => (got[k]?.[src] ?? 0) / (n[k] ?? 1);
  // Strong wind lets slow flakes reach further under A, so the fully sheltered band is narrower.
  assert.ok(n.deep >= 10 && n.margin > 0 && n.open > 0, JSON.stringify(n));
  // Direct snowfall: none in the deep shelter.
  assert.equal(per('deep', 'precip'), 0, 'no direct (sub-pixel) precipitation under the shelter');
  const fallOpen = per('open', 'flake') + per('open', 'precip');
  assert.ok(per('deep', 'flake') < fallOpen * 0.05, `falling flakes barely reach the deep shelter (${per('deep', 'flake')} vs open ${fallOpen})`);
  assert.ok(per('margin', 'flake') > per('deep', 'flake'), 'swaying flakes reach the margin more than the deep shelter');
  // Redistribution (snow falling off A, ledge saltation) is tracked separately and may reach anywhere.
  assert.ok(per('deep', 'loose') >= 0);
});

test('partial occlusion with three overlapping windows', () => {
  // A front: covers the middle of B's top edge (B hidden there) and shelters C's left part.
  // C rear: partially covered by B's body.
  const tracked = [win(1, 500, 150, 800, 520, 0), win(2, 300, 300, 1000, 700, 1), win(3, 900, 600, 1400, 900, 2)];
  const sim = makeSim({ intensity: 100 }, 9);
  sync(sim, tracked);
  for (let i = 0; i < 60 * 60; i++) sim.step(FIXED_DT);
  const A = sim.surfaces.get(1)!, B = sim.surfaces.get(2)!, C = sim.surfaces.get(3)!;
  for (let c = colAt(B, 520); c <= colAt(B, 780); c++) assert.equal(B.vis[c], 0, 'B hidden under A');
  // Hidden columns receive no precipitation; only B's own visible pile may
  // slide a few columns behind A's edge (never rendered — clipped by occlusion).
  for (let c = colAt(B, 550); c <= colAt(B, 750); c++) assert.equal(B.h[c], 0, `no snow deep in the hidden part of B (x=${colX(B, c)})`);
  assert.ok(!B.clip.some(r => r.x < 750 && r.x + r.w > 550 && r.y + r.h > B.top - 1 && r.y < B.top), 'hidden part is outside the render clip');
  for (let c = colAt(C, 910); c <= colAt(C, 990); c++) assert.equal(C.vis[c], 0, 'C hidden under B');
  assert.ok(meanH(A, 550, 750) > 1, 'A accumulates');
  assert.ok(meanH(B, 330, 480) > 1 && meanH(B, 820, 980) > 1, 'both exposed parts of B accumulate');
  assert.ok(meanH(C, 1050, 1380) > 1, 'exposed part of C accumulates');
});

// ── 6. Mass conservation during interaction ─────────────────────────────────
function playSim() {
  const sim = makeSim();
  sim.setPlay({ gatherSensitivity: 80, maxBallSize: 80, throwStrength: 70, throwSpeed: 70,
    impactIntensity: 90, trailEnabled: true, cursorIntensity: 90 }, true);
  sync(sim, [win(1, 300, 500, 1100, 900, 0)]);
  sim.step(FIXED_DT);
  const s = sim.surfaces.get(1)!;
  // An 18 px drift the way snowfall leaves it: never above the cap, so the tapered ends
  // start at rest instead of shedding the surplus while the test plays.
  for (let c = 0; c < s.cols; c++) { s.h[c] = Math.min(18, s.cap[c]); s.fresh[c] = s.h[c]; }
  return { sim, s };
}

test('pushing, gathering and throwing snow conserves mass', () => {
  const { sim, s } = playSim();
  const m0 = accounted(sim);
  let t = 1;
  // Hover push: sweep across the pile.
  for (let i = 0; i < 90; i++) { t += FIXED_DT; sim.setCursor(350 + i * 8, s.top - 10, t); sim.step(FIXED_DT); }
  // Gather a snowball and carve along the pile.
  assert.ok(sim.pointerDown(700, s.top - 15, t));
  for (let i = 0; i < 120; i++) { t += FIXED_DT; sim.pointerMove(700 + i, s.top - 12, t); sim.step(FIXED_DT); }
  assert.ok(sim.carry.mass > 5, `gathered ${sim.carry.mass}`);
  // Throw down onto the ground (fast release).
  sim.pointerMove(830, s.top - 40, t += 0.02);
  sim.pointerMove(860, s.top + 10, t += 0.05);
  sim.pointerUp(870, s.top + 20, t += 0.01);
  let sawChunks = false;
  for (let i = 0; i < 60 * 8; i++) {
    sim.step(FIXED_DT);
    if (sim.balls.some(b => b.kind === CHUNK)) sawChunks = true;
  }
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * Math.max(1, m0), `mass ${accounted(sim)} vs ${m0}`);
  assert.equal(sim.balls.length, 0, 'all snowballs and chunks settled');
  assert.equal(sim.loose.n, 0, 'all loose snow settled');
  assert.ok(sawChunks, 'impact fragmented the snowball');
  const ground = sim.surfaces.get(-2)!;
  assert.ok(surfaceMass(ground) > 1, 'thrown snow built a pile on the ground');
});

test('a parked cursor stops ploughing (no endless trench or spill cascade)', () => {
  const { sim, s } = playSim();
  let t = 1;
  // Fast sweep that ends over the ledge, then the cursor stays still: the
  // platform sends no further samples while the mouse does not move.
  for (let i = 0; i < 60; i++) { t += FIXED_DT; sim.setCursor(400 + i * 10, s.top - 10, t); sim.step(FIXED_DT); }
  for (let i = 0; i < 180; i++) sim.step(FIXED_DT);          // let the sweep's own grains and puffs land
  assert.deepEqual(sim.cursorVelocity(), [0, 0], 'a cursor at rest has no velocity');
  const x = sim.cursorX;
  const before = meanH(s, x - 60, x + 60);
  const lost0 = sim.stats.massLost;
  let grains = 0;
  for (let i = 0; i < 60 * 10; i++) { sim.step(FIXED_DT); grains = Math.max(grains, sim.loose.n); }
  const after = meanH(s, x - 60, x + 60);
  assert.ok(Math.abs(after - before) < 0.5, `snow under the parked cursor ${before.toFixed(2)} → ${after.toFixed(2)}`);
  assert.equal(grains, 0, 'no snow is launched while the cursor rests');
  assert.equal(sim.stats.massLost, lost0, 'nothing spills away');
});

/** Push, carve, throw and drop: the whole displaced-snow lifecycle. */
function playRound(sim: SnowSim, s: SnowSurface): number {
  let t = 1;
  for (let i = 0; i < 90; i++) { t += FIXED_DT; sim.setCursor(350 + i * 8, s.top - 10, t); sim.step(FIXED_DT); }
  sim.pointerDown(700, s.top - 15, t);
  for (let i = 0; i < 120; i++) { t += FIXED_DT; sim.pointerMove(700 + i, s.top - 12, t); sim.step(FIXED_DT); }
  sim.pointerMove(830, s.top - 40, t += 0.02);
  sim.pointerMove(860, s.top + 10, t += 0.05);
  sim.pointerUp(870, s.top + 20, t += 0.01);
  sim.pointerDown(450, s.top - 15, t += 0.5);
  for (let i = 0; i < 60; i++) { t += FIXED_DT; sim.pointerMove(450, s.top - 12, t); sim.step(FIXED_DT); }
  sim.pointerUp(450, s.top - 12, t + 0.3);
  return t;
}

function activity(sim: SnowSim, seconds: number): number {
  const snap = sim.surfaceList.map(x => Float32Array.from(x.h));
  for (let i = 0; i < 60 * seconds; i++) sim.step(FIXED_DT);
  let d = 0;
  sim.surfaceList.forEach((x, k) => { for (let c = 0; c < x.cols; c++) d += Math.abs(x.h[c] - snap[k][c]); });
  return d;
}

test('displaced snow reaches a stable, settled state (deterministic)', () => {
  const { sim, s } = playSim();
  const m0 = accounted(sim);
  playRound(sim, s);
  let settledAt = -1;
  for (let i = 0; i < 60 * 30; i++) {
    sim.step(FIXED_DT);
    if (settledAt < 0 && sim.loose.n === 0 && sim.balls.length === 0 && !sim.carry.active) settledAt = i;
  }
  assert.ok(settledAt >= 0, 'every grain, puff, chunk and snowball came to rest');
  assert.ok(settledAt < 60 * 15, `settled within 15 s (${(settledAt / 60).toFixed(1)} s)`);
  assert.equal(sim.physics.bodyCount, 0);
  const moved = activity(sim, 3);
  assert.ok(moved < 0.002 * sim.totalMass(), `heightfields at rest (moved ${moved} of ${sim.totalMass()})`);
  assert.equal(sim.loose.n, 0, 'no new particles while at rest (no perpetual avalanches)');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'and no snow was destroyed to get there');
});

test('a slow release drops the snowball and builds a pile', () => {
  const { sim, s } = playSim();
  const m0 = accounted(sim);
  let t = 1;
  sim.pointerDown(500, s.top - 15, t);
  for (let i = 0; i < 90; i++) { t += FIXED_DT; sim.pointerMove(500, s.top - 12, t); sim.step(FIXED_DT); }
  const carried = sim.carry.mass;
  sim.pointerUp(500, s.top - 12, t + 0.2);          // no velocity → drop
  for (let i = 0; i < 120; i++) sim.step(FIXED_DT);
  assert.ok(carried > 5);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * Math.max(1, m0));
  assert.ok(sim.surfaces.get(1)!.h[colAt(s, 500)] > 0, 'dropped snow back on the window');
});

// ── 7. Window ends ───────────────────────────────────────────────────────────
// A window drift ends the way the Mac Dock's does (1.0.2): it thins out over a soft
// shoulder to a small rounded tip that rests on the frame. No cornice past the frame,
// no corner mound, nothing hanging over the side that could break off.
test('a window ledge covers exactly the frame; the base follows its rounded corners', () => {
  const s = createSurface(1, 'window', 100, 300, 400, 8);
  assert.equal(s.cols, 200, 'one column per 2 px of frame, none beyond it');
  assert.equal(colX(s, 0) - COLUMN / 2, 100);
  assert.equal(colX(s, s.cols - 1) + COLUMN / 2, 500);
  assert.equal(colAt(s, 99), -1, 'left of the frame is off the ledge');
  assert.equal(colAt(s, 500), s.cols, 'right of the frame is off the ledge');
  const mid = s.cols >> 1;
  assert.equal(s.base[mid], 0, 'flat top in the middle');
  assert.ok(s.base[0] > s.base[2] && s.base[2] > 0 && s.base[4] === 0, 'base follows the 8 px rounded corner');
  for (let c = 0; c < s.cols; c++) assert.equal(s.base[c], s.base[s.cols - 1 - c], 'both corners alike');
  const square = createSurface(2, 'window', 0, 0, 1600, 0);
  assert.ok(square.base.every(b => b === 0), 'a maximized window has square corners');
  assert.equal(SnowSim.cornerRadiusFor(false), 8, 'Windows 11');
  assert.equal(SnowSim.cornerRadiusFor(false, true), 10, 'macOS');
  assert.equal(SnowSim.cornerRadiusFor(true), 0);
  assert.equal(SnowSim.cornerRadiusFor(true, true), 0);
});

test('window drift ends taper to a small rounded tip; the middle keeps the full ledge', () => {
  const maxH = 20;
  for (const w of [1200, 400, 160, 60]) {
    const s = createSurface(1, 'window', 0, 500, w, 8);
    buildCaps(s, maxH, 0);
    const n = s.cols, L = endTaperCols(s, maxH);
    for (const end of [0, n - 1]) assert.ok(s.cap[end] <= 3 && s.cap[end] > 1, `w${w} end ${end}: ${s.cap[end]}`);
    // Rises steadily over the taper (its last part blends into the ledge's own waves).
    for (let i = 1; i < Math.min(L * 0.7, n >> 1); i++) {
      assert.ok(s.cap[i] > s.cap[i - 1], `w${w} left end rises at ${i}`);
      assert.ok(s.cap[n - 1 - i] > s.cap[n - i], `w${w} right end rises at ${i}`);
    }
    let steep = 0;
    for (let c = 1; c < n; c++) steep = Math.max(steep, Math.abs(s.cap[c] - s.cap[c - 1]));
    assert.ok(steep < 0.8 * 2 * 0.7, `w${w}: never steeper than snow holds (${steep.toFixed(2)} px per column)`);
    assert.ok(s.cap.every(v => v <= maxH * 1.2), `w${w}: no corner mound above the drift`);
  }
  const wide = createSurface(1, 'window', 0, 500, 1200, 8);
  buildCaps(wide, maxH, 0);
  const mid = wide.cols >> 1;
  assert.equal(wide.cap[mid], Math.fround(ledgeProfile(mid, maxH)), 'the middle is the full drift (as before)');
  assert.ok(endTaperCols(wide, maxH) * COLUMN <= 80, `the taper is short on a wide window (${endTaperCols(wide, maxH) * COLUMN} px)`);
  // A narrow window has no room for a tall drift with gentle ends: it holds a lower dome.
  const narrow = createSurface(2, 'window', 0, 500, 120, 8);
  buildCaps(narrow, maxH, 0);
  const top = Math.max(...Array.from(narrow.cap));
  assert.ok(top > 8 && top < maxH, `narrow window drift ${top.toFixed(1)} px`);
});

test('wind scours the windward end of a window into a longer, lower taper', () => {
  const s = createSurface(1, 'window', 0, 500, 800, 8);
  const ends = () => {
    let L = 0, R = 0;
    for (let k = 0; k < 50; k++) { L += s.cap[k]; R += s.cap[s.cols - 1 - k]; }
    return { L, R };
  };
  buildCaps(s, 20, 0);
  const calm = ends();
  assert.ok(Math.abs(calm.L - calm.R) / calm.L < 0.15, `calm: both ends alike (${calm.L.toFixed(0)}, ${calm.R.toFixed(0)})`);
  buildCaps(s, 20, 1);    // wind to the right: the left end is windward
  const right = ends();
  assert.ok(right.L < right.R * 0.8, `windward end lower (${right.L.toFixed(0)} vs ${right.R.toFixed(0)})`);
  assert.ok(Math.abs(right.R - calm.R) < 1e-3, 'the leeward end keeps its shape');
  assert.ok(s.cap[0] <= 3 && s.cap[s.cols - 1] <= 3, 'both still end in a small tip');
  buildCaps(s, 20, -1);
  const left = ends();
  assert.ok(left.R < left.L * 0.8, 'reversed wind reverses it');
});

test('cap profile never demands a slope steeper than the angle of repose', () => {
  for (const [w, maxH, wind] of [[400, 20, 0], [400, 20, 1], [120, 30, -1], [2400, 86, 0.5], [1536, 24, 0]] as const) {
    const s = createSurface(1, w === 1536 ? 'taskbar' : 'window', 0, 500, w, 8);
    buildCaps(s, maxH, wind);
    for (let c = 0; c < s.cols - 1; c++) {
      assert.ok(Math.abs(s.cap[c] - s.cap[c + 1]) <= REPOSE * COLUMN, `w${w} H${maxH} wind${wind} column ${c}`);
    }
  }
});

test('wind transport builds the larger drift at the downwind corner', () => {
  const zoneMass = (dir: number) => {
    const sim = makeSim({ intensity: 100, windStrength: 80, windDirection: dir }, 3);
    sync(sim, [win(1, 400, 400, 1000, 800, 0)]);
    for (let i = 0; i < 60 * 90; i++) sim.step(FIXED_DT);
    const s = sim.surfaces.get(1)!;
    const z = 40;
    let L = 0, R = 0;
    for (let k = 0; k < z; k++) { L += s.h[k]; R += s.h[s.cols - 1 - k]; }
    return { L, R };
  };
  const right = zoneMass(100), left = zoneMass(-100);
  assert.ok(right.R > right.L * 1.15, `wind → right: right corner ${right.R} vs left ${right.L}`);
  assert.ok(left.L > left.R * 1.15, `wind → left: left corner ${left.L} vs right ${left.R}`);
});

test('under heavy snow window drifts settle into the tapered shape: small tips, nothing past the frame', () => {
  const sim = makeSim({ intensity: 100 });
  const tracked = [win(1, 200, 500, 1000, 800, 0), win(2, 1100, 400, 1240, 700, 1),
    { ...win(3, 1300, 300, 1600, 1000, 2), isMaximized: true }];
  sync(sim, tracked);
  for (let i = 0; i < 60 * 90; i++) sim.step(FIXED_DT);
  for (const id of [1, 2, 3]) {
    const s = sim.surfaces.get(id)!;
    const n = s.cols;
    assert.equal(n * COLUMN, s.width, `window ${id}: no column beyond the frame`);
    assert.ok(maxHeight(s) > 8, `window ${id}: the drift built up (${maxHeight(s).toFixed(1)})`);
    for (const end of [0, 1, n - 2, n - 1]) assert.ok(s.h[end] <= 3, `window ${id} column ${end} is a small tip (${s.h[end].toFixed(2)})`);
    let steep = 0;
    for (let c = 1; c < n; c++) steep = Math.max(steep, Math.abs(s.h[c] - s.h[c - 1]));
    assert.ok(steep <= 0.8 * 2 + 0.5, `window ${id}: no cliff anywhere (${steep.toFixed(2)} px per column)`);
  }
  const wide = sim.surfaces.get(1)!;
  assert.ok(meanH(wide, 500, 700) > 0.6 * wide.capScale, `the middle holds a full drift (${meanH(wide, 500, 700).toFixed(1)})`);
  assert.ok(Math.abs(accounted(sim)) < 1e-2 * Math.max(1, sim.totalMass()), 'mass accounted');
});

test('snow loaded past the taper slides off the ends as small grains (mass conserved)', () => {
  const sim = makeSim();
  sync(sim, [win(1, 300, 500, 900, 800, 0)]);
  sim.step(FIXED_DT);
  const s = sim.surfaces.get(1)!;
  // A full ledge plus a heavy extra load right at both ends (wind, Snow Play, a resize).
  for (let c = 0; c < s.cols; c++) { s.h[c] = s.cap[c]; s.fresh[c] = s.h[c]; }
  for (const x of [303, 310, 890, 897]) deposit(s, x, s.capScale * 3);
  const m0 = accounted(sim);
  let grains = 0, maxGrain = 0, chunks = 0;
  for (let i = 0; i < 60 * 8; i++) {
    sim.step(FIXED_DT);
    grains = Math.max(grains, sim.loose.n);
    for (let k = 0; k < sim.loose.n; k++) maxGrain = Math.max(maxGrain, sim.loose.mass[k]);
    chunks = Math.max(chunks, sim.balls.length);
  }
  assert.ok(grains > 0, 'the surplus fell off as grains');
  assert.equal(chunks, 0, 'no chunk breaks off');
  assert.ok(maxGrain < s.capScale, `grains stay small (largest ${maxGrain.toFixed(2)})`);
  for (const end of [0, 1, s.cols - 2, s.cols - 1]) assert.ok(s.h[end] <= 3, `column ${end} back to a small tip (${s.h[end].toFixed(2)})`);
  assert.ok(surfaceMass(sim.surfaces.get(-2)!) > 0 || sim.stats.massLost > 0, 'it landed below');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'nothing created or destroyed');
});

test('a snowball gathered on a window drift takes that snow away; rolled off the end it falls', () => {
  const { sim, s } = playSim();
  for (let i = 0; i < 60 * 3; i++) sim.step(FIXED_DT);
  const m0 = accounted(sim), w0 = surfaceMass(s);
  let t = 1;
  assert.ok(sim.pointerDown(900, s.top - 15, t));
  for (let i = 0; i < 90; i++) { t += FIXED_DT; sim.pointerMove(900 + i, s.top - 12, t); sim.step(FIXED_DT); }
  const carried = sim.carry.mass;
  assert.ok(carried > 5, `gathered ${carried.toFixed(1)}`);
  assert.ok(surfaceMass(s) < w0 - carried * 0.9, 'the window drift gave it up');
  // Flick it along the ledge toward the right end.
  sim.pointerMove(1010, s.top - 14, t += 0.03);
  sim.pointerMove(1060, s.top - 14, t += 0.03);
  sim.pointerUp(1080, s.top - 14, t += 0.01);
  for (let i = 0; i < 60 * 12; i++) sim.step(FIXED_DT);
  assert.equal(sim.balls.length, 0, 'nothing stuck at the end of the ledge');
  assert.equal(sim.loose.n, 0);
  assert.ok(surfaceMass(sim.surfaces.get(-2)!) > 1, 'it went over the end and down to the ground');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, `mass ${accounted(sim)} vs ${m0}`);
});

// ── 8. Move / resize ─────────────────────────────────────────────────────────
test('moving a window keeps its snow attached in local coordinates', () => {
  const s = createSurface(1, 'window', 100, 300, 400, 8);
  deposit(s, 250, 30);
  const before = Array.from(s.h);
  const spills: Spill[] = [];
  reshape(s, 700, 120, 400, 8, spills);
  assert.deepEqual(Array.from(s.h), before);
  assert.equal(spills.length, 0);
  assert.ok(s.h[colAt(s, 850)] > 0, 'pile moved with the window (250 → 850)');
});

test('resizing re-maps snow by world position and conserves mass', () => {
  const s = createSurface(1, 'window', 100, 300, 400, 8);
  for (const x of [130, 250, 420, 480]) deposit(s, x, 20);
  const m0 = surfaceMass(s);
  const hAt250 = s.h[colAt(s, 250)];
  const spills: Spill[] = [];
  reshape(s, 200, 300, 200, 8, spills);   // left edge moved right, narrower
  const kept = surfaceMass(s);
  const spilled = spills.reduce((a, p) => a + p.mass, 0);
  assert.ok(Math.abs(kept + spilled - m0) < 1e-3, `kept ${kept} + spilled ${spilled} = ${m0}`);
  assert.ok(Math.abs(s.h[colAt(s, 250)] - hAt250) < 1e-6, 'snow stays at the same world x');
  assert.ok(spills.some(p => p.x < 200) && spills.some(p => p.x > 400), 'unsupported snow at both ends falls');
  assert.equal(colX(s, 0), 201);
});

test('a full window drift re-tapers after a resize; a fast move drops some snow, a slow one none', () => {
  const sim = makeSim();
  sync(sim, [win(1, 300, 500, 1100, 900, 0)]);
  sim.step(FIXED_DT);
  const s = sim.surfaces.get(1)!;
  for (let c = 0; c < s.cols; c++) { s.h[c] = s.cap[c]; s.fresh[c] = s.h[c]; }
  const m0 = accounted(sim);
  // Narrower from the left: the old middle is now right at the new left end.
  sync(sim, [win(1, 500, 500, 1100, 900, 0)], 1);
  for (let i = 0; i < 60 * 6; i++) sim.step(FIXED_DT);
  assert.equal(s.cols * COLUMN, 600);
  for (const end of [0, 1, s.cols - 2, s.cols - 1]) assert.ok(s.h[end] <= 3, `column ${end} tapered again (${s.h[end].toFixed(2)})`);
  assert.ok(meanH(s, 700, 900) > 0.6 * s.capScale, 'the middle keeps its drift');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'what no longer fits falls, nothing vanishes');
  // A slow drag keeps the snow; a fast jerk sheds part of it.
  const slow0 = surfaceMass(s);
  let t = 2;
  for (let i = 1; i <= 30; i++) { t += 0.016; sync(sim, [win(1, 500 + i, 500, 1100 + i, 900, 0)], t); sim.step(FIXED_DT); }
  assert.ok(surfaceMass(s) > slow0 * 0.99, 'a slow move keeps the drift on the window');
  const fast0 = surfaceMass(s);
  for (let i = 1; i <= 10; i++) { t += 0.016; sync(sim, [win(1, 530 + i * 60, 500 - i * 10, 1130 + i * 60, 900 - i * 10, 0)], t); sim.step(FIXED_DT); }
  assert.ok(surfaceMass(s) < fast0 * 0.8, `a fast move drops snow (${surfaceMass(s).toFixed(0)} of ${fast0.toFixed(0)})`);
  for (let i = 0; i < 60 * 8; i++) sim.step(FIXED_DT);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'mass accounted through the moves');
});

test('closing a window releases its visible snow (mass accounted)', () => {
  const sim = makeSim();
  sync(sim, [win(1, 300, 400, 700, 800, 0)]);
  sim.step(FIXED_DT);
  fill(sim.surfaces.get(1)!, 10);
  const m0 = accounted(sim);
  sync(sim, [], 1);
  assert.equal(sim.surfaces.has(1), false);
  assert.ok(sim.loose.n > 0, 'snow falls as grains');
  for (let i = 0; i < 240; i++) sim.step(FIXED_DT);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0);
});

// ── 8b. Large-window suspension (Task 037) ───────────────────────────────────
test('suspension freezes window snow exactly, keeps the taskbar drift and adds nothing; resume continues', () => {
  const sim = makeSim({ intensity: 95, windStrength: 40, windDirection: 30, meltingEnabled: true });
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  sync(sim, [win(1, 300, 400, 900, 700, 0), win(2, 1000, 300, 1400, 500, 1)]);
  for (let i = 0; i < 60 * 20; i++) sim.step(FIXED_DT);
  const surf = [sim.surfaces.get(1)!, sim.surfaces.get(2)!];
  const tb = sim.surfaces.get(-1)!;
  assert.ok(surfaceMass(surf[0]) > 50 && surfaceMass(tb) > 5, 'snow built up before the large window appeared');
  const snap = surf.map(s => Float32Array.from(s.h));
  const tb0 = surfaceMass(tb);
  const added0 = sim.stats.massAdded;
  sim.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);           // the whole monitor
  assert.ok(sim.isSurfaceSuspended(surf[0]) && sim.isSurfaceSuspended(surf[1]) && !sim.isSurfaceSuspended(tb));
  assert.ok(sim.isFullySuspended(), 'one monitor = the whole overlay');
  const flakeY = Float32Array.from(sim.flakes.y.subarray(0, sim.flakes.n));
  for (let i = 0; i < 60 * 30; i++) sim.step(FIXED_DT);
  assert.deepEqual(Float32Array.from(sim.flakes.y.subarray(0, sim.flakes.n)), flakeY, 'hidden flakes are not simulated (no CPU spent)');
  surf.forEach((s, k) => assert.deepEqual(Float32Array.from(s.h), snap[k], `window ${k + 1} snow is exactly preserved`));
  assert.equal(sim.stats.massAdded, added0, 'no new snow while suspended');
  assert.ok(surfaceMass(tb) >= tb0 - 1e-3 && surfaceMass(tb) > 5, 'taskbar drift stays');
  assert.equal(sim.pointerDown(600, 390, 1), false, 'no Snow Play input under the large window');
  sim.setSuspended([]);
  for (let i = 0; i < 60 * 10; i++) sim.step(FIXED_DT);
  assert.ok(sim.stats.massAdded > added0, 'snowfall resumes');
  assert.ok(surfaceMass(surf[0]) >= snap[0].reduce((a, v) => a + v, 0) - 1, 'previous snow is still there');
});

test('a maximized window (frame above the screen top) is frozen too and collects no hidden snow', () => {
  const sim = makeSim({ intensity: 95 });
  // Maximized: the frame starts 3 CSS px above the monitor, like a real maximized window at 250 %.
  sync(sim, [win(1, -3, -3, 1603, 912, 0)]);
  for (let i = 0; i < 60 * 3; i++) sim.step(FIXED_DT);
  const s = sim.surfaces.get(1)!;
  sim.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);
  assert.ok(sim.isSurfaceSuspended(s), 'ledge above the region top still belongs to that monitor');
  const m0 = surfaceMass(s), added0 = sim.stats.massAdded;
  for (let i = 0; i < 60 * 10; i++) sim.step(FIXED_DT);
  assert.equal(surfaceMass(s), m0, 'no hidden accumulation on the large window itself');
  assert.equal(sim.stats.massAdded, added0);
});
test('suspension is per region: a window outside the suspended monitor keeps snowing', () => {
  const sim = makeSim({ intensity: 95 });
  sync(sim, [win(1, 100, 400, 500, 700, 0), win(2, 1000, 400, 1400, 700, 1)]);
  for (let i = 0; i < 60 * 5; i++) sim.step(FIXED_DT);
  const a = sim.surfaces.get(1)!, b = sim.surfaces.get(2)!;
  sim.setSuspended([{ x: 0, y: 0, w: 800, h: 1000 }]);              // left "monitor" only
  const ma = surfaceMass(a), mb = surfaceMass(b);
  for (let i = 0; i < 60 * 10; i++) sim.step(FIXED_DT);
  assert.equal(surfaceMass(a), ma, 'suspended monitor: frozen');
  assert.ok(surfaceMass(b) > mb + 5, 'other monitor: still accumulating');
});

// ── 8c. Snow Play tools (Task 037) ───────────────────────────────────────────
function shovelSim(brushSize = 40) {
  const { sim, s } = playSim();
  sim.setPlay({ gatherSensitivity: 80, maxBallSize: 80, throwStrength: 70, throwSpeed: 70,
    impactIntensity: 90, trailEnabled: true, cursorIntensity: 90, tool: 'shovel', brushSize }, true);
  for (let i = 0; i < 60 * 3; i++) sim.step(FIXED_DT);          // let the filled ledge settle
  return { sim, s };
}

test('shovel: dragging clears a path and banks the snow in a pile at the edge (mass conserved)', () => {
  const { sim, s } = shovelSim();
  const m0 = accounted(sim);
  const before = meanH(s, 560, 640);
  const hover0 = meanH(s, 400, 640);
  let t = 1;
  // Hover first: the shovel never ploughs without the button.
  for (let i = 0; i < 30; i++) { t += FIXED_DT; sim.pointerMove(400 + i * 8, s.top - 8, t); sim.step(FIXED_DT); }
  assert.ok(Math.abs(meanH(s, 400, 640) - hover0) < 0.2, 'hovering does not move snow');
  assert.ok(sim.pointerDown(500, s.top - 8, t), 'press starts shovelling');
  assert.equal(sim.carry.active, false, 'the shovel never gathers a snowball');
  for (let i = 0; i < 40; i++) { t += FIXED_DT; sim.pointerMove(500 + i * 4, s.top - 8, t); sim.step(FIXED_DT); }
  sim.pointerUp(660, s.top - 8, t);
  for (let i = 0; i < 60 * 6; i++) sim.step(FIXED_DT);
  const path = meanH(s, 560, 640);
  assert.ok(path < before * 0.5, `path cleared ${before.toFixed(1)} → ${path.toFixed(1)}`);
  const pile = Math.max(...Array.from(s.h.slice(colAt(s, 680), colAt(s, 820))));
  assert.ok(pile > 18 + 3, `snow banked ahead of the brush (peak ${pile.toFixed(1)})`);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, `mass ${accounted(sim)} vs ${m0}`);
  assert.equal(sim.loose.n, 0, 'powder and clumps settled');
});

test('shovel: a held but resting brush does not dig; larger brushes clear wider paths', () => {
  const widths: number[] = [];
  for (const size of [10, 90]) {
    const { sim, s } = shovelSim(size);
    let t = 1;
    const rest0 = meanH(s, 600, 800);
    sim.pointerDown(700, s.top - 8, t);
    for (let i = 0; i < 120; i++) { t += FIXED_DT; sim.step(FIXED_DT); }      // held, no movement
    assert.ok(Math.abs(meanH(s, 600, 800) - rest0) < 0.2, 'resting brush leaves snow alone');
    for (let i = 0; i < 12; i++) { t += FIXED_DT; sim.pointerMove(700 + i * 6, s.top - 8, t); sim.step(FIXED_DT); }
    sim.pointerUp(772, s.top - 8, t);
    let cleared = 0;
    for (let c = 0; c < s.cols; c++) if (s.vis[c] && s.h[c] < rest0 * 0.5) cleared++;
    widths.push(cleared);
  }
  assert.ok(widths[1] > widths[0] * 1.8, `brush size widens the path (${widths.join(' vs ')} columns)`);
});

test('shovel pushes snow off the end of a ledge as falling clumps (nothing deleted)', () => {
  const { sim, s } = shovelSim(50);
  const m0 = accounted(sim);
  let t = 1;
  sim.pointerDown(950, s.top - 8, t);
  for (let i = 0; i < 40; i++) { t += FIXED_DT; sim.pointerMove(950 + i * 6, s.top - 8, t); sim.step(FIXED_DT); }
  sim.pointerUp(1190, s.top - 8, t);
  assert.ok(sim.loose.n > 0, 'snow falls off the edge');
  for (let i = 0; i < 60 * 8; i++) sim.step(FIXED_DT);
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0);
  assert.ok(surfaceMass(sim.surfaces.get(-2)!) > 1, 'it landed on the ground below');
});

// ── 9. Fixed timestep ────────────────────────────────────────────────────────
test('fixed-timestep stepper is independent of the display frame rate', () => {
  const count = (frameDt: number, seconds: number) => {
    const st = new FixedStepper();
    let n = 0;
    for (let t = 0; t < seconds - 1e-9; t += frameDt) n += st.advance(frameDt, () => {});
    return n;
  };
  for (const fps of [30, 60, 75, 144, 240]) {
    const n = count(1 / fps, 2);
    assert.ok(Math.abs(n - 120) <= 1, `${fps} fps → ${n} steps`);
  }
  const st = new FixedStepper();
  assert.equal(st.advance(5, () => {}), MAX_SUBSTEPS, 'long stall is capped');
  assert.ok(st.accumulator < FIXED_DT, 'no spiral of death');
});

test('simulation result depends on step count, not frame pacing', () => {
  const run = (fps: number) => {
    const sim = makeSim({ intensity: 90, windStrength: 60, windDirection: 40 }, 7);
    sync(sim, [win(1, 300, 400, 900, 700, 0)]);
    const st = new FixedStepper();
    while (sim.stats.steps < 900) st.advance(Math.min(1 / fps, (900 - sim.stats.steps) * FIXED_DT), dt => sim.step(dt));
    return { mass: sim.totalMass(), steps: sim.stats.steps };
  };
  const a = run(30), b = run(144);
  assert.equal(a.steps, b.steps);
  assert.equal(a.mass, b.mass);
  assert.ok(Number.isFinite(a.mass) && a.mass > 0);
});

// ── 10. Rapier backend ───────────────────────────────────────────────────────
test('Rapier backend: thrown snowball collides, fragments and conserves mass', async () => {
  const { createRapierPhysics } = await import('./rapierPhysics.ts');
  const { sim, s } = playSim();
  const ph = await createRapierPhysics();
  sim.setPhysics(ph);
  assert.match(ph.name, /^rapier2d/);
  const m0 = accounted(sim);
  let t = 1;
  sim.pointerDown(700, s.top - 15, t);
  for (let i = 0; i < 90; i++) { t += FIXED_DT; sim.pointerMove(700, s.top - 12, t); sim.step(FIXED_DT); }
  sim.pointerMove(730, s.top - 40, t += 0.02);
  sim.pointerMove(760, s.top + 10, t += 0.05);
  sim.pointerUp(770, s.top + 20, t += 0.01);
  let peakBodies = 0;
  for (let i = 0; i < 60 * 15; i++) { sim.step(FIXED_DT); peakBodies = Math.max(peakBodies, ph.bodyCount); }
  assert.ok(peakBodies >= 3, `snowball fragmented into rigid chunks (peak ${peakBodies} bodies)`);
  assert.equal(sim.balls.length, 0, 'bodies settled');
  assert.equal(ph.bodyCount, 0, 'Rapier world holds no leftover bodies');
  assert.equal(sim.loose.n, 0, 'loose snow settled');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, `mass ${accounted(sim)} vs ${m0}`);
  // A second round reuses the same world without leaking.
  playRound(sim, s);
  for (let i = 0; i < 60 * 15; i++) sim.step(FIXED_DT);
  assert.equal(ph.bodyCount, 0, 'no leak after a second round');
  ph.dispose();
});

test('a Mac Dock ground follows its rounded ends; a Windows taskbar stays square', () => {
  const dock = createSurface(-1, 'taskbar', 400, 900, 700, 16);
  assert.equal(dock.cornerR, 16);
  assert.ok(dock.base[0] > 8, 'the first column sits lower, where the Dock curves away');
  assert.ok(dock.base[dock.cols - 1] > 8, 'and the last');
  assert.equal(dock.base[Math.floor(dock.cols / 2)], 0, 'the middle is the flat top');
  const bar = createSurface(-1, 'taskbar', 0, 952, 1600, 0);
  assert.ok(bar.base.every(b => b === 0), 'a square taskbar has a flat ledge');
  const sim = new SnowSim();
  sim.setTaskbar({ left: 400, top: 900, right: 1100, bottom: 982 }, 16);
  assert.equal(sim.surfaces.get(-1)?.cornerR, 16);
  sim.setTaskbar({ left: 380, top: 900, right: 1120, bottom: 982 }, 16);
  assert.equal(sim.surfaces.get(-1)?.cornerR, 16, 'kept when the Dock grows');
});

test('the Mac Dock drift thins out to a small rounded tip at both ends; the Windows taskbar is unchanged', () => {
  const maxH = 27;
  const dock = createSurface(-1, 'taskbar', 400, 900, 700, 16);
  buildCaps(dock, maxH, 0);
  const n = dock.cols, L = endTaperCols(dock, maxH);
  assert.ok(L * 2 >= 60 && L * 2 <= 130, `taper ${L * 2} px`);
  for (const end of [0, n - 1]) assert.ok(dock.cap[end] <= END_TIP && dock.cap[end] > 1, `end ${end}: ${dock.cap[end]}`);
  for (let i = 1; i < L; i++) {
    assert.ok(dock.cap[i] > dock.cap[i - 1], `left end rises at ${i}`);
    assert.ok(dock.cap[n - 1 - i] > dock.cap[n - i], `right end rises at ${i}`);
  }
  let steep = 0;
  for (let c = 1; c < n; c++) steep = Math.max(steep, Math.abs(dock.cap[c] - dock.cap[c - 1]));
  assert.ok(steep < 0.8 * 2 * 0.7, `never steeper than snow holds (${steep.toFixed(2)} px per column)`);
  assert.equal(dock.cap[Math.floor(n / 2)], Math.fround(ledgeProfile(Math.floor(n / 2), maxH)), 'the middle is the full drift');
  const bar = createSurface(-1, 'taskbar', 0, 952, 1600, 0);
  buildCaps(bar, maxH, 0);
  assert.equal(bar.cap[0], Math.fround(ledgeProfile(0, maxH)), 'an edge-to-edge taskbar keeps its full height');
});

test('under heavy snow the Dock drift settles into the tapered shape: no wall at the ends', () => {
  const sim = makeSim({ intensity: 100 });
  sim.setTaskbar({ left: 600, top: 920, right: 1300, bottom: 1000 }, 16);
  for (let i = 0; i < 60 * 90; i++) sim.step(FIXED_DT);
  const s = sim.surfaces.get(-1)!;
  const n = s.cols, mid = s.h[Math.floor(n / 2)];
  assert.ok(mid > 12, `the drift built up (${mid.toFixed(1)})`);
  for (const end of [0, 1, n - 2, n - 1]) assert.ok(s.h[end] < 4, `column ${end} is a small tip (${s.h[end].toFixed(1)})`);
  let steep = 0;
  for (let c = 1; c < n; c++) steep = Math.max(steep, Math.abs(s.h[c] - s.h[c - 1]));
  assert.ok(steep <= 0.8 * 2 + 0.5, `no cliff anywhere (${steep.toFixed(2)} px per column)`);
});
