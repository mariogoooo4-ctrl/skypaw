/**
 * Changes to many of the user's wallpapers at once (My wallpapers › Select): delete with one Undo,
 * set the season, set the effects, add or remove a tag. Pure; same object when nothing changes.
 *
 * Effects always stay a set the Scene Engine can run: Set season works like changing the season
 * in Edit (reseasonPicks: the new season's recommended effects, keeping the earlier ones that
 * suit it); Set effects stores one checked set (cleanPicks) on every picture, with the 1.1.0
 * fields kept in step for each picture's own season (legacyFields).
 */
import { cleanPicks, legacyFields, reseasonPicks, samePicks, type EffectPick } from '../scene/userEffects.ts';
import { addTags, cleanTag, removeTag, sameTags } from './wallpaperTags.ts';
import { restoreUserWallpaper, updateUserWallpaper, type UserLibrary, type UserSeason, type UserWallpaper } from './userWallpapers.ts';

/** What one bulk delete removed, in library order (Undo puts each back at its place). */
export interface Removed { wallpaper: UserWallpaper; index: number }

/**
 * Trash several wallpapers in one change. `keep` (the wallpaper on the desktop) is never trashed:
 * it comes back in `skipped`, with ids that are not in the library.
 */
export function trashMany(lib: UserLibrary, ids: readonly string[], now: number, keep: string | null = null): { lib: UserLibrary; removed: Removed[]; skipped: string[] } {
  const want = new Set(ids);
  const skipped: string[] = [];
  if (keep && want.has(keep)) { want.delete(keep); if (lib.items.some(w => w.id === keep)) skipped.push(keep); }
  const removed: Removed[] = [];
  lib.items.forEach((w, index) => { if (want.has(w.id)) removed.push({ wallpaper: w, index }); });
  if (!removed.length) return { lib, removed, skipped };
  const gone = new Set(removed.map(r => r.wallpaper.id));
  return {
    lib: {
      ...lib,
      items: lib.items.filter(w => !gone.has(w.id)),
      trash: [...lib.trash.filter(t => !gone.has(t.id)), ...removed.map(r => ({ id: r.wallpaper.id, at: now }))],
    },
    removed,
    skipped,
  };
}

/** Undo a bulk delete: every one still in the trash goes back at its old place (in order, so the places hold). */
export function restoreMany(lib: UserLibrary, removed: readonly Removed[]): { lib: UserLibrary; restored: number } {
  let out = lib, restored = 0;
  for (const r of [...removed].sort((a, b) => a.index - b.index)) {
    if (!out.trash.some(t => t.id === r.wallpaper.id)) continue;   // its files are gone already
    const next = restoreUserWallpaper(out, r.wallpaper, r.index);
    if (next !== out) { out = next; restored++; }
  }
  return { lib: out, restored };
}

function patchMany(lib: UserLibrary, ids: readonly string[], patch: (w: UserWallpaper) => Partial<UserWallpaper> | null): { lib: UserLibrary; changed: number; before: UserWallpaper[] } {
  const want = new Set(ids);
  let out = lib, changed = 0;
  const before: UserWallpaper[] = [];
  for (const w of lib.items) {
    if (!want.has(w.id)) continue;
    const p = patch(w);
    if (!p) continue;
    const next = updateUserWallpaper(out, w.id, p);
    if (next !== out) { out = next; changed++; before.push(w); }
  }
  return { lib: out, changed, before };
}

/** Set the season of several; each one's effects follow the season as in Edit. */
export function setSeasonMany(lib: UserLibrary, ids: readonly string[], season: UserSeason, now: number) {
  return patchMany(lib, ids, w => {
    if (w.season === season) return null;
    const effects = reseasonPicks(w.effects, season);
    return { season, effects, ...legacyFields(effects, season), updatedAt: now };
  });
}

/** The same effects on several (one checked set; "No effects" is []). */
export function setEffectsMany(lib: UserLibrary, ids: readonly string[], picks: readonly EffectPick[], now: number) {
  const effects = cleanPicks(picks);
  return patchMany(lib, ids, w => (samePicks(w.effects, effects) ? null : { effects, ...legacyFields(effects, w.season), updatedAt: now }));
}

export function addTagMany(lib: UserLibrary, ids: readonly string[], tag: string, now: number) {
  const t = cleanTag(tag);
  if (!t) return { lib, changed: 0, before: [] as UserWallpaper[] };
  return patchMany(lib, ids, w => { const tags = addTags(w.tags, [t]); return sameTags(tags, w.tags) ? null : { tags, updatedAt: now }; });
}

export function removeTagMany(lib: UserLibrary, ids: readonly string[], tag: string, now: number) {
  return patchMany(lib, ids, w => { const tags = removeTag(w.tags, tag); return sameTags(tags, w.tags) ? null : { tags, updatedAt: now }; });
}

/** Undo a bulk change: the pictures that are still there get their earlier details back. */
export function revertMany(lib: UserLibrary, before: readonly UserWallpaper[]): UserLibrary {
  if (!before.length) return lib;
  const byId = new Map(before.map(w => [w.id, w]));
  let hit = false;
  const items = lib.items.map(w => { const b = byId.get(w.id); if (b && b !== w) { hit = true; return b; } return w; });
  return hit ? { ...lib, items } : lib;
}
