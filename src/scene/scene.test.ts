import { BUILT_IN_IDS, LOCAL_IDS } from '../data/libraryFixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EFFECT_DEFAULTS, EFFECT_KEYS, normalizeEffects, type EffectKey, type EffectsState } from '../data/effectsState.ts';
import { SCENE_PROFILES, OPEN_PROFILE, WALLPAPER_SCENES, profileForWallpaper, profileById, findScenePreset } from './profiles.ts';
import { enforceScene, activeEffects, applyScenePreset, isAllowedCombination, HARD_MAX_ACTIVE } from './enforce.ts';
import { isQuickAction } from '../data/quickActions.ts';
import { readFileSync } from 'node:fs';

const off = (): EffectsState => normalizeEffects(JSON.parse(JSON.stringify(EFFECT_DEFAULTS)));
const withOn = (s: EffectsState, keys: EffectKey[]): EffectsState => {
  const o = { ...s };
  for (const k of keys) o[k] = { ...o[k], enabled: true };
  return o;
};
const winter = profileById('winter-night'), summer = profileById('summer-night');

test('every built-in wallpaper has a scene profile; unknown or none → open profile', () => {
  const ids = [...BUILT_IN_IDS, ...LOCAL_IDS];
  assert.ok(ids.length >= 68, `found ${ids.length} wallpapers`);
  for (const id of ids) assert.ok(WALLPAPER_SCENES[id], `wallpaper ${id} has a profile`);
  for (const pid of Object.values(WALLPAPER_SCENES)) assert.ok(SCENE_PROFILES.some(p => p.id === pid), `profile ${pid} exists`);
  assert.equal(profileForWallpaper(null), OPEN_PROFILE);
  assert.equal(profileForWallpaper('not-a-wallpaper'), OPEN_PROFILE);
  assert.equal(profileForWallpaper('budapest-christmas-2').id, 'winter-night');
});

test('profiles are internally consistent (combos ⊆ compatible, presets allowed, budgets ≤ hard max)', () => {
  for (const p of [...SCENE_PROFILES, OPEN_PROFILE]) {
    for (const c of p.combos) for (const k of c) assert.ok(p.compatible.includes(k), `${p.id}: combo effect ${k} is compatible`);
    assert.ok(p.budget.maxActive >= 1 && p.budget.maxActive <= HARD_MAX_ACTIVE, `${p.id} budget`);
    for (const pr of p.presets) {
      const keys = (Object.keys(pr.effects) as EffectKey[]).filter(k => pr.effects[k]?.enabled !== false);
      assert.ok(isAllowedCombination(keys, p), `${p.id} preset ${pr.id} is an allowed combination`);
    }
    if (p.presets.length) assert.ok(p.presets.some(x => x.id === p.defaultPreset), `${p.id} default preset exists`);
  }
});

test('incompatible effects are switched off; compatible ones stay', () => {
  const s = enforceScene(withOn(off(), ['snow', 'rain', 'sakura']), null, winter);
  assert.deepEqual(activeEffects(s), ['snow']);
});

test('an allowed combination is kept unchanged (same object, no update loop)', () => {
  const s0 = withOn(off(), ['snow', 'starfall']);
  assert.equal(enforceScene(s0, s0, winter), s0);
  const quiet = off();
  assert.equal(enforceScene(quiet, quiet, summer), quiet);
});

test('the effect the user just enabled wins; the conflicting one is turned off', () => {
  // Spring blossom: petals+pollen allowed, adding fireflies → a pair containing fireflies is kept.
  // (Was Summer Night + Campfire Embers; Embers was removed in TASK 050.)
  const spring = profileById('spring-blossom');
  const prev = withOn(off(), ['sakura', 'pollen']);
  const next = withOn(prev, ['fireflies']);
  const s = enforceScene(next, prev, spring);
  const act = activeEffects(s);
  assert.ok(act.includes('fireflies'), 'new effect kept');
  assert.equal(act.length, 2, 'budget of two respected');
  assert.ok(isAllowedCombination(act, spring));
  // Summer night: enabling Rain over Fireflies + Starfall keeps Rain (the newest), alone.
  const sPrev = withOn(off(), ['fireflies', 'starfall']);
  const sAct = activeEffects(enforceScene(withOn(sPrev, ['rain']), sPrev, summer));
  assert.deepEqual(sAct, ['rain']);
  assert.ok(isAllowedCombination(sAct, summer));
});

test('never all effects at once — in any profile, whatever the input', () => {
  const all = withOn(off(), [...EFFECT_KEYS]);
  for (const p of [...SCENE_PROFILES, OPEN_PROFILE]) {
    const s = enforceScene(all, off(), p);
    const act = activeEffects(s);
    assert.ok(act.length <= Math.min(p.budget.maxActive, HARD_MAX_ACTIVE), `${p.id}: ${act.join(',')}`);
    assert.ok(isAllowedCombination(act, p), `${p.id}: result is allowed`);
    // Enabling everything one by one also never exceeds the budget.
    let cur = off();
    for (const k of EFFECT_KEYS) {
      cur = enforceScene(withOn(cur, [k]), cur, p);
      assert.ok(isAllowedCombination(activeEffects(cur), p), `${p.id} after enabling ${k}`);
    }
  }
});

test('open profile (no ATMOS wallpaper): any effect, at most two', () => {
  let s = off();
  s = enforceScene(withOn(s, ['rain']), s, OPEN_PROFILE);
  s = enforceScene(withOn(s, ['snow']), s, OPEN_PROFILE);
  s = enforceScene(withOn(s, ['pollen']), s, OPEN_PROFILE);
  const act = activeEffects(s);
  assert.equal(act.length, 2);
  assert.ok(act.includes('pollen'), 'latest wins');
});

test('wallpaper switch: the new profile turns off what no longer fits', () => {
  const s = withOn(off(), ['snow', 'starfall']);
  const after = enforceScene(s, s, profileById('spring-blossom'));
  assert.deepEqual(activeEffects(after), []);
  const s2 = withOn(off(), ['rain']);
  assert.deepEqual(activeEffects(enforceScene(s2, s2, profileById('rainy-autumn'))), ['rain']);
});

test('scene presets: apply exactly their effects; quick action validation', () => {
  const p = profileById('rainy-autumn');
  const preset = p.presets.find(x => x.id === 'rainy-autumn-mix')!;
  const s = applyScenePreset(withOn(off(), ['snow']), preset, p);
  assert.deepEqual(activeEffects(s).sort(), ['autumnLeaves', 'rain']);
  assert.equal(s.rain.mode, 'gentle');
  assert.ok(findScenePreset('summer-sky'));
  assert.ok(isQuickAction({ type: 'scenePreset', id: 'winter-blizzard' }));
  assert.ok(!isQuickAction({ type: 'scenePreset', id: 'nope' }));
  assert.ok(isQuickAction({ type: 'effect', key: 'pollen', enabled: true }), 'new effect keys accepted');
});

test('older saved states without the new effects are normalised', () => {
  const legacy = { snow: { enabled: true }, rain: { enabled: false } } as unknown as Partial<EffectsState>;
  const s = normalizeEffects(legacy);
  for (const k of EFFECT_KEYS) assert.ok(s[k] && typeof s[k].intensity === 'number', k);
  assert.equal(s.snow.enabled, true);
  assert.equal(s.pollen.enabled, false);
});
