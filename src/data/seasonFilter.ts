/**
 * Season filter chips (RC9): "All · Winter · Spring · Summer · Autumn" above the Browse rows,
 * and the four season chips in the floating Quick Controls panel.
 * Pure helpers; the season of a wallpaper comes from its scene profile (seasonOfWallpaper).
 */
import { SEASON_KEYS, type SeasonKey } from '../scene/seasonExperience.ts';

export type SeasonFilter = 'all' | SeasonKey;
export const SEASON_FILTERS: readonly SeasonFilter[] = ['all', ...SEASON_KEYS];

export const isSeasonFilter = (x: unknown): x is SeasonFilter =>
  typeof x === 'string' && (SEASON_FILTERS as readonly string[]).includes(x);

interface Item { id: string }

/** The items of one season, in library order ('all' keeps every item). */
export function filterBySeason<T extends Item>(items: readonly T[], filter: SeasonFilter, seasonOf: (id: string) => SeasonKey | null): T[] {
  return filter === 'all' ? [...items] : items.filter(w => seasonOf(w.id) === filter);
}

/** How many items each chip would show. */
export function seasonCounts(items: readonly Item[], seasonOf: (id: string) => SeasonKey | null): Record<SeasonFilter, number> {
  const out = { all: items.length, winter: 0, spring: 0, summer: 0, autumn: 0 } as Record<SeasonFilter, number>;
  for (const w of items) { const s = seasonOf(w.id); if (s) out[s]++; }
  return out;
}
