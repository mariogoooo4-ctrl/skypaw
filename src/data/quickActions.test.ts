import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reduceEffects, reduceSnowPlay, isQuickAction, placeButton, panelBounds, type R4 } from './quickActions.ts';
import { EFFECT_DEFAULTS, SNOWPLAY_DEFAULTS, PRESETS, type EffectsState } from './effectsState.ts';

const clone = <T,>(v: T): T => JSON.parse(JSON.stringify(v));

test('toggling one effect keeps every other setting of every effect', () => {
  const s0: EffectsState = clone(EFFECT_DEFAULTS);
  s0.snow = { ...s0.snow, enabled: true, intensity: 98, snowDepth: 100, icicleFrequency: 94 };
  s0.rain = { ...s0.rain, intensity: 77, dropletSize: 31 };
  const s1 = reduceEffects(s0, { type: 'effect', key: 'rain', enabled: true });
  assert.equal(s1.rain.enabled, true);
  assert.deepEqual({ ...s1.rain, enabled: false }, s0.rain, 'rain keeps its own settings');
  assert.deepEqual(s1.snow, s0.snow, 'snow untouched');
  for (const k of ['sakura', 'fireflies', 'starfall', 'autumnLeaves'] as const) assert.equal(s1[k], s0[k]);
});

test('no-op actions return the same object (nothing re-persisted → no update loop)', () => {
  const s0: EffectsState = clone(EFFECT_DEFAULTS);
  assert.equal(reduceEffects(s0, { type: 'effect', key: 'snow', enabled: false }), s0);
  assert.equal(reduceEffects(s0, { type: 'effectPatch', key: 'snow', patch: { intensity: s0.snow.intensity } }), s0);
  const p0 = { ...SNOWPLAY_DEFAULTS };
  assert.equal(reduceSnowPlay(p0, { type: 'snowPlay', patch: { tool: 'snowball' } }), p0);
  const p1 = reduceSnowPlay(p0, { type: 'snowPlay', patch: { tool: 'shovel' } });
  assert.notEqual(p1, p0); assert.equal(p1.tool, 'shovel'); assert.equal(p1.maxBallSize, p0.maxBallSize);
  // Applying the same change twice converges.
  assert.equal(reduceSnowPlay(p1, { type: 'snowPlay', patch: { tool: 'shovel' } }), p1);
});

test('presets reuse the existing preset logic', () => {
  const s0: EffectsState = clone(EFFECT_DEFAULTS);
  const s1 = reduceEffects(s0, { type: 'preset', id: 'winter-night' });
  const def = PRESETS.find(p => p.id === 'winter-night')!;
  assert.equal(s1.snow.enabled, true); assert.equal(s1.starfall.enabled, true); assert.equal(s1.rain.enabled, false);
  assert.equal(s1.snow.intensity, def.effects.snow!.intensity);
});

test('actions arriving over IPC are validated', () => {
  assert.ok(isQuickAction({ type: 'effect', key: 'autumnLeaves', enabled: true }));
  assert.ok(isQuickAction({ type: 'snowPlay', patch: { enabled: true, tool: 'shovel' } }));
  assert.ok(isQuickAction({ type: 'effectPatch', key: 'snow', patch: { intensity: 40, pauseOnLargeWindow: false } }));
  assert.ok(!isQuickAction({ type: 'effect', key: 'lava', enabled: true }));
  assert.ok(!isQuickAction({ type: 'effectPatch', key: 'snow', patch: { clearSignal: 9 } }), 'only whitelisted fields');
  assert.ok(!isQuickAction({ type: 'snowPlay', patch: { maxBallSize: 100 } }));
  assert.ok(!isQuickAction({ type: 'preset', id: 'nope' }));
  assert.ok(!isQuickAction(null) && !isQuickAction('x'));
});

test('floating button placement stays on screen, snaps to edges, handles two monitors', () => {
  const works: R4[] = [[0, 0, 3840, 2280], [3840, 0, 5760, 1040]];
  const size = 140, snap = 70, margin = 30;     // 56 / 28 / 12 CSS px at 250 %
  assert.deepEqual(placeButton(-500, 900, size, works, snap, margin), { x: 30, y: 900 }, 'off-screen left → clamped');
  assert.deepEqual(placeButton(3640, 2200, size, works, snap, margin), { x: 3670, y: 2110 }, 'near bottom-right → snapped into the corner');
  assert.deepEqual(placeButton(1800, 1000, size, works, snap, margin), { x: 1800, y: 1000 }, 'free placement keeps its spot');
  const p = placeButton(5000, 500, size, works, snap, margin);
  assert.ok(p.x >= 3840 + margin && p.x <= 5760 - margin - size, 'stays on the second monitor');
  assert.deepEqual(placeButton(100, 100, size, [], snap, margin), { x: 100, y: 100 }, 'no layout yet → unchanged');
});

test('expanded panel opens toward the free side and never leaves the work area', () => {
  const work: R4 = [0, 0, 3840, 2280];
  const panel = { w: 900, h: 1500 };
  const br = panelBounds({ x: 3670, y: 2110, size: 140 }, panel, work);
  assert.deepEqual(br, { x: 3810 - 900, y: 2250 - 1500 }, 'bottom-right button → panel opens up-left');
  const tl = panelBounds({ x: 30, y: 30, size: 140 }, panel, work);
  assert.deepEqual(tl, { x: 30, y: 30 }, 'top-left button → panel opens down-right');
  const big = panelBounds({ x: 30, y: 30, size: 140 }, { w: 900, h: 2600 }, work);
  assert.ok(big.y >= 0, 'taller than the screen → pinned to the top');
});
