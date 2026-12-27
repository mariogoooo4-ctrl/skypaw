/**
 * Filters of My wallpapers: by season, by effect and by tag, combinable, with counts; plus a
 * search that also matches tags. Pure; no React.
 *
 * Inside one group the chips are alternatives (Winter or Spring); the groups narrow each other
 * (Winter and Snow and "holiday"). A chip's count is how many pictures the view would show with
 * that chip on, the other groups as they are (so a count never promises what a click cannot show).
 */
import type { EffectKey } from './effectsState.ts';
import { SEASON_NAMES, USER_SEASONS, type UserSeason, type UserWallpaper } from './userWallpapers.ts';

/** Effect chips: the engine's effects by their short names, and "No effects". */
export type EffectFilter = EffectKey | 'none';
export const EFFECT_FILTERS: readonly EffectFilter[] = ['snow', 'rain', 'sakura', 'autumnLeaves', 'fireflies', 'starfall', 'pollen', 'none'];
export const EFFECT_FILTER_NAMES: Readonly<Record<EffectFilter, string>> = {
  snow: 'Snow', rain: 'Rain', sakura: 'Petals', autumnLeaves: 'Leaves', fireflies: 'Fireflies', starfall: 'Starfall', pollen: 'Pollen', none: 'No effects',
};
export const SEASON_FILTERS: readonly UserSeason[] = USER_SEASONS;
export const SEASON_FILTER_NAMES: Readonly<Record<UserSeason, string>> = { ...SEASON_NAMES, any: 'Any' };

export interface MyFilter {
  seasons: readonly UserSeason[];
  effects: readonly EffectFilter[];
  tags: readonly string[];
}
export const NO_FILTER: MyFilter = { seasons: [], effects: [], tags: [] };
export const isFiltered = (f: MyFilter) => f.seasons.length > 0 || f.effects.length > 0 || f.tags.length > 0;

/** Turn one chip on or off. */
export function toggleFilter<K extends keyof MyFilter>(f: MyFilter, group: K, value: MyFilter[K][number]): MyFilter {
  const list = f[group] as readonly unknown[];
  const next = list.includes(value) ? list.filter(x => x !== value) : [...list, value];
  return { ...f, [group]: next };
}

const seasonOk = (w: UserWallpaper, f: MyFilter) => !f.seasons.length || f.seasons.includes(w.season);
const effectOk = (w: UserWallpaper, f: MyFilter) => !f.effects.length || f.effects.some(e => (e === 'none' ? w.effects.length === 0 : w.effects.some(p => p.key === e)));
const tagOk = (w: UserWallpaper, f: MyFilter) => !f.tags.length || f.tags.some(t => w.tags.includes(t));

/** The text a search looks in: title, tags, season, effects. */
export function searchText(w: UserWallpaper): string {
  return [w.title, ...w.tags, SEASON_NAMES[w.season], ...w.effects.map(p => EFFECT_FILTER_NAMES[p.key]), w.effects.length ? '' : 'no effects']
    .join(' ').toLowerCase();
}
/** Every word of the query appears somewhere (title, tags, season, effects). */
export function matchesQuery(w: UserWallpaper, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const text = searchText(w);
  return words.every(q => text.includes(q));
}

/** The pictures the view shows, in library order. */
export function filterMine(items: readonly UserWallpaper[], f: MyFilter, query = ''): UserWallpaper[] {
  return items.filter(w => seasonOk(w, f) && effectOk(w, f) && tagOk(w, f) && matchesQuery(w, query));
}

export interface FilterCounts {
  seasons: Record<UserSeason, number>;
  effects: Record<EffectFilter, number>;
  /** Every tag in use, most used first (then A–Z), with its count under the other filters. */
  tags: { tag: string; count: number }[];
}

/** Counts for every chip (see the module comment). */
export function filterCounts(items: readonly UserWallpaper[], f: MyFilter, query = ''): FilterCounts {
  const base = items.filter(w => matchesQuery(w, query));
  const seasons = Object.fromEntries(SEASON_FILTERS.map(s => [s, 0])) as Record<UserSeason, number>;
  const effects = Object.fromEntries(EFFECT_FILTERS.map(e => [e, 0])) as Record<EffectFilter, number>;
  const tagCount = new Map<string, number>();
  const all = new Map<string, number>();
  for (const w of base) {
    const s = seasonOk(w, f), e = effectOk(w, f), t = tagOk(w, f);
    if (e && t) seasons[w.season]++;
    if (s && t) {
      if (!w.effects.length) effects.none++;
      for (const p of w.effects) effects[p.key]++;
    }
    for (const tag of w.tags) {
      all.set(tag, (all.get(tag) ?? 0) + 1);
      if (s && e) tagCount.set(tag, (tagCount.get(tag) ?? 0) + 1);
    }
  }
  const tags = [...all.keys()]
    .map(tag => ({ tag, count: tagCount.get(tag) ?? 0, used: all.get(tag)! }))
    .sort((a, b) => b.used - a.used || a.tag.localeCompare(b.tag))
    .map(({ tag, count }) => ({ tag, count }));
  return { seasons, effects, tags };
}

/** Drop chips that no longer exist (a tag removed from every picture). */
export function pruneFilter(f: MyFilter, items: readonly UserWallpaper[]): MyFilter {
  const used = new Set(items.flatMap(w => w.tags));
  const tags = f.tags.filter(t => used.has(t));
  return tags.length === f.tags.length ? f : { ...f, tags };
}

/** "Winter, Snow, “holiday”" — the active filters in words (the empty state, screen readers). */
export function describeFilter(f: MyFilter): string {
  return [...f.seasons.map(s => SEASON_FILTER_NAMES[s]), ...f.effects.map(e => EFFECT_FILTER_NAMES[e]), ...f.tags.map(t => `“${t}”`)].join(', ');
}
