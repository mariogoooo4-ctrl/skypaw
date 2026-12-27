/**
 * Library — easier switching, My wallpapers (add, create, edit, delete, reorder), sorting and
 * favourites. Pure logic is tested directly; components, styles and the Tauri configuration get
 * source-level guards (the node runner has no DOM).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  EMPTY_USER_LIBRARY, STILL_PROFILE, TITLE_MAX, addUserWallpaper, cleanTitle, expiredTrash, fileNameOf, forgetTrash, isUserWallpaperId,
  moveId, moveUserWallpaper, parseFileName, parseUserLibrary, parseUserWallpaper, profilesForSeason, recoverFromFiles, renameUserWallpaper,
  restoreUserWallpaper, sceneEntries, titleFromFileName, toWallpaper, trashUserWallpaper, updateUserWallpaper, type UserWallpaper,
} from './userWallpapers.ts';
import { SORT_MODES, canReorder, isSortMode, loadSortMode, persistSortMode, sortIds, LS_BROWSE_SORT, type SortContext } from './librarySort.ts';
import { shuffleWallpaper, stepPool, stepWallpaper, type StepItem } from './wallpaperStep.ts';
import * as lib from './libraryState.ts';
import { buildRows } from './browseRows.ts';
import { applyTone, averageColor, dragFocal, fitWithin, isNeutralTone, previewFrame, screenTarget, skyCss, skyStops, toneMultipliers, zoomCrop, SKY_PRESETS } from './imageMath.ts';
import { coverFrame } from './wallpaperFraming.ts';
import { isQuickAction, reduceEffects } from './quickActions.ts';
import { EFFECT_DEFAULTS, normalizeEffects } from './effectsState.ts';
import { setRuntimeWallpaperScenes } from '../scene/wallpaperProfiles.ts';
import { profileForWallpaper } from '../scene/profiles.ts';
import { seasonOfWallpaper } from '../scene/seasonExperience.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const root = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

const ID = 'uw-0123456789abcdef';
const entry = (over: Record<string, unknown> = {}) => ({
  id: ID, title: 'Garden', kind: 'photo', createdAt: 1000, updatedAt: 1000, season: 'spring', profileId: 'spring-blossom', lookId: null,
  focal: { x: 0.4, y: 0.6 }, framing: { focal: { x: 0.3, y: 0.5 }, zoom: 1.5 }, tone: { brightness: 10, warmth: -5 }, width: 3840, height: 2160,
  files: { source: `${ID}.source.jpg`, full: `${ID}.full.jpg`, preview: `${ID}.preview.jpg`, thumb: `${ID}.thumb.jpg` }, color: '#336699', pixel: false,
  ...over,
});
const W = (over: Record<string, unknown> = {}) => parseUserWallpaper(entry(over))!;

// ── My wallpapers: ids, names, validation ─────────────────────────────────────

test('my wallpapers: ids are generated-looking only, and file names are built from the id, never from the user file', () => {
  assert.ok(isUserWallpaperId(ID));
  for (const bad of ['', 'uw-', 'uw-abc', 'UW-abcdef12', '../uw-abcdef12', 'uw-abc/def12', 'holiday.jpg', 'uw-abcdef12.full.jpg', 42, null])
    assert.ok(!isUserWallpaperId(bad), String(bad));
  assert.equal(fileNameOf(ID, 'thumb', 'jpg'), `${ID}.thumb.jpg`);
  assert.deepEqual(parseFileName(`${ID}.full.webp`), { id: ID, variant: 'full', format: 'webp' });
  for (const bad of ['index.json', `${ID}.full.jpg.tmp`, `${ID}.original.jpg`, `${ID}.full.exe`, `..\\${ID}.full.jpg`, `My holiday.full.jpg`])
    assert.equal(parseFileName(bad), null, bad);
  // The creator and the quick import name files only through the store's writeVariant(id, …).
  for (const f of ['components/WallpaperCreator.tsx', 'data/userImport.ts']) {
    const s = src(f);
    assert.ok(!/writeVariant\([^)]*\.name/.test(s), `${f}: no file name in a stored path`);
    assert.match(s, /newWallpaperId\(\)/, `${f}: ids come from Rust (user_wallpaper_new_id)`);
  }
  assert.equal(titleFromFileName('IMG_20240101_1234.JPG'), 'My wallpaper', 'camera numbers are not a title');
  assert.equal(titleFromFileName('lake-at-dawn.final.png'), 'Lake at dawn final');
  assert.equal(cleanTitle('  a\u0000b \n c  '), 'a b c');
  assert.equal(cleanTitle('x'.repeat(200)).length, TITLE_MAX);
  assert.equal(cleanTitle('   ', 'Fallback'), 'Fallback');
});

test('my wallpapers: tolerant parse — garbage, foreign file names and bad values never break the library', () => {
  assert.deepEqual(parseUserLibrary(null), EMPTY_USER_LIBRARY);
  assert.deepEqual(parseUserLibrary('{bad'), EMPTY_USER_LIBRARY);
  assert.deepEqual(parseUserLibrary('[1,2]'), EMPTY_USER_LIBRARY);
  const w = W();
  assert.equal(w.title, 'Garden');
  assert.deepEqual(w.framing, { focal: { x: 0.3, y: 0.5 }, zoom: 1.5 });
  assert.equal(parseUserWallpaper(entry({ id: '../../evil' })), null, 'a bad id drops the entry');
  assert.equal(parseUserWallpaper(entry({ files: { full: 'C:\\Users\\me\\Pictures\\x.jpg' } })), null, 'a foreign path is not a stored file');
  assert.equal(parseUserWallpaper(entry({ files: { full: 'uw-ffffffffffff.full.jpg' } })), null, "another entry's file is refused");
  const clamped = W({ framing: { focal: { x: 7, y: -1 }, zoom: 99 }, tone: { brightness: 500, warmth: 'x' }, season: 'monsoon', profileId: 'nope', color: 'red' });
  assert.deepEqual(clamped.framing, { focal: { x: 1, y: 0 }, zoom: 3 });
  assert.deepEqual(clamped.tone, { brightness: 50, warmth: 0 });
  assert.equal(clamped.season, 'any');
  assert.equal(clamped.profileId, STILL_PROFILE, 'an unknown profile means no effects');
  assert.equal(clamped.color, '#1a1e25');
  const sky = W({ kind: 'gradient', gradient: { preset: 'dawn', top: '#112233', bottom: 'nope', style: 'weird' } });
  assert.deepEqual(sky.gradient, { preset: 'dawn', top: '#112233', bottom: '#e8a87c', style: 'linear', glow: true });
  const libRaw = JSON.stringify({ v: 1, dir: 'C:\\Data\\user-wallpapers', items: [entry(), entry(), { id: 'x' }], trash: [{ id: 'uw-aaaaaaaaaaaa', at: 5 }, { id: ID, at: 1 }] });
  const parsed = parseUserLibrary(libRaw);
  assert.equal(parsed.items.length, 1, 'duplicates and broken entries are dropped');
  assert.deepEqual(parsed.trash, [{ id: 'uw-aaaaaaaaaaaa', at: 5 }], 'an id cannot be both kept and deleted');
  assert.equal(parsed.dir, 'C:\\Data\\user-wallpapers');
  assert.deepEqual(parseUserLibrary(JSON.stringify(parsed)), parsed, 'round trip');
});

test('my wallpapers: add, edit, rename, delete with Undo, purge after the grace time, manual order, recovery', () => {
  const a = W(), b = W({ id: 'uw-bbbbbbbbbbbb', title: 'Beach', files: { full: 'uw-bbbbbbbbbbbb.full.jpg' } }), c = W({ id: 'uw-cccccccccccc', title: 'City', files: { full: 'uw-cccccccccccc.full.png' } });
  let l = addUserWallpaper(addUserWallpaper(addUserWallpaper(EMPTY_USER_LIBRARY, c), b), a);
  assert.deepEqual(l.items.map(w => w.title), ['Garden', 'Beach', 'City'], 'new pictures come first');
  assert.equal(updateUserWallpaper(l, 'uw-nope00000000', { title: 'x' }), l, 'unknown id: same object');
  l = renameUserWallpaper(l, ID, '  Spring garden  ', 2000);
  assert.equal(l.items[0].title, 'Spring garden');
  assert.equal(l.items[0].updatedAt, 2000);
  assert.equal(renameUserWallpaper(l, ID, 'Spring garden', 3000), l, 'same name: same object');
  assert.equal(updateUserWallpaper(l, ID, { framing: { focal: { x: 2, y: 2 }, zoom: 0 } }).items[0].framing.zoom, 1, 'edits are validated too');

  const t = trashUserWallpaper(l, 'uw-bbbbbbbbbbbb', 10_000);
  assert.equal(t.removed?.title, 'Beach');
  assert.deepEqual(t.lib.items.map(w => w.title), ['Spring garden', 'City']);
  assert.deepEqual(expiredTrash(t.lib, 15_000, 20_000), [], 'within the Undo time the files stay');
  assert.deepEqual(expiredTrash(t.lib, 30_000, 20_000), ['uw-bbbbbbbbbbbb']);
  const undone = restoreUserWallpaper(t.lib, t.removed!, t.index);
  assert.deepEqual(undone.items.map(w => w.title), ['Spring garden', 'Beach', 'City'], 'Undo puts it back in its place');
  assert.deepEqual(undone.trash, []);
  assert.deepEqual(forgetTrash(t.lib, ['uw-bbbbbbbbbbbb']).trash, []);
  assert.equal(forgetTrash(undone, ['uw-bbbbbbbbbbbb']), undone);

  assert.deepEqual(moveUserWallpaper(l, 'uw-cccccccccccc', 0).items.map(w => w.title), ['City', 'Spring garden', 'Beach']);
  assert.equal(moveUserWallpaper(l, ID, 0), l, 'no move: same object');
  assert.deepEqual(moveId(['a', 'b', 'c'], 'a', 99), ['b', 'c', 'a'], 'clamped to the end');

  // index.json lost and storage reset: files are recovered as entries; trashed ids are not.
  const rec = recoverFromFiles(t.lib, ['uw-dddddddddddd.full.jpg', 'uw-dddddddddddd.thumb.jpg', 'uw-eeeeeeeeeeee.thumb.jpg', 'uw-bbbbbbbbbbbb.full.jpg', 'index.json', `${ID}.full.jpg`], 50);
  assert.deepEqual(rec.items.map(w => w.id), [ID, 'uw-cccccccccccc', 'uw-dddddddddddd'], 'only ids with a full picture, never a trashed one');
  assert.equal(rec.items[2].title, 'Recovered picture');
  assert.equal(rec.items[2].files.thumb, 'uw-dddddddddddd.thumb.jpg');
  assert.equal(recoverFromFiles(rec, ['uw-dddddddddddd.full.jpg'], 60), rec, 'nothing new: same object');
});

test('my wallpapers: a library wallpaper with its season and effects, found by the scene registry', () => {
  const w = W({ id: 'uw-winter000000', season: 'winter', profileId: 'winter-night', files: { full: 'uw-winter000000.full.jpg', thumb: 'uw-winter000000.thumb.jpg' } });
  const still = W({ id: 'uw-still0000000', season: 'autumn', profileId: STILL_PROFILE, files: { full: 'uw-still0000000.full.jpg' } });
  const asLib = toWallpaper(w, f => `asset://${f}`);
  assert.equal(asLib.user, true);
  assert.equal(asLib.imageFile, 'asset://uw-winter000000.full.jpg');
  assert.equal(asLib.thumbFile, 'asset://uw-winter000000.thumb.jpg');
  assert.equal(asLib.previewFile, 'asset://uw-winter000000.full.jpg', 'no preview yet: the full picture');
  assert.deepEqual(asLib.focal, w.focal, 'the desktop centres the saved picture on its focal point');
  assert.ok(asLib.tags.includes('my wallpapers'));
  assert.match(asLib.gradient, /^linear-gradient\(170deg, #336699/);
  // Before registration: unknown ids get the open profile and no season.
  assert.equal(seasonOfWallpaper(w.id), null);
  setRuntimeWallpaperScenes(sceneEntries({ ...EMPTY_USER_LIBRARY, items: [w, still] }));
  assert.equal(profileForWallpaper(w.id).id, 'winter-night');
  assert.equal(seasonOfWallpaper(w.id), 'winter');
  assert.equal(profileForWallpaper(still.id).id, 'open', 'No effects');
  assert.equal(seasonOfWallpaper(still.id), 'autumn', 'the chosen season stays, even without effects');
  setRuntimeWallpaperScenes([['winter-lake', { profile: 'open', season: null }]]);
  assert.equal(profileForWallpaper('winter-lake').id, 'winter-night', 'a built-in is never re-assigned');
  setRuntimeWallpaperScenes([]);
  assert.equal(seasonOfWallpaper(w.id), null);
  // Each season offers its own profiles plus "No effects"; Any offers the season-less ones.
  assert.deepEqual(profilesForSeason('winter'), ['winter-night', STILL_PROFILE]);
  assert.ok(profilesForSeason('summer').includes('summer-night') && !profilesForSeason('summer').includes('winter-night'));
  assert.deepEqual(profilesForSeason('any'), ['rainy-city', 'coastal-night', STILL_PROFILE]);
});

// ── Sorting ───────────────────────────────────────────────────────────────────

const ctx: SortContext = {
  title: id => ({ a: 'Zebra', b: 'apple', c: 'Mango 10', d: 'Mango 9' } as Record<string, string>)[id] ?? id,
  addedAt: id => ({ c: 500, d: 900 } as Record<string, number>)[id] ?? 0,
  usedAt: id => ({ b: 30, d: 10 } as Record<string, number>)[id] ?? 0,
  isFavorite: id => id === 'c' || id === 'd',
};

test('sort: recommended keeps the order; recent, name, newest and favorites are stable and persisted', () => {
  const ids = ['a', 'b', 'c', 'd'];
  assert.deepEqual(sortIds(ids, 'recommended', ctx), ids);
  assert.deepEqual(sortIds(ids, 'recent', ctx), ['b', 'd', 'a', 'c']);
  assert.deepEqual(sortIds(ids, 'name', ctx), ['b', 'd', 'c', 'a'], 'case-insensitive, numbers in natural order');
  assert.deepEqual(sortIds(ids, 'newest', ctx), ['d', 'c', 'a', 'b'], 'the user’s pictures by date, built-ins keep their order');
  assert.deepEqual(sortIds(ids, 'favorites', ctx), ['c', 'd', 'a', 'b']);
  assert.deepEqual(SORT_MODES, ['recommended', 'recent', 'name', 'newest', 'favorites']);
  assert.ok(isSortMode('name') && !isSortMode('random'));
  const m = new Map<string, string>();
  const kv = { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
  assert.equal(loadSortMode(kv), 'recommended');
  persistSortMode('newest', kv);
  assert.equal(m.get(LS_BROWSE_SORT), 'newest');
  assert.equal(loadSortMode(kv), 'newest');
  m.set(LS_BROWSE_SORT, 'garbage');
  assert.equal(loadSortMode(kv), 'recommended');
  assert.ok(canReorder('recommended') && !canReorder('name'), 'drag to reorder only in the user’s own order');
});

test('browse rows: favorites first, My wallpapers next (an invitation after the season row while empty); sorting skips Recently used', () => {
  const pic = (id: string, title = id) => ({ id, title, description: '', tags: [] as string[], type: 'photo' as const, category: 'nature' as const, imageFile: `${id}.jpg`, thumbFile: `${id}.jpg` });
  const L = [pic('winter-lake', 'Winter Lake'), pic('midnight-forest', 'Midnight Forest'), pic('morning-mist', 'Morning Mist'), pic('uw-aaaaaaaaaaaa', 'Mine A')];
  const base = { wallpapers: L, calendar: 'winter' as const, recent: ['morning-mist', 'winter-lake'], collections: [] };
  const empty = buildRows({ ...base, favorites: [], mine: [] });
  assert.deepEqual(empty.slice(0, 3).map(r => r.kind), ['season', 'mine', 'recent'], 'empty My wallpapers invites right after the season');
  assert.deepEqual(empty[1].ids, []);
  const full = buildRows({ ...base, favorites: ['midnight-forest'], mine: ['uw-aaaaaaaaaaaa'] });
  assert.deepEqual(full.slice(0, 4).map(r => r.kind), ['favorites', 'mine', 'season', 'recent']);
  assert.ok(!buildRows({ ...base, favorites: [] }).some(r => r.kind === 'mine'), 'no mine input: no row (older callers)');
  const rev = (ids: string[]) => [...ids].reverse();
  const sorted = buildRows({ ...base, favorites: [], mine: [], sort: rev });
  assert.deepEqual(sorted.find(r => r.kind === 'recent')!.ids, ['morning-mist', 'winter-lake'], 'Recently used keeps its own order');
});

// ── Stepping ─────────────────────────────────────────────────────────────────

test('switching: ◀ ▶ step in what Browse shows (a season, Favorites) and Shuffle never repeats the current one', () => {
  const season: Record<string, string | null> = { w1: 'winter', w2: 'winter', s1: 'spring', s2: 'spring', g: 'spring', c1: null };
  const seasonOf = (id: string | null) => (id ? season[id] ?? null : null);
  const items: StepItem[] = ['w1', 's1', 'w2', 'g', 's2', 'c1'].map(id => ({ id, hasPicture: id !== 'g' }));
  // No pool: exactly Quick Controls' rule (the current wallpaper's season).
  assert.equal(stepWallpaper(items, 'w1', 1, seasonOf), 'w2');
  assert.equal(stepWallpaper(items, 'w1', 1, seasonOf, undefined), stepWallpaper(items, 'w1', 1, seasonOf));
  // A season chip: step inside that season even from a wallpaper of another one.
  const spring = stepPool('spring', false, id => seasonOf(id), () => false);
  assert.equal(stepWallpaper(items, 'w1', 1, seasonOf, spring), 's1', 'from outside the pool: its first picture');
  assert.equal(stepWallpaper(items, 'w1', -1, seasonOf, spring), 's2', 'backwards: its last picture');
  assert.equal(stepWallpaper(items, 's1', 1, seasonOf, spring), 's2', 'skips the placeholder');
  // Favorites (and Favorites within a season).
  const favs = new Set(['c1', 'w2']);
  const favPool = stepPool('all', true, id => seasonOf(id), id => favs.has(id));
  assert.equal(stepWallpaper(items, 'w2', 1, seasonOf, favPool), 'c1');
  assert.equal(stepWallpaper(items, 'c1', 1, seasonOf, favPool), 'w2', 'wraps');
  assert.equal(stepWallpaper(items, 'w2', 1, seasonOf, stepPool('winter', true, id => seasonOf(id), id => favs.has(id))), null, 'one favourite in winter: nowhere to go');
  assert.equal(stepPool('all', false, id => seasonOf(id), () => true), undefined, 'All looks: Quick Controls’ rule');
  // Shuffle.
  for (let r = 0; r < 1; r += 0.05) {
    const id = shuffleWallpaper(items, 's1', seasonOf, () => r, spring);
    assert.equal(id, 's2', 'the only other spring picture');
    const any = shuffleWallpaper(items, 'w1', seasonOf, () => r);
    assert.equal(any, 'w2');
  }
  assert.equal(shuffleWallpaper(items, 'c1', seasonOf, () => 0.99, favPool), 'w2');
  assert.equal(shuffleWallpaper([{ id: 'x', hasPicture: true }], 'x', () => null, () => 0.5), null);
});

// ── Library state: used dates, collection order, forgetting a deleted picture ──

test('library: last-used dates, manual order in collections, a deleted picture leaves favorites and collections (and Undo brings it back)', () => {
  let s = lib.defaultLibrary(new Set());
  s = lib.addRecentlyViewed(s, 'a', 100);
  s = lib.addRecentlyViewed(s, 'b', 200);
  s = lib.addRecentlyViewed(s, 'a', 300);
  assert.deepEqual(s.usedAt, { a: 300, b: 200 });
  for (let i = 0; i < lib.USED_AT_MAX + 20; i++) s = lib.addRecentlyViewed(s, `w${i}`, 1000 + i);
  assert.equal(Object.keys(s.usedAt!).length, lib.USED_AT_MAX, 'bounded');
  const parsed = lib.parseLibrary(JSON.stringify({ favorites: [], usedAt: { a: 5, b: 'x', '': 3 } }), new Set());
  assert.deepEqual(parsed.usedAt, { a: 5 }, 'tolerant parse');
  assert.equal(lib.parseLibrary(JSON.stringify({ favorites: [] }), new Set()).usedAt, undefined, 'older libraries are unchanged');

  let c = lib.createCollection(lib.defaultLibrary(new Set()), 'Cozy', 1);
  const cid = c.collections[0].id;
  for (const id of ['x', 'y', 'z']) c = lib.addToCollection(c, cid, id);
  c = lib.moveInCollection(c, cid, 'z', 0);
  assert.deepEqual(c.collections[0].wallpaperIds, ['z', 'x', 'y']);
  assert.equal(lib.moveInCollection(c, cid, 'z', 0), c, 'no move: same object');
  assert.equal(lib.moveInCollection(c, 'nope', 'z', 1), c);

  let f = lib.toggleFavorite(lib.toggleFavorite(c, 'q'), 'x');
  f = lib.addRecentlyViewed(f, 'x', 9);
  const before = f;
  const gone = lib.forgetWallpaper(f, 'x');
  assert.deepEqual(gone.favorites, ['q']);
  assert.ok(!gone.recentlyViewed.includes('x') && !('x' in gone.usedAt!));
  assert.deepEqual(gone.collections[0].wallpaperIds, ['z', 'y']);
  assert.equal(lib.forgetWallpaper(gone, 'x'), gone, 'nowhere: same object');
  const back = lib.rememberWallpaper(gone, 'x', before);
  assert.deepEqual(back.favorites, ['q', 'x']);
  assert.deepEqual(back.collections[0].wallpaperIds, ['z', 'x', 'y'], 'back in its place');
});

// ── Picture maths ────────────────────────────────────────────────────────────

test('picture maths: downscale to 3840 keeping the aspect, zoom crop around the focal point, the preview frames like the desktop', () => {
  assert.deepEqual(fitWithin(8000, 4000, 3840), { w: 3840, h: 1920 });
  assert.deepEqual(fitWithin(1200, 800, 3840), { w: 1200, h: 800 }, 'never upscaled');
  assert.deepEqual(fitWithin(3000, 6000, 1920), { w: 960, h: 1920 }, 'portrait');
  assert.deepEqual(fitWithin(0, 10, 100), { w: 0, h: 0 });
  const src = { w: 4000, h: 3000 };
  assert.deepEqual(zoomCrop(src, 1, { x: 0.9, y: 0.1 }), { x: 0, y: 0, w: 4000, h: 3000, focal: { x: 0.9, y: 0.1 } }, 'zoom 1 keeps everything');
  const z = zoomCrop(src, 2, { x: 0.9, y: 0.5 });
  assert.deepEqual([z.x, z.y, z.w, z.h], [2000, 750, 2000, 1500], 'clamped at the right edge');
  assert.ok(Math.abs(z.focal.x - 0.8) < 1e-9 && Math.abs(z.focal.y - 0.5) < 1e-9, 'the focal point inside the crop');
  assert.equal(zoomCrop(src, 50, { x: 0.5, y: 0.5 }).w, Math.round(4000 / 3), 'zoom is capped at 3× (whole pixels)');
  // The creator's preview is the desktop's cover framing of the zoomed picture (no second rule).
  const screen = { w: 2560, h: 1080 };
  const p = previewFrame(src, screen, 2, { x: 0.9, y: 0.5 });
  assert.deepEqual(p.frame, coverFrame({ w: p.crop.w, h: p.crop.h }, screen, p.crop.focal));
  // Dragging right by the frame's width moves the focal point left by 1/zoom.
  const f = dragFocal({ x: 0.5, y: 0.5 }, 100, 0, { w: 400, h: 300 }, 2);
  assert.ok(Math.abs(f.x - 0.375) < 1e-9 && f.y === 0.5);
  assert.deepEqual(dragFocal({ x: 0.01, y: 0.99 }, 1000, -1000, { w: 100, h: 100 }, 1), { x: 0, y: 1 }, 'clamped');
  assert.deepEqual(screenTarget(2560, 1440, 1.5), { w: 3840, h: 2160 }, 'a generated sky at the screen resolution, ≤ 3840');
  assert.deepEqual(screenTarget(1920, 1080, 1), { w: 1920, h: 1080 });
});

test('picture maths: tone multiplies channels (neutral is a no-op), average colour, sky presets', () => {
  assert.deepEqual(toneMultipliers({ brightness: 0, warmth: 0 }), [1, 1, 1]);
  const [r, g, b] = toneMultipliers({ brightness: 0, warmth: 50 });
  assert.ok(r > 1 && b < 1 && g >= 1, 'warmer: more red, less blue');
  assert.ok(toneMultipliers({ brightness: -50, warmth: 0 })[1] < 1, 'darker');
  const px = [100, 100, 100, 255, 250, 10, 10, 0];
  const same = [...px];
  applyTone(same, { brightness: 0, warmth: 0 });
  assert.deepEqual(same, px);
  applyTone(px, { brightness: 50, warmth: 0 });
  assert.deepEqual(px.slice(0, 4), [130, 130, 130, 255]);
  assert.equal(px[4], 255, 'clipped at 255');
  assert.equal(px[7], 0, 'alpha untouched');
  assert.ok(isNeutralTone({ brightness: 0.2, warmth: -0.3 }));
  assert.equal(averageColor([255, 0, 0, 255, 0, 0, 255, 255, 9, 9, 9, 0]), '#800080', 'transparent pixels do not count');
  assert.equal(averageColor([]), '#1a1e25');
  assert.ok(SKY_PRESETS.length >= 6 && new Set(SKY_PRESETS.map(p => p.id)).size === SKY_PRESETS.length);
  const dawn = SKY_PRESETS[0];
  const stops = skyStops({ preset: dawn.id, top: dawn.top, bottom: dawn.bottom, style: dawn.style, glow: true });
  assert.equal(stops[0].color, dawn.top);
  assert.ok(stops.some(s => s.color === dawn.mid), 'the preset’s middle colour');
  const custom = skyStops({ preset: dawn.id, top: '#000000', bottom: '#ffffff', style: 'linear', glow: false });
  assert.deepEqual(custom.map(s => s.color), ['#000000', '#808080', '#ffffff'], 'own colours blend evenly');
  assert.match(skyCss({ preset: 'x', top: '#000000', bottom: '#ffffff', style: 'radial', glow: false }), /^radial-gradient/);
});

// ── Quick Controls ♥ ─────────────────────────────────────────────────────────

test('quick controls: the ♥ is an intent for the main window, validated, and no effects change', () => {
  assert.ok(isQuickAction({ type: 'favorite', id: 'winter-lake', on: true }));
  for (const bad of [{ type: 'favorite', id: '', on: true }, { type: 'favorite', id: 'x' }, { type: 'favorite', id: 'x'.repeat(300), on: false }])
    assert.ok(!isQuickAction(bad));
  const e = normalizeEffects(EFFECT_DEFAULTS);
  assert.equal(reduceEffects(e, { type: 'favorite', id: 'x', on: true }), e);
  const qc = src('pages/QuickControlsView.tsx');
  assert.match(qc, /send\(\{ type: 'favorite', id: current\.id, on: !isFav \}\)/);
  assert.match(qc, /aria-pressed=\{isFav\}/);
  assert.match(qc, /LS_LIBRARY/, 'follows favourites changed in the main window');
  assert.match(src('App.tsx'), /if \(a\.type === 'favorite'\)/);
});

// ── Source guards: the UI, the styles, the Tauri side ─────────────────────────

test('ui: favourites are visible (chip with a count, a heart on every card, Now showing, the hero)', () => {
  const b = src('components/Browse.tsx');
  assert.match(b, /className=\{`fav-chip\$\{favoritesOnly \? ' on' : ''\}`\} aria-pressed=\{favoritesOnly\}/);
  assert.match(b, /\{favoritesOnly \? <IconHeartFilled size=\{15\} \/> : <IconHeart size=\{15\} \/>\}/, 'filled heart when active');
  assert.match(b, /<span className="season-chip-count"[^>]*>\{favCount\}<\/span>/);
  const card = src('components/LookCard.tsx');
  assert.match(card, /look-tool look-heart/);
  assert.match(card, /aria-label=\{isFavorite \? `Remove \$\{w\.title\} from favorites` : `Add \$\{w\.title\} to favorites`\}/);
  const css = src('library.css');
  assert.match(css, /\.look-tools \.look-heart \{ opacity: 1; \}/, 'the heart is not a hover-only control');
  assert.match(css, /\.look-tool\.look-heart\.fav \{[^}]*background: var\(--heart\)/, 'filled red when favourited');
  assert.match(src('components/NowBar.tsx'), /aria-pressed=\{isFavorite\}/);
  assert.match(src('components/Hero.tsx'), /bb-fav/);
});

test('ui: switching is one action everywhere in the main window (cards, Now showing, keys)', () => {
  const b = src('components/Browse.tsx');
  assert.match(b, /<NowBar\b/);
  assert.match(b, /stepWallpaper\(stepItems, onDesktopId, dir, seasonOfWallpaper, pool\)/, 'the same helper as Quick Controls');
  assert.match(b, /shuffleWallpaper\(/);
  assert.match(b, /e\.key === 'ArrowLeft' \|\| e\.key === 'ArrowRight'/);
  assert.match(b, /e\.key === 'f' \|\| e\.key === 'F'/);
  assert.match(b, /document\.querySelector\('\[aria-modal="true"\]'\)/, 'no stepping behind a sheet');
  assert.match(b, /typing\(e\.target\)/, 'no stepping while typing');
  const nb = src('components/NowBar.tsx');
  for (const t of ['Previous wallpaper', 'Next wallpaper', 'Shuffle', 'aria-keyshortcuts="ArrowLeft"']) assert.ok(nb.includes(t), t);
  // A click on a card still applies at once; Details opens only from ⓘ, the menu or the Now showing picture.
  assert.match(src('components/LookCard.tsx'), /<button className="look-open" onClick=\{\(\) => onApply\(w\.id\)\}/);
  assert.match(src('App.tsx'), /useState<SheetState>\(null\)/);
  const css = src('library.css');
  assert.match(css, /\.app-rc8 \.sheet-layer \{ bottom: var\(--nowbar-h\); \}/, 'sheets end above the bar');
});

test('ui: own wallpapers can be added (button, empty-state card, drop), created (sky), edited, deleted and reordered', () => {
  const b = src('components/Browse.tsx');
  assert.match(b, /Add wallpaper/);
  assert.match(b, /Create a sky/);
  assert.match(b, /r\.kind === 'mine' \? <div className="look-strip add-strip">\{addCards\}<\/div>/, 'empty state in My wallpapers');
  assert.match(b, /label: 'Move earlier'/);
  assert.match(b, /label: 'Move later'/);
  assert.match(b, /canReorder\(sort\)/);
  assert.match(b, /<select value=\{sort\}/);
  const app = src('App.tsx');
  assert.match(app, /type="file" hidden multiple accept=\{acceptTypes\(IS_MAC\)\}/);
  assert.match(app, /\[\.\.\.e\.dataTransfer\.types\]\.includes\('Files'\) && !\[\.\.\.e\.dataTransfer\.types\]\.includes\(CARD_DRAG_TYPE\)/, 'files only; card drags are not imports');
  assert.match(app, /<WallpaperCreator\b/);
  assert.match(app, /label: 'Undo'[\s\S]*restoreUserWallpaper/);
  assert.match(app, /That picture is on your desktop/, 'the wallpaper on the desktop is not deleted from under it');
  const cr = src('components/WallpaperCreator.tsx');
  for (const t of ['type="range" min={ZOOM_MIN}', 'onPointerMove', "'Brightness'", "'Warmth'", 'SKY_PRESETS.map', 'type="color"', 'profilesForSeason(season)', 'Save and put on desktop'])
    assert.ok(cr.includes(t), t);
  assert.match(cr, /<LiveEffect effects=\{effects\}/, 'the live preview plays the chosen look');
  assert.match(cr, /!reduce && effects\.length > 0/, 'not with reduced motion');
  // HEIC is offered on a Mac only (WKWebView decodes it; WebView2 does not).
  assert.match(src('data/imagePipeline.ts'), /\.\.\.\(mac \? \['image\/heic', 'image\/heif', '\.heic', '\.heif'\] : \[\]\)/);
  // Every window knows the user's pictures before its first render.
  assert.match(src('main.tsx'), /initUserLibrary\(\);[\s\S]*ReactDOM\.createRoot/);
  assert.match(src('pages/DesktopView.tsx'), /useUserLibrary\(\);/);
});

test('ui: the library stylesheet follows the hub rules', () => {
  const css = src('library.css');
  assert.ok(!/backdrop-filter|blur\(/.test(css), 'no blur');
  assert.ok(!/infinite/.test(css), 'no looping animation');
  assert.ok(!/:root/.test(css));
  for (const m of css.matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 180, `motion ${m[0]} ≤ 180 ms`);
  for (const m of css.matchAll(/font:\s*(?:\d+\s+)?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  for (const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, `text ${m[0]} ≥ 11 px`);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /forced-colors/);
  assert.match(css, /@media \(max-width: 1100px\)/, 'small windows');
  assert.match(src('App.tsx'), /import '\.\/library\.css'/);
  // Cards and previews still never load a 4K master in Browse.
  for (const f of ['components/Browse.tsx', 'components/LookCard.tsx', 'components/NowBar.tsx']) assert.ok(!/\.imageFile/.test(src(f)), f);
});

test('tauri: pictures live in the app data folder, the asset protocol sees only that folder, commands are registered', () => {
  const conf = JSON.parse(root('src-tauri/tauri.conf.json'));
  assert.deepEqual(conf.app.security.assetProtocol, { enable: true, scope: ['$APPDATA/user-wallpapers/*'] }, 'the narrowest scope');
  assert.equal(conf.app.windows[0].dragDropEnabled, false, 'HTML drag and drop in the main window (file drops and card reordering)');
  assert.match(root('src-tauri/Cargo.toml'), /tauri = \{ version = "2", features = \[[^\]]*"protocol-asset"[^\]]*\] \}/);
  const rs = root('src-tauri/src/user_wallpapers.rs');
  assert.match(rs, /pub const DIR_NAME: &str = "user-wallpapers";/);
  assert.match(rs, /app\.path\(\)\.app_data_dir\(\)/);
  assert.match(rs, /if sniff_format\(bytes\) != Some\(format\)/, 'bytes must be the format they claim');
  assert.match(rs, /fn parse_file_name/);
  const libRs = root('src-tauri/src/lib.rs');
  assert.match(libRs, /^mod user_wallpapers;$/m);
  for (const c of ['user_wallpapers_dir', 'user_wallpaper_new_id', 'user_wallpaper_write', 'user_wallpaper_read', 'user_wallpaper_list', 'user_wallpaper_delete', 'user_wallpapers_save_index', 'user_wallpapers_load_index'])
    assert.match(libRs, new RegExp(`user_wallpapers::${c},`), c);
  // The webviews never get the user's original path: only files in the folder, by stored name.
  const store = src('data/userLibraryStore.ts');
  assert.match(store, /convertFileSrc\(joinPath\(lib\.dir, file\)\)/);
  assert.match(store, /invoke<string>\('user_wallpaper_write', bytes, \{ headers: /);
});

// Keep the type import used (a compile-time check that the fixture matches the stored shape).
const _shape: UserWallpaper = W();
void _shape;
