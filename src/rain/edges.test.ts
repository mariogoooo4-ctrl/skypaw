import { test } from 'node:test';
import assert from 'node:assert/strict';

// Canvas stand-ins that record every call with its arguments.
type Call = { k: string; a: unknown[] };
function recCtx(log: Call[]) {
  const t: Record<string, unknown> = { globalAlpha: 1, fillStyle: '', strokeStyle: '', lineWidth: 1, lineCap: 'butt' };
  return new Proxy(t, {
    get(o, k) { if (k in o) return o[k as string]; return (...a: unknown[]) => { log.push({ k: k as string, a }); }; },
    set(o, k, v) { o[k as string] = v; return true; },
  });
}
(globalThis as unknown as { OffscreenCanvas: unknown }).OffscreenCanvas = class {
  width: number; height: number;
  constructor(w: number, h: number) { this.width = w; this.height = h; }
  getContext() { return recCtx([]); }
};

const E = await import('./edges.ts');
const { RainSim } = await import('./simulation.ts');
const { RainAtmosphere } = await import('./atmosphere.ts');
const R = await import('./render.ts');
const { createSurface } = await import('../snow/surface.ts');
const { SnowSim } = await import('../snow/simulation.ts');
const { CORNER_RADIUS, MAC_CORNER_RADIUS, COLUMN, dockCornerRadius } = await import('../snow/constants.ts');
const { seededRng } = await import('../snow/timestep.ts');
const { computeOcclusion } = await import('../data/occlusion.ts');
const { ledgeVolume } = await import('./ledge.ts');
type TrackedWindow = import('../hooks/useWindowTracker').TrackedWindow;
type RainSimT = InstanceType<typeof RainSim>;

const DT = 1 / 60;

function win(hwnd: number, left: number, top: number, right: number, bottom: number, zOrder: number, isMaximized = false): TrackedWindow {
  return { hwnd, title: `w${hwnd}`, className: 'Test', left, top, right, bottom, isMinimized: false, isMaximized, zOrder, occluderOnly: false };
}
function makeSim(p: Record<string, unknown> = {}, seed = 1): RainSimT {
  const sim = new RainSim(seededRng(seed));
  sim.setParams({
    intensity: 90, speed: 58, windStrength: 0, windDirection: 0,
    dropletSize: 50, trailDensity: 50, mergeFrequency: 50, splashIntensity: 80,
    surfaceDroplets: true, windowTrails: true, cursorInteraction: false, evaporation: true, ...p,
  });
  sim.setViewport(1600, 1000);
  return sim;
}
function sync(sim: RainSimT, tracked: TrackedWindow[], parked: number[] = [], mac = false): void {
  sim.syncWindows(computeOcclusion(tracked, 1).map(w => ({
    id: w.hwnd, left: w.left, top: w.top, right: w.right, bottom: w.bottom, z: w.zOrder,
    edge: w.edgeRects, fullyOccluded: w.fullyOccluded, cornerR: SnowSim.cornerRadiusFor(w.isMaximized, mac),
  })), parked);
}
const run = (sim: RainSimT, s: number, each?: () => void) => { for (let i = 0; i < Math.round(s / DT); i++) { sim.step(DT); each?.(); } };
const ledger = (sim: RainSimT) => { const s = sim.stats; return s.added - (sim.totalVolume() + s.evaporated + s.lost + s.removed); };

// ── Geometry ────────────────────────────────────────────────────────────────
test('edges: the rounded corner is the one snow rests on (same curve, same radii)', () => {
  assert.equal(CORNER_RADIUS, 8); assert.equal(MAC_CORNER_RADIUS, 10);
  assert.equal(SnowSim.cornerRadiusFor(true, false), 0, 'maximized windows are square');
  assert.equal(dockCornerRadius(70), 14); assert.equal(dockCornerRadius(200), 20, 'the Dock radius is capped at 20 px');
  const s = createSurface(1, 'window', 100, 300, 400, 8);
  for (let c = 0; c < s.cols; c++) {
    assert.ok(Math.abs(s.base[c] - E.dropAt(400, 8, (c + 0.5) * COLUMN)) < 1e-5, `column ${c}`);   // base is a Float32Array
  }
  assert.equal(E.dropAt(400, 8, 0), 8, 'at the very end the frame is one radius lower');
  assert.equal(E.dropAt(400, 8, 8), 0); assert.equal(E.dropAt(400, 8, 200), 0);
  let prev = Infinity;
  for (let x = 0; x <= 8; x += 0.5) { const d = E.dropAt(400, 8, x); assert.ok(d <= prev + 1e-12); prev = d; }
  assert.equal(E.dropAt(400, 0, 0), 0, 'square corners have no drop');
  assert.equal(E.effectiveRadius(12, 20), 6, 'a corner is never wider than half the surface');
  assert.ok(E.cornerSlope(400, 8, 2) < 0 && E.cornerSlope(400, 8, 398) > 0, 'water on the curve runs toward the end');
  assert.equal(E.cornerSlope(400, 8, 100), 0);
});

test('edges: a streak ends exactly where it meets a flat or rounded top', () => {
  const flat = (_x: number) => 500;
  assert.equal(E.streakVisibleShare(10, 460, 10, 490, flat), 1);
  assert.equal(E.streakVisibleShare(10, 505, 10, 530, flat), 0);
  assert.ok(Math.abs(E.streakVisibleShare(10, 480, 10, 520, flat) - 0.5) < 0.005);
  const dock = { left: 400, top: 900, width: 700, cornerR: 14 };
  const g = (x: number) => Math.min(1000, E.topAt(dock, x));
  for (const x of [401, 403, 407, 412, 600, 1095, 1097]) {
    const k = E.streakVisibleShare(x - 3, 870, x + 3, 930, g);
    assert.ok(k < 1, `x=${x} meets the Dock`);
    const hx = x - 3 + 6 * k, hy = 870 + 60 * k;
    assert.ok(Math.abs(hy - g(hx)) < 0.4, `x=${x}: end (${hx.toFixed(1)}, ${hy.toFixed(2)}) on the top ${g(hx).toFixed(2)}`);
  }
  assert.equal(E.streakVisibleShare(300, 900, 300, 960, g), 1, 'beside the Dock the rain falls on');
  // A slanted streak that clips the rounded end with its middle and comes out beside it.
  const k = E.streakVisibleShare(1085, 895, 1110, 945, g);
  assert.ok(k > 0 && k < 0.5, `it ends on the rounded end (${k.toFixed(3)})`);
  assert.ok(Math.abs(895 + 50 * k - g(1085 + 25 * k)) < 0.4);
});

test('edges: rounded-rect cover test for drips and splashes', () => {
  const b = [{ x: 100, y: 100, w: 200, h: 150, z: 0, r: 8 }];
  assert.equal(E.coverOf(b, 200, 170, 3, 1), -2, 'fully behind the window in front');
  assert.equal(E.coverOf(b, 200, 170, 3, 0), -1, 'a window never hides its own water');
  assert.equal(E.coverOf(b, 101, 101, 0, 1), -1, 'the rounded corner cut-out is open');
  assert.ok(E.coverOf(b, 100, 170, 3, 1) >= 0, 'straddling the side edge: clipped, not popped');
  assert.equal(E.coverOf(b, 90, 170, 3, 1), -1);
});

// ── Desktop layer: the ground ──────────────────────────────────────────────
test('desktop rain: on the Dock it ends on its rounded top; beside it the rain falls on', () => {
  const a = new RainAtmosphere(seededRng(3));
  a.setViewport(1600, 1000);
  a.setParams({ intensity: 90, speed: 60, windStrength: 40, windDirection: 30, splashIntensity: 90 });
  const dock = { left: 450, top: 920, width: 700, cornerR: dockCornerRadius(70) };
  a.setGroundRect({ left: dock.left, top: dock.top, right: dock.left + dock.width, cornerR: dock.cornerR });
  let below = 0, beside = 0;
  const splashY: number[] = [];
  let seen = 0;
  for (let i = 0; i < 900; i++) {
    a.step(DT);
    const st = a.streaks;
    for (let k = 0; k < st.n; k++) {
      if (st.parked[k]) continue;
      const m = Math.hypot(st.vx[k], st.vy[k]) || 1, hx = st.vx[k] / m * st.len[k] / 2, hy = st.vy[k] / m * st.len[k] / 2;
      const ex = st.x[k] - hx + 2 * hx * st.vis[k], ey = st.y[k] - hy + 2 * hy * st.vis[k];
      // A slanted drop may also end on the Dock's side (it meets the end from beside).
      const onSide = Math.abs(ex - dock.left) < 0.3 || Math.abs(ex - dock.left - dock.width) < 0.3;
      if (ey > Math.min(1000, E.topAt(dock, ex)) + 0.6 && !onSide) below++;
      if (ey > dock.top + 5 && (ex < dock.left - 5 || ex > dock.left + dock.width + 5)) beside++;
    }
    for (let k = seen; k < a.splashes.n; k++) if (a.splashes.kind[k] === 0) splashY.push(a.splashes.y[k]);
    seen = a.splashes.n;
  }
  assert.equal(below, 0, 'no streak is drawn through the Dock');
  assert.ok(beside > 100, `rain falls past the Dock (${beside})`);
  const onDock = splashY.filter(y => y < 990);
  assert.ok(onDock.length > 5);
  assert.ok(onDock.every(y => y >= dock.top - 1 - 1e-3 && y <= dock.top + dock.cornerR), 'splashes sit on the Dock top or its ends');
  // A Windows taskbar edge to edge: the same flat ground line as before.
  a.setGroundRect({ left: 0, top: 952, right: 1600, cornerR: 0 });
  assert.equal(a.groundBar, null); assert.equal(a.groundAt(5), 952); assert.equal(a.groundAt(1599), 952);
});

// ── Overlay: splashes on frames ────────────────────────────────────────────
test('frame splashes: varied crowns scattered along the frame, never a uniform line, never inside the window', () => {
  const sim = makeSim({ intensity: 95, splashIntensity: 90 }, 4);
  sync(sim, [win(1, 300, 300, 1100, 800, 0)]);
  const s = sim.ledges.get(1)!;
  const xs: number[] = [], ys: number[] = [], rs: number[] = [];
  let inside = 0, prevN = 0;
  run(sim, 20, () => {
    const f = sim.fx;
    for (let i = 0; i < f.n; i++) {
      if (f.z[i] !== s.z) continue;
      const lx = f.x[i] - s.left;
      const top = s.top + E.dropAt(s.width, s.radius, Math.max(0, Math.min(s.width, lx)));
      if (f.y[i] > top + 0.6) inside++;
    }
    for (let i = prevN; i < f.n; i++) if (f.z[i] === s.z && f.kind[i] === 1) { xs.push(f.x[i]); ys.push(f.y[i]); rs.push(f.r[i]); }
    prevN = f.n;
  });
  assert.ok(xs.length > 60, `splashes appear (${xs.length})`);
  assert.equal(inside, 0, 'no splash droplet falls through the frame into the client area');
  const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  const sd = Math.sqrt(xs.reduce((a, b) => a + (b - mean) ** 2, 0) / xs.length);
  assert.ok(sd > 800 / 5, `spread along the whole frame (sd ${sd.toFixed(0)} px)`);
  const yRange = Math.max(...ys) - Math.min(...ys);
  assert.ok(yRange > 0.8 && new Set(ys.map(y => y.toFixed(2))).size > 20, `start heights vary (${yRange.toFixed(2)} px), not one line`);
  assert.ok(Math.max(...rs) - Math.min(...rs) > 0.6, 'droplet sizes vary');
});

test('rounded corners: water does not rest on the curve; drips leave only from the corners, at their side', () => {
  const sim = makeSim({ intensity: 95, windStrength: 60, windDirection: 40, evaporation: false }, 5);
  sync(sim, [win(1, 300, 260, 1100, 760, 0)]);
  const s = sim.ledges.get(1)!;
  assert.equal(s.radius, CORNER_RADIUS);
  const starts: Array<[number, number]> = [];
  let seen = 0, onCurve = 0;
  run(sim, 40, () => {
    for (let i = seen; i < sim.drips.n; i++) starts.push([sim.drips.x[i], sim.drips.y[i]]);
    seen = sim.drips.n;
    for (let i = 0; i < s.beads.n; i++) if (s.beads.x[i] < CORNER_RADIUS * 0.45 || s.beads.x[i] > s.width - CORNER_RADIUS * 0.45) onCurve++;
  });
  assert.equal(onCurve, 0, 'no droplet sits on the steep part of a rounded corner');
  assert.ok(starts.length > 5, `corner drips released (${starts.length})`);
  for (const [x, y] of starts) {
    assert.ok(x < 300 - 1 || x > 1100 + 1, `drip at x=${x.toFixed(1)} starts beside the window`);
    // Released at the bottom of the rounded corner (seen after its first step of falling).
    assert.ok(y >= 260 + CORNER_RADIUS + 2 && y < 260 + CORNER_RADIUS + 3.5, `from the bottom of the rounded corner (y=${y.toFixed(2)})`);
  }
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added);
});

// ── Overlay: occlusion ──────────────────────────────────────────────────────
test('occlusion: frame water is clipped to the exact visible band; nothing is drawn over the window in front', () => {
  const sim = makeSim({ intensity: 95, evaporation: false }, 6);
  // Window 1 in front covers the right part of window 2's top edge.
  sync(sim, [win(1, 640, 170, 960, 470, 0), win(2, 110, 250, 760, 640, 1)]);
  run(sim, 15);
  const back = sim.ledges.get(2)!, front = sim.ledges.get(1)!;
  assert.equal(back.open, false); assert.equal(front.open, true);
  const log: Call[] = [];
  R.drawLedges(recCtx(log) as unknown as CanvasRenderingContext2D, sim, true);
  // Exactly one save/clip/restore (for the partly covered window), its rects clear of window 1.
  assert.equal(log.filter(c => c.k === 'clip').length, 1);
  assert.equal(log.filter(c => c.k === 'save').length, log.filter(c => c.k === 'restore').length);
  const clipAt = log.findIndex(c => c.k === 'clip');
  const rects = [];
  for (let i = clipAt - 1; i >= 0 && log[i].k === 'rect'; i--) rects.push(log[i].a as number[]);
  assert.ok(rects.length >= 1);
  for (const [x, y, w, h] of rects) {
    const overlap = Math.min(x + w, 960) - Math.max(x, 640) > 0 && Math.min(y + h, 470) - Math.max(y, 170) > 0;
    assert.ok(!overlap, `clip rect ${[x, y, w, h].map(v => v.toFixed(0))} stays off the window in front`);
  }
  // Droplets of the covered part are not drawn at all.
  const b = back.beads;
  let hidden = 0;
  for (let i = 0; i < b.n; i++) if (back.left + b.x[i] > 640 + 8) hidden++;
  assert.ok(hidden === 0 || log.filter(c => c.k === 'drawImage').length < b.n + front.beads.n + 4);
});

test('occlusion: drips and frame splashes stay behind windows in front; edge-crossing drips are clipped, not popped', () => {
  const sim = makeSim({ intensity: 0 }, 7);
  sync(sim, [win(1, 600, 100, 900, 700, 0), win(2, 200, 300, 620, 800, 1)]);
  const d = sim.drips;
  d.add(750, 400, 0, 100, 2, 1, 2);       // behind window 1
  d.add(600, 400, 0, 100, 2, 1, 2);       // on window 1's left edge
  d.add(400, 200, 0, 100, 2, 1, 2);       // in the open
  const log: Call[] = [];
  R.drawDrips(recCtx(log) as unknown as CanvasRenderingContext2D, sim);
  const ellipses = log.filter(c => c.k === 'ellipse').map(c => c.a[0] as number);
  assert.ok(!ellipses.includes(750), 'the hidden drip is not drawn');
  assert.ok(ellipses.includes(400) && ellipses.includes(600));
  assert.equal(log.filter(c => c.k === 'clip').length, 1, 'only the edge-crossing drip is clipped');
  assert.deepEqual(log.find(c => c.k === 'clip')!.a, ['evenodd']);
  // A splash from window 2's frame that flew in front of window 1 is hidden there.
  sim.fx.add(1, 750, 290, 0, 0, 1, 0.5, 300, 1);
  sim.fx.add(1, 400, 290, 0, 0, 1, 0.5, 300, 1);
  const log2: Call[] = [];
  R.drawFx(recCtx(log2) as unknown as CanvasRenderingContext2D, sim.fx, 2, sim.blockers);
  assert.equal(log2.filter(c => c.k === 'drawImage').length, 1);
});

// ── Taskbar / Dock ──────────────────────────────────────────────────────────
test('the Dock: water follows its rounded ends down, thins out on them and drips off its sides', () => {
  const sim = makeSim({ intensity: 95, splashIntensity: 80 }, 8);
  const rect = { left: 450, top: 930, right: 1150, bottom: 1000 };
  const cr = dockCornerRadius(70);
  sim.setTaskbar(rect, cr);
  const dripX: number[] = [];
  let seen = 0;
  run(sim, 30, () => { for (let i = seen; i < sim.drips.n; i++) dripX.push(sim.drips.x[i]); seen = sim.drips.n; });
  assert.ok(dripX.length > 0, 'water runs off the rounded ends');
  for (const x of dripX) assert.ok(x < 450 || x > 1150, `Dock drip at x=${x.toFixed(1)} leaves from its side`);
  const t = sim.taskbar!;
  const prof = { left: t.left, top: t.top, width: t.width, cornerR: t.cornerR };
  const log: Call[] = [];
  R.drawTaskbar(recCtx(log) as unknown as CanvasRenderingContext2D, sim);
  const pts = log.filter(c => c.k === 'lineTo' || c.k === 'moveTo').map(c => c.a as number[]);
  assert.ok(pts.length > t.cols);
  for (const [x, y] of pts) {
    if (x < t.left - 1e-6 || x > t.left + t.width + 1e-6) assert.fail(`point beside the Dock at x=${x}`);
    const lx = x - t.left;
    if (lx < cr * 0.6 || lx > t.width - cr * 0.6) assert.ok(y >= E.topAt(prof, x) - 0.36, `no water in mid-air over the rounded end (x=${x.toFixed(1)})`);
  }
  // A smooth top: consecutive strip points differ by small, not 4 px stair steps of zero width.
  const strip = log.slice(0, log.findIndex(c => c.k === 'closePath')).filter(c => c.k === 'lineTo').map(c => c.a as number[]);
  for (let i = 1; i < strip.length; i++) assert.ok(strip[i][0] !== strip[i - 1][0] || Math.abs(strip[i][1] - strip[i - 1][1]) < 1e-9, 'no vertical steps');
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added);
  // A suspended display keeps the Dock's water where it is.
  sim.setSuspended([{ x: 0, y: 0, w: 1600, h: 1000 }]);
  run(sim, 1);
  const n0 = sim.drips.n;
  run(sim, 10);
  assert.ok(sim.drips.n <= n0, 'no new drips while suspended');
});

test('the Windows taskbar keeps its square ends: no runoff drips', () => {
  const sim = makeSim({ intensity: 95 }, 9);
  sim.setTaskbar({ left: 0, top: 952, right: 1600, bottom: 1000 });
  run(sim, 20);
  assert.equal(sim.drips.n, 0);
  assert.equal(sim.taskbar!.endL + sim.taskbar!.endR, 0);
});

// ── Virtual desktops ────────────────────────────────────────────────────────
test('parked windows (other desktop): their frame water waits for them, does not drip, does not block rain', () => {
  const sim = makeSim({ intensity: 90, evaporation: false }, 10);
  sync(sim, [win(1, 300, 300, 900, 700, 0), win(2, 1000, 300, 1500, 700, 1)]);
  run(sim, 8);
  const s1 = sim.ledges.get(1)!;
  const v = ledgeVolume(s1);
  assert.ok(v > 0);
  const drips0 = sim.drips.n;
  sync(sim, [win(2, 1000, 300, 1500, 700, 0)], [1]);       // window 1 is on another desktop now
  assert.equal(sim.drips.n, drips0, 'nothing falls off a parked window');
  assert.ok(!sim.ledgeList.includes(s1), 'a parked window is not drawn or rained on');
  assert.ok(sim.blockers.every(b => b.x !== 300), 'and hides nothing');
  run(sim, 5);
  assert.equal(ledgeVolume(s1), v, 'its water is kept as it was');
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added);
  sync(sim, [win(1, 320, 300, 920, 700, 0), win(2, 1000, 300, 1500, 700, 1)]);   // back (moved a little)
  assert.equal(sim.ledges.get(1), s1, 'the same water comes back with the window');
  assert.equal(s1.left, 320);
  sync(sim, [win(2, 1000, 300, 1500, 700, 0)], [1]);
  sync(sim, [win(2, 1000, 300, 1500, 700, 0)], []);         // closed while away
  assert.equal(sim.parked.size, 0);
  assert.ok(Math.abs(ledger(sim)) < 1e-3 * sim.stats.added, 'its water leaves the ledger as removed');
});
