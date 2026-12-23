import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coverFrame, visibleSourceRect, objectPosition, type Size } from './wallpaperFraming.ts';

const MONITOR_4K_1610: Size = { w: 3840, h: 2400 };     // this machine: 1536×960 CSS at 250 %

function assertCovers(f: ReturnType<typeof coverFrame>, dst: Size, src: Size, label: string) {
  assert.ok(Number.isInteger(f.x) && Number.isInteger(f.y) && Number.isInteger(f.w) && Number.isInteger(f.h), `${label}: whole device pixels`);
  assert.ok(f.x <= 0 && f.y <= 0, `${label}: no gap at left/top (${f.x},${f.y})`);
  assert.ok(f.x + f.w >= Math.ceil(dst.w) && f.y + f.h >= Math.ceil(dst.h), `${label}: no gap at right/bottom`);
  const sx = f.w / src.w, sy = f.h / src.h;
  assert.ok(Math.abs(sx / sy - 1) < 2 / Math.min(f.w, f.h), `${label}: uniform scale (${sx} vs ${sy})`);
}

test('16:9, 16:10, 4:3 and ultrawide sources cover a 3840×2400 monitor without gaps or distortion', () => {
  const cases: [string, Size][] = [
    ['16:9 asset 1672×941', { w: 1672, h: 941 }],
    ['16:9 2048×1152', { w: 2048, h: 1152 }],
    ['16:10 2048×1280', { w: 2048, h: 1280 }],
    ['4:3 1600×1200', { w: 1600, h: 1200 }],
    ['ultrawide 2048×857', { w: 2048, h: 857 }],
    ['32:9 5120×1440', { w: 5120, h: 1440 }],
    ['portrait 1080×1920', { w: 1080, h: 1920 }],
  ];
  for (const [label, src] of cases) assertCovers(coverFrame(src, MONITOR_4K_1610), MONITOR_4K_1610, src, label);
});

test('crop is computed per monitor: an exact 16:10 match needs no crop, others crop the excess', () => {
  assert.deepEqual(coverFrame({ w: 2048, h: 1280 }, MONITOR_4K_1610), { x: 0, y: 0, w: 3840, h: 2400 });
  // 16:9 on 16:10 → fills the height, crops the sides symmetrically.
  const f = coverFrame({ w: 1672, h: 941 }, MONITOR_4K_1610);
  assert.equal(f.h, 2400);
  assert.ok(Math.abs(-f.x - (f.x + f.w - 3840)) <= 1, 'centred horizontally');
  // 4:3 → fills the width, crops top and bottom.
  const g = coverFrame({ w: 1600, h: 1200 }, MONITOR_4K_1610);
  assert.equal(g.w, 3840); assert.equal(g.h, 2880); assert.equal(g.y, -240);
  // The same image on a 16:9 monitor is framed differently (no crop).
  assert.deepEqual(coverFrame({ w: 1600, h: 900 }, { w: 2560, h: 1440 }), { x: 0, y: 0, w: 2560, h: 1440 });
});

test('focal point moves the crop but never exposes an edge', () => {
  const src = { w: 2048, h: 857 };              // ultrawide: lots of horizontal slack
  const left = coverFrame(src, MONITOR_4K_1610, { x: 0, y: 0.5 });
  const right = coverFrame(src, MONITOR_4K_1610, { x: 1, y: 0.5 });
  const mid = coverFrame(src, MONITOR_4K_1610);
  assert.equal(left.x, 0);
  assert.equal(right.x + right.w, 3840);
  assert.ok(left.x > mid.x && mid.x > right.x);
  for (const f of [left, right, mid]) assertCovers(f, MONITOR_4K_1610, src, 'focal');
  const vis = visibleSourceRect(src, MONITOR_4K_1610, { x: 0.3, y: 0.5 });
  assert.ok(vis.x >= 0 && vis.x + vis.w <= src.w + 1e-6 && vis.h <= src.h + 1e-6, 'visible rect stays inside the image');
  assert.equal(objectPosition({ x: 0.3, y: 0.5 }), '30.0% 50.0%');
  assert.equal(objectPosition(undefined), '50.0% 50.0%');
});

test('no one-pixel seams across DPI scales and fractional viewports (property test)', () => {
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 2000; i++) {
    const css = { w: 800 + Math.floor(rnd() * 3000), h: 500 + Math.floor(rnd() * 2000) };
    const dpr = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3][Math.floor(rnd() * 8)];
    const dst = { w: css.w * dpr, h: css.h * dpr };       // may be fractional
    const src = { w: 200 + Math.floor(rnd() * 6000), h: 200 + Math.floor(rnd() * 4000) };
    assertCovers(coverFrame(src, dst, { x: rnd(), y: rnd() }), dst, src, `#${i}`);
  }
});

test('degenerate input never produces NaN', () => {
  const f = coverFrame({ w: 0, h: 0 }, MONITOR_4K_1610);
  assert.deepEqual(f, { x: 0, y: 0, w: 3840, h: 2400 });
});
