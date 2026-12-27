/**
 * Add several pictures at once (BulkAddSheet.tsx): the list the user reviews before saving. Pure;
 * no React, no canvas (the picture work is in userImport.ts).
 *
 *   1. every chosen or dropped picture becomes an item, "Looking…" until it has been read: a small
 *      preview and the suggested season, tags and effects (autoTag.ts);
 *   2. the user checks or changes them, one by one or for all selected at once (season, effects,
 *      tags), renames, removes some, and filters the list by season or effect to work on a group;
 *   3. "Add N wallpapers" saves the ready ones one after another (progress; Stop keeps what is saved).
 *
 * A value the user set is never overwritten by a suggestion that arrives later.
 */
import { cleanPicks, legacyFields, reseasonPicks, type EffectPick } from '../scene/userEffects.ts';
import type { SeasonGuess } from './autoTag.ts';
import { addTags, removeTag } from './wallpaperTags.ts';
import { cleanTitle, titleFromFileName, USER_SEASONS, type UserSeason } from './userWallpapers.ts';
import type { EffectFilter } from './myWallpapersFilter.ts';

export type BulkStatus = 'reading' | 'ready' | 'error' | 'saving' | 'saved';

export interface BulkItem {
  key: string;
  fileName: string;
  status: BulkStatus;
  error?: string;
  title: string;
  season: UserSeason;
  effects: EffectPick[];
  tags: string[];
  guess: SeasonGuess | null;
  /** Preview URL (an object URL the sheet revokes), null while reading. */
  thumb: string | null;
  /** Fields the user changed (a late suggestion leaves them alone). */
  touched: { season?: boolean; effects?: boolean; tags?: boolean; title?: boolean };
}

/** Most pictures in one go (the rest are left out, and the sheet says so). */
export const BULK_MAX = 100;

export function newBulkItems(files: readonly { name: string }[], season: UserSeason, startKey = 0): BulkItem[] {
  return files.slice(0, BULK_MAX).map((f, i) => {
    const effects = reseasonPicks([], season);
    return { key: `b${startKey + i}`, fileName: f.name, status: 'reading', title: titleFromFileName(f.name), season, effects, tags: [], guess: null, thumb: null, touched: {} };
  });
}

const map = (items: readonly BulkItem[], keys: readonly string[], f: (i: BulkItem) => BulkItem): BulkItem[] => {
  const set = new Set(keys);
  let hit = false;
  const out = items.map(i => { if (!set.has(i.key)) return i; const n = f(i); if (n !== i) hit = true; return n; });
  return hit ? out : items as BulkItem[];
};

/** The picture was read: its preview and suggestion (the user's own changes stay). */
export function withGuess(items: readonly BulkItem[], key: string, thumb: string | null, guess: SeasonGuess): BulkItem[] {
  return map(items, [key], i => {
    const season = i.touched.season ? i.season : guess.season;
    const effects = i.touched.effects ? i.effects : i.touched.season ? reseasonPicks(i.effects, season) : guess.effects;
    const tags = i.touched.tags ? addTags(i.tags, []) : addTags(i.tags, guess.tags);
    return { ...i, status: 'ready', thumb, guess, season, effects: cleanPicks(effects), tags };
  });
}

export function withError(items: readonly BulkItem[], key: string, error: string): BulkItem[] {
  return map(items, [key], i => ({ ...i, status: 'error', error }));
}

export function setStatus(items: readonly BulkItem[], key: string, status: BulkStatus): BulkItem[] {
  return map(items, [key], i => (i.status === status ? i : { ...i, status }));
}

/** Season for some items: their effects follow it, as in Edit. */
export function setSeason(items: readonly BulkItem[], keys: readonly string[], season: UserSeason): BulkItem[] {
  return map(items, keys, i => (i.season === season ? i : { ...i, season, effects: reseasonPicks(i.effects, season), touched: { ...i.touched, season: true } }));
}

/** The same effects for some items (one checked set). */
export function setEffects(items: readonly BulkItem[], keys: readonly string[], picks: readonly EffectPick[]): BulkItem[] {
  const effects = cleanPicks(picks);
  return map(items, keys, i => ({ ...i, effects, touched: { ...i.touched, effects: true } }));
}

export function addTag(items: readonly BulkItem[], keys: readonly string[], tag: string): BulkItem[] {
  return map(items, keys, i => { const tags = addTags(i.tags, [tag]); return tags === i.tags ? i : { ...i, tags, touched: { ...i.touched, tags: true } }; });
}
export function dropTag(items: readonly BulkItem[], keys: readonly string[], tag: string): BulkItem[] {
  return map(items, keys, i => { const tags = removeTag(i.tags, tag); return tags === i.tags ? i : { ...i, tags, touched: { ...i.touched, tags: true } }; });
}

export function setTitle(items: readonly BulkItem[], key: string, title: string): BulkItem[] {
  return map(items, [key], i => ({ ...i, title, touched: { ...i.touched, title: true } }));
}

/** The suggestion again (season, effects, tags), for items that have one. */
export function applySuggestion(items: readonly BulkItem[], keys: readonly string[]): BulkItem[] {
  return map(items, keys, i => (i.guess ? { ...i, season: i.guess.season, effects: i.guess.effects, tags: addTags([], i.guess.tags), touched: { title: i.touched.title } } : i));
}

export function removeItems(items: readonly BulkItem[], keys: readonly string[]): BulkItem[] {
  const set = new Set(keys);
  return items.some(i => set.has(i.key)) ? items.filter(i => !set.has(i.key)) : items as BulkItem[];
}

// ── Filters in the sheet (by season and effect, as in My wallpapers) ─────────

export function bulkSeasonCounts(items: readonly BulkItem[]): Record<UserSeason, number> {
  const out = Object.fromEntries(USER_SEASONS.map(s => [s, 0])) as Record<UserSeason, number>;
  for (const i of items) if (i.status !== 'error') out[i.season]++;
  return out;
}

export function bulkEffectCounts(items: readonly BulkItem[]): Record<EffectFilter, number> {
  const out: Record<string, number> = { none: 0 };
  for (const i of items) {
    if (i.status === 'error') continue;
    if (!i.effects.length) out.none++;
    for (const p of i.effects) out[p.key] = (out[p.key] ?? 0) + 1;
  }
  return out as Record<EffectFilter, number>;
}

export function filterBulk(items: readonly BulkItem[], seasons: readonly UserSeason[], effects: readonly EffectFilter[] = []): BulkItem[] {
  return items.filter(i => (!seasons.length || seasons.includes(i.season))
    && (!effects.length || effects.some(e => (e === 'none' ? !i.effects.length : i.effects.some(p => p.key === e)))));
}

// ── Saving ───────────────────────────────────────────────────────────────────

export const savable = (items: readonly BulkItem[]) => items.filter(i => i.status === 'ready');

/** What is stored for an item (the picture files are added by the import). */
export function metaOf(i: BulkItem): { title: string; season: UserSeason; effects: EffectPick[]; profileId: string; lookId: string | null; tags: string[] } {
  const effects = cleanPicks(i.effects);
  return { title: cleanTitle(i.title), season: i.season, effects, ...legacyFields(effects, i.season), tags: addTags([], i.tags) };
}

/**
 * Run `work` over the items, at most `concurrency` at once, in order; `cancelled()` is asked
 * before each one starts (what has started finishes). Resolves when everything started has ended.
 */
export async function runQueue<T>(items: readonly T[], work: (item: T, index: number) => Promise<void>, concurrency: number, cancelled: () => boolean = () => false): Promise<void> {
  let next = 0;
  const lane = async () => {
    while (next < items.length && !cancelled()) {
      const i = next++;
      try { await work(items[i], i); } catch { /* the worker reports its own errors */ }
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(concurrency, items.length)) }, lane));
}
