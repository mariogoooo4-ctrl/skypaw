/**
 * TASK 050 — one composited window where possible: which surface draws what,
 * and when the overlay window is needed at all.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT_DEFAULTS, EFFECT_KEYS, type EffectKey, type EffectsState } from '../data/effectsState.ts';
import { AMBIENT_KEYS } from './engine.ts';
import { ambientLayerOf, ambientParamsFor, ambientPauseWanted, desktopLayerWanted, overlayWanted } from './layers.ts';

const withOn = (keys: readonly EffectKey[]): EffectsState => {
  const s = JSON.parse(JSON.stringify(EFFECT_DEFAULTS)) as EffectsState;
  for (const k of keys) s[k].enabled = true;
  return s;
};
const drawnOn = (s: EffectsState, layer: 'desktop' | 'overlay') =>
  AMBIENT_KEYS.filter(k => ambientParamsFor(s, true, layer)[k].enabled).sort();

test('layers: Fireflies / Starfall scenes need no overlay window — drawn behind windows', () => {
  for (const keys of [['fireflies'], ['starfall'], ['fireflies', 'starfall']] as EffectKey[][]) {
    const s = withOn(keys);
    assert.equal(overlayWanted(s), false, keys.join('+'));
    assert.equal(desktopLayerWanted(s), true);
    assert.deepEqual(drawnOn(s, 'desktop'), [...keys].sort());
    assert.deepEqual(drawnOn(s, 'overlay'), []);
  }
  // Petals + Fireflies, Pollen + Fireflies: one window instead of two.
  for (const keys of [['sakura', 'fireflies'], ['pollen', 'fireflies']] as EffectKey[][]) {
    const s = withOn(keys);
    assert.equal(overlayWanted(s), false);
    assert.deepEqual(drawnOn(s, 'desktop'), [...keys].sort());
  }
});

test('layers: with Snow, Rain or Autumn Leaves the accents join the overlay', () => {
  const sf = withOn(['snow', 'starfall']);
  assert.equal(overlayWanted(sf), true);
  assert.equal(desktopLayerWanted(sf), false, 'Snow + Starfall stays one window (the overlay)');
  assert.deepEqual(drawnOn(sf, 'overlay'), ['starfall']);
  const rs = withOn(['rain', 'starfall']);
  assert.equal(overlayWanted(rs), true);
  assert.equal(desktopLayerWanted(rs), true, 'Rain still draws on both surfaces (TASK 038/041 unchanged)');
  assert.deepEqual(drawnOn(rs, 'overlay'), ['starfall']);
  assert.equal(overlayWanted(withOn(['autumnLeaves'])), true);
  // Petals stay behind windows whatever else runs.
  assert.equal(ambientLayerOf('sakura', withOn(['snow'])), 'desktop');
  assert.equal(ambientLayerOf('pollen', withOn(['autumnLeaves', 'pollen'])), 'desktop');
});

test('layers: every combination — each running ambient effect is drawn by exactly one surface', () => {
  const keys = [...EFFECT_KEYS];
  for (let mask = 0; mask < 1 << keys.length; mask++) {
    const on = keys.filter((_, i) => mask & (1 << i));
    const s = withOn(on);
    const desk = ambientParamsFor(s, true, 'desktop'), over = ambientParamsFor(s, true, 'overlay');
    for (const k of AMBIENT_KEYS) {
      const want = on.includes(k);
      assert.equal(desk[k].enabled !== over[k].enabled, want, `${on.join('+')}: ${k}`);
      if (desk[k].enabled) assert.ok(desktopLayerWanted(s), `${on.join('+')}: desktop layer runs for ${k}`);
      if (over[k].enabled) assert.ok(overlayWanted(s), `${on.join('+')}: overlay runs for ${k}`);
    }
    // Paused / globally off: nothing anywhere.
    for (const layer of ['desktop', 'overlay'] as const) {
      const p = ambientParamsFor(s, false, layer);
      assert.ok(AMBIENT_KEYS.every(k => !p[k].enabled));
    }
  }
});

test('layers: the large-window detector runs only on the surface that draws the effect', () => {
  const ff = withOn(['fireflies']);
  assert.equal(ambientPauseWanted(ff, 'desktop'), true);
  assert.equal(ambientPauseWanted(ff, 'overlay'), false);
  const sf = withOn(['snow', 'fireflies']);
  assert.equal(ambientPauseWanted(sf, 'desktop'), false);
  assert.equal(ambientPauseWanted(sf, 'overlay'), true);
  const none = withOn([]);
  assert.equal(overlayWanted(none), false);
  assert.equal(desktopLayerWanted(none), false);
});
