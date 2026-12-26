// Run with: npm test   (Node's built-in runner, native TypeScript stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SnowSim, type SnowSimParams } from './simulation.ts';
import { seededRng, FixedStepper } from './timestep.ts';
import {
  createSurface, buildCaps, deposit, reshape, surfaceMass, colAt, colX, ledgeProfile, cornerZone,
  END_TIP, endTaperCols,
  type Spill, type SnowSurface,
} from './surface.ts';
import { computeExposure, updateVisibility, driftReach } from './exposure.ts';
import { computeOcclusion } from '../data/occlusion.ts';
import { SNOW_COLORS, SETTLED_ALPHA, drawSurface } from './render.ts';
import { COLUMN, FIXED_DT, MAX_SUBSTEPS, OVERHANG_COLS, REPOSE } from './constants.ts';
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
    occ.map(w => ({ id: w.hwnd, left: w.left, top: w.top, right: w.right, bottom: w.bottom, z: w.zOrder, cornerR: 8, clip: w.edgeRects })),
    tracked.map(w => ({ x: w.left, y: w.top, w: w.right - w.left, h: w.bottom - w.top })),
    t,
  );
}

function fill(s: SnowSurface, v: number): void {
  for (let c = s.ov; c < s.ov + s.inner; c++) { s.h[c] = v; s.fresh[c] = v; }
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
  const cls = (c: number) => !B.vis[c] ? 'hidden' : B.exposure[c] > 0 ? 'open' : B.drift[c] < 16 ? 'margin' : B.drift[c] > 80 ? 'deep' : 'mid';
  const got: Record<string, Record<string, number>> = {};
  sim.onDeposit = (s, x, amount, source) => {
    if (s !== B) return;
    const k = cls(colAt(B, x));
    (got[k] ??= {})[source] = (got[k][source] ?? 0) + amount;
  };
  // Compare arrival rates before any column saturates (a full ledge stops accepting snow).
  for (let i = 0; i < 60 * 15; i++) sim.step(FIXED_DT);
  let saturated = 0;   // inner ledge only: the small cornice caps fill first by design
  for (let c = B.ov; c < B.ov + B.inner; c++) if (B.h[c] >= B.cap[c] * 0.98) saturated++;
  assert.ok(saturated < B.inner * 0.02, `measured before saturation (${saturated} full columns)`);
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
  fill(s, 18);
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

// ── 7. Corners ───────────────────────────────────────────────────────────────
test('corner geometry: rounded base, cornice columns and mound caps', () => {
  const s = createSurface(1, 'window', 100, 300, 400, 8);
  assert.equal(s.cols, s.inner + 2 * OVERHANG_COLS);
  const mid = s.ov + (s.inner >> 1);
  assert.equal(s.base[mid], 0);
  assert.ok(s.base[s.ov] > s.base[s.ov + 2] && s.base[s.ov + 2] >= 0, 'base follows rounded corner');
  for (let k = 1; k < s.ov; k++) assert.ok(s.base[s.ov - k - 1] > s.base[s.ov - k], 'cornice drapes outward');
  // Mound = cap above the shared ledge profile; equal conditions for both corners.
  const excess = (t: SnowSurface, maxH: number, side: 'L' | 'R') => {
    const z = cornerZone(t, maxH);
    let v = 0;
    for (let k = 0; k < z; k++) {
      const i = side === 'L' ? k : t.inner - 1 - k;
      v += t.cap[t.ov + i] - ledgeProfile(i, maxH);
    }
    return v;
  };
  buildCaps(s, 20, 0);
  assert.ok(Math.abs(s.cap[mid] - ledgeProfile(mid - s.ov, 20)) < 1e-4, 'no mound in the middle');
  const l0 = excess(s, 20, 'L'), r0 = excess(s, 20, 'R');
  assert.ok(l0 > 0 && r0 > 0, 'raised mounds at both corners');
  assert.ok(Math.abs(l0 - r0) / l0 < 1e-4, `calm: symmetric corners (${l0}, ${r0})`);
  assert.ok(s.cap[s.ov] - ledgeProfile(0, 20) > 20 * 0.4, 'mound peak ≥ 40 % above the ledge');
  buildCaps(s, 20, 1);   // wind to the right → right corner is leeward
  const l1 = excess(s, 20, 'L'), r1 = excess(s, 20, 'R');
  assert.ok(r1 > l1 * 3 && r1 > r0 && l1 < l0, `wind → leeward (right) mound larger (${l1}, ${r1})`);
  buildCaps(s, 20, -1);  // wind to the left
  const l2 = excess(s, 20, 'L'), r2 = excess(s, 20, 'R');
  assert.ok(l2 > r2 * 3, 'reversed wind reverses the asymmetry');
  assert.ok(Math.abs(l2 - r1) / r1 < 1e-4, 'asymmetry is mirror-symmetric');
  // Narrow and wide windows both get proportionate corner mounds.
  for (const w of [80, 2400]) {
    const t2 = createSurface(2, 'window', 0, 100, w, 8);
    buildCaps(t2, 20, 0);
    assert.ok(excess(t2, 20, 'L') > 0 && excess(t2, 20, 'R') > 0, `mounds on a ${w}px window`);
  }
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

test('corner mounds form, connect smoothly and spill over the corners', () => {
  const sim = makeSim();
  sync(sim, [win(1, 300, 500, 900, 800, 0)]);
  sim.step(FIXED_DT);
  const s = sim.surfaces.get(1)!;
  // A saturated ledge (what snowfall produces) plus a heavy extra load dumped
  // on both corners (what Snow Play or wind transport can add).
  for (let c = 0; c < s.cols; c++) { s.h[c] = s.cap[c]; s.fresh[c] = s.h[c]; }
  for (const x of [305, 315, 885, 895]) deposit(s, x, s.capScale * 6);
  const m0 = accounted(sim);
  for (let i = 0; i < 60 * 6; i++) sim.step(FIXED_DT);
  const midMean = meanH(s, 560, 640);
  const peakL = Math.max(...Array.from(s.h.subarray(s.ov, s.ov + 16)));
  const peakR = Math.max(...Array.from(s.h.subarray(s.ov + s.inner - 16, s.ov + s.inner)));
  assert.ok(peakL > midMean * 1.2 && peakR > midMean * 1.2, `corner mounds (${peakL}, ${peakR} vs ${midMean})`);
  assert.ok(s.h[0] > 0 && s.h[s.cols - 1] > 0, 'cornice holds snow beyond the frame');
  // No abrupt end: no cliff inside the cornice, and it tapers from the frame end outward.
  for (let k = 0; k < s.ov; k++) {
    assert.ok(Math.abs(s.h[k] - s.h[k + 1]) <= REPOSE * COLUMN + 1, `left cornice has no cliff at ${k}`);
    assert.ok(Math.abs(s.h[s.cols - 1 - k] - s.h[s.cols - 2 - k]) <= REPOSE * COLUMN + 1, `right cornice has no cliff at ${k}`);
  }
  assert.ok(s.h[0] < s.h[s.ov] && s.h[s.cols - 1] < s.h[s.cols - 1 - s.ov], 'cornice ends lower than the frame end');
  let steep = 0;
  for (let c = 0; c < s.cols - 1; c++) if (Math.abs(s.h[c] - s.h[c + 1]) > REPOSE * COLUMN + 1) steep++;
  assert.ok(steep < s.cols * 0.05, `profile is smooth (${steep} steep steps)`);
  assert.ok(sim.surfaces.get(-2)!.h.some(v => v > 0) || sim.stats.massLost > 0, 'excess spilled off the corners');
  assert.ok(Math.abs(accounted(sim) - m0) < 1e-2 * m0, 'overflow conserves mass');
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
  assert.equal(colX(s, s.ov), 201);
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
