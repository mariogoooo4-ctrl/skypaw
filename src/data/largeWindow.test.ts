import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LargeWindowDetector, coverage, displayOf, foregroundApp, regionsFor,
  ENTER_DELAY_MS, EXIT_DELAY_MS, type DisplayInfo, type WindowSample,
} from './largeWindow.ts';

// This machine: 3840×2400, taskbar 120 px (work area 3840×2280). A second monitor to the right.
const PRIMARY: DisplayInfo = { rect: [0, 0, 3840, 2400], work: [0, 0, 3840, 2280], primary: true };
const SECOND: DisplayInfo = { rect: [3840, 0, 5760, 1080], work: [3840, 0, 5760, 1040], primary: false };
const DISPLAYS = [PRIMARY, SECOND];

const w = (hwnd: number, l: number, t: number, r: number, b: number, extra: Partial<WindowSample> = {}): WindowSample =>
  ({ hwnd, left: l, top: t, right: r, bottom: b, isMinimized: false, isMaximized: false, occluderOnly: false, isForeground: true, ...extra });

/** Feed the same window list for `ms` (in 50 ms ticks) and return the final result. */
function hold(d: LargeWindowDetector, wins: WindowSample[], from: number, ms: number) {
  let r = d.update(wins, DISPLAYS, from);
  for (let t = from + 50; t <= from + ms; t += 50) r = d.update(wins, DISPLAYS, t);
  return r;
}

test('coverage: maximized and fullscreen count as full; normal windows by work-area share', () => {
  assert.equal(coverage(w(1, -8, -8, 3848, 2288, { isMaximized: true }), PRIMARY), 1);
  assert.equal(coverage(w(1, 0, 0, 3840, 2400), PRIMARY), 1, 'borderless fullscreen');
  assert.ok(Math.abs(coverage(w(1, 0, 0, 3840 * 0.9, 2280), PRIMARY) - 0.9) < 1e-9);
  assert.ok(coverage(w(1, 100, 100, 1500, 1000), PRIMARY) < 0.2);
  assert.equal(displayOf(w(1, 4000, 100, 5000, 900), DISPLAYS), 1);
});

test('only the foreground application counts (not ATMOS occluders, not minimized windows)', () => {
  assert.equal(foregroundApp([w(1, 0, 0, 10, 10, { isForeground: false }), w(2, 0, 0, 9, 9)])?.hwnd, 2);
  assert.equal(foregroundApp([w(3, 0, 0, 3840, 2280, { occluderOnly: true })]), null, 'ATMOS main window never suspends');
  assert.equal(foregroundApp([w(4, 0, 0, 3840, 2280, { isMinimized: true })]), null);
});

test('maximized foreground window suspends its monitor after the enter delay, and resumes on minimize', () => {
  const d = new LargeWindowDetector();
  const max = [w(10, -8, -8, 3848, 2288, { isMaximized: true })];
  const early = d.update(max, DISPLAYS, 0);
  assert.deepEqual(early.suspended, [], 'not instantly (debounce)');
  assert.equal(early.recheckAt, ENTER_DELAY_MS, 'asks to be re-evaluated');
  assert.deepEqual(d.update(max, DISPLAYS, ENTER_DELAY_MS).suspended, [0]);
  // Minimized: the tracker drops it from the list.
  assert.deepEqual(d.update([], DISPLAYS, 1000).suspended, [0], 'exit is debounced too');
  assert.deepEqual(d.update([], DISPLAYS, 1000 + EXIT_DELAY_MS).suspended, []);
});

test('80 % threshold with hysteresis: no flicker while a large window is dragged around the threshold', () => {
  const d = new LargeWindowDetector();
  const big = w(11, 0, 0, 3840 * 0.85, 2280);            // 85 % → enters
  assert.deepEqual(hold(d, [big], 0, 500).suspended, [0]);
  const shrunk = w(11, 0, 0, 3840 * 0.76, 2280);         // 76 %: between EXIT (72) and ENTER (80) → stays
  assert.deepEqual(hold(d, [shrunk], 600, 2000).suspended, [0]);
  const small = w(11, 0, 0, 3840 * 0.6, 2280);           // 60 % → exits
  assert.deepEqual(hold(d, [small], 3000, 500).suspended, []);
  assert.deepEqual(hold(d, [shrunk], 4000, 2000).suspended, [], '76 % does not re-enter');
  // A brief dip below EXIT (shorter than the exit delay) does not resume snowfall.
  const d2 = new LargeWindowDetector();
  hold(d2, [big], 0, 500);
  d2.update([small], DISPLAYS, 600);
  assert.deepEqual(d2.update([big], DISPLAYS, 650).suspended, [0], 'glitch ignored');
});

test('focus moving to a small window resumes; per-monitor: the other monitor is unaffected', () => {
  const d = new LargeWindowDetector();
  const onSecond = w(20, 3840, 0, 5760, 1040, { isMaximized: true });
  assert.deepEqual(hold(d, [onSecond], 0, 500).suspended, [1], 'only the second monitor is suspended');
  const small = w(21, 100, 100, 900, 700);
  assert.deepEqual(hold(d, [small, { ...onSecond, isForeground: false }], 1000, 500).suspended, [], 'large window no longer active');
});

test('disabled setting never suspends and clears an active suspension', () => {
  const d = new LargeWindowDetector();
  const max = [w(30, -8, -8, 3848, 2288, { isMaximized: true })];
  hold(d, max, 0, 500);
  assert.deepEqual(d.update(max, DISPLAYS, 600, false).suspended, []);
});

test('suspended displays become overlay regions in CSS px (250 % scaling)', () => {
  assert.deepEqual(regionsFor([0], DISPLAYS, { x: 0, y: 0 }, 2.5), [{ x: 0, y: 0, w: 1536, h: 960 }]);
  assert.deepEqual(regionsFor([1], DISPLAYS, { x: 0, y: 0 }, 2.5)[0].x, 1536, 'second monitor lies outside this overlay');
});
