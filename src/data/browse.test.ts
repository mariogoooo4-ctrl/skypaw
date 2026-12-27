/**
 * RC8 — the Browse screen's data: which rows it shows and in what order, search,
 * and "Save this mix" (design/UX_SIMPLIFY.md §4, §12.4). Pure functions; the
 * rendered screen is checked in the browser (TASK_RC8_evidence/ui).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildRows, searchLooks, seasonOrder, ROW_LIMIT } from './browseRows.ts';
import { addMix, cleanMixName, defaultMixName, mixWallpaper, MIX_NAME_MAX } from './mixes.ts';
import { EFFECT_DEFAULTS, normalizeEffects, parseSavedConfigs, type EffectsState } from './effectsState.ts';
import { seasonOfWallpaper } from '../scene/seasonExperience.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const pic = (id: string, title = id, extra: Record<string, unknown> = {}) => ({
  id, title, description: '', tags: [] as string[], type: 'photo' as const, category: 'nature', imageFile: `${id}.jpg`, thumbFile: `${id}.webp`, ...extra,
});
// Built-in ids whose season comes from their scene profile.
const LIB = [pic('winter-lake', 'Winter Lake'), pic('cherry-blossom-lake', 'Cherry Blossom Lake'), pic('pixel-night-town', 'Pixel Night Town'), pic('midnight-forest', 'Midnight Forest'), pic('morning-mist', 'Morning Mist')];

// Library: favourites moved above the calendar season (owner request: "favorites more visible";
// the row was second before). Without favourites the calendar season is still first.
test('browse rows: favorites first, then the calendar season, recent, the other seasons, any season, collections', () => {
  assert.deepEqual(seasonOrder('autumn'), ['autumn', 'winter', 'spring', 'summer']);
  assert.equal(seasonOfWallpaper('winter-lake'), 'winter');
  const rows = buildRows({
    wallpapers: LIB, calendar: 'winter', favorites: ['cherry-blossom-lake', 'gone'], recent: ['winter-lake'],
    collections: [{ id: 'c1', name: 'Cozy', wallpaperIds: ['winter-lake', 'missing'] } as never, { id: 'c2', name: 'Empty', wallpaperIds: [] } as never],
  });
  assert.equal(rows[0].kind, 'favorites');
  assert.deepEqual(rows[0].ids, ['cherry-blossom-lake'], 'unknown ids are left out');
  assert.equal(rows[1].kind, 'season');
  assert.equal(rows[1].title, 'Right now: Winter');
  assert.equal(rows[1].badge, 'In season');
  assert.ok(rows[1].ids.includes('winter-lake'));
  assert.ok(!rows.some(r => r.kind === 'recent'), 'Recently used needs two looks');
  const anytime = rows.find(r => r.kind === 'anytime');
  assert.ok(anytime?.ids.includes('pixel-night-town'), 'a picture without a season still has a home');
  const cols = rows.filter(r => r.kind === 'collection');
  assert.deepEqual(cols.map(c => c.title), ['Cozy', 'Empty'], 'an empty collection keeps its row (it says how to fill it)');
  assert.deepEqual(cols[0].ids, ['winter-lake']);
  // Every wallpaper appears in a season row or in "Any time of year".
  const placed = new Set(rows.filter(r => r.kind === 'season' || r.kind === 'anytime').flatMap(r => r.ids));
  for (const w of LIB) assert.ok(placed.has(w.id), w.id);
  // No empty season rows.
  assert.ok(rows.every(r => r.ids.length > 0 || r.kind === 'collection'));
  assert.ok(ROW_LIMIT >= 8);
});

test('browse rows: two recent looks add Recently used; pictures come before gradient placeholders', () => {
  const lib = [{ ...pic('winter-lake'), imageFile: undefined, thumbFile: undefined }, ...LIB.slice(1)];
  const rows = buildRows({ wallpapers: lib, calendar: 'spring', favorites: [], recent: ['winter-lake', 'morning-mist'], collections: [] });
  assert.equal(rows[0].title, 'Right now: Spring');
  assert.equal(rows[1].kind, 'recent');
  assert.deepEqual(rows[1].ids, ['winter-lake', 'morning-mist']);
});

test('search: every word must match, title matches first, a blank query finds nothing', () => {
  assert.deepEqual(searchLooks('   ', LIB), []);
  const snow = searchLooks('snow', LIB).map(w => w.id);
  assert.ok(snow.includes('winter-lake'), 'found by the effect of its looks');
  assert.ok(!snow.includes('cherry-blossom-lake'));
  assert.deepEqual(searchLooks('winter lake', LIB).map(w => w.id)[0], 'winter-lake');
  assert.deepEqual(searchLooks('qqqzzz', LIB), []);
  assert.equal(searchLooks('LAKE', LIB)[0].title.toLowerCase().includes('lake'), true, 'case does not matter');
});

test('save this mix: a named copy of the effects with its wallpaper, first in My mixes, stored in the old format', () => {
  const fx: EffectsState = normalizeEffects({ ...EFFECT_DEFAULTS, snow: { ...EFFECT_DEFAULTS.snow, enabled: true, density: 70 } });
  const old = [{ id: '1', name: 'Winter Lake · Snow', state: EFFECT_DEFAULTS, createdAt: 1 }];
  assert.equal(defaultMixName('Winter Lake', 'Snow', []), 'Winter Lake · Snow');
  assert.equal(defaultMixName('Winter Lake', 'Snow', old), 'Winter Lake · Snow 2', 'never a duplicate name');
  assert.equal(defaultMixName(null, null, []), 'My mix');
  assert.equal(cleanMixName('   ', 'Fallback'), 'Fallback');
  assert.equal(cleanMixName('  a   b  ', 'x'), 'a b');
  assert.equal(cleanMixName('x'.repeat(100), 'y').length, MIX_NAME_MAX);

  const list = addMix(old, 'Snowy evening', fx, 'winter-lake', 1000);
  assert.equal(list.length, 2);
  assert.equal(list[0].name, 'Snowy evening');
  assert.equal(list[0].wallpaperId, 'winter-lake');
  assert.equal(list[0].state.snow.density, 70);
  fx.snow.density = 10;
  assert.equal(list[0].state.snow.density, 70, 'a deep copy: later changes do not alter the mix');
  assert.equal(addMix(list, 'Again', fx, null, 1000)[0].id, '1000-1', 'ids stay unique');
  assert.equal(addMix([], 'No picture', fx, null, 5)[0].wallpaperId, undefined);

  // Same key and format as before: older versions read the list; the extra field is harmless.
  const parsed = parseSavedConfigs(JSON.stringify(list));
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].name, 'Snowy evening');
  assert.equal(mixWallpaper(list[0], new Set(['winter-lake'])), 'winter-lake');
  assert.equal(mixWallpaper(list[0], new Set()), null, 'a wallpaper that is gone is not brought back');
  assert.equal(mixWallpaper(old[0], new Set(['winter-lake'])), null, 'old mixes apply to the wallpaper on the desktop');
});

test('save this mix: the button sits by the current look and the mixes have their own row', () => {
  const hero = src('components/Hero.tsx');
  assert.match(hero, /Save this mix/);
  assert.match(hero, /onSaveMix\(cleanMixName\(name, p\.mixName\)\)/);
  const browse = src('components/Browse.tsx');
  assert.match(browse, /title="My mixes"/);
  const app = src('App.tsx');
  assert.match(app, /addMix\(prev, name, effectsRef\.current, sceneWallpaperId\(\), Date\.now\(\)\)/);
  // Every effects write still goes through enforceScene (a mix cannot break the scene rules).
  assert.match(app, /enforceScene\(normalizeEffects\(config\.state\), prev, target\)/);
});

test('settings: three plain rows, everything else behind Fine-tune; one rule for full-screen windows', () => {
  const st = src('components/Settings.tsx');
  for (const t of ['TEXT.startupLabel', 'Show the Skypaw button on the desktop', 'Weather: ', '<summary>Fine-tune</summary>',
    'Snow piles up', 'Snow melts slowly', 'Raindrops on windows', 'Hide effects behind full-screen windows', 'Quality',
    'Clear settled snow and leaves', 'Reset fine-tuning', 'TEXT.giveBackLabel', '__APP_VERSION__'])
    assert.ok(st.includes(t), t);
  // The platform words (src/data/platform.ts): the Windows rows read as in 1.0.
  const pf = src('data/platform.ts');
  for (const t of ["startupLabel: 'Start Skypaw with Windows'", "giveBackLabel: 'Give the desktop back to Windows'"]) assert.ok(pf.includes(t), t);
  assert.match(st, /set\('snow', \{ pauseOnLargeWindow: on \}\); set\('rain', \{ pauseOnLargeWindow: on \}\)/);
  assert.match(st, /'Save battery'[\s\S]*'Balanced'[\s\S]*'Best'/);
  assert.match(st, /id: 'efficiency'[\s\S]*id: 'balanced'[\s\S]*id: 'ultra'/, 'the stored performance modes are unchanged');
  // Start with Windows changes only on the user's click.
  assert.equal((st.match(/set_start_with_windows/g) ?? []).length, 1);
  assert.match(st, /const toggleStartup = \(\) =>/);
  // No numbers on the taste sliders; no engine words.
  assert.ok(!/Intensity|Frequency|Drift depth|Icicle|Evaporation|Merge/.test(st));
});

test('tray: five items with the same words as the app; one stop idea; a single click opens Skypaw (RC8)', () => {
  const rs = readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  const menu = rs.slice(rs.indexOf('let item_show'), rs.indexOf('app.manage(TrayItems'));
  const labels = [...menu.matchAll(/with_id\("(\w+)", "([^"]+)"\)/g)].map(m => `${m[1]}:${m[2]}`);
  assert.deepEqual(labels, ['show:Open Skypaw', 'next:Next look', 'pause:Pause effects', 'snowplay:Play with snow', 'exit:Quit Skypaw']);
  assert.ok(!/with_id\("(autostart|effects)"|"autostart" =>|"effects" =>|Snow Playground/.test(rs), 'Start with Windows and Effects Enabled left the tray');
  assert.match(rs, /"type": "nextLook", "dir": 1/);
  assert.match(rs, /"snowCursorPlay": checked/, 'Play with snow goes through the main window');
  assert.match(rs, /fn set_tray_snow_play/);
  assert.match(rs, /set_tray_snow_play,/);
  assert.match(rs, /TrayIconEvent::Click \{ button: MouseButton::Left, button_state: MouseButtonState::Up, \.\. \}/);
  assert.match(rs, /if !s\.effects_enabled \|\| s\.effects_paused \{\s*s\.effects_enabled = true;\s*s\.effects_paused = false;/);
  assert.match(src('App.tsx'), /invoke\('set_tray_snow_play', \{ checked: playWithSnow \}\)/);
  // The Start with Windows command is unchanged (Settings and the first run use it).
  assert.match(rs, /fn set_start_with_windows\(/);
});

test('first run: only on a fresh install; upgraders get the flag silently; a half-finished welcome comes back', async () => {
  const { firstRunOf, markOnboarded, markWelcomeStarted, LS_ONBOARDING } = await import('./onboarding.ts');
  const kv = (init: Record<string, string> = {}) => {
    const m = new Map(Object.entries(init));
    return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
  };
  const fresh = kv();
  assert.equal(firstRunOf(fresh), 'welcome');
  markWelcomeStarted(fresh);
  assert.equal(firstRunOf(fresh), 'welcome', 'closed half-way: welcome again, not the upgrade note');
  markOnboarded(fresh);
  assert.equal(fresh.m.get(LS_ONBOARDING), '{"v":1,"done":true}');
  assert.equal(firstRunOf(fresh), 'done');
  markWelcomeStarted(fresh);
  assert.equal(fresh.m.get(LS_ONBOARDING), '{"v":1,"done":true}', 'never undoes a finished first run');
  for (const k of ['atmos-desktop-config', 'atmos-effects-state', 'atmos-library']) assert.equal(firstRunOf(kv({ [k]: '{}' })), 'upgrade', k);
  assert.equal(firstRunOf(kv({ 'atmos-effects-state': '{}', [LS_ONBOARDING]: 'garbage' })), 'done', 'a damaged flag never re-runs the welcome');
  assert.equal(firstRunOf(null), 'done');
  // Start with Windows changes only on the user's Done click, and only if the box differs from the setting.
  const ob = src('components/Onboarding.tsx');
  assert.equal((ob.match(/invoke\('set_start_with_windows'/g) ?? []).length, 1);
  assert.match(ob, /const finish = \(\) => \{[\s\S]*startup !== startupNow\) invoke\('set_start_with_windows', \{ enabled: startup \}\)/);
  assert.match(ob, /useState\(TEXT\.startupDefaultOn\)/, 'the box is shown ticked on Windows, unticked on a Mac');
  assert.match(src('data/platform.ts'), /startupDefaultOn: true,[\s\S]*startupDefaultOn: false,/);
  assert.match(ob, /I’ll look around/);
  const app = src('App.tsx');
  assert.match(app, /useState\(firstRunOf\)/, 'decided before the stores write their keys');
  assert.match(app, /Skypaw got simpler!/);
});
