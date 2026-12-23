import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameScheduler, type SchedulerClock } from './scheduler.ts';
import { ParticlePool } from './pool.ts';
import { ShelfPacker } from './atlas.ts';
import { PERF_PROFILES, perfProfile, isPerfMode } from './performance.ts';

/** Manual clock: frames and timers fire only when the test advances time. */
function fakeClock() {
  let t = 0, nextId = 1;
  const frames = new Map<number, (t: number) => void>();
  const timers = new Map<number, { at: number; cb: () => void }>();
  const clock: SchedulerClock = {
    now: () => t,
    requestFrame: cb => { const id = nextId++; frames.set(id, cb); return id; },
    cancelFrame: id => { frames.delete(id); },
    setTimer: (cb, ms) => { const id = nextId++; timers.set(id, { at: t + ms, cb }); return id; },
    clearTimer: id => { timers.delete(id); },
  };
  /** Advance by ms at a 60 Hz display. */
  const run = (ms: number) => {
    const end = t + ms;
    while (t < end) {
      t = Math.min(end, t + 1000 / 60);
      const fs = [...frames.entries()]; frames.clear();
      for (const [, cb] of fs) cb(t);
      for (const [id, tm] of [...timers.entries()]) if (tm.at <= t) { timers.delete(id); tm.cb(); }
    }
  };
  return { clock, run, pendingFrames: () => frames.size, pendingTimers: () => timers.size };
}

test('scheduler: one loop for many subscribers; stops when the last one leaves', () => {
  const c = fakeClock();
  const s = new FrameScheduler(c.clock, { fpsCap: 0, idleHz: 4, idleAfterFrames: 30 });
  let a = 0, b = 0;
  const ua = s.subscribe('a', () => { a++; return 'active'; });
  const ub = s.subscribe('b', () => { b++; return 'active'; });
  assert.equal(c.pendingFrames(), 1, 'exactly one requestAnimationFrame pending for two subscribers');
  c.run(1000);
  assert.ok(a >= 59 && a <= 61 && b === a, `both called every frame (${a}, ${b})`);
  assert.equal(c.pendingFrames(), 1);
  ua(); ub();
  assert.equal(c.pendingFrames(), 0, 'no loop without subscribers');
  assert.equal(c.pendingTimers(), 0);
  assert.equal(s.getStats().mode, 'stopped');
});

test('scheduler: frame-rate cap (30 fps) and dt passed to subscribers', () => {
  const c = fakeClock();
  const s = new FrameScheduler(c.clock, { fpsCap: 30, idleHz: 4, idleAfterFrames: 30 });
  let n = 0, total = 0;
  s.subscribe('a', dt => { n++; total += dt; return 'active'; });
  c.run(2000);
  assert.ok(n >= 58 && n <= 62, `≈30 calls per second (${n} in 2 s)`);
  assert.ok(Math.abs(total - 2) < 0.1, `dt sums to elapsed time (${total.toFixed(3)} s)`);
});

test('scheduler: all-idle drops to the idle rate; wake() and activity restore full rate', () => {
  const c = fakeClock();
  const s = new FrameScheduler(c.clock, { fpsCap: 60, idleHz: 4, idleAfterFrames: 30 });
  let status: 'active' | 'idle' = 'idle', calls = 0;
  s.subscribe('a', () => { calls++; return status; });
  c.run(1000);                                   // 30 idle frames, then the 4 Hz timer
  calls = 0;
  c.run(2000);
  assert.equal(s.getStats().mode, 'idle');
  assert.ok(calls >= 7 && calls <= 9, `idle polling ≈4 Hz (${calls} calls in 2 s)`);
  assert.equal(c.pendingFrames(), 0, 'no rAF while idle');
  s.wake();
  assert.equal(s.getStats().mode, 'frame');
  status = 'active'; calls = 0;
  c.run(1000);
  assert.ok(calls >= 59, `full rate again (${calls})`);
  status = 'idle'; c.run(1000);
  status = 'active'; calls = 0; c.run(600);    // an idle-tick returning 'active' resumes frames
  assert.equal(s.getStats().mode, 'frame');
  assert.ok(calls > 20);
});

test('pool: fixed capacity, drop and recycle-oldest overflow, swap-remove keeps data', () => {
  const p = new ParticlePool(['x', 'y'] as const, 4, 'drop');
  for (let k = 0; k < 4; k++) { const i = p.spawn(); p.f.x[i] = k; p.f.y[i] = k * 10; }
  assert.equal(p.spawn(), -1, 'full pool rejects');
  assert.equal(p.overflowed, 1);
  p.kill(1);                                     // last (x=3) moves into slot 1
  assert.equal(p.n, 3);
  assert.deepEqual([p.f.x[0], p.f.x[1], p.f.x[2]], [0, 3, 2]);
  assert.equal(p.f.y[1], 30);
  assert.equal(p.bytes, 3 * 4 * 4, 'x, y, age × 4 × 4 bytes');

  const r = new ParticlePool(['x'] as const, 3, 'recycle-oldest');
  for (let k = 0; k < 3; k++) { const i = r.spawn(); r.f.x[i] = k; r.f.age[i] = 10 - k; }
  const i = r.spawn();
  assert.equal(i, 0, 'the oldest (age 10) is recycled');
  assert.equal(r.f.age[i], 0);
  assert.equal(r.n, 3);
});

test('atlas packer: sprites never overlap and fit the width', () => {
  const pk = new ShelfPacker(256);
  const rects: Array<{ sx: number; sy: number; sw: number; sh: number }> = [];
  const sizes = [[64, 64], [120, 30], [30, 120], [200, 20], [16, 16], [64, 64], [100, 50], [250, 10]];
  for (const [w, h] of sizes) rects.push(pk.place(w, h));
  for (const r of rects) assert.ok(r.sx >= 0 && r.sx + r.sw <= 256, 'inside width');
  for (let a = 0; a < rects.length; a++) for (let b = a + 1; b < rects.length; b++) {
    const A = rects[a], B = rects[b];
    const overlap = A.sx < B.sx + B.sw && B.sx < A.sx + A.sw && A.sy < B.sy + B.sh && B.sy < A.sy + A.sh;
    assert.ok(!overlap, `sprites ${a} and ${b} overlap`);
  }
  assert.throws(() => pk.place(300, 10));
});

test('performance modes: conservative default, bounded ranges', () => {
  assert.equal(perfProfile('balanced').renderScale, 1, 'balanced keeps full resolution');
  assert.equal(perfProfile('balanced').particleScale, 1, 'balanced keeps today\'s particle counts');
  assert.equal(perfProfile('balanced').fpsCap, 60);
  assert.ok(PERF_PROFILES.efficiency.fpsCap < PERF_PROFILES.balanced.fpsCap);
  assert.ok(PERF_PROFILES.efficiency.particleScale < 1 && PERF_PROFILES.ultra.particleScale > 1);
  for (const p of Object.values(PERF_PROFILES)) {
    assert.ok(p.renderScale >= 0.5 && p.renderScale <= 1);
    assert.ok(p.idleHz > 0 && p.idleHz <= 10);
  }
  assert.ok(isPerfMode('ultra') && !isPerfMode('max'));
});
