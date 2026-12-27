/**
 * RC1 — UI final polish guards (Windows 1.0 Release Candidate). Source-level
 * checks (the node runner has no DOM) for what the polish fixed: no emoji or
 * glyph icons left, every wallpaper picture has a fallback, the empty / loading /
 * error states exist, switches are real switches, and the new CSS keeps the
 * performance rules (no blur, no loops, short transitions, text ≥ 11 px).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
/** Source without comments, so a glyph mentioned in a comment does not count. */
const code = (p: string) => src(p).replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

// Emoji / pictographs, plus the glyphs that were used as icons before RC1.
const ICON_GLYPHS = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}]|[●⌁⚙⚠↻✕▾▸☂✿⁂✦☄❦↺ℹ★✓]/u;

test('icons: no emoji or glyph icons in Browse, the sheets, weather, the first run or Quick Controls', () => {
  for (const f of [
    'components/Browse.tsx', 'components/Hero.tsx', 'components/LookCard.tsx', 'components/LookRow.tsx', 'components/DetailsSheet.tsx',
    'components/Settings.tsx', 'components/Onboarding.tsx', 'components/UndoToast.tsx', 'components/PopMenu.tsx',
    'components/WeatherTimeWidget.tsx', 'pages/QuickControlsView.tsx', 'components/SeasonRail.tsx', 'components/PlayerBar.tsx',
  ]) {
    const m = ICON_GLYPHS.exec(code(f));
    assert.equal(m, null, `${f}: glyph icon ${m?.[0]}`);
  }
  // Effects are drawn with the line icons of Icons.tsx (EFFECT_ICON).
  // Direction 2: the look chips (with their effect icons) moved from the hero to the player bar.
  for (const f of ['components/PlayerBar.tsx', 'components/LookCard.tsx', 'components/DetailsSheet.tsx', 'components/Settings.tsx'])
    assert.match(src(f), /EFFECT_ICON\[/, f);
  assert.match(src('components/Hero.tsx'), /<IconSnowball size=\{15\} \/> Play with snow/);
  assert.match(src('pages/QuickControlsView.tsx'), /<IconSnowball size=\{14\} \/> Play with snow/);
});

test('pictures: every wallpaper image has a fallback when the file cannot be loaded', () => {
  // The one component that renders <img> handles onError.
  const imgs = code('components/WallpaperImage.tsx').match(/<img\b[^>]*>/g) ?? [];
  assert.ok(imgs.length > 0);
  for (const tag of imgs) assert.match(tag, /onError=/);
  // Browse, the sheets, the first run and Quick Controls use the shared WallpaperImage (gradient fallback), never a bare <img>.
  for (const f of ['components/Browse.tsx', 'components/Hero.tsx', 'components/LookCard.tsx', 'components/DetailsSheet.tsx',
    'components/Onboarding.tsx', 'pages/QuickControlsView.tsx']) {
    const c = code(f);
    assert.ok(!/<img\b/.test(c), `${f}: no bare <img>`);
    assert.match(c, /<WallpaperImage\b/, `${f} uses WallpaperImage`);
  }
  // RC2: the weather uses ATMOS's own icons, so it loads no picture from a weather service.
  assert.ok(!/<img\b/.test(code('components/WeatherTimeWidget.tsx')), 'weather: no remote icon image');
  const wi = src('components/WallpaperImage.tsx');
  assert.match(wi, /failed === src/, 'a new src is tried again');
  assert.match(wi, /background: fallback/);
  // A missing picture is said out loud in Details.
  assert.match(src('components/DetailsSheet.tsx'), /!w\.imageFile && <span className="details-img-note">[\s\S]*Preview unavailable/);
});

test('states: empty, loading and error states exist where content can be missing', () => {
  const need: Array<[string, RegExp]> = [
    // Browse says when nothing is on the desktop and offers one look; search says when nothing matched.
    ['components/Hero.tsx', /Nothing from Skypaw on your desktop yet/],
    ['components/Hero.tsx', /Pick a look below, and I’ll put it on your desktop\./],
    ['components/Browse.tsx', /I couldn’t find “\{q\}”/],
    ['components/Browse.tsx', /This collection is empty/],
    ['components/Browse.tsx', /library\.favorites\.length === 0 &&/],
    ['components/DetailsSheet.tsx', /Choosing a look also puts this picture on your desktop\./],
    ['components/Settings.tsx', /Start a look to fine-tune its effects\./],
    ['components/LookCard.tsx', /Putting it on…/],
    ['App.tsx', /text: TEXT\.applyFailed\(why\)/],
    ['data/platform.ts', /Windows didn’t let me change the wallpaper/],
    ['components/PageBoundary.tsx', /role="alert"[\s\S]*Try again/],
    ['components/Settings.tsx', /Reading displays…/],
    ['components/Settings.tsx', /startupError && <div className="settings-row-error" role="alert">/],
    ['components/WeatherTimeWidget.tsx', /Add weather/],
    ['components/WeatherTimeWidget.tsx', /Loading weather…/],
    ['components/WeatherTimeWidget.tsx', /Weather unavailable/],
    ['components/WeatherTimeWidget.tsx', /wtw-config-error" role="alert"/],
  ];
  for (const [f, re] of need) assert.match(src(f), re, `${f}: ${re}`);
});

test('desktop wallpaper: applying through the main window is verified and failures are shown', () => {
  const v = src('data/applyVerify.ts');
  assert.match(v, /invoke<DesktopStatus>\('get_desktop_status'\)/, 'the layer state is read back after applying');
  assert.match(v, /VERIFY_MS = 10_000/);
  assert.match(v, /if \(cancelled\(\)\) \{ resolve\('superseded'\); return; \}/, 'a newer apply ends the check');
  const app = src('App.tsx');
  assert.match(app, /p\.then\(\(\) => verifyDesktop\(wallpaperId, /);
  assert.match(app, /if \(r === 'failed'\) failed\(/);
  assert.match(app, /\.catch\(e => failed\(shortError\(e\)\)\)/, 'a Rust error is shown in short');
  assert.match(app, /action: \{ label: 'Try again', run: \(\) => handleApplyRef\.current\(wallpaperId, lookId\) \}/, 'a retry after a failure');
});

test('weather: a new location is fetched with the new settings; the units setting is honoured', () => {
  const w = src('components/WeatherTimeWidget.tsx');
  assert.ok(!/setTimeout\(\(\) => doFetch\(\)/.test(w), 'no delayed fetch with the previous configuration');
  assert.match(w, /config: cfg, data: null/);
  assert.match(w, /tempUnit: unitOf\(config\)/);
  assert.match(w, /setInterval\(\(\) => \{ void doFetch\(\); \}, 10 \* 60_000\)/, 'refreshing is automatic');
  assert.match(w, /role="group" aria-label="Weather settings"/);
  // RC8: the pill only shows the weather; the place and the units are set in Settings.
  assert.match(w, /onClick=\{setUp\}/);
  const st = src('components/Settings.tsx');
  assert.match(st, /<WeatherSetup\b/);
  assert.match(st, /aria-label="Temperature units"/);
  assert.match(st, /weather\.setUnits\(u\)/);
});

test('accessibility: switches are switches, menus are menus, sheets and the first run are dialogs', () => {
  const sw = src('components/Switch.tsx');
  assert.match(sw, /role="switch"/);
  assert.match(sw, /aria-checked=\{on\}/);
  assert.match(sw, /aria-label=\{label\}/);
  const st = code('components/Settings.tsx');
  assert.match(st, /<Switch\b/);
  assert.ok(!/className=\{`toggle/.test(st), 'no hand-made toggle');
  assert.ok(!/'ON' : 'OFF'/.test(st), 'no ON/OFF text buttons');
  const pm = code('components/PopMenu.tsx');
  assert.match(pm, /aria-haspopup="menu"/);
  assert.match(pm, /role="menu"/);
  assert.match(pm, /role=\{?["']?menuitem/);
  assert.match(pm, /'ArrowDown'/);
  const ob = code('components/Onboarding.tsx');
  assert.match(ob, /role="dialog" aria-modal="true" aria-labelledby=\{titleId\}/);
  const card = code('components/LookCard.tsx');
  assert.match(card, /<button className="look-open"/, 'the card is a real button');
  assert.ok(!/role="button"/.test(card + code('components/Browse.tsx')), 'no div posing as a button');
  assert.match(card, /aria-pressed=\{isFavorite\}/);
  const lr = code('components/LookRow.tsx');
  assert.match(lr, /aria-expanded=\{expanded\}/);
});

test('performance: the RC1 CSS has no blur, no loops, short transitions and readable text', () => {
  const css = src('App.css');
  assert.equal((css.match(/backdrop-filter:\s*blur\(/g) ?? []).length, 1, 'still only the overlay Snow Play toolbar');
  const rc1 = css.slice(css.indexOf('RC1 — UI final polish'));
  assert.ok(rc1.length > 4000, 'RC1 layer present');
  assert.ok(!/backdrop-filter|infinite/.test(rc1));
  for (const m of rc1.matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 180, `transition ${m[0]} ≤ 180 ms`);
  for (const m of rc1.matchAll(/font(?:-size)?:[^;]*?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  const q = src('quick.css');
  const q1 = q.slice(q.indexOf('RC1:'));
  assert.ok(q1.length > 500 && !/backdrop-filter|infinite/.test(q1));
  assert.match(q1, /prefers-reduced-motion/);
  const q8 = q.slice(q.indexOf('RC8: five things'));
  assert.ok(q8.length > 500 && /prefers-reduced-motion/.test(q8));
  // The Fine-tune sliders fill their track (the range reads --fill).
  assert.match(src('components/Settings.tsx'), /'--fill': `\$\{pct\}%`/);
  assert.match(src('hub.css'), /\.ft-slider input\[type="range"\] \{[\s\S]*var\(--fill, 50%\)/);
});
