/**
 * TASK 050 — UI structure, Quick Controls ↔ main synchronisation protocol and
 * the performance rules of the redesign (source-level guards: the node test
 * runner has no DOM; the rendered UI is verified at runtime, see the report).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { NAV_PAGES, NAV_LABELS, isNavPage } from './navigation.ts';
import { isQuickAction, reduceEffects, reduceSnowPlay } from './quickActions.ts';
import { EFFECT_DEFAULTS, SNOWPLAY_DEFAULTS, normalizeEffects } from './effectsState.ts';
import { pushRecentScene, parseRecentScenes, RECENT_MAX } from './recentScenes.ts';
import { SEASON_KEYS, currentSeason, EMPTY_SEASON_STATE } from '../scene/seasonExperience.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('ui: navigation is Browse and Settings; the old page names are still accepted (RC8)', () => {
  assert.deepEqual([...NAV_PAGES], ['home', 'settings']);
  assert.deepEqual(NAV_PAGES.map(p => NAV_LABELS[p]), ['Browse', 'Settings']);
  for (const p of ['home', 'seasons', 'wallpapers', 'effects', 'collection', 'settings']) assert.ok(isNavPage(p), p);
  assert.ok(!isNavPage('campfire') && !isNavPage(3));
});

test('ui: Quick Controls ↔ main — season intents are validated and handled only by the main window', () => {
  for (const s of SEASON_KEYS) assert.ok(isQuickAction({ type: 'season', id: s }), s);
  assert.ok(!isQuickAction({ type: 'season', id: 'monsoon' }));
  assert.ok(!isQuickAction({ type: 'season' }));
  // The effects / Snow Play reducers ignore it (same object: nothing persisted, no echo loop).
  const e = normalizeEffects(EFFECT_DEFAULTS);
  assert.equal(reduceEffects(e, { type: 'season', id: 'winter' }), e);
  assert.equal(reduceSnowPlay(SNOWPLAY_DEFAULTS, { type: 'season', id: 'winter' }), SNOWPLAY_DEFAULTS);
  // Both windows derive the current season the same way from the persisted state.
  const qc = src('pages/QuickControlsView.tsx'), app = src('App.tsx');
  assert.match(qc, /currentSeason\(seasonState, sceneId\)/);
  assert.match(app, /currentSeason\(seasonState, sceneWallpaper\)/);
  assert.match(qc, /LS_SEASON/, 'Quick Controls follows season changes via storage events');
  assert.equal(currentSeason(EMPTY_SEASON_STATE, 'snowy-cabin'), 'winter');
});

test('ui: Quick Controls is a compact companion with the required controls', () => {
  const qc = src('pages/QuickControlsView.tsx');
  const panel = /const PANEL = \{ w: (\d+), h: (\d+) \}/.exec(qc)!;
  // RC8: five things in about 300 × 260 CSS px (was 332 × 524); RC9 adds the season chips row (owner request).
  assert.ok(Number(panel[1]) <= 320 && Number(panel[2]) <= 360, `panel ${panel[1]}x${panel[2]} CSS px`);
  for (const needle of ['qc3-status', "type: 'nextLook', dir: 1", "type: 'nextLook', dir: -1", "type: 'amount', amount: a", "set_global_pause",
    'Play with snow', 'snowCursorPlay: !playWithSnow', "invoke('open_main_page', { page: 'home' })", 'Thumb w={current}'])
    assert.ok(qc.includes(needle), needle);
  // Gone: season buttons, scene chips, effect toggles, "All effects", Snow Play tools, sliders, the wallpaper strip, footer links.
  for (const gone of ['qc2-season-btn', 'qc2-fx-btn', 'enabled: !globalOn', 'toggle_snow_play_mode', 'type="range"', 'qc-strip', "open('seasons')", "open('effects')"])
    assert.ok(!qc.includes(gone), gone);
  // No animation loop in Quick Controls.
  assert.ok(!/requestAnimationFrame|setInterval\(\(\) => set/.test(qc.replace(/const id = setInterval\(load, 5000\)/, '')));
});

test('ui: recently used scenes — newest first, no duplicates, bounded, tolerant parse', () => {
  let l = pushRecentScene([], 'snowy-cabin', 'winter-night', 1);
  l = pushRecentScene(l, 'cherry-blossom-lake', 'spring-pollen', 2);
  l = pushRecentScene(l, 'snowy-cabin', 'winter-night', 3);
  assert.deepEqual(l.map(r => r.sceneId), ['winter-night', 'spring-pollen']);
  assert.equal(pushRecentScene(l, 'snowy-cabin', 'winter-night', 4), l, 'same head → same list');
  for (let i = 0; i < 20; i++) l = pushRecentScene(l, `w${i}`, 's', 10 + i);
  assert.equal(l.length, RECENT_MAX);
  assert.deepEqual(parseRecentScenes('[{"wallpaperId":"a","sceneId":"b","at":1},{"bad":1}]'), [{ wallpaperId: 'a', sceneId: 'b', at: 1 }]);
  assert.deepEqual(parseRecentScenes('nope'), []);
});

test('performance: the redesign adds no backdrop blur and no continuous animation; layouts are responsive', () => {
  const css = src('App.css');
  const v2 = css.slice(css.indexOf('TASK 050 — ATMOS design system v2'));
  assert.ok(v2.length > 1000, 'design layer present');
  assert.ok(!/backdrop-filter/.test(v2), 'no backdrop-filter in the v2 layer');
  assert.ok(!/infinite/.test(v2), 'no infinite animation in the v2 layer');
  assert.match(v2, /@media \(max-width: 1280px\)/);
  assert.match(v2, /@media \(max-width: 1100px\)/);
  const qcss = src('quick.css');
  const q2 = qcss.slice(qcss.indexOf('TASK 050'));
  assert.ok(!/backdrop-filter|infinite/.test(q2));
});

test('performance: UI surfaces use pre-rendered previews, never the 4K masters', () => {
  for (const f of ['components/Browse.tsx', 'components/LookCard.tsx', 'components/Onboarding.tsx']) {
    const t = src(f);
    assert.ok(!/\.imageFile/.test(t), `${f} does not reference imageFile`);
    assert.match(t, /previewOf|thumbOf/);
  }
  assert.match(src('components/DetailsSheet.tsx'), /previewOf\(w\)/);
  assert.match(src('components/Hero.tsx'), /previewOf\(w\)/);
  const wp = src('data/wallpapers.ts');
  // Pre-rendered previews: the original art globs its own, the owner set imports them explicitly (RC2).
  assert.match(wp, /previews\/\{[\w,-]+\}\.\{thumb,preview\}\.jpg/);
  assert.match(src('data/ownerWallpapers.ts'), /previewFile: \w+p, thumbFile: \w+t/);
  assert.match(wp, /export const previewOf/);
  // Card previews animate only while hovered or focused (and never with reduced motion); the clock re-renders once per minute.
  assert.match(src('components/LookCard.tsx'), /\{preview && !reduce && effects\.length > 0 && \(/);
  assert.ok(!/setInterval\(\(\) => setNow\(new Date\(\)\), 1000\)/.test(src('components/WeatherTimeWidget.tsx')));
  // The overlay window lifecycle follows overlayWanted (no overlay for desktop-only scenes).
  assert.match(src('App.tsx'), /const needsOverlay = overlayWanted\(effectsState\) \|\| snowPlayState\.enabled/);
});
