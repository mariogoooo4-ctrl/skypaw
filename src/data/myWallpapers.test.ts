/**
 * My wallpapers 1.3 — smart tags on import (autoTag.ts), tags on pictures, filters and counts,
 * Select (ranges, select all filtered, the wallpaper on the desktop), bulk delete with one Undo,
 * bulk season / effects / tags (always a set the engine can run), and the Add several list.
 * The pictures are synthetic pixel data (no photos, no canvas).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify, exifDate, guessLabel, guessSeason, nameHints, pixelStats, seasonOfMonth, suggestEffects, type PixelStats } from './autoTag.ts';
import { TAGS_MAX, TAG_MAX, addTags, cleanTag, cleanTags, parseTagInput, removeTag } from './wallpaperTags.ts';
import { parseUserLibrary, parseUserWallpaper, toWallpaper, type UserLibrary, type UserWallpaper } from './userWallpapers.ts';
import { NO_FILTER, describeFilter, filterCounts, filterMine, isFiltered, matchesQuery, pruneFilter, toggleFilter } from './myWallpapersFilter.ts';
import { EMPTY_SELECTION, allShownSelected, clickSelect, deletable, pruneSelection, selectAllShown, selectRange, selectedInOrder, toggleOne } from './selection.ts';
import { addTagMany, removeTagMany, restoreMany, revertMany, setEffectsMany, setSeasonMany, trashMany } from './userBulk.ts';
import {
  addTag, applySuggestion, bulkEffectCounts, bulkSeasonCounts, filterBulk, metaOf, newBulkItems, removeItems, runQueue, savable,
  setEffects, setSeason, setStatus, setTitle, withError, withGuess,
} from './bulkAdd.ts';
import { pickProblem, recommendedPicks } from '../scene/userEffects.ts';
import { searchLooks } from './browseRows.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ── Synthetic pictures ───────────────────────────────────────────────────────

type RGB = [number, number, number];
function rng(seed: number) { let s = seed; return () => (s = (s * 16807) % 2147483647) / 2147483647; }
function picture(f: (x: number, y: number, r: () => number) => RGB, seed = 7, w = 160, h = 90): PixelStats {
  const r = rng(seed);
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [a, b, c] = f(x, y, r);
    const i = (y * w + x) * 4;
    d[i] = a; d[i + 1] = b; d[i + 2] = c; d[i + 3] = 255;
  }
  return pixelStats(d, w, h);
}
const jit = (r: () => number, [a, b, c]: RGB, k = 12): RGB => [a + (r() - 0.5) * k, b + (r() - 0.5) * k, c + (r() - 0.5) * k];
const any = <T,>(r: () => number, list: T[]) => list[Math.floor(r() * list.length)];

const SCENES: Record<string, (x: number, y: number, r: () => number) => RGB> = {
  // Pale winter sky over snow with pale blue shadows.
  snowfield: (_x, y, r) => (y < 30 ? jit(r, [170, 195, 225]) : jit(r, r() < 0.7 ? [240, 244, 250] : [200, 215, 240])),
  // A grey sky over orange, brown, red and gold leaves.
  autumnWood: (_x, y, r) => (y < 25 ? jit(r, [150, 170, 190]) : jit(r, any<RGB>(r, [[220, 120, 30], [110, 60, 25], [190, 40, 30], [230, 190, 40], [200, 90, 20]]))),
  // Blossom: pink petals and fresh green under a blue sky.
  blossom: (_x, y, r) => (y < 25 ? jit(r, [150, 190, 235]) : jit(r, any<RGB>(r, [[250, 190, 205], [245, 175, 195], [130, 200, 70], [150, 210, 90]]))),
  // Strong blue sky, sea, warm sand.
  beach: (_x, y, r) => (y < 30 ? jit(r, [60, 140, 230]) : y < 50 ? jit(r, [30, 100, 180]) : jit(r, [235, 215, 170])),
  // Blue sky over a deep green forest.
  forest: (_x, y, r) => (y < 25 ? jit(r, [80, 150, 230]) : jit(r, any<RGB>(r, [[30, 90, 40], [40, 110, 50], [20, 70, 30]]))),
  // A dark sky full of single bright stars.
  starryNight: (_x, _y, r) => (r() < 0.01 ? [240, 240, 255] : jit(r, [8, 10, 20], 6)),
  // Night: stars above, blue-grey snow below.
  winterNight: (_x, y, r) => (y < 35 ? (r() < 0.01 ? [240, 240, 255] : jit(r, [10, 14, 30], 6)) : jit(r, [90, 100, 122])),
  // A smooth warm sky (a gradient) over a dark shore.
  sunset: (_x, y, r) => { const t = y / 55; return y < 55 ? jit(r, [240 + 10 * t, 100 + 70 * t, 130 - 60 * t], 4) : jit(r, [25, 18, 20], 6); },
  // Flat grey: no clue at all.
  flatGrey: (_x, _y, r) => jit(r, [128, 128, 128], 4),
};

test('autoTag: pixels fall in the right colour classes', () => {
  assert.equal(classify(245, 247, 252), 'white');
  assert.equal(classify(200, 215, 240), 'iceBlue');
  assert.equal(classify(220, 120, 30), 'orange');
  assert.equal(classify(110, 60, 25), 'brown');
  assert.equal(classify(250, 190, 205), 'pink');
  assert.equal(classify(130, 200, 70), 'freshGreen');
  assert.equal(classify(30, 90, 40), 'deepGreen');
  assert.equal(classify(235, 215, 170), 'sand');
  assert.equal(classify(60, 140, 230), 'blue');
  assert.equal(classify(8, 10, 20), 'dark');
  assert.equal(classify(128, 128, 128), 'gray');
});

test('autoTag: the season of synthetic pictures (snow → winter, leaves → autumn, blossom → spring, beach → summer…)', () => {
  const expect: Record<string, { season: string; tags?: string[]; not?: string[]; level?: string[] }> = {
    snowfield: { season: 'winter', tags: ['snow'], level: ['high'] },
    autumnWood: { season: 'autumn', tags: ['leaves', 'warm'], level: ['high'] },
    blossom: { season: 'spring', tags: ['flowers'], level: ['high', 'medium'] },
    beach: { season: 'summer', tags: ['beach', 'sky'], level: ['high'] },
    forest: { season: 'summer', tags: ['forest'], level: ['high'] },
    starryNight: { season: 'any', tags: ['night', 'stars'] },
    winterNight: { season: 'winter', tags: ['night', 'stars', 'snow'] },
    sunset: { season: 'summer', tags: ['sunset'], not: ['leaves', 'flowers'], level: ['medium', 'low'] },
  };
  let right = 0;
  for (const [name, want] of Object.entries(expect)) {
    const g = guessSeason({ stats: picture(SCENES[name]), fileName: 'IMG_0042.jpg', fallback: 'winter' });
    assert.equal(g.season, want.season, `${name}: ${JSON.stringify(g.scores)}`);
    for (const t of want.tags ?? []) assert.ok(g.tags.includes(t), `${name}: tag ${t} in ${g.tags}`);
    for (const t of want.not ?? []) assert.ok(!g.tags.includes(t), `${name}: no tag ${t} in ${g.tags}`);
    if (want.level) assert.ok(want.level.includes(g.level), `${name}: confidence ${g.level} (${g.confidence})`);
    assert.ok(g.tags.length <= 6);
    assert.equal(pickProblem(g.effects.map(p => p.key)), null, `${name}: the effects can run together`);
    right++;
  }
  assert.equal(right, 8);
  // The same scenes drawn with other noise still land in the same season.
  for (const seed of [3, 11, 29]) for (const name of ['snowfield', 'autumnWood', 'blossom', 'beach'])
    assert.equal(guessSeason({ stats: picture(SCENES[name], seed) }).season, expect[name].season, `${name} seed ${seed}`);
});

test('autoTag: no clue → the calendar season, said to be a guess; a night picture → any season with Starfall', () => {
  const g = guessSeason({ stats: picture(SCENES.flatGrey), fallback: 'autumn' });
  assert.equal(g.season, 'autumn');
  assert.equal(g.level, 'low');
  assert.equal(guessLabel(g), 'Suggested: Autumn (a guess)');
  assert.match(g.reasons.join(), /No clear clues/);
  assert.equal(guessLabel({ season: 'winter', level: 'high' }), 'Suggested: Winter');
  const n = guessSeason({ stats: picture(SCENES.starryNight) });
  assert.deepEqual(n.effects.map(p => p.key), ['starfall']);
  assert.equal(guessLabel(n).startsWith('Suggested: Any season'), true);
});

test('autoTag: the file name is a strong hint (English and Bulgarian), the month a weak one', () => {
  assert.equal(nameHints('Snowy_cabin-xmas.jpg').season, 'winter');
  assert.deepEqual(nameHints('Snowy_cabin-xmas.jpg').tags, ['snow']);
  assert.equal(nameHints('beach-day.png').season, 'summer');
  assert.ok(nameHints('beach-day.png').tags.includes('beach'));
  assert.equal(nameHints('autumnLeavesPark.webp').season, 'autumn', 'camelCase words');
  assert.equal(nameHints('сняг на връх Мусала.jpg').season, 'winter');
  assert.equal(nameHints('плаж_море_2023.jpg').season, 'summer');
  assert.ok(nameHints('плаж_море_2023.jpg').tags.includes('water'));
  assert.ok(nameHints('city-rain-night.jpg').tags.includes('city'));
  assert.ok(nameHints('city-rain-night.jpg').tags.includes('rain'));
  assert.equal(nameHints('IMG_1234.JPG').season, null);
  assert.equal(nameHints('snow-on-the-beach.jpg').season, null, 'a tie says nothing');
  assert.equal(nameHints('waterfall.jpg').season, null, '"fall" only as a word of its own');
  // A name beats a weak picture; the picture beats a month.
  assert.equal(guessSeason({ stats: picture(SCENES.flatGrey), fileName: 'christmas.jpg', fallback: 'summer' }).season, 'winter');
  assert.equal(guessSeason({ stats: picture(SCENES.beach), month: 1 }).season, 'summer');
  assert.equal(guessSeason({ stats: picture(SCENES.flatGrey), month: 10, fallback: 'spring' }).season, 'autumn');
  assert.deepEqual([1, 3, 6, 9, 12, 13].map(seasonOfMonth), ['winter', 'spring', 'summer', 'autumn', 'winter', null]);
  // Rain in the name: rain as the effect (with leaves in autumn), never with snow.
  assert.deepEqual(suggestEffects('autumn', ['rain']).map(p => p.key).sort(), ['autumnLeaves', 'rain']);
  assert.deepEqual(suggestEffects('winter', ['rain']).map(p => p.key), ['snow']);
  assert.deepEqual(suggestEffects('winter', ['night', 'stars']), recommendedPicks('winter'));
});

/** A minimal JPEG with an EXIF block (both byte orders). */
function jpegWithExif(date: string, little: boolean, original = true): Uint8Array {
  const bytes: number[] = [];
  const u16 = (v: number) => (little ? [v & 255, v >> 8] : [v >> 8, v & 255]);
  const u32 = (v: number) => (little ? [v & 255, (v >> 8) & 255, (v >> 16) & 255, v >>> 24] : [v >>> 24, (v >> 16) & 255, (v >> 8) & 255, v & 255]);
  const text = [...date].map(c => c.charCodeAt(0)).concat(0);
  // TIFF: header (8) · IFD0 at 8 with 1 entry (2 + 12 + 4 = 18) · Exif IFD at 26 with 1 entry (18) · date at 44.
  const tiff: number[] = [...(little ? [0x49, 0x49] : [0x4d, 0x4d]), ...u16(42), ...u32(8)];
  if (original) {
    tiff.push(...u16(1), ...u16(0x8769), ...u16(4), ...u32(1), ...u32(26), ...u32(0));
    tiff.push(...u16(1), ...u16(0x9003), ...u16(2), ...u32(text.length), ...u32(44), ...u32(0));
  } else {
    tiff.push(...u16(1), ...u16(0x0132), ...u16(2), ...u32(text.length), ...u32(26), ...u32(0));
  }
  tiff.push(...text);
  const app1 = [...'Exif'].map(c => c.charCodeAt(0)).concat(0, 0, ...tiff);
  bytes.push(0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0);                 // a tiny APP0 first
  bytes.push(0xff, 0xe1, (app1.length + 2) >> 8, (app1.length + 2) & 255, ...app1);
  bytes.push(0xff, 0xda, 0, 2);
  return new Uint8Array(bytes);
}

test('autoTag: the month a JPEG was taken comes from its EXIF date (cheap, first bytes only)', () => {
  assert.deepEqual(exifDate(jpegWithExif('2023:12:24 18:30:00', true)), { year: 2023, month: 12 });
  assert.deepEqual(exifDate(jpegWithExif('2021:07:02 09:00:00', false)), { year: 2021, month: 7 });
  assert.deepEqual(exifDate(jpegWithExif('2019:10:11 10:00:00', true, false)), { year: 2019, month: 10 }, 'DateTime when there is no DateTimeOriginal');
  assert.equal(exifDate(new Uint8Array([0x89, 0x50, 0x4e, 0x47])), null, 'not a JPEG');
  assert.equal(exifDate(jpegWithExif('0000:00:00 00:00:00', true)), null, 'an empty date');
  assert.equal(exifDate(jpegWithExif('2023:12:24 18:30:00', true).subarray(0, 30)), null, 'cut short');
  assert.equal(exifDate(new Uint8Array(0)), null);
});

// ── Tags ─────────────────────────────────────────────────────────────────────

const ID = (n: number) => `uw-${String(n).padStart(8, '0')}abcd`;
const entry = (n: number, over: Record<string, unknown> = {}) => ({
  id: ID(n), title: `Picture ${n}`, kind: 'photo', createdAt: n, updatedAt: n, season: 'winter', effects: [{ key: 'snow', level: 'medium' }],
  profileId: 'winter-night', lookId: null, width: 1920, height: 1080, color: '#336699', pixel: false,
  files: { full: `${ID(n)}.full.jpg`, thumb: `${ID(n)}.thumb.jpg` }, ...over,
});
const W = (n: number, over: Record<string, unknown> = {}) => parseUserWallpaper(entry(n, over))!;
const LIB = (items: UserWallpaper[]): UserLibrary => ({ v: 1, dir: null, items, trash: [] });

test('tags: cleaned, each once, limited; records without tags (1.2 and older) get none', () => {
  assert.equal(cleanTag('  Snowy   Night! '), 'snowy night');
  assert.equal(cleanTag('Сняг'), 'сняг', 'any script');
  assert.equal(cleanTag('<script>'), 'script');
  assert.equal(cleanTag('   '), null);
  assert.equal(cleanTag(42), null);
  assert.equal(cleanTag('x'.repeat(100))!.length, TAG_MAX);
  assert.deepEqual(cleanTags(['Snow', 'snow', ' night ', '', null, 'Beach']), ['snow', 'night', 'beach']);
  assert.equal(cleanTags(Array.from({ length: 40 }, (_, i) => `t${i}`)).length, TAGS_MAX);
  assert.deepEqual(parseTagInput('snow, Night; holiday 2025'), ['snow', 'night', 'holiday 2025']);
  const t = ['snow'];
  assert.equal(addTags(t, ['SNOW']), t, 'same list when nothing is new');
  assert.deepEqual(removeTag(['snow', 'night'], 'Snow'), ['night']);
  // Migration: a 1.2 record has no tags field.
  const old = parseUserWallpaper(entry(1))!;
  assert.deepEqual(old.tags, []);
  assert.deepEqual(parseUserWallpaper(entry(2, { tags: 'snow' }))!.tags, [], 'garbage is no tags');
  assert.deepEqual(parseUserWallpaper(entry(3, { tags: ['Snow', 'snow', 7, 'Night'] }))!.tags, ['snow', 'night']);
  const lib = parseUserLibrary(JSON.stringify({ v: 1, items: [entry(4), entry(5, { tags: ['beach'] })] }));
  assert.deepEqual(lib.items.map(w => w.tags), [[], ['beach']]);
  // Search finds a picture by its tag (the library list carries them).
  const wp = toWallpaper(W(6, { title: 'Lake', tags: ['holiday'] }), f => f);
  assert.ok(wp.tags.includes('holiday'));
  assert.deepEqual(searchLooks('holiday', [wp]).map(w => w.id), [wp.id]);
});

// ── Filters ──────────────────────────────────────────────────────────────────

const SAMPLE = () => [
  W(1, { title: 'Snowy lake', season: 'winter', effects: [{ key: 'snow', level: 'medium' }], tags: ['snow', 'lake'] }),
  W(2, { title: 'Ski night', season: 'winter', effects: [{ key: 'snow', level: 'light' }, { key: 'starfall', level: 'light' }], tags: ['snow', 'night'] }),
  W(3, { title: 'Park', season: 'autumn', effects: [{ key: 'autumnLeaves', level: 'medium' }], tags: ['leaves'] }),
  W(4, { title: 'Rainy park', season: 'autumn', effects: [{ key: 'rain', level: 'medium' }, { key: 'autumnLeaves', level: 'light' }], tags: ['leaves', 'rain'] }),
  W(5, { title: 'Garden', season: 'spring', effects: [{ key: 'sakura', level: 'medium' }], tags: [] }),
  W(6, { title: 'Beach', season: 'summer', effects: [], tags: ['beach'] }),
  W(7, { title: 'City', season: 'any', effects: [], tags: ['night', 'city'] }),
];

test('filters: season, effect and tag chips combine (or inside a group, and across groups); counts match what a click shows', () => {
  const items = SAMPLE();
  const ids = (l: UserWallpaper[]) => l.map(w => Number(w.id.slice(3, 11)));
  assert.deepEqual(ids(filterMine(items, NO_FILTER)), [1, 2, 3, 4, 5, 6, 7]);
  assert.ok(!isFiltered(NO_FILTER));
  let f = toggleFilter(NO_FILTER, 'seasons', 'winter');
  assert.deepEqual(ids(filterMine(items, f)), [1, 2]);
  f = toggleFilter(f, 'seasons', 'autumn');
  assert.deepEqual(ids(filterMine(items, f)), [1, 2, 3, 4], 'Winter or Autumn');
  f = toggleFilter(f, 'effects', 'snow');
  assert.deepEqual(ids(filterMine(items, f)), [1, 2], 'and Snow');
  f = toggleFilter(f, 'tags', 'night');
  assert.deepEqual(ids(filterMine(items, f)), [2], 'and tagged night');
  assert.equal(describeFilter(f), 'Winter, Autumn, Snow, “night”');
  assert.deepEqual(ids(filterMine(items, toggleFilter(NO_FILTER, 'effects', 'none'))), [6, 7], 'No effects');
  assert.deepEqual(ids(filterMine(items, toggleFilter(NO_FILTER, 'effects', 'autumnLeaves'))), [3, 4]);
  assert.deepEqual(toggleFilter(toggleFilter(NO_FILTER, 'tags', 'x'), 'tags', 'x').tags, [], 'a second click turns a chip off');

  // Counts: each chip shows how many the view would have with it on (the other groups as they are).
  const c0 = filterCounts(items, NO_FILTER);
  assert.deepEqual(c0.seasons, { winter: 2, spring: 1, summer: 1, autumn: 2, any: 1 });
  assert.equal(c0.effects.snow, 2); assert.equal(c0.effects.autumnLeaves, 2); assert.equal(c0.effects.none, 2); assert.equal(c0.effects.pollen, 0);
  assert.deepEqual(c0.tags.slice(0, 3), [{ tag: 'leaves', count: 2 }, { tag: 'night', count: 2 }, { tag: 'snow', count: 2 }], 'most used first, then A–Z');
  const fw = toggleFilter(NO_FILTER, 'seasons', 'winter');
  const c1 = filterCounts(items, fw);
  assert.equal(c1.seasons.autumn, 2, 'other seasons keep their counts (alternatives)');
  assert.equal(c1.effects.snow, 2); assert.equal(c1.effects.autumnLeaves, 0); assert.equal(c1.effects.starfall, 1);
  assert.equal(c1.tags.find(t => t.tag === 'night')!.count, 1);
  assert.equal(c1.tags.find(t => t.tag === 'beach')!.count, 0, 'a tag in use stays listed, with 0 under this filter');
  for (const e of ['snow', 'starfall'] as const) assert.equal(c1.effects[e], filterMine(items, toggleFilter(fw, 'effects', e)).length, e);

  // Search matches title, tags, season and effects (and narrows the counts).
  assert.ok(matchesQuery(items[0], 'lake snow'));
  assert.ok(matchesQuery(items[3], 'rain'), 'effect name');
  assert.ok(matchesQuery(items[6], 'city'), 'tag');
  assert.ok(!matchesQuery(items[4], 'beach'));
  assert.deepEqual(ids(filterMine(items, NO_FILTER, 'night')), [2, 7]);
  assert.equal(filterCounts(items, NO_FILTER, 'park').seasons.autumn, 2);
  assert.equal(filterCounts(items, NO_FILTER, 'park').seasons.winter, 0);
  // A tag that no picture has any more leaves the filter.
  const ft = toggleFilter(NO_FILTER, 'tags', 'gone');
  assert.deepEqual(pruneFilter(ft, items).tags, []);
  assert.equal(pruneFilter(fw, items), fw);
});

// ── Selection ────────────────────────────────────────────────────────────────

test('selection: click toggles, Shift selects a range in the order shown, Select all takes the filtered ones only', () => {
  const shown = ['a', 'b', 'c', 'd', 'e'];
  let s = toggleOne(EMPTY_SELECTION, 'b');
  assert.deepEqual(s, { ids: ['b'], anchor: 'b' });
  s = clickSelect(s, shown, 'e', { shift: true });
  assert.deepEqual(selectedInOrder(s, shown), ['b', 'c', 'd', 'e']);
  s = clickSelect(s, shown, 'c', {});
  assert.deepEqual(selectedInOrder(s, shown), ['b', 'd', 'e'], 'a plain click toggles one');
  s = clickSelect(s, shown, 'a', { shift: true });
  assert.deepEqual(selectedInOrder(s, shown), ['d', 'e'], 'from an unselected anchor, Shift clears the range');
  assert.deepEqual(selectRange(toggleOne(EMPTY_SELECTION, 'd'), shown, 'b').ids.sort(), ['b', 'c', 'd'], 'ranges work backwards');
  assert.deepEqual(selectRange(EMPTY_SELECTION, shown, 'c'), { ids: ['c'], anchor: 'c' }, 'no anchor: just this one');
  assert.equal(selectRange(s, shown, 'zz'), s, 'a hidden card is ignored');

  // Select all (filtered): the hidden ones stay as they were; again turns the shown ones off.
  const hidden = { ids: ['x'], anchor: null };
  const all = selectAllShown(hidden, ['a', 'b']);
  assert.deepEqual(all.ids, ['x', 'a', 'b']);
  assert.ok(allShownSelected(all, ['a', 'b']));
  assert.deepEqual(selectAllShown(all, ['a', 'b']).ids, ['x']);
  assert.ok(!allShownSelected(EMPTY_SELECTION, []));
  // Gone ids drop out; the order follows the list.
  assert.deepEqual(pruneSelection({ ids: ['a', 'q'], anchor: 'q' }, ['a', 'b']), { ids: ['a'], anchor: null });
  const same = { ids: ['a'], anchor: 'a' };
  assert.equal(pruneSelection(same, ['a']), same);
  assert.deepEqual(selectedInOrder({ ids: ['c', 'a'], anchor: null }, shown), ['a', 'c']);
  // The wallpaper on the desktop is never deleted: skipped, and named.
  assert.deepEqual(deletable(['a', 'b', 'c'], 'b'), { ids: ['a', 'c'], skipped: 'b' });
  assert.deepEqual(deletable(['a'], 'z'), { ids: ['a'], skipped: null });
});

// ── Bulk changes ─────────────────────────────────────────────────────────────

test('bulk delete: all to the trash in one change, the one on the desktop kept; one Undo puts them back in place', () => {
  const lib = LIB(SAMPLE());
  const r = trashMany(lib, [ID(2), ID(4), ID(5), ID(99)], 1000, ID(4));
  assert.deepEqual(r.removed.map(x => x.index), [1, 4]);
  assert.deepEqual(r.skipped, [ID(4)], 'the wallpaper on the desktop');
  assert.deepEqual(r.lib.items.map(w => w.id), [ID(1), ID(3), ID(4), ID(6), ID(7)]);
  assert.deepEqual(r.lib.trash, [{ id: ID(2), at: 1000 }, { id: ID(5), at: 1000 }]);
  const back = restoreMany(r.lib, r.removed);
  assert.equal(back.restored, 2);
  assert.deepEqual(back.lib.items.map(w => w.id), lib.items.map(w => w.id), 'each at its old place');
  assert.deepEqual(back.lib.trash, []);
  // Too late for one of them (its files were purged): the others still come back.
  const purged = { ...r.lib, trash: r.lib.trash.filter(t => t.id !== ID(2)) };
  const partial = restoreMany(purged, r.removed);
  assert.equal(partial.restored, 1);
  assert.ok(!partial.lib.items.some(w => w.id === ID(2)));
  // Nothing to delete: the same library.
  assert.equal(trashMany(lib, [ID(4)], 1, ID(4)).lib, lib);
  assert.equal(trashMany(lib, [], 1).lib, lib);
  const app = src('App.tsx');
  assert.match(app, /trashMany\(currentUserLibrary\(\), ids, Date\.now\(\), onDesktop\)/, 'App skips the wallpaper on the desktop');
  assert.match(app, /kept “\$\{kept\}”: it’s on your desktop/, 'and says so');
  assert.match(app, /label: 'Undo', run: \(\) => \{\s+const back = restoreMany\(/, 'one Undo for all');
});

test('bulk season / effects / tags: every set stays one the engine can run, and Undo reverts it', () => {
  const lib = LIB(SAMPLE());
  const all = lib.items.map(w => w.id);
  const s = setSeasonMany(lib, all, 'winter', 50);
  assert.equal(s.changed, 5, 'the two winter ones are unchanged');
  for (const w of s.lib.items) {
    assert.equal(w.season, 'winter');
    assert.equal(pickProblem(w.effects.map(p => p.key)), null, w.title);
    assert.ok(!w.effects.some(p => p.key === 'rain'), 'rain never stays with the winter snow');
  }
  assert.deepEqual(s.lib.items[3].effects.map(p => p.key).sort(), ['snow', 'starfall'], 'like changing the season in Edit');
  assert.equal(revertMany(s.lib, s.before).items.map(w => w.season).join(), lib.items.map(w => w.season).join());

  const e = setEffectsMany(lib, all, [{ key: 'rain', level: 'heavy' }, { key: 'snow', level: 'light' }], 60);
  for (const w of e.lib.items) assert.deepEqual(w.effects, [{ key: 'rain', level: 'heavy' }], 'an impossible pair is cut to a set that runs');
  const off = setEffectsMany(lib, all, [], 61);
  assert.equal(off.changed, 5, 'two had no effects already');
  for (const w of off.lib.items) assert.deepEqual(w.effects, []);
  for (const b of off.before) assert.equal(off.lib.items.find(w => w.id === b.id)!.profileId, 'open', 'the 1.1.0 fields follow');
  assert.equal(setEffectsMany(lib, [ID(6), ID(7)], [], 62).lib, lib, 'nothing changes: same library');

  const t = addTagMany(lib, [ID(1), ID(5)], ' Favourite ', 70);
  assert.equal(t.changed, 2);
  assert.ok(t.lib.items[0].tags.includes('favourite') && t.lib.items[4].tags.includes('favourite'));
  assert.equal(addTagMany(lib, [ID(1)], '  ', 70).lib, lib);
  const rm = removeTagMany(lib, all, 'snow', 80);
  assert.equal(rm.changed, 2);
  assert.ok(rm.lib.items.every(w => !w.tags.includes('snow')));
  assert.deepEqual(revertMany(rm.lib, rm.before).items.map(w => w.tags), lib.items.map(w => w.tags));
  // Undo after one was deleted meanwhile: the others revert, nothing comes back from the trash.
  const gone = { ...rm.lib, items: rm.lib.items.filter(w => w.id !== ID(1)) };
  assert.equal(revertMany(gone, rm.before).items.length, 6);
});

// ── Add several ──────────────────────────────────────────────────────────────

test('add several: suggestions fill in, but never over what the user changed; bulk set keeps effects valid', () => {
  let items = newBulkItems([{ name: 'snow-hill.jpg' }, { name: 'IMG_0002.jpg' }, { name: 'beach.png' }], 'autumn');
  assert.deepEqual(items.map(i => [i.key, i.status, i.season]), [['b0', 'reading', 'autumn'], ['b1', 'reading', 'autumn'], ['b2', 'reading', 'autumn']]);
  assert.equal(items[0].title, 'Snow hill');
  const winter = guessSeason({ stats: picture(SCENES.snowfield), fileName: 'snow-hill.jpg' });
  const beach = guessSeason({ stats: picture(SCENES.beach), fileName: 'beach.png' });
  items = setSeason(items, ['b2'], 'spring');                 // the user picks a season before the suggestion arrives
  items = withGuess(items, 'b0', 'blob:1', winter);
  items = withGuess(items, 'b2', 'blob:3', beach);
  assert.equal(items[0].season, 'winter');
  assert.deepEqual(items[0].effects, winter.effects);
  assert.ok(items[0].tags.includes('snow'));
  assert.equal(items[2].season, 'spring', 'the user’s choice stays');
  assert.ok(items[2].tags.includes('beach'), 'tags are still suggested');
  items = withError(items, 'b1', 'Can’t open');
  assert.deepEqual(savable(items).map(i => i.key), ['b0', 'b2']);
  assert.deepEqual(bulkSeasonCounts(items), { winter: 1, spring: 1, summer: 0, autumn: 0, any: 0 }, 'errors are not counted');
  assert.equal(bulkEffectCounts(items).snow, 1);
  assert.deepEqual(filterBulk(items, ['winter']).map(i => i.key), ['b0']);
  assert.deepEqual(filterBulk(items, [], ['sakura']).map(i => i.key), ['b2']);

  // Apply to all selected.
  items = setEffects(items, ['b0', 'b2'], [{ key: 'snow', level: 'light' }, { key: 'rain', level: 'light' }]);
  assert.deepEqual(items[0].effects, [{ key: 'snow', level: 'light' }]);
  items = setSeason(items, ['b0', 'b2'], 'autumn');
  for (const i of [items[0], items[2]]) assert.equal(pickProblem(i.effects.map(p => p.key)), null);
  items = addTag(items, ['b0', 'b2'], 'Trip 2025');
  assert.ok(items.every(i => i.status === 'error' || i.tags.includes('trip 2025')));
  items = setTitle(items, 'b0', '  Hill  ');
  assert.equal(metaOf(items[0]).title, 'Hill');
  // Back to the suggestion.
  items = applySuggestion(items, ['b0']);
  assert.equal(items[0].season, 'winter');
  assert.equal(metaOf(items[0]).title, 'Hill', 'the name stays');
  // Leave one out; statuses move on.
  items = removeItems(items, ['b1']);
  assert.equal(items.length, 2);
  items = setStatus(items, 'b0', 'saved');
  assert.deepEqual(savable(items).map(i => i.key), ['b2']);
  assert.equal(removeItems(items, ['nope']), items);
});

test('add several: the queue runs a few at a time, in order, and stops on cancel', async () => {
  let running = 0, most = 0;
  const done: number[] = [];
  await runQueue([1, 2, 3, 4, 5, 6, 7], async n => {
    running++; most = Math.max(most, running);
    await new Promise(r => setTimeout(r, 2));
    done.push(n); running--;
  }, 2);
  assert.equal(most, 2, 'two at once');
  assert.deepEqual([...done].sort(), [1, 2, 3, 4, 5, 6, 7]);
  const started: number[] = [];
  let stop = false;
  await runQueue([1, 2, 3, 4, 5], async n => { started.push(n); if (n === 2) stop = true; }, 1, () => stop);
  assert.deepEqual(started, [1, 2], 'nothing new starts after Stop');
  const errs: number[] = [];
  await runQueue([1, 2], async n => { errs.push(n); throw new Error('x'); }, 1);
  assert.deepEqual(errs, [1, 2], 'one failure does not stop the rest');
});

// ── Source guards: the UI is wired ───────────────────────────────────────────

test('ui: several pictures open the review sheet; My wallpapers has filters, Select and the selection bar', () => {
  const app = src('App.tsx');
  assert.match(app, /setSheet\(\{ kind: 'bulk', files: pics, skipped: files\.length - pics\.length \}\)/);
  assert.match(app, /<BulkAddSheet files=\{sheet\.files\}/);
  assert.ok(!/for \(const f of pics\.slice\(0, 50\)\)/.test(app), 'no silent import of everything');
  const sheet = src('components/BulkAddSheet.tsx');
  for (const t of ['guessLabel(it.guess)', 'Looking at the pictures…', 'runQueue(list', 'Add ${n}', '<EffectsPicker', 'Leave out', 'stop.current = true', '<progress'])
    assert.ok(sheet.includes(t), t);
  const view = src('components/MyWallpapers.tsx');
  for (const t of ["e.key === 'Escape'", '(e.ctrlKey || e.metaKey) && (e.key', 'LONG_PRESS_MS', 'clickSelect(s, shown, id, { shift })', 'onDeleteMany(selected)', 'revertMany('])
    assert.ok(view.includes(t), t);
  const bar = src('components/MyWallpapersToolbar.tsx');
  for (const t of ['role="toolbar"', 'Select all filtered', 'Set season', 'Set effects…', 'Add tag', 'Clear filters', 'aria-pressed={on}'])
    assert.ok(bar.includes(t), t);
  const browse = src('components/Browse.tsx');
  assert.match(browse, /<MyWallpapers\b/);
  assert.match(browse, /setMine\(\{ selecting: true \}\)/);
  assert.match(src('components/WallpaperCreator.tsx'), /<TagsField tags=\{tags\}/, 'tags are editable in Edit');
  const css = src('mywallpapers.css');
  assert.ok(!/backdrop-filter|blur\(|infinite|:root/.test(css));
  for (const m of css.matchAll(/(\d+)ms/g)) assert.ok(Number(m[1]) <= 180, m[0]);
  for (const m of css.matchAll(/font:\s*(?:\d+\s+)?(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, m[0]);
  for (const m of css.matchAll(/font-size:\s*(\d+(?:\.\d+)?)px/g)) assert.ok(Number(m[1]) >= 11, m[0]);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /forced-colors/);
});
