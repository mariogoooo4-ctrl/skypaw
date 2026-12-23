/**
 * TASK 053 — SYNTHETIC multi-monitor tests (automated; NOT physical multi-monitor
 * runtime verification: the development machine has one display).
 *
 * Layouts are what Rust `get_display_layout` returns: physical screen px of a
 * per-monitor-DPI-aware process, primary at (0,0), other monitors anywhere
 * (negative X / Y when left of / above the primary). DPI does not change the
 * physical layout; it enters through each window's devicePixelRatio (dpr).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { LargeWindowDetector, coverage, displayOf, regionsFor, type DisplayInfo, type WindowSample } from './largeWindow.ts';
import { desktopLayerOffset, displayAt, primaryOf, sameLayout, sameRect, spanFraming, virtualBounds } from './displayLayout.ts';
import { panelBounds, placeButton } from './quickActions.ts';
import { coverFrame } from './wallpaperFraming.ts';

const D = (l: number, t: number, r: number, b: number, primary = false, taskbar = 0): DisplayInfo =>
  ({ rect: [l, t, r, b], work: [l, t, r, b - taskbar], primary });

/** Synthetic layouts. */
const L = {
  one: [D(0, 0, 3840, 2400, true, 60)],                                                // this machine, 250 %
  twoRight: [D(0, 0, 3840, 2400, true, 60), D(3840, 0, 5760, 1080)],                    // 1920x1080 @100 % right
  twoLeft: [D(0, 0, 2560, 1440, true, 48), D(-1920, 0, 0, 1080)],                      // negative X
  twoAbove: [D(0, 0, 1920, 1080, true, 40), D(-320, -1440, 2240, 0)],                  // 2560x1440 @125 % above, negative Y
  threeMixed: [D(0, 0, 3840, 2160, true, 72), D(-1080, -840, 0, 1080), D(3840, 360, 5760, 1560)], // 4K @150 %, portrait @100 % left/up, 1920x1200 @125 % right
  portraitPrimary: [D(0, 0, 1440, 2560, true, 48), D(1440, 600, 4880, 2040)],          // portrait primary + 3440x1440 ultrawide
};
const DPRS = [1, 1.25, 1.5, 2, 2.5];

test('synthetic: primary, virtual bounds and point lookup for 1, 2 and 3 monitors', () => {
  assert.deepEqual(virtualBounds(L.one), [0, 0, 3840, 2400]);
  assert.deepEqual(virtualBounds(L.twoLeft), [-1920, 0, 2560, 1440]);
  assert.deepEqual(virtualBounds(L.twoAbove), [-320, -1440, 2240, 1080]);
  assert.deepEqual(virtualBounds(L.threeMixed), [-1080, -840, 5760, 2160]);
  for (const l of Object.values(L)) assert.deepEqual(primaryOf(l)!.rect.slice(0, 2), [0, 0], 'primary is at (0,0)');
  assert.equal(displayAt(-1, 500, L.twoLeft), 1);
  assert.equal(displayAt(0, 0, L.twoLeft), 0);
  assert.equal(displayAt(100, -1, L.twoAbove), 1);
  assert.equal(displayAt(-1, -841, L.threeMixed), -1, 'gap outside every monitor');
  assert.equal(primaryOf([]), null);
  assert.equal(virtualBounds([]), null);
});

test('synthetic: desktop layer offset inside the WorkerW (the TASK 053 placement fix)', () => {
  // Explorer's WorkerW spans the virtual screen; the layer must sit at (primary - virtual origin).
  assert.deepEqual(desktopLayerOffset(L.one), { x: 0, y: 0 }, 'single monitor: unchanged behaviour');
  assert.deepEqual(desktopLayerOffset(L.twoRight), { x: 0, y: 0 }, 'monitors only right/below: no offset');
  assert.deepEqual(desktopLayerOffset(L.twoLeft), { x: 1920, y: 0 });
  assert.deepEqual(desktopLayerOffset(L.twoAbove), { x: 320, y: 1440 });
  assert.deepEqual(desktopLayerOffset(L.threeMixed), { x: 1080, y: 840 });
  // The Rust implementation uses the same formula.
  const rs = readFileSync(new URL('../../src-tauri/src/desktop_wallpaper.rs', import.meta.url), 'utf8');
  assert.match(rs, /\(monitor_xy\.0 - parent_client_origin\.0, monitor_xy\.1 - parent_client_origin\.1\)/);
  assert.match(rs, /attach_to_desktop\(window_hwnd: isize, workerw: isize, \(mx, my, w, h\)/, 'attach takes the monitor origin');
});

test('synthetic: layout change detection (connect, disconnect, resolution, taskbar, identity)', () => {
  const a = L.twoLeft;
  assert.ok(sameLayout(a, a.map(d => ({ ...d, rect: [...d.rect], work: [...d.work] } as DisplayInfo))), 'equal copies are the same layout');
  assert.ok(!sameLayout(a, [a[0]]), 'disconnect');
  assert.ok(!sameLayout([a[0]], a), 'reconnect');
  assert.ok(!sameLayout(a, [D(0, 0, 1920, 1080, true, 48), a[1]]), 'resolution change of the primary');
  assert.ok(!sameLayout(a, [{ ...a[0], work: [0, 0, 2560, 1440] }, a[1]]), 'taskbar auto-hide / moved');
  // Primary switched to the other monitor: Windows re-bases the coordinates on the new primary.
  assert.ok(!sameLayout(a, [D(1920, 0, 4480, 1440), D(0, 0, 1920, 1080, true, 40)]), 'identity / primary change');
  assert.ok(sameRect([0, 2340, 3840, 2400], [0, 2340, 3840, 2400]));
  assert.ok(!sameRect([0, 2340, 3840, 2400], null));
  // The polling hooks keep the previous value when nothing changed (no re-render, no quick_set_bounds every 5 s).
  const hook = readFileSync(new URL('../hooks/useDisplayLayout.ts', import.meta.url), 'utf8');
  assert.match(hook, /setDisplays\(prev => \(sameLayout\(prev, next\) \? prev : next\)\)/);
  assert.match(hook, /setRect\(prev => \(sameRect\(prev, next \?\? null\) \? prev : next \?\? null\)\)/);
  for (const f of ['pages/OverlayView.tsx', 'pages/QuickControlsView.tsx', 'components/DesktopAmbient.tsx', 'components/DesktopRain.tsx']) {
    const s = readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
    assert.ok(!/invoke<DisplayInfo\[\]>\('get_display_layout'\)/.test(s), `${f}: no private layout poller`);
    assert.match(s, /useDisplayLayout\(/, `${f}: shared hook`);
  }
});

test('synthetic: effect containment — suspension regions in overlay CSS px for every DPI', () => {
  // The overlay covers the primary only; a suspended secondary must fall entirely outside it.
  for (const layout of [L.twoRight, L.twoLeft, L.twoAbove, L.threeMixed, L.portraitPrimary]) {
    const p = primaryOf(layout)!;
    for (const dpr of DPRS) {
      const vw = (p.rect[2] - p.rect[0]) / dpr, vh = (p.rect[3] - p.rect[1]) / dpr;
      const regs = regionsFor(layout.map((_, i) => i), layout, { x: p.rect[0], y: p.rect[1] }, dpr);
      const inside = regs.filter(r => r.x < vw && r.y < vh && r.x + r.w > 0 && r.y + r.h > 0);
      assert.equal(inside.length, 1, `only the primary intersects the overlay (dpr ${dpr})`);
      const r = inside[0];
      assert.ok(Math.abs(r.x) < 1e-9 && Math.abs(r.y) < 1e-9 && Math.abs(r.w - vw) < 1e-9 && Math.abs(r.h - vh) < 1e-9, `primary region = whole overlay at dpr ${dpr}`);
    }
  }
});

const win = (l: number, t: number, r: number, b: number, extra: Partial<WindowSample> = {}): WindowSample =>
  ({ hwnd: 7, left: l, top: t, right: r, bottom: b, isMinimized: false, isMaximized: false, occluderOnly: false, isForeground: true, ...extra });

test('synthetic: a window moving between displays (negative coordinates) suspends only its display', () => {
  const layout = L.threeMixed;
  const det = new LargeWindowDetector(0, 0);
  // Maximized on the portrait monitor at negative coordinates.
  const onPortrait = win(-1080, -840, 0, 1080, { isMaximized: true });
  assert.equal(displayOf(onPortrait, layout), 1);
  assert.equal(coverage(onPortrait, layout[1]), 1);
  assert.deepEqual(det.update([onPortrait], layout, 0).suspended, [1]);
  // Dragged to the right monitor, covering 90 % of its work area.
  const onRight = win(3840, 360, 3840 + 1728, 1560);
  assert.ok(coverage(onRight, layout[2]) >= 0.8);
  assert.deepEqual(det.update([onRight], layout, 10).suspended, [2]);
  // Straddling primary and right with most of it on the primary: assigned to the primary.
  const straddle = win(2000, 100, 4000, 2000);
  assert.equal(displayOf(straddle, layout), 0);
  // Restored to a small window: nothing suspended.
  assert.deepEqual(det.update([win(100, 100, 900, 700)], layout, 20).suspended, []);
});

test('synthetic: display disconnect / reconnect / resolution change keep the detector consistent', () => {
  const det = new LargeWindowDetector(0, 0);
  const max2 = win(3840, 0, 5760, 1080, { isMaximized: true });
  assert.deepEqual(det.update([max2], L.twoRight, 0).suspended, [1]);
  // Secondary unplugged: no stale suspension, no index out of range.
  assert.deepEqual(det.update([max2], [L.twoRight[0]], 10).suspended, []);
  // Reconnected: the same maximized window suspends it again.
  assert.deepEqual(det.update([max2], L.twoRight, 20).suspended, [1]);
  // Primary resolution change: the primary is a new display key (state reset), still correct.
  const lowRes = [D(0, 0, 2560, 1600, true, 48), D(2560, 0, 4480, 1080)];
  assert.deepEqual(det.update([win(0, 0, 2560, 1552, { isMaximized: true })], lowRes, 30).suspended, [0]);
});

test('synthetic: Quick Controls stay on a monitor (disconnect, negative coordinates, portrait, every DPI)', () => {
  for (const dpr of DPRS) {
    const size = Math.round(52 * dpr), margin = Math.round(12 * dpr), snap = Math.round(28 * dpr);
    const panel = { w: Math.round(332 * dpr), h: Math.round(524 * dpr) };
    // Persisted on a monitor that is gone (was at x = 5000): lands inside the nearest remaining work area.
    const works = L.one.map(d => d.work);
    const p = placeButton(5000, 500, size, works, snap, margin);
    assert.ok(p.x >= 0 && p.x + size <= 3840 && p.y >= 0 && p.y + size <= 2340, `clamped onto the primary (dpr ${dpr})`);
    // Negative-coordinate monitors: the button and the panel stay inside the work area it is on.
    for (const layout of [L.twoLeft, L.twoAbove, L.threeMixed, L.portraitPrimary]) {
      const ws = layout.map(d => d.work);
      for (const d of layout) {
        const [l, t, r, b] = d.work;
        for (const [x, y] of [[l - 50, t - 50], [r + 10, b + 10], [(l + r) / 2, (t + b) / 2]]) {
          const q = placeButton(x, y, size, ws, snap, margin);
          const on = ws.find(w => q.x >= w[0] && q.y >= w[1] && q.x + size <= w[2] && q.y + size <= w[3]);
          assert.ok(on, `button inside a work area (${x},${y}) dpr ${dpr}`);
          const pb = panelBounds({ ...q, size }, panel, on!);
          const fits = panel.w <= on![2] - on![0] && panel.h <= on![3] - on![1];
          if (fits) assert.ok(pb.x >= on![0] && pb.y >= on![1] && pb.x + panel.w <= on![2] && pb.y + panel.h <= on![3], 'panel inside the same work area');
          else assert.ok(pb.x >= on![0] && pb.y >= on![1], 'panel larger than the area: header stays visible');
        }
      }
    }
  }
});

test('synthetic: wallpaper framing covers portrait, ultrawide, 16:9 and 16:10 monitors at every DPI', () => {
  const images = [{ w: 3840, h: 2160 }, { w: 2560, h: 1600 }, { w: 1080, h: 1920 }, { w: 640, h: 360 }];
  const monitors = [{ w: 3840, h: 2400 }, { w: 1080, h: 1920 }, { w: 3440, h: 1440 }, { w: 1920, h: 1080 }, { w: 1366, h: 768 }];
  for (const src of images) for (const m of monitors) for (const dpr of DPRS) {
    const dst = { w: m.w / dpr, h: m.h / dpr };
    const f = coverFrame(src, dst);
    assert.ok(f.x <= 0 && f.y <= 0 && f.x + f.w >= Math.ceil(dst.w) && f.y + f.h >= Math.ceil(dst.h), `no exposed edge ${src.w}x${src.h} on ${m.w}x${m.h} @${dpr}`);
    assert.ok(Math.abs(f.w / f.h - src.w / src.h) < 0.01 || f.w === Math.ceil(dst.w) || f.h === Math.ceil(dst.h), 'aspect ratio kept');
  }
});

test('synthetic: Windows "span" wallpaper shows the primary monitor its own slice', () => {
  assert.equal(spanFraming(L.one, { w: 3840, h: 2400 }, 2.5), null, 'single monitor: per-monitor framing unchanged');
  // Primary 3840x2400 + 1920x1080 on the right: virtual 5760x2400. A 5760x2400 image maps 1:1.
  const f = spanFraming(L.twoRight, { w: 5760, h: 2400 }, 1)!;
  assert.deepEqual(f, { size: '5760px 2400px', pos: '0px 0px' });
  // Secondary on the LEFT: the primary shows the right part of the image (offset -1920).
  const g = spanFraming([D(0, 0, 1920, 1080, true), D(-1920, 0, 0, 1080)], { w: 3840, h: 1080 }, 1)!;
  assert.deepEqual(g, { size: '3840px 1080px', pos: '-1920px 0px' });
  // Same at 200 %: CSS px are half the physical px.
  const h = spanFraming([D(0, 0, 1920, 1080, true), D(-1920, 0, 0, 1080)], { w: 3840, h: 1080 }, 2)!;
  assert.deepEqual(h, { size: '1920px 540px', pos: '-960px 0px' });
  // The desktop layer uses it only for the 'span' style.
  const dv = readFileSync(new URL('../pages/DesktopView.tsx', import.meta.url), 'utf8');
  assert.match(dv, /wp\.style === 'span' && natural \? spanFraming\(displays, natural, dpr\) : null/);
});

test('synthetic: the display watcher reacts to layout changes and to drifted full-screen windows', () => {
  const lib = readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const w = lib.slice(lib.indexOf('// ── Display changes'), lib.indexOf('// ── Build the tray context menu'));
  assert.match(w, /get_display_layout\(\)/, 'whole layout, not only the primary rect');
  assert.match(w, /if layout != last/, 'layout change → refit');
  assert.match(w, /fullscreen_drift\(&app_handle_mon, primary\)/, 'drift (e.g. DPI change at the same resolution) → refit');
  assert.match(w, /retries < 3/, 'bounded retries: no refit every 2 s if Windows will not move a window');
  assert.match(w, /if layout\.is_empty\(\) \{ continue; \}/, 'transient empty layout ignored');
  assert.match(lib, /resize_attached\(state\.window_hwnd, \(mx, my, mw, mh\)\)/, 'desktop layer re-placed with the monitor origin');
});
