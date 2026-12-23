/**
 * RC8 simplification — the Amount control, the Blizzard / Downpour looks, the
 * page-name mapping and the new Quick Controls intents (design/UX_SIMPLIFY.md §6, §8, §11, §12).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AMOUNTS, AMOUNT_LABELS, AMOUNT_MODES, amountOf, amountPatch, applyAmount, levelOfMode,
  loadAmount, parseAmount, persistAmount, LS_AMOUNT,
} from './amount.ts';
import { EFFECT_DEFAULTS, EFFECT_KEYS, SNOW_MODES, RAIN_MODES, AUTUMN_MODES, normalizeEffects, type EffectsState } from './effectsState.ts';
import { NAV_PAGES, LEGACY_PAGES, isNavPage, toNavPage } from './navigation.ts';
import { isQuickAction, reduceEffects } from './quickActions.ts';
import { HIDDEN_LOOKS, lookForWallpaper, lookIdOf, migrateSelection, visibleLooks, MAX_LOOKS } from '../scene/looks.ts';
import { SCENE_PROFILES, profileById } from '../scene/profiles.ts';
import { applyScenePreset, enforceScene } from '../scene/enforce.ts';
import { activeSceneOf, parseSelection, EMPTY_SELECTION } from '../scene/sceneState.ts';

const fresh = (): EffectsState => normalizeEffects(JSON.parse(JSON.stringify(EFFECT_DEFAULTS)));
const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };

test('amount: four words, one mode table that only uses modes the renderers know', () => {
  assert.deepEqual([...AMOUNTS], ['off', 'light', 'medium', 'heavy']);
  assert.deepEqual(AMOUNTS.map(a => AMOUNT_LABELS[a]), ['Off', 'Light', 'Medium', 'Heavy']);
  // §6 table, exactly.
  assert.deepEqual(AMOUNT_MODES.snow, { light: 'gentle', medium: 'normal', heavy: 'heavy' });
  assert.deepEqual(AMOUNT_MODES.rain, { light: 'gentle', medium: 'evening', heavy: 'heavy' });
  assert.deepEqual(AMOUNT_MODES.sakura, { light: 'gentle', medium: 'normal', heavy: 'heavy' });
  assert.deepEqual(AMOUNT_MODES.pollen, { light: 'gentle', medium: 'normal', heavy: 'dense' });
  assert.deepEqual(AMOUNT_MODES.fireflies, { light: 'gentle', medium: 'normal', heavy: 'magical' });
  assert.deepEqual(AMOUNT_MODES.starfall, { light: 'gentle', medium: 'normal', heavy: 'intense' });
  assert.deepEqual(AMOUNT_MODES.autumnLeaves, { light: 'gentle', medium: 'breezy', heavy: 'gusty' });
  for (const k of EFFECT_KEYS) for (const l of ['light', 'medium', 'heavy'] as const) {
    const p = amountPatch(k, l);
    assert.equal(p.mode, AMOUNT_MODES[k][l], `${k} ${l} writes its mode`);
    assert.ok(typeof p.intensity === 'number', `${k} ${l} sets an intensity`);
  }
});

test('amount: legacy modes are shown as the nearest level', () => {
  assert.equal(levelOfMode('snow', 'blizzard'), 'heavy');
  assert.equal(levelOfMode('rain', 'midnight'), 'medium');
  assert.equal(levelOfMode('rain', 'windy'), 'heavy');
  assert.equal(levelOfMode('autumnLeaves', 'storm'), 'heavy');
  assert.equal(levelOfMode('snow', 'gentle'), 'light');
  assert.equal(levelOfMode('snow', 'nonsense'), null);
});

test('amount: the level shown follows the falling effect, else the first effect; Off when nothing runs', () => {
  const s = fresh();
  assert.equal(amountOf(s), 'off');
  s.starfall = { ...s.starfall, enabled: true, mode: 'intense' };
  assert.equal(amountOf(s), 'heavy', 'an accent alone decides');
  s.snow = { ...s.snow, enabled: true, mode: 'gentle' };
  assert.equal(amountOf(s), 'light', 'the falling effect wins over the accent');
  s.snow = { ...s.snow, mode: 'blizzard' };
  assert.equal(amountOf(s), 'heavy');
  s.snow = { ...s.snow, mode: 'unknown' };
  assert.equal(amountOf(s), 'medium', 'an unknown mode counts as Medium');
});

test('amount: a level changes only the running effects, resets speed and wind, keeps size and switches', () => {
  const s = fresh();
  s.snow = { ...s.snow, enabled: true, mode: 'gentle', speed: 3, windStrength: 99, snowflakeSize: 80, accumulation: false, meltingEnabled: true, snowCursorPlay: false };
  s.rain = { ...s.rain, enabled: false, intensity: 11 };
  const out = applyAmount(s, 'heavy');
  assert.equal(out.snow.mode, 'heavy');
  assert.equal(out.snow.intensity, SNOW_MODES.heavy.intensity);
  assert.equal(out.snow.speed, SNOW_MODES.heavy.speed, 'Speed is part of the mode');
  assert.equal(out.snow.windStrength, SNOW_MODES.heavy.windStrength, 'Wind is part of the mode');
  assert.equal(out.snow.snowflakeSize, 80, 'Size is kept');
  assert.equal(out.snow.accumulation, false, 'switches are kept');
  assert.equal(out.snow.meltingEnabled, true);
  assert.equal(out.snow.snowCursorPlay, false, 'Play with snow is kept');
  assert.equal(out.rain, s.rain, 'an effect that is off is untouched');
  assert.equal(out.rain.enabled, false, 'nothing starts');
  // Rain: "Raindrops on windows" is the user's switch; evaporation follows the amount.
  const r = fresh();
  r.rain = { ...r.rain, enabled: true, surfaceDroplets: false, evaporation: true };
  const rh = applyAmount(r, 'heavy');
  assert.equal(rh.rain.surfaceDroplets, false);
  assert.equal(rh.rain.evaporation, RAIN_MODES.heavy.evaporation);
  // Leaves: leaf size is Size (kept); decay and gusts follow the amount.
  const l = fresh();
  l.autumnLeaves = { ...l.autumnLeaves, enabled: true, leafSize: 90 };
  const ll = applyAmount(l, 'light');
  assert.equal(ll.autumnLeaves.leafSize, 90);
  assert.equal(ll.autumnLeaves.gustEnabled, AUTUMN_MODES.gentle.gustEnabled);
  // No-op returns the same object (no persist, no echo).
  assert.equal(applyAmount(out, 'heavy'), out);
  assert.equal(applyAmount(fresh(), 'light').snow.enabled, false);
});

test('amount: the chosen level persists in atmos-amount; Off and garbage are not a level', () => {
  const kv = mem();
  assert.equal(loadAmount(kv), null, 'absent for users from before RC8');
  persistAmount('light', kv);
  assert.equal(LS_AMOUNT, 'atmos-amount');
  assert.equal(loadAmount(kv), 'light');
  assert.deepEqual(JSON.parse(kv.m.get('atmos-amount')!), { v: 1, level: 'light' });
  assert.equal(parseAmount('"heavy"'), 'heavy');
  assert.equal(parseAmount('{"level":"off"}'), null);
  assert.equal(parseAmount('{bad'), null);
  assert.equal(parseAmount(null), null);
});

test('looks: Blizzard and Downpour are not offered; they are Snow and Night Rain at Heavy', () => {
  assert.deepEqual(HIDDEN_LOOKS['winter-blizzard'], { base: 'winter-quiet', amount: 'heavy' });
  assert.deepEqual(HIDDEN_LOOKS['rainy-city-heavy'], { base: 'rainy-city-rain', amount: 'heavy' });
  const winter = profileById('winter-night'), city = profileById('rainy-city');
  assert.deepEqual(visibleLooks(winter).map(p => p.name), ['Snow', 'Snow + Starfall']);
  assert.deepEqual(visibleLooks(city).map(p => p.id), ['rainy-city-rain', 'starfall-sky']);
  for (const p of SCENE_PROFILES) {
    const looks = visibleLooks(p);
    assert.ok(looks.length <= MAX_LOOKS, `${p.id}: at most ${MAX_LOOKS} looks`);
    assert.ok(!looks.some(l => l.id in HIDDEN_LOOKS), `${p.id}: no hidden look offered`);
  }
  assert.equal(lookIdOf('winter-blizzard'), 'winter-quiet');
  assert.equal(lookIdOf('winter-night'), 'winter-night');
});

test('looks: a stored Blizzard / Downpour choice maps to the base look at Heavy, and the running Blizzard shows as Snow · Heavy', () => {
  const stored = parseSelection(JSON.stringify({ v: 1, selected: 'winter-blizzard', byProfile: { 'winter-night': 'winter-blizzard', 'rainy-city': 'rainy-city-heavy', 'spring-blossom': 'spring-pollen' } }));
  assert.equal(stored.selected, 'winter-blizzard', 'the engine still knows the scene (nothing is dropped)');
  const { selection, amount } = migrateSelection(stored);
  assert.equal(selection.selected, 'winter-quiet');
  assert.deepEqual(selection.byProfile, { 'winter-night': 'winter-quiet', 'rainy-city': 'rainy-city-rain', 'spring-blossom': 'spring-pollen' });
  assert.equal(amount, 'heavy');
  // Nothing hidden → same object.
  assert.equal(migrateSelection(EMPTY_SELECTION).selection, EMPTY_SELECTION);
  // A running Blizzard (from an older version) is the Snow look at Heavy.
  const winter = profileById('winter-night');
  const blizzard = winter.presets.find(p => p.id === 'winter-blizzard')!;
  const running = applyScenePreset(fresh(), blizzard, winter);
  const act = activeSceneOf(running, winter, selection.selected);
  assert.equal(act.kind === 'scene' && act.preset.id, 'winter-quiet');
  assert.equal(amountOf(running), 'heavy');
  // The look a card starts never is a hidden scene, even if it was the last one used.
  const look = lookForWallpaper('winter-lake', winter, { v: 1, selected: 'winter-blizzard', byProfile: { 'winter-night': 'winter-blizzard' } });
  assert.equal(look?.id, 'winter-quiet');
  const cityLook = lookForWallpaper('pixel-night-town', profileById('rainy-city'), { v: 1, selected: null, byProfile: { 'rainy-city': 'rainy-city-heavy' } });
  assert.equal(cityLook?.id, 'rainy-city-rain');
  // Downpour applied through the store = Night Rain at Heavy (still within the profile's rules).
  const city = profileById('rainy-city');
  const rain = applyAmount(applyScenePreset(fresh(), city.presets.find(p => p.id === 'rainy-city-rain')!, city), 'heavy');
  assert.equal(enforceScene(rain, null, city), rain);
  assert.equal(rain.rain.mode, 'heavy');
});

test('pages: Browse and Settings; every old page name still arrives and opens Browse', () => {
  assert.deepEqual([...NAV_PAGES], ['home', 'settings']);
  assert.deepEqual([...LEGACY_PAGES], ['seasons', 'wallpapers', 'effects', 'collection']);
  for (const p of [...NAV_PAGES, ...LEGACY_PAGES]) assert.ok(isNavPage(p), p);
  assert.equal(toNavPage('home'), 'home');
  for (const p of LEGACY_PAGES) assert.equal(toNavPage(p), 'home', `${p} → Browse`);
  assert.equal(toNavPage('settings'), 'settings');
  assert.equal(toNavPage('campfire'), null);
  assert.equal(toNavPage(3), null);
  assert.ok(!isNavPage(undefined));
});

test('intents: amount and next look are validated; Play with snow is patchable; Off and levels reduce like the window', () => {
  for (const a of AMOUNTS) assert.ok(isQuickAction({ type: 'amount', amount: a }), a);
  assert.ok(!isQuickAction({ type: 'amount', amount: 'loud' }));
  assert.ok(!isQuickAction({ type: 'amount' }));
  assert.ok(isQuickAction({ type: 'nextLook', dir: 1 }));
  assert.ok(isQuickAction({ type: 'nextLook', dir: -1 }));
  assert.ok(!isQuickAction({ type: 'nextLook', dir: 2 }));
  assert.ok(isQuickAction({ type: 'effectPatch', key: 'snow', patch: { snowCursorPlay: false } }));
  assert.ok(!isQuickAction({ type: 'effectPatch', key: 'snow', patch: { clearSignal: 9 } }), 'other fields stay closed');
  const s = fresh();
  s.snow = { ...s.snow, enabled: true, mode: 'normal' };
  s.starfall = { ...s.starfall, enabled: true, mode: 'gentle' };
  const off = reduceEffects(s, { type: 'amount', amount: 'off' });
  assert.ok(EFFECT_KEYS.every(k => !off[k].enabled));
  assert.equal(off.snow.mode, 'normal', 'Off keeps the look (only turns it off)');
  assert.equal(reduceEffects(off, { type: 'amount', amount: 'off' }), off);
  const heavy = reduceEffects(s, { type: 'amount', amount: 'heavy' });
  assert.equal(heavy.snow.mode, 'heavy');
  assert.equal(heavy.starfall.mode, 'intense');
  assert.equal(reduceEffects(s, { type: 'nextLook', dir: 1 }), s, 'the main window handles next look');
});
