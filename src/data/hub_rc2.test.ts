/**
 * RC2 — hub Direction B "Control Room" and real weather (MET Norway Locationforecast 2.0, OSM Nominatim).
 * Pure parsers and facets are tested directly; the components and stylesheet get source-level guards
 * (the node runner has no DOM; the rendered hub is verified at runtime).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseConfig, parseCachedReading, parseGeocode, parseForecast, symbolInfo, formatTemp, formatWind, placeKey, WEATHER_ATTRIBUTION } from './weather.ts';
import { calendarSeason, styleOf, timeOf } from './hubFacets.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const rust = (p: string) => readFileSync(new URL(`../../src-tauri/src/${p}`, import.meta.url), 'utf8');
const OSLO = { name: 'Oslo, Norway', lat: 59.9133, lon: 10.739 };

const series = (start: number, temps: number[], code = 'partlycloudy_night') => temps.map((t, i) => ({
  time: new Date(start + i * 3600_000).toISOString(),
  data: { instant: { details: { air_temperature: t, wind_speed: 3 + i } }, next_1_hours: { summary: { symbol_code: i === 0 ? code : 'cloudy' } } },
}));

test('weather: the forecast gives the current hour, the next 24 h high and low, and the next six hours', () => {
  const start = Date.UTC(2026, 11, 22, 18);
  const body = JSON.stringify({ properties: { meta: { updated_at: '2026-12-22T17:41:08Z' }, timeseries: series(start, [-2, -3, -4, -1, 0, -5, -6, -2, 1]) } });
  const now = start + 20 * 60_000; // 18:20 → the 18:00 entry is current
  const r = parseForecast(body, OSLO, now, new Date(now + 25 * 60_000).toUTCString());
  assert.equal(r.tempC, -2);
  assert.equal(r.symbol, 'partlycloudy_night');
  assert.equal(r.windMs, 3);
  assert.equal(r.highC, 1);
  assert.equal(r.lowC, -6);
  assert.equal(r.hours.length, 6);
  assert.equal(r.hours[0].tempC, -3);
  assert.equal(r.updatedAt, '2026-12-22T17:41:08Z');
  assert.equal(r.placeKey, placeKey(OSLO));
  assert.ok(r.notBefore >= now + 10 * 60_000, 'never asks again within 10 minutes');
  // An hour later the 19:00 entry is current.
  assert.equal(parseForecast(body, OSLO, start + 3600_000 + 60_000).tempC, -3);
  assert.throws(() => parseForecast(JSON.stringify({ properties: { timeseries: [] } }), OSLO), /no temperatures/);
});

test('weather: the Expires header sets the next request, and at least 10 minutes pass', () => {
  const start = Date.UTC(2026, 11, 22, 12);
  const body = JSON.stringify({ properties: { timeseries: series(start, [4, 5]) } });
  const later = new Date(start + 40 * 60_000).toUTCString();
  assert.equal(parseForecast(body, OSLO, start, later).notBefore, Date.parse(later));
  assert.equal(parseForecast(body, OSLO, start, new Date(start + 60_000).toUTCString()).notBefore, start + 10 * 60_000);
  assert.equal(parseForecast(body, OSLO, start, 'not a date').notBefore, start + 10 * 60_000);
});

test('weather: MET symbol codes map to a label and one of the ATMOS icons', () => {
  assert.deepEqual(symbolInfo('clearsky_day'), { label: 'Clear', icon: 'sun' });
  assert.deepEqual(symbolInfo('clearsky_night'), { label: 'Clear', icon: 'moon' });
  assert.deepEqual(symbolInfo('partlycloudy_polartwilight'), { label: 'Partly cloudy', icon: 'partly-night' });
  assert.deepEqual(symbolInfo('fair_day'), { label: 'Mostly clear', icon: 'partly-day' });
  assert.deepEqual(symbolInfo('cloudy'), { label: 'Cloudy', icon: 'cloud' });
  assert.deepEqual(symbolInfo('fog'), { label: 'Fog', icon: 'fog' });
  assert.deepEqual(symbolInfo('lightrainshowers_day'), { label: 'Light showers', icon: 'rain' });
  assert.deepEqual(symbolInfo('heavysleet'), { label: 'Heavy sleet', icon: 'sleet' });
  assert.deepEqual(symbolInfo('snowshowers_night'), { label: 'Snow showers', icon: 'snow' });
  assert.deepEqual(symbolInfo('rainandthunder'), { label: 'Thunderstorm', icon: 'thunder' });
  assert.equal(symbolInfo('something_new').icon, 'cloud', 'an unknown code still shows something');
});

test('weather: place search results, units and the stored settings', () => {
  const places = parseGeocode(JSON.stringify([
    { display_name: 'Oslo, Norway', lat: '59.9133301', lon: '10.7389701' },
    { display_name: 'Oslo, Norway', lat: '59.9', lon: '10.7' },
    { display_name: 'Oslo, Marshall County, Minnesota, United States', lat: '48.19', lon: '-97.13' },
    { display_name: 'Broken', lat: 'x', lon: '1' },
  ]));
  assert.deepEqual(places.map(p => p.name), ['Oslo, Norway', 'Oslo, Marshall County, Minnesota']);
  assert.equal(places[0].lat, 59.9133301);
  assert.equal(formatTemp(-2.4, 'metric'), '-2°');
  assert.equal(formatTemp(0, 'imperial'), '32°');
  assert.equal(formatWind(5, 'metric'), '18 km/h');
  assert.equal(formatWind(5, 'imperial'), '11 mph');
  // The v2 settings round-trip; the RC1 OpenWeatherMap settings (API key + city) become a place suggestion.
  const v2 = { v: 2, place: OSLO, units: 'imperial' };
  assert.deepEqual(parseConfig(JSON.stringify(v2)), { config: v2, suggestion: '' });
  assert.deepEqual(parseConfig(JSON.stringify({ apiKey: 'k', location: 'Sofia', units: 'metric' })), { config: null, suggestion: 'Sofia' });
  assert.deepEqual(parseConfig('{bad'), { config: null, suggestion: '' });
  assert.deepEqual(parseConfig(null), { config: null, suggestion: '' });
  // A cached reading is used only for the same place.
  const reading = JSON.stringify({ tempC: 1, placeKey: placeKey(OSLO) });
  assert.ok(parseCachedReading(reading, v2 as never));
  assert.equal(parseCachedReading(reading, { v: 2, place: { name: 'Sofia', lat: 42.69, lon: 23.32 }, units: 'metric' }), null);
  assert.match(WEATHER_ATTRIBUTION, /MET Norway/);
  assert.match(WEATHER_ATTRIBUTION, /OpenStreetMap/);
});

test('weather: requests go only to the two fixed services, with no key, through the Rust command', () => {
  const r = rust('weather_http.rs');
  assert.match(r, /"api\.met\.no"/);
  assert.match(r, /"nominatim\.openstreetmap\.org"/);
  assert.match(r, /\/weatherapi\/locationforecast\/2\.0\/compact/);
  assert.match(r, /WINHTTP_FLAG_SECURE/, 'HTTPS only');
  assert.match(r, /pub const USER_AGENT/);
  assert.ok(!/@/.test(r.match(/pub const USER_AGENT[^;]*;/)![0]), 'no e-mail address in the User-Agent');
  assert.match(r, /_ => Err/, 'any other request kind is refused');
  assert.match(rust('lib.rs'), /weather_http::weather_request/);
  const w = src('components/WeatherTimeWidget.tsx');
  assert.match(w, /invoke<[^>]*>\('weather_request'/);
  assert.ok(!/openweathermap|apiKey/i.test(w), 'no OpenWeatherMap and no API key');
  assert.match(w, /WEATHER_ATTRIBUTION/, 'the data sources are credited where the weather is shown');
});

test('hub: the calendar season, style and time of day', () => {
  const dec22 = calendarSeason(new Date(2026, 11, 22));
  assert.equal(dec22.season, 'winter');
  assert.equal(dec22.day, 2);
  assert.equal(dec22.days, 89);
  assert.equal(dec22.next, 'spring');
  assert.equal(calendarSeason(new Date(2027, 0, 5)).season, 'winter', 'January is in the winter that began in December');
  assert.equal(calendarSeason(new Date(2027, 2, 20)).season, 'spring');
  assert.equal(calendarSeason(new Date(2027, 5, 21)).season, 'summer');
  assert.equal(calendarSeason(new Date(2027, 8, 22)).season, 'autumn');
  assert.equal(calendarSeason(new Date(2027, 8, 21)).season, 'summer');
  assert.equal(styleOf({ tags: ['Art Deco', 'city'], type: 'illustration' } as never), 'art-deco');
  assert.equal(styleOf({ tags: ['moon'], type: 'pixel-art' } as never), 'pixel');
  assert.equal(styleOf({ tags: ['valley'], type: 'illustration' } as never), 'painterly');
  assert.equal(timeOf({ tags: ['valley', 'sunny'], id: 'apricot-valley', title: 'Apricot Valley', type: 'illustration' } as never), 'day');
  assert.equal(timeOf({ tags: ['aurora'], id: 'x', title: 'X', type: 'illustration' } as never), 'night');
  assert.equal(timeOf({ tags: ['art deco'], id: 'y', title: 'Y', type: 'illustration' } as never), 'night', 'art deco scenes are night scenes');
});

test('hub: the shell is the season rail, one Browse screen and the player bar; Settings and Details are sheets', () => {
  const app = src('App.tsx');
  assert.match(app, /import '\.\/hub\.css'/);
  // Direction 2 (the owner's choice, 2026-12) reverses RC8's "no sidebar": the season rail replaces the top bar.
  assert.match(app, /<SeasonRail\b/);
  assert.ok(!/<TopBar\b/.test(app), 'no top bar any more');
  const top = src('components/SeasonRail.tsx');
  assert.match(top, /role="search"/);
  assert.match(top, /e\.key === 'k'|key\.toLowerCase\(\) === 'k'/i, 'Ctrl+K focuses the search');
  assert.match(top, /<WeatherTimeWidget/);
  assert.match(top, /aria-label="Settings"/, 'one gear opens Settings');
  assert.match(top, /Skypaw/);
  assert.ok(!/<Sidebar\b/.test(app), 'not the old RC2 sidebar');
  assert.match(app, /<Browse\b/);
  assert.match(app, /<DetailsSheet\b/);
  assert.match(app, /<Sheet labelledBy="settings-title"/);
  const sheet = src('components/Sheet.tsx');
  assert.match(sheet, /role="dialog" aria-modal="true" aria-labelledby=\{labelledBy\}/);
  assert.match(sheet, /e\.key === 'Escape'/, 'Esc closes a sheet');
  assert.match(sheet, /e\.key !== 'Tab'|e\.key === 'Tab'/, 'focus stays inside the sheet');
  // Direction 2: Look and Amount moved from the hero to the player bar, so they never scroll away.
  const bar = src('components/PlayerBar.tsx');
  assert.match(bar, /role=\{probe \? undefined : 'radiogroup'\} aria-labelledby=\{probe \? undefined : `\$\{id\}-look`\}/);
  assert.match(bar, /role="radiogroup" aria-labelledby=\{`\$\{id\}-amount`\}/);
  const det = src('components/DetailsSheet.tsx');
  assert.match(det, /About this picture/);
  assert.match(det, /More like this/);
  assert.match(det, /Add to collection/);
  // The old pages are gone (RC8): one Browse screen.
  for (const f of ['Home', 'Seasons', 'Wallpapers', 'Effects', 'Collection', 'Sidebar', 'WallpaperDetail', 'AnimatedWallpaperPreview', 'SnowPlayPanel'])
    assert.ok(!new RegExp(`from '\\./components/${f}'`).test(app), `${f} is not used`);
});

test('hub: the stylesheet is solid, quick and readable, and leaves the Effects page alone', () => {
  const css = src('hub.css');
  assert.ok(!/backdrop-filter|blur\(/.test(css), 'no blur');
  assert.ok(!/infinite/.test(css), 'no looping animation');
  for (const m of css.matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 180, `motion ${m[0]} ≤ 180 ms`);
  for (const m of css.matchAll(/font:\s*(?:\d+\s+)?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  for (const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  assert.ok(!/effects-v2|\.effect-card|\.ep-panel/.test(css), 'no Effects page selectors');
  assert.ok(!/:root/.test(css), 'tokens live on the app, not :root (transparent overlay windows)');
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /forced-colors/);
  assert.match(css, /--hb-accf: #3e6ae1/, 'white text on the primary fill is 4.8:1');
});
