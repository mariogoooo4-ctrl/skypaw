export interface Collection {
  id: string;
  name: string;
  wallpaperIds: string[];
  createdAt: number;
}

export interface LibraryState {
  favorites: string[];
  recentlyViewed: string[];   // max 12, most-recent first
  collections: Collection[];
  /**
   * Built-in collections already offered to this user. A built-in collection is
   * added once; if the user deletes it, it stays deleted (it used to come back
   * on every launch). Absent in libraries saved before RC1.
   */
  seededPresets?: string[];
  /** When each wallpaper was last put on the desktop (ms; sort "Recently used"). Bounded to USED_AT_MAX. */
  usedAt?: Record<string, number>;
}

export interface LibraryAPI extends LibraryState {
  toggleFavorite: (id: string) => void;
  addRecentlyViewed: (id: string) => void;
  createCollection: (name: string) => void;
  deleteCollection: (id: string) => void;
  renameCollection: (id: string, name: string) => void;
  addToCollection: (collectionId: string, wallpaperId: string) => void;
  removeFromCollection: (collectionId: string, wallpaperId: string) => void;
  /** Move a wallpaper inside a collection (manual order). */
  moveInCollection: (collectionId: string, wallpaperId: string, toIndex: number) => void;
}

export const LS_LIBRARY = 'atmos-library';
export const RECENTLY_VIEWED_MAX = 12;
export const USED_AT_MAX = 300;

const BUDAPEST_CHRISTMAS_COLLECTION: Collection = {
  id: 'preset-budapest-christmas',
  name: 'Budapest Christmas',
  wallpaperIds: [
    'budapest-christmas-1',
    'budapest-christmas-2',
    'budapest-christmas-3',
    'budapest-christmas-4',
    'budapest-christmas-5',
    'budapest-christmas-6',
  ],
  createdAt: 0,
};

const ART_DECO_NIGHTS_COLLECTION: Collection = {
  id: 'preset-art-deco-nights',
  name: 'Art Deco Nights',
  wallpaperIds: [
    'blossom-blues', 'april-in-the-arcades', 'the-heatwave', 'pier-music', 'autumn-interlude',
    'steam-at-six', 'snow-on-seventh', 'moonlight-express', 'midnight-at-the-ritz', 'winter-overture',
  ],
  createdAt: 0,
};

/** Built-in collections (offered once to every library). Budapest Christmas uses legacy (dev-only) wallpapers. */
export const PRESET_COLLECTIONS: readonly Collection[] = [ART_DECO_NIGHTS_COLLECTION, BUDAPEST_CHRISTMAS_COLLECTION];

const copyCollection = (c: Collection): Collection => ({ ...c, wallpaperIds: [...c.wallpaperIds] });

/**
 * Built-in collections that can be offered: with `available` (the library's wallpaper ids), only those
 * with at least one existing wallpaper, so a public build never shows the dev-only Budapest set.
 * A preset that is not offered is not marked as offered, so it appears once its wallpapers exist.
 */
export function offerablePresets(available?: ReadonlySet<string>): readonly Collection[] {
  return available ? PRESET_COLLECTIONS.filter(p => p.wallpaperIds.some(id => available.has(id))) : PRESET_COLLECTIONS;
}

/** A fresh library: no favourites or recents, the built-in collections. */
export function defaultLibrary(available?: ReadonlySet<string>): LibraryState {
  const presets = offerablePresets(available);
  return {
    favorites: [],
    recentlyViewed: [],
    collections: presets.map(copyCollection),
    seededPresets: presets.map(c => c.id),
  };
}

/**
 * Add every built-in collection the library has not been offered yet (a library
 * from before the collection existed gets it once). A built-in collection that
 * is present counts as offered; one the user deleted after it was offered is
 * not added again. Same object when nothing changes.
 */
export function ensurePresetCollections(state: LibraryState, available?: ReadonlySet<string>): LibraryState {
  const seeded = new Set(state.seededPresets ?? []);
  for (const c of state.collections) if (PRESET_COLLECTIONS.some(p => p.id === c.id)) seeded.add(c.id);
  const missing = offerablePresets(available).filter(p => !seeded.has(p.id));
  if (missing.length === 0 && state.seededPresets && seeded.size === state.seededPresets.length) return state;
  for (const p of missing) seeded.add(p.id);
  return {
    ...state,
    collections: [...missing.map(copyCollection), ...state.collections],
    seededPresets: [...seeded],
  };
}

const strings = (x: unknown, max = Infinity): string[] => {
  if (!Array.isArray(x)) return [];
  const out: string[] = [];
  for (const v of x) if (typeof v === 'string' && v && !out.includes(v)) out.push(v);
  return out.slice(0, max);
};

/**
 * Tolerant parse of the stored library. Garbage, a wrong top-level type, or
 * malformed entries never throw: non-string ids are dropped, a collection
 * without an id is dropped, a collection missing its name / list / date gets a
 * safe value (the Collection page reads `wallpaperIds.length`). Valid data is
 * returned unchanged.
 */
export function parseLibrary(raw: string | null | undefined, available?: ReadonlySet<string>): LibraryState {
  if (!raw) return defaultLibrary(available);
  let p: unknown;
  try { p = JSON.parse(raw); } catch { return defaultLibrary(available); }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return defaultLibrary(available);
  const o = p as Record<string, unknown>;
  const collections: Collection[] = [];
  if (Array.isArray(o.collections)) {
    for (const c of o.collections as Record<string, unknown>[]) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !c.id) continue;
      if (collections.some(x => x.id === c.id)) continue;
      collections.push({
        ...c,
        id: c.id,
        name: typeof c.name === 'string' ? c.name : 'Untitled',
        wallpaperIds: strings(c.wallpaperIds),
        createdAt: typeof c.createdAt === 'number' && Number.isFinite(c.createdAt) ? c.createdAt : 0,
      });
    }
  }
  const loaded: LibraryState = {
    favorites: strings(o.favorites),
    recentlyViewed: strings(o.recentlyViewed, RECENTLY_VIEWED_MAX),
    collections,
  };
  if (Array.isArray(o.seededPresets)) loaded.seededPresets = strings(o.seededPresets);
  if (o.usedAt && typeof o.usedAt === 'object' && !Array.isArray(o.usedAt)) {
    const used = Object.entries(o.usedAt as Record<string, unknown>)
      .filter((e): e is [string, number] => !!e[0] && typeof e[1] === 'number' && Number.isFinite(e[1]))
      .sort((a, b) => b[1] - a[1]).slice(0, USED_AT_MAX);
    if (used.length) loaded.usedAt = Object.fromEntries(used);
  }
  return ensurePresetCollections(loaded, available);
}

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadLibrary(s: KV | null = store(), available?: ReadonlySet<string>): LibraryState {
  try { return parseLibrary(s?.getItem(LS_LIBRARY), available); } catch { return defaultLibrary(available); }
}

export function persistLibrary(state: LibraryState, s: KV | null = store()): void {
  try { s?.setItem(LS_LIBRARY, JSON.stringify(state)); } catch { /* ignore */ }
}

// ── Library changes (pure; the main window applies them to its state) ─────────

export function toggleFavorite(s: LibraryState, id: string): LibraryState {
  return { ...s, favorites: s.favorites.includes(id) ? s.favorites.filter(x => x !== id) : [...s.favorites, id] };
}

export function addRecentlyViewed(s: LibraryState, id: string, now: number = Date.now()): LibraryState {
  const used = Object.entries({ ...(s.usedAt ?? {}), [id]: now }).sort((a, b) => b[1] - a[1]).slice(0, USED_AT_MAX);
  return { ...s, recentlyViewed: [id, ...s.recentlyViewed.filter(x => x !== id)].slice(0, RECENTLY_VIEWED_MAX), usedAt: Object.fromEntries(used) };
}

/** Forget a wallpaper everywhere (the user deleted one of their own pictures). Same object when it is nowhere. */
export function forgetWallpaper(s: LibraryState, id: string): LibraryState {
  const inCol = s.collections.some(c => c.wallpaperIds.includes(id));
  if (!s.favorites.includes(id) && !s.recentlyViewed.includes(id) && !inCol && !(s.usedAt && id in s.usedAt)) return s;
  const usedAt = s.usedAt ? { ...s.usedAt } : undefined;
  if (usedAt) delete usedAt[id];
  return {
    ...s,
    favorites: s.favorites.filter(x => x !== id),
    recentlyViewed: s.recentlyViewed.filter(x => x !== id),
    collections: inCol ? s.collections.map(c => (c.wallpaperIds.includes(id) ? { ...c, wallpaperIds: c.wallpaperIds.filter(x => x !== id) } : c)) : s.collections,
    ...(usedAt ? { usedAt } : {}),
  };
}

/** Put a wallpaper back where it was before forgetWallpaper (Undo): favourites and collection places. */
export function rememberWallpaper(s: LibraryState, id: string, before: LibraryState): LibraryState {
  const fav = before.favorites.includes(id) && !s.favorites.includes(id);
  const cols = s.collections.map(c => {
    const old = before.collections.find(b => b.id === c.id);
    const i = old ? old.wallpaperIds.indexOf(id) : -1;
    if (i < 0 || c.wallpaperIds.includes(id)) return c;
    const ids = [...c.wallpaperIds];
    ids.splice(Math.min(i, ids.length), 0, id);
    return { ...c, wallpaperIds: ids };
  });
  const fi = before.favorites.indexOf(id);
  const favorites = fav ? [...s.favorites.slice(0, fi), id, ...s.favorites.slice(fi)] : s.favorites;
  return { ...s, favorites, collections: cols };
}

export function createCollection(s: LibraryState, name: string, now: number): LibraryState {
  // Unique id even for two collections created in the same millisecond.
  let id = String(now);
  for (let i = 1; s.collections.some(c => c.id === id); i++) id = `${now}-${i}`;
  const col: Collection = { id, name, wallpaperIds: [], createdAt: now };
  return { ...s, collections: [col, ...s.collections] };
}

export function deleteCollection(s: LibraryState, id: string): LibraryState {
  return { ...s, collections: s.collections.filter(c => c.id !== id) };
}

export function renameCollection(s: LibraryState, id: string, name: string): LibraryState {
  return { ...s, collections: s.collections.map(c => c.id === id ? { ...c, name } : c) };
}

export function addToCollection(s: LibraryState, collectionId: string, wallpaperId: string): LibraryState {
  return {
    ...s,
    collections: s.collections.map(c =>
      c.id === collectionId && !c.wallpaperIds.includes(wallpaperId) ? { ...c, wallpaperIds: [...c.wallpaperIds, wallpaperId] } : c),
  };
}

/** Manual order inside a collection: move `wallpaperId` to `toIndex` (same object when nothing moves). */
export function moveInCollection(s: LibraryState, collectionId: string, wallpaperId: string, toIndex: number): LibraryState {
  const c = s.collections.find(x => x.id === collectionId);
  if (!c) return s;
  const from = c.wallpaperIds.indexOf(wallpaperId);
  const to = Math.max(0, Math.min(c.wallpaperIds.length - 1, Math.round(toIndex)));
  if (from < 0 || from === to) return s;
  const ids = c.wallpaperIds.filter(x => x !== wallpaperId);
  ids.splice(to, 0, wallpaperId);
  return { ...s, collections: s.collections.map(x => (x.id === collectionId ? { ...x, wallpaperIds: ids } : x)) };
}

export function removeFromCollection(s: LibraryState, collectionId: string, wallpaperId: string): LibraryState {
  return {
    ...s,
    collections: s.collections.map(c => c.id === collectionId ? { ...c, wallpaperIds: c.wallpaperIds.filter(x => x !== wallpaperId) } : c),
  };
}
