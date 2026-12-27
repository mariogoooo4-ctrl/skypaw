/**
 * Add wallpaper with its own effects (replaces "Create a sky"): the stored record, the migration
 * of 1.1.0 records (profileId + lookId → effects), persistence, the desktop's view of a picture's
 * effects, and source guards for the UI.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  EMPTY_USER_LIBRARY, addUserWallpaper, defaultEffects, parseUserLibrary, parseUserWallpaper, recoverFromFiles, sceneEntries, updateUserWallpaper,
  type UserLibrary,
} from './userWallpapers.ts';
import { setRuntimeWallpaperScenes } from '../scene/wallpaperProfiles.ts';
import { profileForWallpaper } from '../scene/profiles.ts';
import { seasonOfWallpaper } from '../scene/seasonExperience.ts';
import { lookForWallpaper } from '../scene/looks.ts';
import { EMPTY_SELECTION } from '../scene/sceneState.ts';
import { recommendedPicks } from '../scene/userEffects.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

/** A record exactly as Skypaw 1.1.0 stored it (no `effects`). */
const v110 = (id: string, over: Record<string, unknown> = {}) => ({
  id, title: 'Lake', kind: 'photo', createdAt: 1000, updatedAt: 1000, season: 'winter', profileId: 'winter-night', lookId: null,
  focal: { x: 0.5, y: 0.5 }, framing: { focal: { x: 0.5, y: 0.5 }, zoom: 1 }, tone: { brightness: 0, warmth: 0 }, width: 3840, height: 2160,
  files: { source: `${id}.source.jpg`, full: `${id}.full.jpg`, preview: `${id}.preview.jpg`, thumb: `${id}.thumb.jpg` }, color: '#223344', pixel: false,
  ...over,
});

test('1.1.0 records migrate to effects with no data loss (profile, look, title, files and framing kept)', () => {
  const a = parseUserWallpaper(v110('uw-aaaaaaaaaaaa'))!;
  assert.deepEqual(a.effects, [{ key: 'snow', level: 'medium' }, { key: 'starfall', level: 'light' }], 'the look 1.1.0 played: its profile’s default');
  assert.equal(a.profileId, 'winter-night', 'the 1.1.0 fields stay');
  assert.equal(a.lookId, null);
  const b = parseUserWallpaper(v110('uw-bbbbbbbbbbbb', { season: 'autumn', profileId: 'rainy-autumn', lookId: 'rainy-autumn-clearing' }))!;
  assert.deepEqual(b.effects, [{ key: 'rain', level: 'light' }, { key: 'starfall', level: 'light' }], 'the chosen look');
  assert.equal(b.lookId, 'rainy-autumn-clearing');
  const still = parseUserWallpaper(v110('uw-cccccccccccc', { profileId: 'open' }))!;
  assert.deepEqual(still.effects, [], 'No effects stays no effects');
  const sky = parseUserWallpaper(v110('uw-dddddddddddd', {
    kind: 'gradient', title: 'My sky', season: 'any', profileId: 'open', files: { full: 'uw-dddddddddddd.full.jpg', thumb: 'uw-dddddddddddd.thumb.jpg' },
    gradient: { preset: 'dawn', top: '#2b3a67', bottom: '#f6b989', style: 'horizon', glow: true },
  }))!;
  assert.equal(sky.kind, 'gradient', 'a sky made in 1.1.0 is still read');
  assert.deepEqual(sky.gradient, { preset: 'dawn', top: '#2b3a67', bottom: '#f6b989', style: 'horizon', glow: true }, 'its generator settings are kept');
  assert.equal(sky.files.full, 'uw-dddddddddddd.full.jpg');
  // A whole 1.1.0 library: every entry survives, with its effects.
  const raw = JSON.stringify({ v: 1, dir: 'C:\\Data\\user-wallpapers', items: [v110('uw-aaaaaaaaaaaa'), v110('uw-cccccccccccc', { profileId: 'open' }), v110('uw-dddddddddddd', { kind: 'gradient' })], trash: [] });
  const lib = parseUserLibrary(raw);
  assert.deepEqual(lib.items.map(w => [w.id, w.effects.length]), [['uw-aaaaaaaaaaaa', 2], ['uw-cccccccccccc', 0], ['uw-dddddddddddd', 2]]);
});

test('persistence: effects are stored, re-read unchanged, validated on every write, and edits keep them', () => {
  const w = parseUserWallpaper(v110('uw-eeeeeeeeeeee', { effects: [{ key: 'snow', level: 'heavy' }], profileId: 'winter-night', lookId: 'winter-quiet' }))!;
  assert.deepEqual(w.effects, [{ key: 'snow', level: 'heavy' }], 'stored effects win over the 1.1.0 fields');
  const lib: UserLibrary = addUserWallpaper(EMPTY_USER_LIBRARY, w);
  const again = parseUserLibrary(JSON.stringify(lib));
  assert.deepEqual(again, lib, 'round trip');
  assert.deepEqual(updateUserWallpaper(lib, w.id, { title: 'Snowy' }).items[0].effects, w.effects, 'a rename keeps the effects');
  const bad = updateUserWallpaper(lib, w.id, { effects: [{ key: 'rain', level: 'light' }, { key: 'snow', level: 'light' }, { key: 'nope', level: 'x' }] as never });
  assert.deepEqual(bad.items[0].effects, [{ key: 'rain', level: 'light' }], 'Rain + Snow cannot be stored');
  assert.deepEqual(parseUserWallpaper(v110('uw-ffffffffffff', { effects: [] }))!.effects, [], 'an explicit "No effects" is not migrated back to the profile’s look');
  assert.deepEqual(parseUserWallpaper(v110('uw-ffffffffffff', { effects: 'snow' }))!.effects, parseUserWallpaper(v110('uw-ffffffffffff'))!.effects, 'garbage: read from the 1.1.0 fields');
  // New pictures (the creator's start, the quick import) get the season's recommended effects.
  for (const s of ['winter', 'spring', 'summer', 'autumn', 'any'] as const) assert.deepEqual(defaultEffects(s).effects, recommendedPicks(s), s);
  assert.deepEqual(defaultEffects('winter'), { effects: recommendedPicks('winter'), profileId: 'winter-night', lookId: 'winter-night' });
  assert.deepEqual(recoverFromFiles(EMPTY_USER_LIBRARY, ['uw-gggggggggggg.full.jpg'], 5).items[0].effects, [], 'a recovered picture starts still');
});

test('on the desktop: a picture’s chosen effects are its profile, its default look plays them, No effects plays nothing', () => {
  const fx = parseUserWallpaper(v110('uw-hhhhhhhhhhhh', { season: 'summer', effects: [{ key: 'fireflies', level: 'heavy' }, { key: 'starfall', level: 'light' }] }))!;
  const off = parseUserWallpaper(v110('uw-iiiiiiiiiiii', { season: 'spring', effects: [] }))!;
  setRuntimeWallpaperScenes(sceneEntries({ ...EMPTY_USER_LIBRARY, items: [fx, off] }));
  const prof = profileForWallpaper(fx.id);
  assert.equal(prof.id, 'own:uw-hhhhhhhhhhhh:fireflies+starfall');
  assert.equal(seasonOfWallpaper(fx.id), 'summer');
  const look = lookForWallpaper(fx.id, prof, EMPTY_SELECTION);
  assert.equal(look?.id, 'my-fireflies-starfall', 'a card click starts the chosen mix');
  assert.equal(look?.effects.fireflies?.mode, 'magical', 'Heavy fireflies');
  assert.equal(look?.effects.starfall?.mode, 'gentle', 'Light starfall');
  assert.equal(profileForWallpaper(off.id).id, 'open');
  assert.equal(lookForWallpaper(off.id, profileForWallpaper(off.id), EMPTY_SELECTION), null, 'no look: the picture stays still');
  assert.equal(seasonOfWallpaper(off.id), 'spring');
  setRuntimeWallpaperScenes([]);
  assert.equal(profileForWallpaper(fx.id).id, 'open');
});

test('ui: "Create a sky" is gone; Add wallpaper offers the effects picker; App puts the chosen effects on', () => {
  for (const f of ['components/Browse.tsx', 'components/WallpaperCreator.tsx', 'App.tsx', 'library.css', 'components/Icons.tsx']) {
    const s = src(f).replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');   // comments may still name the removed feature
    assert.ok(!/Create a sky|onCreateSky|createSky|mode: 'sky'|SKY_PRESETS|exportSky|drawSky|skyCss|IconPalette|add-card sky|add-btn sky|\.sky\b/.test(s), `${f}: no sky creation left`);
  }
  for (const f of readdirSync(new URL('../data/', import.meta.url)).filter(n => /\.ts$/.test(n) && !/\.test\.ts$/.test(n)))
    assert.ok(!/SKY_PRESETS|exportSky|drawSky|skyCss|skyStops/.test(src(`data/${f}`)), `data/${f}: the sky generator is removed`);
  // Direction 2: the Add wallpaper button moved from Browse's toolbar to the foot of the season rail.
  assert.match(src('components/SeasonRail.tsx'), /<IconImagePlus size=\{16\} \/><span className="srail-add-label" aria-hidden>Add wallpaper<\/span>/);
  const cr = src('components/WallpaperCreator.tsx');
  assert.match(cr, /export type CreatorStart =\n  \| \{ mode: 'photo'; file: File \}\n  \| \{ mode: 'edit'; id: string \};/, 'add a picture or edit one');
  assert.match(cr, /seasonEffects\(season\)/, 'the season’s effects first');
  assert.match(cr, /otherEffects\(season\)/);
  assert.match(cr, /aria-expanded=\{showAll\}/, 'Show all effects is a disclosure');
  assert.match(cr, /aria-pressed=\{!!pick\}/, 'tiles are toggle buttons');
  assert.match(cr, /aria-disabled=\{why \? true : undefined\} aria-describedby=\{why \? whyId : undefined\}/, 'a blocked tile says why and stays focusable');
  assert.match(cr, /role="radiogroup" aria-label=\{`\$\{effectName\(k\)\}: amount`\} onKeyDown=\{onRadioKeys\}/, 'amounts are a radio group with arrow keys');
  assert.match(cr, /aria-pressed=\{!picks\.length\} onClick=\{\(\) => onChange\(\[\]\)\}/, 'No effects');
  assert.match(cr, /effects: picks, \.\.\.legacyFields\(picks, season\)/, 'saved with the 1.1.0 fields kept in step');
  assert.match(cr, /A 1\.1\.0 sky: the picture stays as it was saved/, 'an old sky is edited without redrawing it');
  const app = src('App.tsx');
  assert.match(app, /const ownLook = !lookId && own\?\.effects\.length \? sceneInProfile\(target, target\.defaultScene\) : null;/);
  assert.match(app, /if \(own && !own\.effects\.length && !lookId\) turnOffScene\(\);/);
  assert.match(app, /withLevel\(applyScenePresetTo\(prev, preset, target\), target, ownLook \? null : amountRef\.current\)/, 'the chosen amounts, not the carried-over level');
  const css = src('library.css');
  assert.match(css, /\.cr-fx-grid \{ display: grid; grid-template-columns: repeat\(auto-fill, minmax\(164px, 1fr\)\)/, 'tiles wrap in a small window');
  assert.match(css, /prefers-reduced-motion[\s\S]*\.cr-fx, \.cr-fx-none \{ transition: none; \}/);
  assert.match(css, /forced-colors[\s\S]*\.cr-fx\.on/);
});
