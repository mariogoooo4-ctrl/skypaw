/**
 * Match the weather outside (src/data/weatherEffects.ts) and "Use my location" (src/data/weatherLocation.ts):
 * the symbol → effect table, the wallpaper profile rules, the user's override, the fades, rounding,
 * reverse-geocode parsing and the stored consent. Nothing here calls the OS location service or the network.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMPTY_MEMORY, EMPTY_MATCH_PREFS, LS_WEATHER_MATCH, applyWeather, decideMatch, loadMatchPrefs, lookSig, matchOn, mergeLook,
  parseMatchPrefs, persistMatchPrefs, pickPrecip, rampFrames, resumeMemory, weatherStatusLine, weatherTarget, windLevel,
  type MatchMemory, type WeatherTarget,
} from './weatherEffects.ts';
import {
  EMPTY_LOCATION_PREFS, LOCATE_EVERY_MS, LOCATION_PRIVACY, LS_WEATHER_LOCATION, YOUR_LOCATION, declined, grantedAt,
  loadLocationPrefs, locationErrorCode, locationErrorText, parseLocationPrefs, parseReverseGeocode, persistLocationPrefs,
  placeFor, roundCoord, roundPosition, samePosition, shouldRelocate,
} from './weatherLocation.ts';
import { parseConfig, type WeatherConfig } from './weather.ts';
import { EFFECT_DEFAULTS, EFFECT_KEYS, type EffectKey, type EffectsState } from './effectsState.ts';
import { OPEN_PROFILE, profileById, sceneInProfile } from '../scene/profiles.ts';
import { activeEffects, applyScenePreset, isAllowedCombination } from '../scene/enforce.ts';
import { amountOf } from './amount.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rust = (p: string) => readFileSync(new URL(`../../src-tauri/src/${p}`, import.meta.url), 'utf8');
const NOW = Date.parse('2026-12-27T12:00:00Z');
const reading = (symbol: string, tempC = 0, windMs: number | null = 2, fetchedAt = NOW) => ({ symbol, tempC, windMs, fetchedAt });
const T = (symbol: string, tempC = 0, windMs: number | null = 2) => weatherTarget(reading(symbol, tempC, windMs), NOW)!;
const OFF: EffectsState = JSON.parse(JSON.stringify(EFFECT_DEFAULTS));
const lookOf = (profileId: string, sceneId: string) => {
  const p = profileById(profileId);
  return applyScenePreset(OFF, sceneInProfile(p, sceneId)!, p);
};
const on = (s: EffectsState) => activeEffects(s);
const WINTER = profileById('winter-night'), CITY = profileById('rainy-city'), SPRING = profileById('spring-blossom');
const AUTUMN = profileById('rainy-autumn'), SUMMER = profileById('summer-night');

// ── 1. The table ─────────────────────────────────────────────────────────────

test('weather → effect: snow, sleet and rain strengths, thunder, fog, clear and cloudy', () => {
  const rows: Array<[string, string, string]> = [
    ['lightsnow', 'snow', 'light'], ['lightsnowshowers_day', 'snow', 'light'], ['snow', 'snow', 'medium'], ['snowshowers_night', 'snow', 'medium'],
    ['heavysnow', 'snow', 'heavy'], ['heavysnowshowers_day', 'snow', 'heavy'], ['snowandthunder', 'snow', 'heavy'], ['lightsnowandthunder', 'snow', 'heavy'],
    ['lightsleet', 'snow', 'light'], ['sleet', 'snow', 'light'], ['heavysleet', 'snow', 'light'], ['sleetshowersandthunder_day', 'snow', 'light'],
    ['lightrain', 'rain', 'light'], ['lightrainshowers_night', 'rain', 'light'], ['rain', 'rain', 'medium'], ['rainshowers_day', 'rain', 'medium'],
    ['heavyrain', 'rain', 'heavy'], ['heavyrainshowers_polartwilight', 'rain', 'heavy'], ['rainandthunder', 'rain', 'heavy'], ['lightrainshowersandthunder_day', 'rain', 'heavy'],
    ['fog', 'none', 'medium'], ['clearsky_day', 'none', 'medium'], ['fair_night', 'none', 'medium'], ['partlycloudy_day', 'none', 'medium'], ['cloudy', 'none', 'medium'],
  ];
  for (const [sym, precip, level] of rows) {
    const t = T(sym, sym.includes('rain') ? 6 : -2);
    assert.equal(t.precip, precip, sym);
    if (precip !== 'none') assert.equal(t.level, level, sym);
  }
  assert.equal(T('sleet').sleet, true);
  assert.equal(T('rainandthunder', 8).thunder, true);
  assert.equal(T('fog').fog, true);
  assert.equal(T('clearsky_night').starry, true);
  assert.equal(T('fair_night').starry, true);
  assert.equal(T('clearsky_day').starry, false);
  assert.equal(T('partlycloudy_night').starry, false, 'only a clear or mostly clear night');
  assert.equal(T('clearsky_polartwilight').starry, false, 'twilight is not dark');
  assert.equal(T('lightsnow').label, 'Light snow');
});

test('weather → effect: wind levels, stale readings and the key that marks a "weather change"', () => {
  assert.equal(windLevel(null), 'calm');
  assert.equal(windLevel(5.9), 'calm');
  assert.equal(windLevel(6), 'breezy');
  assert.equal(windLevel(11), 'windy');
  assert.equal(weatherTarget(null), null);
  assert.equal(weatherTarget(reading('snow', -2, 2, NOW - 7 * 3600_000), NOW), null, 'a reading from an offline day is not acted on');
  assert.ok(weatherTarget(reading('snow', -2, 2, NOW - 5 * 3600_000), NOW));
  // Same effects → same key: clear and cloudy days are one weather; the temperature only counts near freezing.
  assert.equal(T('clearsky_day', 10).key, T('cloudy', 4).key);
  assert.equal(T('snow', -8).key, T('snowshowers_day', -3).key);
  assert.notEqual(T('snow', -2).key, T('heavysnow', -2).key);
  assert.notEqual(T('rain', 5).key, T('rain', 0).key, 'rain at freezing can become snow on a snow-only wallpaper');
  assert.notEqual(T('clearsky_day').key, T('clearsky_night').key);
  assert.notEqual(T('snow', -2, 2).key, T('snow', -2, 12).key);
});

// ── 2. On top of the user's look, inside the wallpaper's profile ────────────

test('snow on a winter wallpaper: the falling strength follows the forecast; stars go behind thick cloud', () => {
  const look = lookOf('winter-night', 'winter-night');           // Snow + Starfall
  assert.deepEqual(on(look), ['snow', 'starfall']);
  const heavy = applyWeather(look, T('heavysnow'), WINTER);
  assert.deepEqual(on(heavy), ['snow']);
  assert.equal(heavy.snow.mode, 'heavy');
  assert.equal(amountOf(heavy), 'heavy');
  const light = applyWeather(look, T('lightsnow'), WINTER);
  assert.deepEqual(on(light), ['snow', 'starfall'], 'light snow keeps the stars');
  assert.equal(light.snow.mode, 'gentle');
  const sleet = applyWeather(look, T('sleet', 1), WINTER);
  assert.equal(sleet.snow.mode, 'gentle', 'sleet = light snow');
  // The user's own fields are kept (cursor play, drifts).
  const mine = { ...look, snow: { ...look.snow, snowCursorPlay: false, accumulation: false } };
  const r = applyWeather(mine, T('snow'), WINTER);
  assert.equal(r.snow.snowCursorPlay, false);
  assert.equal(r.snow.accumulation, false);
});

test('rain: light, heavy and thunder; rain replaces snow (never both)', () => {
  const city = lookOf('rainy-city', 'starfall-sky');
  assert.deepEqual(on(applyWeather(city, T('lightrain', 8), CITY)), ['rain']);
  assert.equal(applyWeather(city, T('lightrain', 8), CITY).rain.mode, 'gentle');
  assert.equal(applyWeather(city, T('heavyrain', 8), CITY).rain.mode, 'heavy');
  assert.equal(applyWeather(city, T('rainandthunder', 14), CITY).rain.mode, 'heavy', 'thunder = heavy rain');
  const open = applyWeather({ ...OFF, snow: { ...OFF.snow, enabled: true } }, T('rain', 6), OPEN_PROFILE);
  assert.deepEqual(on(open), ['rain']);
  const back = applyWeather(open, T('snow', -3), OPEN_PROFILE);
  assert.deepEqual(on(back), ['snow']);
});

test('the wallpaper profile wins: nothing it forbids is ever added (closest allowed look, or the user\'s look)', () => {
  // Spring Blossom allows no snow and no rain: the user's look stays exactly as it is.
  const petals = lookOf('spring-blossom', 'spring-petals');
  for (const sym of ['heavysnow', 'rain', 'sleet', 'rainandthunder']) {
    const r = applyWeather(petals, T(sym, 3), SPRING);
    assert.equal(lookSig(r), lookSig(petals), sym);
  }
  // A rain-only wallpaper: sleet / wet snow becomes light rain; dry, cold snow keeps the user's look.
  const city = lookOf('rainy-city', 'rainy-city-rain');
  assert.equal(pickPrecip(T('sleet', 0), CITY)?.key, 'rain');
  assert.equal(applyWeather(city, T('sleet', 0), CITY).rain.mode, 'gentle');
  assert.equal(pickPrecip(T('snow', 2), CITY)?.key, 'rain', 'wet snow above +0.5 °C');
  assert.equal(pickPrecip(T('snow', -5), CITY), null);
  assert.equal(lookSig(applyWeather(city, T('snow', -5), CITY)), lookSig(city));
  // A snow-only wallpaper: freezing rain is shown as light snow, warm rain keeps the look.
  const winter = lookOf('winter-night', 'winter-quiet');
  assert.equal(pickPrecip(T('rain', 0.5), WINTER)?.key, 'snow');
  assert.equal(applyWeather(winter, T('rain', 0.5), WINTER).snow.mode, 'gentle');
  assert.equal(pickPrecip(T('rain', 6), WINTER), null);
  assert.equal(lookSig(applyWeather(winter, T('rain', 6), WINTER)), lookSig(winter));
  // Every result, for every profile and weather, is an allowed combination.
  const symbols = ['clearsky_night', 'fair_day', 'fog', 'cloudy', 'lightsnow', 'heavysnow', 'sleet', 'lightrain', 'heavyrain', 'rainandthunder'];
  for (const id of ['winter-night', 'rainy-autumn', 'rainy-city', 'sunny-autumn', 'spring-blossom', 'summer-night', 'summer-evening',
    'summer-campfire', 'coastal-night', 'coastal-sunset', 'misty-morning', 'open']) {
    const p = profileById(id);
    const looks = [OFF, ...p.presets.map(s => applyScenePreset(OFF, s, p))];
    for (const l of looks) for (const sym of symbols) for (const temp of [-5, 0.8, 8]) for (const wind of [1, 7, 14]) {
      const r = applyWeather(l, T(sym, temp, wind), p);
      assert.ok(isAllowedCombination(on(r), p), `${id} ${sym} ${temp}: ${on(r)}`);
      for (const k of on(r)) assert.ok(p.compatible.includes(k), `${id} ${sym}: ${k}`);
      if (!p.compatible.includes('rain')) assert.ok(!r.rain.enabled, `${id}: never rain`);
      if (!p.compatible.includes('snow')) assert.ok(!r.snow.enabled, `${id}: never snow`);
    }
  }
});

test('no precipitation: snow and rain stop, the wallpaper\'s own ambient look stays; fog is the calmest look', () => {
  const mix = lookOf('rainy-autumn', 'rainy-autumn-mix');           // Rain + Autumn Leaves
  assert.deepEqual(on(applyWeather(mix, T('partlycloudy_day', 12), AUTUMN)), ['autumnLeaves']);
  const winter = lookOf('winter-night', 'winter-night');
  assert.deepEqual(on(applyWeather(winter, T('cloudy', -1), WINTER)), ['starfall']);
  // Fog: no precipitation, no stars, the rest at Light.
  const fireflies = lookOf('summer-night', 'summer-sky');           // Fireflies + Starfall
  const fog = applyWeather(fireflies, T('fog', 12), SUMMER);
  assert.deepEqual(on(fog), ['fireflies']);
  assert.equal(fog.fireflies.mode, 'gentle');
  // A clear night: a gentle Starfall where the wallpaper has Starfall looks, never on open wallpapers.
  const summerFf = lookOf('summer-night', 'summer-fireflies');
  const night = applyWeather(summerFf, T('clearsky_night', 16), SUMMER);
  assert.deepEqual(on(night), ['fireflies', 'starfall']);
  assert.equal(night.starfall.mode, 'gentle');
  assert.deepEqual(on(applyWeather(summerFf, T('clearsky_day', 16), SUMMER)), ['fireflies']);
  assert.deepEqual(on(applyWeather(OFF, T('clearsky_night'), OPEN_PROFILE)), [], 'no starry look forced on the user\'s own pictures');
  assert.deepEqual(on(applyWeather(lookOf('spring-blossom', 'spring-petals'), T('clearsky_night'), SPRING)), ['sakura'], 'stars only where they suit');
});

test('wind: a breeze or a stronger drift, never weaker than the look\'s own, and only for effects that drift', () => {
  const snow = lookOf('winter-night', 'winter-quiet');
  assert.equal(snow.snow.windStrength, 8);
  const calm = applyWeather(snow, T('lightsnow', -2, 2), WINTER);
  const breezy = applyWeather(snow, T('lightsnow', -2, 7), WINTER);
  const windy = applyWeather(snow, T('lightsnow', -2, 15), WINTER);
  assert.ok(breezy.snow.windStrength > calm.snow.windStrength);
  assert.ok(windy.snow.windStrength > breezy.snow.windStrength);
  assert.ok(windy.snow.windStrength <= 65, 'a gentle drift, not a blizzard');
  const blizzard = { ...snow, snow: { ...snow.snow, windStrength: 85, windDirection: -60 } };
  const w = applyWeather(blizzard, T('cloudy', -2, 7), WINTER);
  assert.ok(!w.snow.enabled);
  const fireflies = applyWeather(lookOf('summer-night', 'summer-fireflies'), T('cloudy', 15, 15), SUMMER);
  assert.equal(fireflies.fireflies.windStrength, lookOf('summer-night', 'summer-fireflies').fireflies.windStrength);
  const petals = applyWeather(lookOf('spring-blossom', 'spring-petals'), T('cloudy', 15, 15), SPRING);
  assert.equal(petals.sakura.windStrength, 65);
});

// ── 3. When it applies: the user's choice wins until the weather changes ────

const decide = (m: MatchMemory, effects: EffectsState, target: WeatherTarget | null, profile = WINTER, isOn = true) =>
  decideMatch(m, { effects, target, profile, on: isOn });

test('decide: the weather is applied on start and again only when it changes', () => {
  const look = lookOf('winter-night', 'winter-quiet');
  const d1 = decide(EMPTY_MEMORY, look, T('heavysnow'));
  assert.equal(d1.reason, 'applied');
  assert.ok(d1.apply);
  assert.equal(d1.apply!.snow.mode, 'heavy');
  assert.equal(lookSig(d1.memory.baseline!), lookSig(look), 'the user\'s look is remembered');
  // The fade has finished: the weather's look runs; the same weather changes nothing (same memory object).
  const d2 = decide(d1.memory, d1.apply!, T('heavysnowshowers_day'));
  assert.equal(d2.reason, 'same');
  assert.equal(d2.apply, null);
  assert.equal(d2.memory, d1.memory);
  // The weather changes: applied on top of the user's look, not on top of the weather's.
  const d3 = decide(d2.memory, d1.apply!, T('lightsnow'));
  assert.equal(d3.reason, 'applied');
  assert.equal(d3.apply!.snow.mode, 'gentle');
  const d4 = decide(d3.memory, d3.apply!, T('clearsky_day'));
  assert.deepEqual(on(d4.apply!), []);
  // No reading (offline) → leave the effects alone.
  assert.equal(decide(d4.memory, d4.apply!, null).apply, null);
});

test('decide: a manual change wins until the next weather change, then the weather leads again', () => {
  const look = lookOf('winter-night', 'winter-night');
  const heavy = T('heavysnow');
  const d1 = decide(EMPTY_MEMORY, look, heavy);
  const weatherLook = d1.apply!;
  // The user puts Starfall back and Amount on Light while it still snows heavily.
  const mine = applyScenePreset(weatherLook, sceneInProfile(WINTER, 'winter-night')!, WINTER);
  const d2 = decide(d1.memory, mine, heavy);
  assert.equal(d2.reason, 'user-wins');
  assert.equal(d2.apply, null);
  assert.equal(d2.memory.overrideKey, heavy.key);
  assert.equal(lookSig(d2.memory.baseline!), lookSig(mine), 'the user\'s change is the new look');
  // Still the same weather (a new forecast with the same effects): nothing changes.
  const d3 = decide(d2.memory, mine, T('heavysnowshowers_day'));
  assert.equal(d3.reason, 'user-wins');
  assert.equal(d3.memory, d2.memory);
  // More changes by the user while the override lasts are simply the user's look.
  const mine2 = { ...mine, snow: { ...mine.snow, speed: 70 } };
  const d4 = decide(d3.memory, mine2, heavy);
  assert.equal(d4.reason, 'user-wins');
  assert.equal(lookSig(d4.memory.baseline!), lookSig(mine2));
  // The weather changes: it is applied on top of the user's latest look.
  const d5 = decide(d4.memory, mine2, T('lightsnow'));
  assert.equal(d5.reason, 'applied');
  assert.equal(d5.memory.overrideKey, null);
  assert.equal(d5.apply!.snow.mode, 'gentle');
  assert.ok(d5.apply!.starfall.enabled, 'the user\'s Starfall is kept under light snow');
});

test('decide: switching off (or removing the weather) puts the user\'s look back; switching on applies at once', () => {
  const look = lookOf('rainy-city', 'starfall-sky');
  const d1 = decide(EMPTY_MEMORY, look, T('heavyrain', 9), CITY);
  const off = decide(d1.memory, d1.apply!, T('heavyrain', 9), CITY, false);
  assert.equal(off.reason, 'restore');
  assert.equal(lookSig(off.apply!), lookSig(look));
  assert.equal(off.memory.appliedSig, null);
  // Off while the user's own look runs: nothing to put back.
  const d2 = decide(off.memory, off.apply!, T('heavyrain', 9), CITY, false);
  assert.equal(d2.reason, 'off');
  assert.equal(d2.apply, null);
  // On again (the chip's resume clears an override): applied now, even if the weather did not change.
  const overridden: MatchMemory = { ...d2.memory, overrideKey: T('heavyrain', 9).key };
  assert.equal(decide(overridden, look, T('heavyrain', 9), CITY).reason, 'user-wins');
  const resumed = decide(resumeMemory(overridden), look, T('heavyrain', 9), CITY);
  assert.equal(resumed.reason, 'applied');
  assert.deepEqual(on(resumed.apply!), ['rain']);
});

test('decide: a wallpaper switch re-applies the weather for the new profile, never leaving nothing on', () => {
  const look = lookOf('winter-night', 'winter-quiet');
  const d1 = decide(EMPTY_MEMORY, look, T('snow'));
  // The weather's snow still runs on the user's own picture (open profile): applied for it.
  const d2 = decide(d1.memory, d1.apply!, T('snow'), OPEN_PROFILE);
  assert.equal(d2.memory.profileId, 'open');
  assert.ok(d2.apply === null || d2.apply.snow.enabled);
  // The weather's Starfall kept running on a summer wallpaper that cannot show the user's Snow look:
  // the switch does not end with nothing on.
  const stars = lookOf('summer-campfire', 'starfall-sky');
  const mem: MatchMemory = { ...EMPTY_MEMORY, baseline: look, appliedKey: T('cloudy').key, appliedSig: lookSig(stars), profileId: 'winter-night' };
  const d5 = decide(mem, stars, T('cloudy', 12), profileById('summer-campfire'));
  assert.equal(d5.apply, null, 'nothing to change');
  assert.deepEqual(on(d5.memory.baseline!), ['starfall']);
  assert.equal(d5.memory.profileId, 'summer-campfire');
  // A switch that changed the effects (a new look) counts as the user's choice.
  const spring = lookOf('spring-blossom', 'spring-petals');
  const d3 = decide(d1.memory, spring, T('snow'), SPRING);
  assert.equal(d3.reason, 'user-wins');
  assert.deepEqual(on(spring), ['sakura']);
});

test('decide: the non-look fields are the running ones (cursor play, drifts, clear signals)', () => {
  const look = lookOf('winter-night', 'winter-quiet');
  const d1 = decide(EMPTY_MEMORY, look, T('snow'));
  const running = { ...d1.apply!, snow: { ...d1.apply!.snow, snowCursorPlay: false, clearSignal: 4 } };
  assert.equal(lookSig(running), lookSig(d1.apply!), 'not a look change');
  const d2 = decide(d1.memory, running, T('lightsnow'));
  assert.equal(d2.apply!.snow.snowCursorPlay, false);
  assert.equal(d2.apply!.snow.clearSignal, 4);
  const m = mergeLook(running, look);
  assert.equal(m.snow.intensity, look.snow.intensity);
  assert.equal(m.snow.clearSignal, 4);
});

// ── 4. Fades ──────────────────────────────────────────────────────────────────

test('fades: out first, then in from almost nothing; every frame is an allowed combination; the last is the target', () => {
  const from = lookOf('rainy-autumn', 'rainy-autumn-clearing');     // Rain + Starfall
  const to = applyWeather(from, T('cloudy', 9), AUTUMN);             // Starfall only
  assert.deepEqual(on(to), ['starfall']);
  const f1 = rampFrames(from, to);
  assert.equal(f1[f1.length - 1], to);
  const rainI = f1.map(f => (f.rain.enabled ? f.rain.intensity : 0));
  for (let i = 1; i < rainI.length; i++) assert.ok(rainI[i] <= rainI[i - 1], 'rain fades out');
  assert.ok(f1.length >= 4, 'no jump');

  const open0 = OFF;
  const snow = applyWeather(open0, T('heavysnow'), OPEN_PROFILE);
  const f2 = rampFrames(open0, snow);
  assert.equal(f2[0].snow.enabled, true);
  assert.ok(f2[0].snow.intensity <= snow.snow.intensity / 4, `starts small: ${f2[0].snow.intensity}`);
  for (let i = 1; i < f2.length; i++) assert.ok(f2[i].snow.intensity >= f2[i - 1].snow.intensity, 'snow builds up');
  assert.equal(f2[f2.length - 1].snow.intensity, snow.snow.intensity);

  // Rain → snow on an open wallpaper: never both at once (Rain + Snow is never allowed).
  const rain = applyWeather(OFF, T('rain', 4), OPEN_PROFILE);
  const f3 = rampFrames(rain, applyWeather(rain, T('snow', -1), OPEN_PROFILE));
  for (const f of f3) {
    assert.ok(!(f.rain.enabled && f.snow.enabled), 'rain and snow never overlap');
    assert.ok(isAllowedCombination(on(f), OPEN_PROFILE));
    for (const k of on(f)) assert.ok(f[k].intensity >= 1);
  }
  // Only the strength changes: values move in steps, the mode switches once.
  const light = applyWeather(OFF, T('lightsnow'), OPEN_PROFILE);
  const heavy = applyWeather(light, T('heavysnow'), OPEN_PROFILE);
  const f4 = rampFrames(light, heavy);
  assert.ok(f4.length > 2);
  assert.ok(f4[0].snow.intensity > light.snow.intensity && f4[0].snow.intensity < heavy.snow.intensity);
  // Nothing to do: just the target.
  assert.deepEqual(rampFrames(heavy, heavy), [heavy]);
});

// ── Persistence, status line, rounding, reverse geocoding, consent ──────────

const memStore = () => { const m = new Map<string, string>(); return { m, s: { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } } }; };

test('match prefs: on by default once weather is set up, tolerant parsing, round trip', () => {
  assert.deepEqual(parseMatchPrefs(null), EMPTY_MATCH_PREFS);
  assert.deepEqual(parseMatchPrefs('{bad'), EMPTY_MATCH_PREFS);
  assert.equal(matchOn(parseMatchPrefs(null)), true, 'default on');
  assert.equal(matchOn(parseMatchPrefs('{"on":false}')), false);
  assert.equal(parseMatchPrefs('{"on":"no"}').on, null);
  const look = lookOf('winter-night', 'winter-quiet');
  const { m, s } = memStore();
  persistMatchPrefs({ v: 1, on: false, ramping: true, memory: { ...EMPTY_MEMORY, baseline: look, appliedKey: 'k', appliedSig: 'x', overrideKey: 'o' } }, s);
  assert.ok(m.has(LS_WEATHER_MATCH));
  const back = loadMatchPrefs(s);
  assert.equal(back.on, false);
  assert.equal(back.ramping, true);
  assert.equal(back.memory.overrideKey, 'o');
  assert.equal(lookSig(back.memory.baseline!), lookSig(look));
  // A stored baseline with a removed effect is cleaned.
  const old = parseMatchPrefs(JSON.stringify({ memory: { baseline: { ...look, embers: { enabled: true } } } }));
  assert.ok(!('embers' in old.memory.baseline!));
  assert.deepEqual(Object.keys(old.memory.baseline!).sort(), [...EFFECT_KEYS].sort());
});

test('status line for the top bar and Quick Controls: "Weather: Snow, -2°"', () => {
  assert.equal(weatherStatusLine(true, { symbol: 'snow', tempC: -2.3 }, 'metric'), 'Weather: Snow, -2°');
  assert.equal(weatherStatusLine(true, { symbol: 'lightrain_day', tempC: 10 }, 'imperial'), 'Weather: Light rain, 50°');
  assert.equal(weatherStatusLine(false, { symbol: 'snow', tempC: -2 }, 'metric'), null);
  assert.equal(weatherStatusLine(true, null, 'metric'), null);
});

test('location: rounded to two decimals (about 1 km) before it is kept or sent', () => {
  assert.equal(roundCoord(42.697708), 42.7);
  assert.equal(roundCoord(23.321867), 23.32);
  assert.ok(Object.is(roundCoord(-0.001), 0), 'no negative zero');
  assert.deepEqual(roundPosition({ lat: 59.913868, lon: 10.752245 }), { lat: 59.91, lon: 10.75 });
  assert.equal(roundPosition({ lat: '59.9', lon: 10 }), null);
  assert.equal(roundPosition({ lat: NaN, lon: 10 }), null);
  assert.equal(roundPosition({ lat: 95, lon: 10 }), null);
  assert.equal(roundPosition(null), null);
  assert.deepEqual(placeFor({ lat: 42.6977, lon: 23.3219 }, null), { name: YOUR_LOCATION, lat: 42.7, lon: 23.32 });
  assert.ok(samePosition({ lat: 42.701, lon: 23.32 }, { lat: 42.7, lon: 23.3249 }));
  assert.ok(!samePosition({ lat: 42.71, lon: 23.32 }, { lat: 42.7, lon: 23.32 }));
});

test('location: Nominatim reverse results → "Town, Country"; nothing found → null ("Your location")', () => {
  assert.equal(parseReverseGeocode(JSON.stringify({ name: 'Sofia', display_name: 'Sofia, Sofia City, Bulgaria', address: { city: 'Sofia', state: 'Sofia City', country: 'Bulgaria' } })), 'Sofia, Bulgaria');
  assert.equal(parseReverseGeocode(JSON.stringify({ address: { village: 'Bansko', county: 'Blagoevgrad', country: 'Bulgaria' } })), 'Bansko, Bulgaria');
  assert.equal(parseReverseGeocode(JSON.stringify({ address: { town: 'Monaco', country: 'Monaco' } })), 'Monaco');
  assert.equal(parseReverseGeocode(JSON.stringify({ display_name: 'Somewhere, Region, Land' })), 'Somewhere, Region');
  assert.equal(parseReverseGeocode(JSON.stringify({ error: 'Unable to geocode' })), null);
  assert.equal(parseReverseGeocode('not json'), null);
  assert.equal(parseReverseGeocode('null'), null);
  assert.equal(parseReverseGeocode(JSON.stringify({ address: { city: '  ' } })), null);
});

test('location: errors become plain sentences that say where to turn it on', () => {
  assert.equal(locationErrorCode('denied'), 'denied');
  assert.equal(locationErrorCode(new Error('off')), 'off');
  assert.equal(locationErrorCode('something odd'), 'unavailable');
  assert.match(locationErrorText('off', false), /Location is off in Windows Settings/);
  assert.match(locationErrorText('denied', false), /Windows Settings/);
  assert.match(locationErrorText('off', true), /System Settings/);
  assert.match(locationErrorText('denied', true), /Location Services/);
  for (const c of ['denied', 'off', 'timeout', 'unavailable', 'unsupported'] as const) {
    assert.match(locationErrorText(c, false), /search for your town/i, `${c}: the place search is offered`);
  }
  // macOS asked again (after an update): the automatic refresh never prompts, and says how to allow it.
  assert.equal(locationErrorCode('ask'), 'ask');
  assert.match(locationErrorText('ask', true), /Use my location/);
  assert.match(locationErrorText('ask', true), /last place/);
  assert.equal(parseLocationPrefs(JSON.stringify({ v: 1, consent: 'granted', offered: true, locatedAt: 5, lastError: 'ask' })).lastError, 'ask');
  assert.match(LOCATION_PRIVACY, /stays on this computer/);
  assert.match(LOCATION_PRIVACY, /about 1 km/);
  assert.match(LOCATION_PRIVACY, /MET Norway/);
});

test('location consent: asked once, remembered, refreshed only for "Use my location" places', () => {
  assert.deepEqual(parseLocationPrefs(null), EMPTY_LOCATION_PREFS);
  assert.deepEqual(parseLocationPrefs('{"consent":"maybe","offered":1,"locatedAt":"x","lastError":"weird"}'), EMPTY_LOCATION_PREFS);
  const { s } = memStore();
  const g = grantedAt(EMPTY_LOCATION_PREFS, NOW);
  persistLocationPrefs(g, s);
  assert.deepEqual(loadLocationPrefs(s), { v: 1, consent: 'granted', offered: true, locatedAt: NOW, lastError: null });
  assert.equal(s.getItem(LS_WEATHER_LOCATION)!.includes('lat'), false, 'no position in the consent record');
  assert.deepEqual(declined(EMPTY_LOCATION_PREFS), { ...EMPTY_LOCATION_PREFS, consent: 'declined', offered: true });
  assert.equal(declined(g).consent, 'granted', '"Not now" later does not take back a given consent');

  const located: WeatherConfig = { v: 2, place: { name: 'Sofia, Bulgaria', lat: 42.7, lon: 23.32 }, units: 'metric', source: 'location' };
  const manual: WeatherConfig = { v: 2, place: { name: 'Oslo', lat: 59.91, lon: 10.75 }, units: 'metric' };
  assert.equal(shouldRelocate(g, located, NOW + 60_000, false), false);
  assert.equal(shouldRelocate(g, located, NOW + LOCATE_EVERY_MS, false), true, 'every few hours');
  assert.equal(shouldRelocate(g, located, NOW + 11 * 60_000, true), true, 'at start-up');
  assert.equal(shouldRelocate(g, located, NOW + 60_000, true), false, 'not on a quick restart');
  assert.equal(shouldRelocate(g, manual, NOW + LOCATE_EVERY_MS * 4, true), false, 'a place picked by hand is kept');
  assert.equal(shouldRelocate({ ...g, consent: 'declined' }, located, NOW + LOCATE_EVERY_MS, true), false);
  assert.equal(shouldRelocate(g, null, NOW + LOCATE_EVERY_MS, true), false);
  // The stored config keeps where the place came from (old settings have none: a place picked by hand).
  assert.equal(parseConfig(JSON.stringify(located)).config?.source, 'location');
  assert.equal(parseConfig(JSON.stringify(manual)).config?.source, undefined);
  assert.equal(parseConfig(JSON.stringify({ ...manual, source: 'gps' })).config?.source, undefined);
});

test('wiring: the OS location service only after the user\'s choice, rounded positions, privacy text', () => {
  const r = rust('location.rs');
  assert.match(r, /Geolocator::RequestAccessAsync/);
  assert.match(r, /requestWhenInUseAuthorization/);
  assert.match(r, /round2/);
  assert.ok(!/println!|eprintln!|log::/.test(r.split('#[cfg(test)]')[0]), 'no position is logged');
  assert.ok(!/ipapi|ip-api|ipinfo|geoip/i.test(r + src('data/locateMe.ts')), 'no IP lookup');
  assert.match(rust('lib.rs'), /location::locate_me/);
  const http = rust('weather_http.rs');
  assert.match(http, /"reverse" =>/);
  assert.match(http, /kind == "geocode" \|\| kind == "reverse"/, 'Nominatim\'s one request per second covers reverse too');
  const plist = readFileSync(new URL('../../src-tauri/Info.plist', import.meta.url), 'utf8');
  assert.match(plist, /NSLocationUsageDescription/);
  assert.match(plist, /NSLocationWhenInUseUsageDescription/);
  const ent = readFileSync(new URL('../../src-tauri/Entitlements.plist', import.meta.url), 'utf8');
  assert.match(ent, /com\.apple\.security\.personal-information\.location/);
  assert.match(readFileSync(new URL('../../src-tauri/tauri.macos.conf.json', import.meta.url), 'utf8'), /"entitlements": "Entitlements\.plist"/);
  const w = src('components/WeatherTimeWidget.tsx');
  assert.match(w, /Use my location/);
  assert.match(w, /LOCATION_PRIVACY/);
  assert.match(w, /setWeatherMatchOn\(!match\.on\)/, 'one-tap pause in the top bar');
  assert.match(src('components/Settings.tsx'), /<WeatherMatchSetting \/>/);
  assert.match(src('components/WeatherMatchSetting.tsx'), /Match the weather outside/);
  assert.match(src('App.tsx'), /useWeatherMatch\(effectsState, scene, setRawEffects\)/);
  assert.match(src('pages/QuickControlsView.tsx'), /useWeatherMatchStatus\(\)\.line/);
  const site = readFileSync(new URL('../../website/privacy.html', import.meta.url), 'utf8');
  assert.match(site, /rounded position/);
});

test('the effect keys named in the table exist', () => {
  for (const k of ['snow', 'rain', 'starfall', 'fireflies', 'sakura', 'autumnLeaves', 'pollen'] as EffectKey[]) assert.ok(EFFECT_KEYS.includes(k));
});
