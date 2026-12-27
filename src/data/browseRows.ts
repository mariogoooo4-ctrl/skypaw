/**
 * Browse rows and search (RC8 simplification, design/UX_SIMPLIFY.md §4).
 *
 * The one Browse screen is rows of picture cards, like a streaming app:
 *   1. Your favorites                    (only if any; first, so they are one look away)
 *   2. My wallpapers                     (the user's own pictures, if any)
 *   3. Right now: <calendar season>      (badge "In season")
 *      My wallpapers comes here instead, as an "Add your own" invitation, while it is empty
 *   4. Recently used                     (only if ≥ 2)
 *   5–7. The other three seasons, in calendar order
 *   8. Any time of year                  (wallpapers without a season, if any)
 *   9+. One row per collection, then "My mixes" (saved mixes, only if any)
 * An optional sort (librarySort.ts) orders the cards of every row except Recently used.
 * Search replaces the rows with one result grid. Pure functions over the
 * wallpaper list (type-only import, so the Node test runner can load this).
 */
import type { Wallpaper } from './wallpapers.ts';
import type { Collection } from './libraryState.ts';
import { SEASON_DEFS, SEASON_KEYS, seasonOfWallpaper, type SeasonKey } from '../scene/seasonExperience.ts';
import { profileForWallpaper } from '../scene/profiles.ts';
import { EFFECT_LABELS, type EffectKey } from './effectsState.ts';
import { styleOf, timeOf, STYLE_LABEL } from './hubFacets.ts';

export type RowKind = 'season' | 'favorites' | 'mine' | 'recent' | 'anytime' | 'collection';

export interface LookRowData {
  id: string;
  kind: RowKind;
  title: string;
  badge?: string;
  season?: SeasonKey;
  collectionId?: string;
  /** Wallpaper ids in display order. */
  ids: string[];
}

/** Cards a row shows before "See all". */
export const ROW_LIMIT = 12;

type Pic = Pick<Wallpaper, 'id' | 'imageFile' | 'thumbFile'>;
const hasPicture = (w: Pic) => !!(w.thumbFile ?? w.imageFile);

/** Library order, pictures before gradient placeholders. */
function ordered<T extends Pic>(list: readonly T[]): T[] {
  return [...list].sort((a, b) => Number(hasPicture(b)) - Number(hasPicture(a)));
}

/** The seasons after `first`, in calendar order. */
export function seasonOrder(first: SeasonKey): SeasonKey[] {
  const i = SEASON_KEYS.indexOf(first);
  // SEASON_KEYS is winter, spring, summer, autumn: already calendar order.
  return [...SEASON_KEYS.slice(i), ...SEASON_KEYS.slice(0, i)];
}

export interface RowInput {
  wallpapers: readonly Pic[];
  calendar: SeasonKey;
  favorites: readonly string[];
  recent: readonly string[];
  collections: readonly Collection[];
  /** The user's own wallpapers, in their order (My wallpapers). Absent: no such row. */
  mine?: readonly string[];
  /** Orders a row's ids (Browse's sort control); Recently used is never re-sorted. */
  sort?: (ids: string[], row: RowKind) => string[];
}

export function buildRows({ wallpapers, calendar, favorites, recent, collections, mine, sort }: RowInput): LookRowData[] {
  const known = new Set(wallpapers.map(w => w.id));
  const keep = (ids: readonly string[]) => ids.filter(id => known.has(id));
  const rows: LookRowData[] = [];
  const seasonRow = (s: SeasonKey, now: boolean): LookRowData => ({
    id: `season-${s}`, kind: 'season', season: s,
    title: now ? `Right now: ${SEASON_DEFS[s].name}` : SEASON_DEFS[s].name,
    badge: now ? 'In season' : undefined,
    ids: ordered(wallpapers.filter(w => seasonOfWallpaper(w.id) === s)).map(w => w.id),
  });
  const [first, ...others] = seasonOrder(calendar);
  const fav = keep(favorites);
  if (fav.length > 0) rows.push({ id: 'favorites', kind: 'favorites', title: 'Your favorites', ids: fav });
  const own = mine ? keep(mine) : null;
  const mineRow: LookRowData | null = own ? { id: 'mine', kind: 'mine', title: 'My wallpapers', ids: own } : null;
  if (mineRow && own!.length > 0) rows.push(mineRow);
  rows.push(seasonRow(first, true));
  if (mineRow && own!.length === 0) rows.push(mineRow);
  const rec = keep(recent);
  if (rec.length >= 2) rows.push({ id: 'recent', kind: 'recent', title: 'Recently used', ids: rec });
  for (const s of others) rows.push(seasonRow(s, false));
  const anytime = ordered(wallpapers.filter(w => !seasonOfWallpaper(w.id))).map(w => w.id);
  if (anytime.length > 0) rows.push({ id: 'anytime', kind: 'anytime', title: 'Any time of year', ids: anytime });
  for (const c of collections) {
    rows.push({ id: `collection-${c.id}`, kind: 'collection', collectionId: c.id, title: c.name, ids: keep(c.wallpaperIds) });
  }
  const shown = rows.filter(r => r.ids.length > 0 || r.kind === 'collection' || r.kind === 'mine');
  return sort ? shown.map(r => (r.kind === 'recent' ? r : { ...r, ids: sort(r.ids, r.kind) })) : shown;
}

// ── Search ───────────────────────────────────────────────────────────────────

type Searchable = Pick<Wallpaper, 'id' | 'title' | 'description' | 'tags' | 'type' | 'category' | 'imageFile' | 'thumbFile'>;

/** Words a wallpaper can be found by: title, tags, season, effects of its looks, style and time of day. */
export function searchWords(w: Searchable): string {
  const season = seasonOfWallpaper(w.id);
  const profile = profileForWallpaper(w.id, { category: w.category, tags: w.tags });
  const effects = profile.compatible.map((k: EffectKey) => EFFECT_LABELS[k].label);
  const looks = profile.presets.map(p => p.name);
  const style = styleOf(w);
  return [
    w.title, w.description, ...w.tags, w.category, season ? SEASON_DEFS[season].name : 'any season',
    ...effects, ...looks, STYLE_LABEL[style], timeOf(w), profile.environment,
  ].join(' ').toLowerCase();
}

/**
 * Wallpapers that match every word of the query (title matches first).
 * Empty for a blank query.
 */
export function searchLooks<T extends Searchable>(query: string, wallpapers: readonly T[]): T[] {
  const words = query.toLowerCase().split(/\s+/).map(w => w.trim()).filter(Boolean);
  if (words.length === 0) return [];
  const hits = wallpapers.filter(w => { const text = searchWords(w); return words.every(q => text.includes(q)); });
  const inTitle = (w: T) => words.every(q => w.title.toLowerCase().includes(q));
  return ordered(hits).sort((a, b) => Number(inTitle(b)) - Number(inTitle(a)));
}
