/**
 * TASK 043 — Scene Engine: wallpaper profiles, scene presets, compatibility,
 * budgets, wallpaper/scene switching, persistence, unsupported effects.
 */
import { BUILT_IN } from '../data/libraryFixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EFFECT_DEFAULTS, EFFECT_KEYS, normalizeEffects, type EffectKey, type EffectsState } from '../data/effectsState.ts';
import { isQuickAction } from '../data/quickActions.ts';
import { EFFECT_REGISTRY, HARD_COST_CAP, PLANNED_EFFECTS, costOf, isAvailableEffect, isFalling } from './effectRegistry.ts';
import { SCENE_DEFS, type SceneDef } from './scenes.ts';
import {
  SCENE_PROFILES, OPEN_PROFILE, WALLPAPER_SCENES, defineProfile, profileById, profileForWallpaper,
  sceneEffectKeys, sceneInProfile, findScenePreset, type SceneProfile,
} from './profiles.ts';
import { classifyWallpaper, classificationOf } from './wallpaperProfiles.ts';
import { HARD_MAX_ACTIVE, activeEffects, applyScenePreset, enforceScene, isAllowedCombination, validateCombination } from './enforce.ts';
import {
  EMPTY_SELECTION, LS_SCENE, activeSceneOf, loadSceneSelection, parseSelection, persistSceneSelection,
  resolveWallpaperSwitch, selectScene, syncSelection,
} from './sceneState.ts';

const off = (): EffectsState => normalizeEffects(JSON.parse(JSON.stringify(EFFECT_DEFAULTS)));
const withOn = (s: EffectsState, keys: EffectKey[]): EffectsState => {
  const o = { ...s };
  for (const k of keys) o[k] = { ...o[k], enabled: true };
  return o;
};
const P = (id: string) => { const p = profileById(id); assert.equal(p.id, id); return p; };
const scene = (p: SceneProfile, id: string) => { const s = sceneInProfile(p, id); assert.ok(s, `${p.id} offers ${id}`); return s!; };
const sorted = (a: readonly string[]) => [...a].sort();
const ALL_PROFILES = [...SCENE_PROFILES, OPEN_PROFILE];

// Built-in wallpapers, read as text (the library module imports image assets).
const WALLPAPERS = BUILT_IN.map(w => ({ id: w.id, category: w.category, tags: w.tags }));

// ── Wallpaper profile resolution & fallback ─────────────────────────────────

test('every built-in wallpaper is explicitly classified (none needs manual classification)', () => {
  assert.ok(WALLPAPERS.length >= 59, `parsed ${WALLPAPERS.length} wallpapers`);
  for (const w of WALLPAPERS) {
    const c = classificationOf(w.id, w);
    assert.equal(c.source, 'explicit', `${w.id} has an explicit profile`);
    assert.ok(SCENE_PROFILES.some(p => p.id === c.profile), `${w.id} → existing profile ${c.profile}`);
  }
});

test('profile resolution: explicit, then metadata, then the safe open profile', () => {
  assert.equal(profileForWallpaper('snowy-cabin').id, 'winter-night');
  assert.equal(profileForWallpaper('autumn-misty-lake').id, 'rainy-autumn');
  // A future wallpaper without an entry is classified from its metadata…
  assert.equal(profileForWallpaper('new-alpine-hut', { category: 'winter', tags: ['cabin'] }).id, 'winter-night');
  assert.equal(profileForWallpaper('new-park', { category: 'autumn', tags: ['rain', 'bench'] }).id, 'rainy-autumn');
  assert.equal(profileForWallpaper('new-orchard', { category: 'nature', tags: ['Cherry Blossom'] }).id, 'spring-blossom');
  // …and anything unclear, unknown or missing gets the open profile.
  assert.equal(profileForWallpaper('new-abstract', { category: 'cinematic', tags: ['abstract', 'neon'] }), OPEN_PROFILE);
  assert.equal(profileForWallpaper('removed-wallpaper'), OPEN_PROFILE);
  assert.equal(profileForWallpaper(null), OPEN_PROFILE);
  assert.equal(profileForWallpaper(undefined), OPEN_PROFILE);
  assert.equal(classificationOf('removed-wallpaper').source, 'fallback');
  assert.equal(classificationOf('x', { tags: ['autumn'] }).source, 'inferred');
  // An explicit entry always wins over metadata.
  assert.equal(profileForWallpaper('golden-sunset', { category: 'winter', tags: ['snow'] }).id, 'summer-evening');
});

test('metadata inference agrees with the explicit classification where it has an opinion', () => {
  for (const w of WALLPAPERS) {
    const inferred = classifyWallpaper(w);
    if (inferred === null) continue;           // inference abstains → open profile (safe)
    const explicitSeason = profileById(WALLPAPER_SCENES[w.id]).season;
    const inferredSeason = profileById(inferred).season;
    assert.ok(explicitSeason === inferredSeason || explicitSeason === 'any' || inferredSeason === 'any',
      `${w.id}: inferred ${inferred} (${inferredSeason}) vs explicit ${WALLPAPER_SCENES[w.id]} (${explicitSeason})`);
  }
});

// ── Scene data (presets) ────────────────────────────────────────────────────

test('scene data is consistent: unique ids, real profiles, one falling effect unless permitted, budgets', () => {
  const ids = new Set<string>();
  for (const d of SCENE_DEFS) {
    assert.ok(!ids.has(d.id), `unique id ${d.id}`); ids.add(d.id);
    assert.ok(d.profiles.length >= 1, `${d.id} has a profile`);
    for (const pid of d.profiles) assert.ok(SCENE_PROFILES.some(p => p.id === pid), `${d.id}: profile ${pid} exists`);
    const keys = sceneEffectKeys(d);
    assert.ok(keys.length >= 1 && keys.every(isAvailableEffect), `${d.id}: real effects`);
    const falling = keys.filter(isFalling);
    assert.ok(falling.length <= 1 || d.allowsMultipleFalling, `${d.id}: one falling effect unless explicitly permitted`);
    assert.ok(!(keys.includes('rain') && keys.includes('snow')) || d.sleet, `${d.id}: Rain + Snow only in a sleet scene`);
    assert.ok(costOf(keys) <= d.budget.costCap && d.budget.costCap <= HARD_COST_CAP, `${d.id}: cost ${costOf(keys)} within its budget`);
    assert.ok(d.budget.particleScale > 0 && d.budget.particleScale <= 1, `${d.id}: particle scale`);
  }
  assert.ok(!SCENE_DEFS.some(d => d.sleet), 'no sleet scene is defined (Rain + Snow stays disabled)');
});

test('every profile offers valid scenes, a default scene, and budgets within the hard limits', () => {
  for (const p of SCENE_PROFILES) {
    assert.ok(p.presets.length >= 2, `${p.id} offers scene variations`);
    assert.ok(p.presets.some(s => s.id === p.defaultScene), `${p.id}: default scene ${p.defaultScene} offered`);
    assert.equal(p.defaultPreset, p.defaultScene);
    assert.ok(p.budget.maxActive <= HARD_MAX_ACTIVE && p.budget.costCap <= HARD_COST_CAP && p.budget.maxFalling === 1);
    for (const s of p.presets) {
      assert.ok(isAllowedCombination(sceneEffectKeys(s), p), `${p.id}: scene ${s.id} is an allowed combination (${validateCombination(sceneEffectKeys(s), p)})`);
      assert.ok(costOf(sceneEffectKeys(s)) <= Math.min(s.budget.costCap, p.budget.costCap), `${p.id}/${s.id} cost`);
    }
  }
});

test('initial seasonal profiles provide the required scenes', () => {
  const has = (pid: string, keys: EffectKey[]) =>
    P(pid).presets.some(s => sorted(sceneEffectKeys(s)).join() === sorted(keys).join());
  // Winter
  assert.ok(has('winter-night', ['snow']) && has('winter-night', ['snow', 'starfall']));
  assert.equal(scene(P('winter-night'), 'winter-blizzard').effects.snow?.mode, 'blizzard');
  // Autumn
  assert.ok(has('rainy-autumn', ['autumnLeaves']) && has('rainy-autumn', ['rain']));
  assert.ok(has('rainy-autumn', ['rain', 'autumnLeaves']) && has('rainy-autumn', ['rain', 'starfall']));
  assert.ok(has('sunny-autumn', ['autumnLeaves']));
  // Spring
  assert.ok(has('spring-blossom', ['sakura']) && has('spring-blossom', ['pollen']));
  assert.ok(has('spring-blossom', ['sakura', 'pollen']) && has('spring-blossom', ['sakura', 'fireflies']));
  // Summer
  assert.ok(has('summer-night', ['fireflies']) && has('summer-night', ['starfall']) && has('summer-evening', ['pollen', 'fireflies']));
  assert.ok(has('summer-night', ['rain']), 'rain for the suitable summer environment (forest at night)');
  assert.ok(!P('summer-evening').compatible.includes('rain'), 'no rain on the golden-hour landscape');
  // Shared scenes keep their identity across profiles; profile overrides apply.
  assert.deepEqual(sorted(scene(P('misty-morning'), 'morning-pollen').profiles), sorted(['misty-morning', 'spring-blossom']));
  assert.equal(scene(P('rainy-city'), 'starfall-sky').effects.starfall?.mode, 'gentle');
  assert.equal(scene(P('summer-night'), 'starfall-sky').effects.starfall?.mode, 'normal');
});

// ── Compatibility & invalid combinations ────────────────────────────────────

test('Rain + Snow is never allowed (no sleet scene), in any profile', () => {
  for (const p of ALL_PROFILES) {
    assert.ok(!isAllowedCombination(['rain', 'snow'], p), p.id);
    const s = enforceScene(withOn(off(), ['rain', 'snow']), null, p);
    const act = activeEffects(s);
    assert.ok(!(act.includes('rain') && act.includes('snow')), `${p.id}: ${act}`);
  }
  assert.ok(validateCombination(['rain', 'snow'], OPEN_PROFILE).includes('exclusive-pair'));
});

test('one primary falling effect at a time unless a scene explicitly permits more', () => {
  // Open profile: two falling effects are refused; the newly enabled one wins.
  const prev = withOn(off(), ['snow']);
  const s = enforceScene(withOn(prev, ['sakura']), prev, OPEN_PROFILE);
  assert.deepEqual(activeEffects(s), ['sakura']);
  assert.ok(validateCombination(['snow', 'sakura'], OPEN_PROFILE).includes('multiple-falling'));
  // Rainy Autumn permits Rain + Leaves because its scene says so…
  assert.ok(isAllowedCombination(['rain', 'autumnLeaves'], P('rainy-autumn')));
  // …the same combination without that scene is refused, even if the combo is listed.
  const noMix = defineProfile({
    id: 'fixture-autumn', name: 'Fixture', season: 'autumn', environment: 'test',
    compatible: ['rain', 'autumnLeaves'], combos: [['rain', 'autumnLeaves']], defaultScene: 'rainy-autumn-rain',
  }, SCENE_DEFS.filter(d => d.id !== 'rainy-autumn-mix').map(d => ({ ...d, profiles: [...d.profiles, 'fixture-autumn'] })));
  assert.deepEqual(validateCombination(['rain', 'autumnLeaves'], noMix), ['multiple-falling']);
});

test('incompatible and invalid combinations are resolved; allowed sets are kept as the same object', () => {
  const w = P('winter-night');
  assert.deepEqual(activeEffects(enforceScene(withOn(off(), ['snow', 'rain', 'sakura', 'pollen']), null, w)), ['snow']);
  const ok = withOn(off(), ['snow', 'starfall']);
  assert.equal(enforceScene(ok, ok, w), ok);
  // Upgrading an old saved Snow + Rain state on the open profile keeps one of them (not both, not none).
  const legacy = enforceScene(withOn(off(), ['snow', 'rain']), null, OPEN_PROFILE);
  assert.equal(activeEffects(legacy).length, 1);
  // Enabling every effect at once, or one by one, never yields an invalid set.
  for (const p of ALL_PROFILES) {
    assert.ok(isAllowedCombination(activeEffects(enforceScene(withOn(off(), [...EFFECT_KEYS]), null, p)), p), p.id);
    let cur = off();
    for (const k of EFFECT_KEYS) { cur = enforceScene(withOn(cur, [k]), cur, p); assert.ok(isAllowedCombination(activeEffects(cur), p), `${p.id} +${k}`); }
  }
});

// ── Budget enforcement ──────────────────────────────────────────────────────

test('effect budget: ambient accents, total cost and effect count are capped', () => {
  const fixture = defineProfile({
    id: 'fixture-night', name: 'Fixture', season: 'summer', environment: 'test',
    compatible: ['fireflies', 'starfall', 'pollen', 'rain', 'autumnLeaves'],
    combos: [['fireflies', 'starfall', 'pollen'], ['rain', 'autumnLeaves', 'starfall']],
    defaultScene: '', budget: { maxActive: 3, maxAmbient: 1, costCap: 4 },
  }, []);
  assert.ok(validateCombination(['fireflies', 'starfall'], fixture).includes('too-many-ambient'));
  assert.ok(isAllowedCombination(['fireflies'], fixture));
  // Rain (3) + Autumn Leaves (2) = 5 > cap 4 (and two falling effects without a scene).
  assert.ok(validateCombination(['rain', 'autumnLeaves'], fixture).includes('over-cost'));
  // The newest accent wins within the accent budget.
  const prev = withOn(off(), ['fireflies']);
  assert.deepEqual(activeEffects(enforceScene(withOn(prev, ['pollen']), prev, fixture)), ['pollen']);
  // Hard limits hold whatever a profile says.
  const greedy = defineProfile({
    id: 'fixture-greedy', name: 'Greedy', season: 'any', environment: 'test',
    compatible: ['pollen', 'fireflies', 'starfall', 'sakura'], combos: [['pollen', 'fireflies', 'starfall', 'sakura']],
    defaultScene: '', budget: { maxActive: 9, maxAmbient: 9, costCap: 99 },
  }, []);
  assert.ok(validateCombination(['pollen', 'fireflies', 'starfall', 'sakura'], greedy).includes('too-many'));
  assert.equal(activeEffects(enforceScene(withOn(off(), ['pollen', 'fireflies', 'starfall', 'sakura']), null, greedy)).length, HARD_MAX_ACTIVE);
  assert.equal(EFFECT_REGISTRY.rain.cost + EFFECT_REGISTRY.autumnLeaves.cost, HARD_COST_CAP);
});

// ── Scene switching ─────────────────────────────────────────────────────────

test('applying scenes replaces the running effects; settings outside the scene are kept', () => {
  const w = P('winter-night');
  let s = withOn(off(), ['snow']);
  s = { ...s, snow: { ...s.snow, snowDepth: 77, accumulation: false, icicleFrequency: 12 } };
  const night = applyScenePreset(s, scene(w, 'winter-night'), w);
  assert.deepEqual(activeEffects(night), ['snow', 'starfall']);
  const bliz = applyScenePreset(night, scene(w, 'winter-blizzard'), w);
  assert.deepEqual(activeEffects(bliz), ['snow']);
  assert.equal(bliz.snow.mode, 'blizzard');
  assert.equal(bliz.snow.snowDepth, 77, 'the user\'s Snow settings outside the scene are untouched');
  assert.equal(bliz.snow.accumulation, false);
  assert.equal(bliz.snow.icicleFrequency, 12);
  const a = P('rainy-autumn');
  let r = off();
  r = { ...r, rain: { ...r.rain, surfaceDroplets: false, dropletSize: 80, pauseOnLargeWindow: false } };
  const mix = applyScenePreset(r, scene(a, 'rainy-autumn-mix'), a);
  assert.deepEqual(sorted(activeEffects(mix)), ['autumnLeaves', 'rain']);
  assert.equal(mix.rain.surfaceDroplets, false);
  assert.equal(mix.rain.dropletSize, 80);
  assert.equal(mix.rain.pauseOnLargeWindow, false);
});

test('a scene always has the same motion look (no parameters left over from the previous scene)', () => {
  const w = P('winter-night');
  const bliz = applyScenePreset(off(), scene(w, 'winter-blizzard'), w);
  assert.equal(bliz.snow.windStrength, 85);
  const night = applyScenePreset(bliz, scene(w, 'winter-night'), w);
  assert.equal(night.snow.mode, 'normal');
  assert.equal(night.snow.windStrength, 30, 'wind comes from the scene mode, not from Blizzard');
  assert.equal(night.snow.windDirection, 12);
  const fresh = applyScenePreset(off(), scene(w, 'winter-night'), w);
  for (const f of ['intensity', 'speed', 'windStrength', 'windDirection'] as const) assert.equal(night.snow[f], fresh.snow[f], f);
  // Rain: the mode's look fields apply, the user's window-droplet choice does not change.
  const a = P('rainy-autumn');
  let r = off(); r = { ...r, rain: { ...r.rain, surfaceDroplets: false, windStrength: 99 } };
  const rain = applyScenePreset(r, scene(a, 'rainy-autumn-rain'), a);
  assert.equal(rain.rain.windStrength, 35);
  assert.equal(rain.rain.surfaceDroplets, false);
});

test('active scene: selection disambiguates scenes with the same effects; custom and off are reported', () => {
  const w = P('winter-night');
  const bliz = applyScenePreset(off(), scene(w, 'winter-blizzard'), w);
  const a1 = activeSceneOf(bliz, w, 'winter-blizzard');
  assert.ok(a1.kind === 'scene' && a1.preset.id === 'winter-blizzard');
  const a2 = activeSceneOf(bliz, w, null);
  assert.ok(a2.kind === 'scene' && a2.preset.id === 'winter-quiet', 'first scene with the same effects');
  assert.deepEqual(activeSceneOf(off(), w, 'winter-night'), { kind: 'off' });
  const custom = activeSceneOf(withOn(off(), ['starfall']), w, null);
  assert.ok(custom.kind === 'custom' && custom.effects.join() === 'starfall');
  // syncSelection follows the running effects and keeps the choice when everything is off.
  let sel = selectScene(EMPTY_SELECTION, w, 'winter-blizzard');
  assert.equal(syncSelection(sel, bliz, w), sel, 'no change → same object');
  sel = syncSelection(sel, withOn(off(), ['starfall']), w);
  assert.equal(sel.selected, null);
  assert.equal(sel.byProfile['winter-night'], 'winter-blizzard', 'per-profile memory kept');
  const offSel = selectScene(EMPTY_SELECTION, w, 'winter-night');
  assert.equal(syncSelection(offSel, off(), w), offSel, 'pause/off keeps the selected scene');
});

test('scenes are only offered and applied for their own profiles; quick actions are validated', () => {
  assert.equal(sceneInProfile(P('summer-night'), 'winter-blizzard'), null);
  assert.equal(sceneInProfile(P('summer-night'), 'no-such-scene'), null);
  assert.ok(findScenePreset('rainy-autumn-clearing'));
  assert.ok(isQuickAction({ type: 'scenePreset', id: 'starfall-sky' }));
  assert.ok(isQuickAction({ type: 'sceneOff' }));
  assert.ok(!isQuickAction({ type: 'scenePreset', id: 'obsolete-scene' }));
  assert.ok(!isQuickAction({ type: 'effect', key: 'aurora', enabled: true }));
});

// ── Wallpaper switching ─────────────────────────────────────────────────────

test('wallpaper switch: nothing starts when nothing runs; allowed effects keep running unchanged', () => {
  const w = P('winter-night'), s = P('summer-night'), sum = P('summer-evening');
  const quiet = off();
  const r0 = resolveWallpaperSwitch(quiet, EMPTY_SELECTION, w, s);
  assert.equal(r0.effects, quiet);
  assert.equal(r0.applied, null);
  // Fireflies are allowed on both summer profiles → unchanged object.
  const ff = applyScenePreset(off(), scene(s, 'summer-fireflies'), s);
  const r1 = resolveWallpaperSwitch(ff, selectScene(EMPTY_SELECTION, s, 'summer-fireflies'), s, sum);
  assert.equal(r1.effects, ff);
  assert.equal(r1.selection.selected, 'summer-fireflies');
});

test('wallpaper switch: incompatible effects are replaced by the new wallpaper\'s remembered or default scene', () => {
  const w = P('winter-night'), a = P('rainy-autumn'), open = OPEN_PROFILE;
  const snow = applyScenePreset(off(), scene(w, 'winter-night'), w);
  let sel = selectScene(EMPTY_SELECTION, w, 'winter-night');
  // Winter → Autumn: Snow + Starfall cannot run → autumn default (Rain).
  const r1 = resolveWallpaperSwitch(snow, sel, w, a);
  assert.equal(r1.applied, 'rainy-autumn-rain');
  assert.deepEqual(activeEffects(r1.effects), ['rain']);
  // The user picks Rain + Leaves on autumn, goes back to winter, then to autumn again.
  const mix = applyScenePreset(r1.effects, scene(a, 'rainy-autumn-mix'), a);
  sel = selectScene(r1.selection, a, 'rainy-autumn-mix');
  const r2 = resolveWallpaperSwitch(mix, sel, a, w);
  assert.equal(r2.applied, 'winter-night', 'winter remembers its last scene');
  const r3 = resolveWallpaperSwitch(r2.effects, r2.selection, w, a);
  assert.equal(r3.applied, 'rainy-autumn-mix', 'autumn remembers Rain + Leaves');
  assert.deepEqual(sorted(activeEffects(r3.effects)), ['autumnLeaves', 'rain']);
  // To the open profile (no ATMOS wallpaper): Rain + Leaves is two falling effects → trimmed, not replaced.
  const r4 = resolveWallpaperSwitch(r3.effects, r3.selection, a, open);
  assert.equal(r4.applied, null);
  assert.equal(activeEffects(r4.effects).length, 1);
  assert.ok(isAllowedCombination(activeEffects(r4.effects), open));
});

// ── Persistence & restoration ───────────────────────────────────────────────

function memStore(init: Record<string, string> = {}) {
  const m = new Map(Object.entries(init));
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

test('scene selection persists and restores; invalid or obsolete ids are dropped safely', () => {
  const st = memStore();
  const w = P('winter-night');
  const sel = selectScene(selectScene(EMPTY_SELECTION, P('rainy-autumn'), 'rainy-autumn-mix'), w, 'winter-blizzard');
  persistSceneSelection(sel, st);
  assert.deepEqual(loadSceneSelection(st), sel);
  assert.ok(st.m.has(LS_SCENE));
  // Restart: the restored effects + selection give the same active scene.
  const effects = applyScenePreset(off(), scene(w, 'winter-blizzard'), w);
  const restored = normalizeEffects(JSON.parse(JSON.stringify(effects)));
  const after = activeSceneOf(enforceScene(restored, null, w), w, loadSceneSelection(st).selected);
  assert.ok(after.kind === 'scene' && after.preset.id === 'winter-blizzard');
  // Corrupt / obsolete data.
  assert.deepEqual(parseSelection('not json'), EMPTY_SELECTION);
  assert.deepEqual(parseSelection('null'), EMPTY_SELECTION);
  assert.deepEqual(parseSelection(JSON.stringify({ selected: 'gone-scene', byProfile: { 'winter-night': 'gone', x: 5, 'summer-night': 'summer-sky' } })),
    { v: 1, selected: null, byProfile: { 'summer-night': 'summer-sky' } });
  assert.deepEqual(loadSceneSelection(memStore({ [LS_SCENE]: '{"selected":42}' })), EMPTY_SELECTION);
  assert.deepEqual(loadSceneSelection(null), EMPTY_SELECTION);
  // A saved scene of another profile is ignored for the current wallpaper (no crash, derived instead).
  const a = activeSceneOf(effects, w, 'rainy-autumn-mix');
  assert.ok(a.kind === 'scene' && a.preset.id === 'winter-quiet');
});

test('existing saved effect settings are preserved by the scene engine (no reset)', () => {
  const user = off();
  user.rain = { ...user.rain, enabled: true, intensity: 63, windDirection: -40, rainCursor: false };
  user.snow = { ...user.snow, snowflakeSize: 90 };
  const a = P('rainy-autumn');
  const s = enforceScene(user, null, a);
  assert.equal(s, user, 'an allowed restored state is used as-is');
  // When enforcement has to switch something off, only `enabled` changes.
  const w = P('winter-night');
  const t = enforceScene(user, null, w);
  assert.equal(t.rain.enabled, false);
  assert.equal(t.rain.intensity, 63);
  assert.equal(t.rain.windDirection, -40);
  assert.equal(t.rain.rainCursor, false);
  assert.equal(t.snow.snowflakeSize, 90);
});

// ── Unsupported / planned effects ───────────────────────────────────────────

test('unsupported and planned effects never activate', () => {
  assert.deepEqual(PLANNED_EFFECTS, [], 'every effect named by the TASK 043 profiles exists');
  assert.ok(!isAvailableEffect('aurora'));
  assert.deepEqual(validateCombination(['aurora'], OPEN_PROFILE), ['unavailable']);
  assert.deepEqual(validateCombination(['snow', 'sleet'], P('winter-night')), ['unavailable']);
  // A scene that needs a planned effect is listed as unavailable and cannot be applied.
  const fixtureDefs: SceneDef[] = [
    { id: 'fx-aurora', name: 'Aurora Night', profiles: ['fixture-north'], intensity: 'calm', budget: { costCap: 3, particleScale: 1 },
      planned: ['aurora'], effects: { snow: { enabled: true } } },
    { id: 'fx-snow', name: 'Snow', profiles: ['fixture-north'], intensity: 'calm', budget: { costCap: 2, particleScale: 1 },
      effects: { snow: { enabled: true } } },
  ];
  const north = defineProfile({
    id: 'fixture-north', name: 'North', season: 'winter', environment: 'test',
    compatible: ['snow'], combos: [['snow']], defaultScene: 'fx-aurora', planned: ['aurora'],
  }, fixtureDefs);
  assert.deepEqual(north.presets.map(p => p.id), ['fx-snow']);
  assert.deepEqual(north.unavailablePresets.map(p => p.id), ['fx-aurora']);
  assert.equal(north.defaultScene, 'fx-snow', 'an unavailable default falls back to an available scene');
  assert.equal(sceneInProfile(north, 'fx-aurora'), null);
  const before = off();
  assert.equal(applyScenePreset(before, north.unavailablePresets[0], north), before);
  // A profile's compatible list never contains an unimplemented effect.
  for (const p of ALL_PROFILES) assert.ok(p.compatible.every(isAvailableEffect), p.id);
});
