/**
 * Direction 2 · season rail + player bar (the owner's choice, 2026-12): the main window's shell.
 * Pure helpers (src/data/shellView.ts) and source guards for the layout, the keys and the styles
 * (the node runner has no DOM; the rendered window was checked in a browser at 1280×800 and 960×700).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SHELL_VIEWS, countWords, isShellView, nextRegion, stepAmount, viewForDigit, viewName, viewSeason } from './shellView.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('views: All looks, the four seasons, Favorites, My wallpapers, My mixes', () => {
  assert.deepEqual(SHELL_VIEWS, ['all', 'winter', 'spring', 'summer', 'autumn', 'favorites', 'mine', 'mixes']);
  assert.ok(isShellView('summer') && !isShellView('seasons') && !isShellView(null));
  assert.equal(viewSeason('autumn'), 'autumn');
  for (const v of ['all', 'favorites', 'mine', 'mixes'] as const) assert.equal(viewSeason(v), 'all', v);
  assert.equal(viewName('all'), 'All looks');
  assert.equal(viewName('mine'), 'My wallpapers');
  assert.equal(viewName('winter'), 'Winter');
  assert.equal(countWords('summer', 14), '14 looks');
  assert.equal(countWords('mine', 1), '1 picture');
  assert.equal(countWords('mixes', 2), '2 mixes');
});

test('keys: Ctrl/⌘ 0–5 open All, the seasons and Favorites (any layout); [ ] step the amount; F6 cycles', () => {
  assert.equal(viewForDigit('Digit0', '0'), 'all');
  assert.equal(viewForDigit('Digit1', '1'), 'winter');
  assert.equal(viewForDigit('Digit4', '4'), 'autumn');
  assert.equal(viewForDigit('Digit5', '5'), 'favorites');
  assert.equal(viewForDigit('Digit3', '"'), 'summer', 'the physical key counts, not the character of the layout');
  assert.equal(viewForDigit('Numpad2', '2'), 'spring');
  assert.equal(viewForDigit('Digit6', '6'), null);
  assert.equal(viewForDigit('KeyK', 'k'), null);
  assert.equal(stepAmount('off', 1), 'light');
  assert.equal(stepAmount('medium', 1), 'heavy');
  assert.equal(stepAmount('heavy', 1), null, 'stops at Heavy');
  assert.equal(stepAmount('light', -1), 'off');
  assert.equal(stepAmount('off', -1), null, 'stops at Off');
  assert.equal(nextRegion(-1, 3, false), 0);
  assert.equal(nextRegion(-1, 3, true), 2);
  assert.equal(nextRegion(0, 3, false), 1);
  assert.equal(nextRegion(2, 3, false), 0, 'player bar → rail');
  assert.equal(nextRegion(0, 3, true), 2, 'Shift+F6 goes back');
  assert.equal(nextRegion(0, 0, false), -1);
});

test('shell: the rail, the content and the player bar; no top bar; the hero only on All looks', () => {
  const app = src('App.tsx');
  assert.match(app, /<div className="app app-rc8 app-shell"/);
  assert.match(app, /<SeasonRail view=\{view\} onView=\{openView\}/);
  assert.match(app, /<main className="app-main" ref=\{mainRef\} tabIndex=\{-1\}/);
  assert.match(app, /e\.key !== 'F6'/);
  assert.match(app, /nextRegion\(at, regions\.length, e\.shiftKey\)/);
  assert.match(app, /setSearch\(''\);\s*setView\(v\);\s*mainRef\.current\?\.scrollTo\(\{ top: 0 \}\)/, 'a view opens at its top');
  assert.match(app, /import '\.\/shell\.css'/);
  const b = src('components/Browse.tsx');
  assert.match(b, /\{view === 'all' && !q && \(\s*<Hero\b/, 'the banner is the home view’s only');
  assert.match(b, /<PlayerBar\b/);
  assert.match(b, /<h1 className="view-title" id="view-title"/);
  for (const t of ["view === 'mine'", "view === 'mixes'", 'favoritesOnly ?', 'SEASON_DEFS[filter].tagline']) assert.ok(b.includes(t), t);
  // ◀ ▶ and Shuffle step through the open view (My wallpapers too).
  assert.match(b, /view === 'mine' && mineSet\.size > 1 \? \(id: string\) => mineSet\.has\(id\) : stepPool\(filter, favoritesOnly/);
});

test('rail: a nav of places with counts, Now on the calendar season, Add wallpaper, the weather and Settings', () => {
  const r = src('components/SeasonRail.tsx');
  assert.match(r, /<nav className=\{`srail/);
  assert.match(r, /aria-label="Library"/);
  assert.match(r, /aria-label=\{`\$\{name\}\$\{now \? ', in season now' : ''\}, \$\{countWords\(v, n\)\}`\}/, 'the icon rail keeps names and counts');
  assert.match(r, /s === calendar/);
  assert.match(r, /item\('mine'/);
  assert.match(r, /item\('mixes'/);
  assert.match(r, /onClick=\{onAddPicture\}/);
  assert.match(r, /<WeatherTimeWidget onSetUp=\{\(\) => onOpenSettings\('weather'\)\} \/>/);
  assert.match(r, /viewForDigit\(e\.code, e\.key\)/);
  assert.match(r, /document\.querySelector\('\[aria-modal="true"\]'\)/, 'no switching behind a sheet');
  assert.match(r, /role="status" aria-live="polite"/, 'a switch is announced');
  // The weather keeps its features in the rail: the forecast, Add weather, the one-tap Matching weather.
  const w = src('components/WeatherTimeWidget.tsx');
  assert.match(w, /className="wx-match-row"/, 'the icon rail reaches Matching weather in the forecast');
  assert.equal((w.match(/setWeatherMatchOn\(!match\.on\)/g) ?? []).length, 2);
});

test('player bar: Now showing, Look, Amount, Pause, more, ◀ Shuffle ▶ and ♥; keys P, [ ], 1–3', () => {
  const p = src('components/PlayerBar.tsx');
  assert.match(p, /aria-label="Now showing"/);
  assert.match(p, /scopeLine\(p\.scope\)/);
  assert.match(p, /e\.code === 'KeyP'/);
  assert.match(p, /stepAmount\(c\.amount/);
  assert.match(p, /c\.onLook\(c\.looks\[n - 1\]\.id\)/);
  assert.match(p, /document\.querySelector\('\[aria-modal="true"\]'\)/);
  assert.match(p, /typing\(e\.target\)/);
  for (const t of ["'Play with snow'", "'Save this mix…'", "'Fine-tune…'"]) assert.ok(p.includes(t), t);
  assert.match(p, /onSaveMix\(cleanMixName\(name, p\.mixName\)\)/);
  assert.match(p, /<PopMenu label=\{`Look: /, 'the look chips become a menu when they do not fit');
  assert.match(p, /new ResizeObserver\(check\)/);
  assert.match(src('components/PopMenu.tsx'), /document\.querySelector\('\.player-bar'\)/, 'menus stay above the bar');
  // Fine-tune… opens Settings with the disclosure open.
  assert.match(src('components/Settings.tsx'), /if \(p\.focus !== 'finetune'\) return;/);
  assert.match(src('App.tsx'), /onFineTune=\{\(\) => setSheet\(\{ kind: 'settings', focus: 'finetune' \}\)\}/);
});

test('shell.css: focus never under the bar, reduced motion, forced colours, the hub rules', () => {
  const css = src('shell.css');
  assert.match(css, /--rail-w: 232px; --nowbar-h: 84px;/);
  assert.match(css, /scroll-padding: 16px 0 16px;/);
  assert.match(css, /grid-template-rows: minmax\(0, 1fr\) var\(--nowbar-h\)/, 'the content ends above the player bar');
  assert.match(css, /@media \(max-width: 1100px\) \{\s*\.app\.app-shell \{ --rail-w: 76px;/, 'the icon rail');
  assert.match(css, /\.app-shell \.lock-offer-region \{ left: calc\(var\(--rail-w\) \+ 24px\); \}/);
  assert.match(css, /\.app-shell \.toast-region \{[^}]*bottom: calc\(var\(--nowbar-h\) \+ 14px\)/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /forced-colors/);
  assert.ok(!/backdrop-filter|blur\(/.test(css), 'no blur');
  assert.ok(!/infinite/.test(css), 'no looping animation');
  assert.ok(!/:root/.test(css));
  for (const m of css.matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 180, `motion ${m[0]} ≤ 180 ms`);
  for (const m of css.matchAll(/font:\s*(?:\d+\s+)?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  for (const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  // The update card and the lock-screen offer still sit above the bar (library.css, now 84 px).
  assert.match(src('library.css'), /\.app-rc8 \.update-banner-region \{ bottom: calc\(var\(--nowbar-h\) \+ 14px\); \}/);
});
