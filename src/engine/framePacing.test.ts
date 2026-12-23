import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FrameScheduler, frameDue, type SchedulerClock } from './scheduler.ts';
import {
  PERF_PROFILES, framePolicy, isPowerState, POWER_DEFAULT,
  SLOW_EFFECT_FPS, BATTERY_FPS_CAP,
} from './performance.ts';

/** Manual clock at a given display rate: frames and timers fire only when the test advances time. */
function fakeClock(hz = 60) {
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
  const run = (ms: number) => {
    const end = t + ms;
    while (t < end) {
      t = Math.min(end, t + 1000 / hz);
      const fs = [...frames.entries()]; frames.clear();
      for (const [, cb] of fs) cb(t);
      for (const [id, tm] of [...timers.entries()]) if (tm.at <= t) { timers.delete(id); tm.cb(); }
    }
  };
  return { clock, run, pendingFrames: () => frames.size, pendingTimers: () => timers.size };
}

test('frameDue: 2 ms tolerance, uncapped and first frame always due', () => {
  assert.ok(frameDue(100, 0, 30), 'first frame');
  assert.ok(frameDue(100, 99, 0), 'uncapped');
  assert.ok(!frameDue(116.7, 100, 30), 'one 60 Hz frame later: not due at 30 fps');
  assert.ok(frameDue(133.3, 100, 30), 'two 60 Hz frames later: due');
  assert.ok(frameDue(116.7, 100, 60), '60 fps on 60 Hz: every frame');
});

test('scheduler: slow subscribers run at slowFps, others at the window cap; dt stays exact', () => {
  const c = fakeClock(60);
  const s = new FrameScheduler(c.clock, { fpsCap: 60, idleHz: 4, idleAfterFrames: 30, slowFps: 30 });
  let fast = 0, slow = 0, slowDt = 0;
  s.subscribe('snow', () => { fast++; return 'active'; });
  s.subscribe('ambient', dt => { slow++; slowDt += dt; return 'active'; });
  s.setSlow('ambient', true);
  c.run(2000);
  assert.ok(fast >= 118 && fast <= 121, `snow at 60 fps (${fast} in 2 s)`);
  assert.ok(slow >= 59 && slow <= 62, `ambient at 30 fps (${slow} in 2 s)`);
  assert.ok(Math.abs(slowDt - 2) < 0.1, `slow dt sums to the elapsed time (${slowDt.toFixed(3)} s)`);
  // Back to full rate the moment the subscriber asks for it (e.g. a meteor appears).
  s.setSlow('ambient', false);
  slow = 0; c.run(1000);
  assert.ok(slow >= 59, `full rate again (${slow})`);
});

test('scheduler: a slow subscriber alone keeps the loop active (not mistaken for idle)', () => {
  const c = fakeClock(60);
  const s = new FrameScheduler(c.clock, { fpsCap: 60, idleHz: 4, idleAfterFrames: 30, slowFps: 30 });
  let n = 0;
  s.subscribe('ambient', () => { n++; return 'active'; });
  s.setSlow('ambient', true);
  c.run(3000);
  assert.equal(s.getStats().mode, 'frame');
  assert.ok(n >= 88 && n <= 92, `30 fps (${n} in 3 s)`);
});

test('scheduler: slowFps never raises the rate above the window cap, 0 disables it', () => {
  for (const [cap, slowFps, expect] of [[30, 60, 30], [30, 0, 30], [0, 30, 30], [0, 0, 60]] as const) {
    const c = fakeClock(60);
    const s = new FrameScheduler(c.clock, { fpsCap: cap, idleHz: 4, idleAfterFrames: 30, slowFps });
    let n = 0;
    s.subscribe('a', () => { n++; return 'active'; });
    s.setSlow('a', true);
    c.run(2000);
    assert.ok(Math.abs(n / 2 - expect) <= 1.5, `cap ${cap}, slow ${slowFps}: ≈${expect} fps (${n / 2})`);
  }
});

test('scheduler: a 60 fps cap is never exceeded on a 144 Hz display; slow effects stay under 30', () => {
  const c = fakeClock(144);
  const s = new FrameScheduler(c.clock, { fpsCap: 60, idleHz: 4, idleAfterFrames: 30, slowFps: 30 });
  let fast = 0, slow = 0;
  s.subscribe('snow', () => { fast++; return 'active'; });
  s.subscribe('ambient', () => { slow++; return 'active'; });
  s.setSlow('ambient', true);
  c.run(5000);
  assert.ok(fast / 5 <= 60 && fast / 5 >= 45, `window ≤ 60 fps at 144 Hz (${fast / 5})`);
  assert.ok(slow / 5 <= 30 && slow / 5 >= 20, `slow ≤ 30 fps (${slow / 5})`);
});

test('scheduler: setPaused stops every loop and timer; resume restarts with a normal first dt', () => {
  const c = fakeClock(60);
  const s = new FrameScheduler(c.clock, { fpsCap: 60, idleHz: 4, idleAfterFrames: 30 });
  let n = 0, firstDt = -1;
  s.subscribe('a', dt => { n++; if (firstDt < 0) firstDt = dt; return 'active'; });
  c.run(500);
  s.setPaused(true);
  assert.equal(c.pendingFrames(), 0);
  assert.equal(c.pendingTimers(), 0);
  assert.equal(s.getStats().mode, 'paused');
  n = 0;
  s.wake();                                     // settings / cursor wakes are ignored while paused
  s.subscribe('b', () => 'active');             // a new subscriber does not start the loop either
  c.run(60_000);
  assert.equal(n, 0, 'nothing runs while paused');
  assert.equal(c.pendingFrames(), 0);
  firstDt = -1;
  s.setPaused(false);
  c.run(1000);
  assert.ok(n >= 59, `running again (${n})`);
  assert.ok(Math.abs(firstDt - 1 / 60) < 1e-9, `first dt after a minute of pause is one frame (${firstDt})`);
});

test('scheduler: pausing from idle mode and resuming', () => {
  const c = fakeClock(60);
  const s = new FrameScheduler(c.clock, { fpsCap: 60, idleHz: 4, idleAfterFrames: 30 });
  s.subscribe('a', () => 'idle');
  c.run(2000);
  assert.equal(s.getStats().mode, 'idle');
  s.setPaused(true);
  assert.equal(c.pendingTimers(), 0, 'idle timer cancelled');
  s.setPaused(false);
  assert.equal(s.getStats().mode, 'frame');
});

test('frame policy: default caps, slow effects at 30 fps, ultra is the uncapped max option', () => {
  const b = framePolicy(PERF_PROFILES.balanced);
  assert.deepEqual(b, { fpsCap: 60, slowFps: SLOW_EFFECT_FPS, idleHz: 4, paused: false });
  assert.equal(SLOW_EFFECT_FPS, 30);
  const u = framePolicy(PERF_PROFILES.ultra);
  assert.equal(u.fpsCap, 0, 'ultra: display rate');
  assert.equal(u.slowFps, 0, 'ultra: no slow cap');
  const e = framePolicy(PERF_PROFILES.efficiency);
  assert.ok(e.fpsCap === 30 && e.slowFps > 0 && e.slowFps < 30);
  for (const p of Object.values(PERF_PROFILES)) {
    const f = framePolicy(p);
    if (p.mode !== 'ultra') assert.ok(f.fpsCap > 0 && f.fpsCap <= 60, `${p.mode}: never above 60 fps`);
  }
});

test('frame policy: battery and energy saver lower the caps (not in ultra); screen off pauses', () => {
  const bat = { ...POWER_DEFAULT, onBattery: true };
  const b = framePolicy(PERF_PROFILES.balanced, bat);
  assert.equal(b.fpsCap, BATTERY_FPS_CAP);
  assert.ok(b.slowFps > 0 && b.slowFps < b.fpsCap, `slow below the window rate (${b.slowFps})`);
  assert.ok(b.idleHz <= 2);
  assert.deepEqual(framePolicy(PERF_PROFILES.balanced, { ...POWER_DEFAULT, saver: true }), b, 'energy saver = battery');
  assert.deepEqual(framePolicy(PERF_PROFILES.ultra, bat), framePolicy(PERF_PROFILES.ultra), 'ultra ignores battery');
  const eff = framePolicy(PERF_PROFILES.efficiency, bat);
  assert.equal(eff.fpsCap, 30);
  assert.ok(eff.slowFps === 0 || eff.slowFps < 30);
  for (const p of Object.values(PERF_PROFILES)) {
    assert.equal(framePolicy(p, { ...POWER_DEFAULT, screenActive: false }).paused, true, `${p.mode}: paused when the screen is off`);
    assert.equal(framePolicy(p, POWER_DEFAULT).paused, false);
  }
});

test('power state payload validation', () => {
  assert.ok(isPowerState({ screenActive: true, onBattery: false, saver: false }));
  assert.ok(!isPowerState({ screenActive: true }));
  assert.ok(!isPowerState(null));
  assert.ok(!isPowerState({ screenActive: 'yes', onBattery: false, saver: false }));
});

test('wiring: power-state event / command shared by Rust and the frame-policy hook; one policy per window', async () => {
  const { readFileSync } = await import('node:fs');
  const read = (f: string) => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');
  const rs = read('src-tauri/src/power_state.rs'), lib = read('src-tauri/src/lib.rs'), hook = read('src/hooks/useFramePolicy.ts');
  assert.match(rs, /POWER_STATE_EVENT: &str = "atmos:\/\/power-state"/);
  assert.match(hook, /POWER_STATE_EVENT = 'atmos:\/\/power-state'/);
  assert.match(lib, /get_power_state,/, 'command registered');
  assert.match(hook, /invoke<PowerState>\('get_power_state'\)/);
  assert.match(read('src/pages/OverlayView.tsx'), /useFramePolicy\(perf\)/);
  assert.match(read('src/pages/DesktopView.tsx'), /useFramePolicy\(usePerfProfile\(\)\)/);
  assert.ok(!/setOptions\(/.test(read('src/components/DesktopRain.tsx')), 'the desktop layer has one policy (DesktopView)');
  // Cursor IPC only while the effect that uses it runs.
  for (const f of ['src/components/SnowCanvas.tsx', 'src/components/RainCanvas.tsx', 'src/components/AutumnLeavesCanvas.tsx']) {
    const s = read(f).replace(/\r\n/g, '\n');
    const i = s.search(/listen<\{ x: number; y: number[^>]*\}>\('atmos:\/\/cursor-pos'/);
    assert.ok(i > 0, f);
    const head = s.slice(s.lastIndexOf('useEffect(() => {', i), i);
    assert.match(head, /if \(!enabled\) return;/, `${f}: cursor listener gated on enabled`);
  }
});
