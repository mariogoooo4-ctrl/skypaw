/** TASK 050 — season-first experience: selecting a season applies a complete, valid seasonal scene. */
import { BUILT_IN_IDS, PUBLIC_IDS } from '../data/libraryFixture.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { EFFECT_DEFAULTS, normalizeEffects, type EffectKey, type EffectsState } from '../data/effectsState.ts';
import { activeEffects, isAllowedCombination, HARD_MAX_ACTIVE } from './enforce.ts';
import { EMPTY_SELECTION, parseSelection, type SceneSelection } from './sceneState.ts';
import { profileById } from './profiles.ts';
import {
  SEASON_KEYS, SEASON_DEFS, EMPTY_SEASON_STATE, LS_SEASON,
  planSeason, recordWallpaper, resetSeason, currentSeason, seasonOfWallpaper,
  resolveSeasonWallpaper, parseSeasonState, loadSeasonState, persistSeasonState, planSeasonInLibrary, seasonWallpaperInLibrary, type SeasonState,
} from './seasonExperience.ts';

// Wallpaper ids as the library has them (src/data/libraryFixture.ts; local imports may be absent).
const BUILT_IN = [...BUILT_IN_IDS];
const PUB = [...PUBLIC_IDS];
const LOCAL = ['spring-garden-cottage', 'summer-campfire', 'autumn-rain-cottage', 'island-lighthouse', 'neon-highway', 'rio-sunset', 'christmas-aurora', 'snowy-street', 'winter-village'];
const ALL = [...BUILT_IN, ...LOCAL];
const off = (): EffectsState => normalizeEffects(JSON.parse(JSON.stringify(EFFECT_DEFAULTS)));
const withOn = (keys: EffectKey[]) => { const s = off(); for (const k of keys) s[k] = { ...s[k], enabled: true }; return s; };
const ctx = (effects = off(), selection: SceneSelection = EMPTY_SELECTION, state: SeasonState = EMPTY_SEASON_STATE, available = ALL) => ({ effects, selection, state, available });
const on = (s: EffectsState) => activeEffects(s).sort();

test('seasons: the built-in library has every season default', () => {
  assert.ok(BUILT_IN.length >= 59, `parsed ${BUILT_IN.length} built-ins`);
  for (const s of SEASON_KEYS) assert.ok(PUB.includes(SEASON_DEFS[s].wallpapers[0]), `${s} default ships in public builds`);
});

test('seasons: Winter → winter wallpaper, Snow + Starfall', () => {
  const p = planSeason('winter', ctx(withOn(['sakura'])))!;
  assert.equal(p.wallpaperId, 'blue-hour-bells');
  assert.equal(p.profile.season, 'winter');
  assert.equal(p.scene?.id, 'winter-night');
  assert.deepEqual(on(p.effects), ['snow', 'starfall']);
  assert.equal(p.state.active, 'winter');
  assert.equal(p.selection.selected, 'winter-night');
});

test('seasons: Spring → spring wallpaper, Blossom Petals + Spring Pollen within the budget', () => {
  const p = planSeason('spring', ctx(withOn(['snow', 'starfall'])))!;
  assert.equal(p.wallpaperId, 'apricot-valley');
  assert.equal(p.scene?.id, 'spring-pollen');
  assert.deepEqual(on(p.effects), ['pollen', 'sakura']);
  assert.ok(activeEffects(p.effects).length <= p.profile.budget.maxActive);
});

test('seasons: Summer → summer wallpaper, Fireflies + Starfall, never Campfire Embers', () => {
  const p = planSeason('summer', ctx(withOn(['rain'])))!;
  assert.equal(p.wallpaperId, 'august-fireflies');
  assert.equal(p.scene?.id, 'summer-sky');
  assert.deepEqual(on(p.effects), ['fireflies', 'starfall']);
  assert.ok(!('embers' in p.effects));
  // Every summer wallpaper resolves to a Fireflies / Starfall / Pollen scene.
  for (const w of SEASON_DEFS.summer.wallpapers) {
    const q = planSeason('summer', ctx(off(), EMPTY_SELECTION, { ...EMPTY_SEASON_STATE, wallpaper: { summer: w } }))!;
    assert.equal(q.wallpaperId, w);
    assert.ok(on(q.effects).every(k => ['fireflies', 'starfall', 'pollen'].includes(k)), `${w}: ${on(q.effects)}`);
  }
});

test('seasons: Autumn → autumn wallpaper, Rain + Autumn Leaves (the explicit mixed scene)', () => {
  const p = planSeason('autumn', ctx(withOn(['snow'])))!;
  assert.equal(p.wallpaperId, 'november-inlet');
  assert.equal(p.scene?.id, 'rainy-autumn-mix');
  assert.deepEqual(on(p.effects), ['autumnLeaves', 'rain']);
  assert.equal(p.effects.rain.mode, 'gentle', 'Rain keeps its own preset parameters (physics untouched)');
});

test('seasons: every plan is a valid Scene Engine combination; switching seasons stops what does not belong', () => {
  let effects = off(), selection = EMPTY_SELECTION, state = EMPTY_SEASON_STATE;
  const order = ['winter', 'spring', 'summer', 'autumn', 'winter', 'summer', 'spring', 'autumn'] as const;
  for (const s of order) {
    const p = planSeason(s, { effects, selection, state, available: ALL })!;
    const act = activeEffects(p.effects);
    assert.ok(act.length > 0 && act.length <= HARD_MAX_ACTIVE, s);
    assert.ok(isAllowedCombination(act, p.profile), `${s}: ${act}`);
    for (const k of act) assert.ok(p.profile.compatible.includes(k), `${s}: ${k} is compatible`);
    // Nothing from the previous season survives unless the new scene uses it.
    for (const k of activeEffects(effects)) if (!act.includes(k)) assert.equal(p.effects[k].enabled, false);
    ({ effects, selection, state } = p);
    assert.equal(currentSeason(state, p.wallpaperId), s);
  }
});

test('seasons: the user\'s preferred wallpaper and scene for a season are kept', () => {
  // The user put Winter Lake on the desktop and chose plain Snow there.
  let state = recordWallpaper(EMPTY_SEASON_STATE, 'winter-lake');
  assert.deepEqual(state, { v: 1, active: 'winter', wallpaper: { winter: 'winter-lake' } });
  const sel = parseSelection(JSON.stringify({ v: 1, selected: 'winter-quiet', byProfile: { 'winter-night': 'winter-quiet' } }));
  state = recordWallpaper(state, 'cherry-blossom-lake');
  assert.equal(state.active, 'spring');
  const p = planSeason('winter', ctx(off(), sel, state))!;
  assert.equal(p.wallpaperId, 'winter-lake', 'preferred wallpaper');
  assert.equal(p.scene?.id, 'winter-quiet', 'remembered scene');
  assert.deepEqual(on(p.effects), ['snow']);
  // A non-seasonal wallpaper changes nothing (same object).
  assert.equal(recordWallpaper(state, 'rainy-workspace'), state);
  assert.equal(seasonOfWallpaper('rainy-workspace'), null);
  // A preference that no longer fits (missing file, other season) falls back to the default.
  assert.equal(resolveSeasonWallpaper('winter', { ...state, wallpaper: { winter: 'winter-village' } }, BUILT_IN), 'blue-hour-bells');
  assert.equal(resolveSeasonWallpaper('winter', { ...state, wallpaper: { winter: 'cherry-blossom-lake' } }, ALL), 'blue-hour-bells');
});

test('seasons: return to the seasonal default forgets only that season', () => {
  const state: SeasonState = { v: 1, active: 'winter', wallpaper: { winter: 'winter-lake', spring: 'morning-mist' } };
  const sel = parseSelection(JSON.stringify({ v: 1, selected: 'winter-quiet', byProfile: { 'winter-night': 'winter-quiet', 'spring-blossom': 'spring-night' } }));
  const r = resetSeason('winter', state, sel);
  assert.deepEqual(r.state.wallpaper, { spring: 'morning-mist' });
  assert.deepEqual(r.selection.byProfile, { 'spring-blossom': 'spring-night' });
  const p = planSeason('winter', ctx(off(), r.selection, r.state))!;
  assert.equal(p.wallpaperId, 'blue-hour-bells');
  assert.equal(p.scene?.id, 'winter-night');
});

test('seasons: persistence round trip and restart restoration', () => {
  const mem = new Map<string, string>();
  const kv = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  assert.deepEqual(loadSeasonState(kv), EMPTY_SEASON_STATE);
  const p = planSeason('autumn', ctx())!;
  const st = recordWallpaper(p.state, p.wallpaperId);
  persistSeasonState(st, kv);
  assert.ok(mem.has(LS_SEASON));
  const back = loadSeasonState(kv);
  assert.deepEqual(back, st);
  assert.equal(currentSeason(back, p.wallpaperId), 'autumn');
  // Garbage and unknown seasons are tolerated.
  assert.deepEqual(parseSeasonState('{"active":"monsoon","wallpaper":{"winter":3,"spring":"x"}}'), { v: 1, active: null, wallpaper: { spring: 'x' } });
  assert.deepEqual(parseSeasonState('not json'), EMPTY_SEASON_STATE);
});

test('seasons: a public build (no local imports) still resolves every season', () => {
  for (const s of SEASON_KEYS) {
    const p = planSeason(s, ctx(off(), EMPTY_SELECTION, EMPTY_SEASON_STATE, PUB));
    assert.ok(p && PUB.includes(p.wallpaperId), s);
    assert.equal(profileById(p!.profile.id).season, s);
  }
  assert.equal(planSeason('winter', ctx(off(), EMPTY_SELECTION, EMPTY_SEASON_STATE, ['rainy-workspace'])), null, 'no winter wallpaper → no plan');
});

test('seasons: in the library, a wallpaper with a picture is preferred over a gradient placeholder', () => {
  // Synthetic: the first two defaults of Spring and Summer have no picture (gradient placeholders).
  const noPicture = ['apricot-valley', 'blossom-blues', 'august-fireflies', 'the-lavender-train'];
  const lib = ALL.map(id => ({ id, imageFile: noPicture.includes(id) ? null : `/${id}.jpg` }));
  const spring = planSeasonInLibrary('spring', { effects: off(), selection: EMPTY_SELECTION, state: EMPTY_SEASON_STATE }, lib)!;
  assert.equal(spring.wallpaperId, 'cherry-blossom-lake');
  assert.deepEqual(on(spring.effects), ['pollen', 'sakura']);
  const summer = planSeasonInLibrary('summer', { effects: off(), selection: EMPTY_SELECTION, state: EMPTY_SEASON_STATE }, lib)!;
  assert.equal(summer.wallpaperId, 'sail-to-the-sun');
  assert.equal(seasonWallpaperInLibrary('summer', EMPTY_SEASON_STATE, lib), 'sail-to-the-sun');
  // Public build (no legacy or local wallpapers): the same choice.
  const pub = lib.filter(w => PUB.includes(w.id));
  assert.equal(seasonWallpaperInLibrary('summer', EMPTY_SEASON_STATE, pub), 'sail-to-the-sun');
  // Only placeholders for a season → still a plan (never nothing when the season has wallpapers).
  const onlyGradients = lib.map(w => ({ ...w, imageFile: null }));
  assert.equal(planSeasonInLibrary('spring', { effects: off(), selection: EMPTY_SELECTION, state: EMPTY_SEASON_STATE }, onlyGradients)?.wallpaperId, 'apricot-valley');
});
