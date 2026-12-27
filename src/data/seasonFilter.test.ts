/** RC9: season filter chips in Browse and Quick Controls. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SEASON_FILTERS, filterBySeason, isSeasonFilter, seasonCounts } from './seasonFilter.ts';
import type { SeasonKey } from '../scene/seasonExperience.ts';

const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const SEASON: Record<string, SeasonKey | null> = { a: 'winter', b: 'spring', c: 'winter', d: null, e: 'autumn' };
const seasonOf = (id: string) => SEASON[id] ?? null;
const items = ['a', 'b', 'c', 'd', 'e'].map(id => ({ id }));

test('chips are All plus the four seasons, in calendar order', () => {
  assert.deepEqual(SEASON_FILTERS, ['all', 'winter', 'spring', 'summer', 'autumn']);
  assert.ok(isSeasonFilter('summer') && isSeasonFilter('all'));
  assert.ok(!isSeasonFilter('christmas') && !isSeasonFilter(null));
});

test('a season chip keeps only that season, in library order; All keeps everything', () => {
  assert.deepEqual(filterBySeason(items, 'winter', seasonOf).map(w => w.id), ['a', 'c']);
  assert.deepEqual(filterBySeason(items, 'summer', seasonOf), []);
  assert.deepEqual(filterBySeason(items, 'all', seasonOf).map(w => w.id), ['a', 'b', 'c', 'd', 'e']);
});

test('counts per chip (a picture with no season only counts in All)', () => {
  assert.deepEqual(seasonCounts(items, seasonOf), { all: 5, winter: 2, spring: 1, summer: 0, autumn: 1 });
});

test('the season rail opens each season; Browse filters its grid and search results', () => {
  // Direction 2: the chips became the rail's places (a view per season, aria-current), same filter helpers.
  const r = src('components/SeasonRail.tsx');
  assert.match(r, /SEASON_KEYS\.map\(\(s, i\) =>/);
  assert.match(r, /aria-current=\{on \? 'page' : undefined\}/);
  const b = src('components/Browse.tsx');
  assert.match(b, /const filter: SeasonFilter = viewSeason\(view\);/);
  assert.match(b, /filterBySeason\(searchLooks\(q, wallpapers\), filter, seasonOf\)/);
  assert.match(b, /filterBySeason\(PICTURES, filter, seasonOf\)/);
});

test('Quick Controls has the four season chips and switches season through the main window', () => {
  const q = src('pages/QuickControlsView.tsx');
  assert.match(q, /className="qc3-seasons"/);
  assert.match(q, /SEASON_KEYS\.map/);
  assert.match(q, /send\(\{ type: 'season', id: s \}\)/);
});
