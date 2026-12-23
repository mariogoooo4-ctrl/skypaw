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
}

export interface LibraryAPI extends LibraryState {
  toggleFavorite: (id: string) => void;
  addRecentlyViewed: (id: string) => void;
  createCollection: (name: string) => void;
  deleteCollection: (id: string) => void;
  renameCollection: (id: string, name: string) => void;
  addToCollection: (collectionId: string, wallpaperId: string) => void;
  removeFromCollection: (collectionId: string, wallpaperId: string) => void;
}

export const LS_LIBRARY = 'atmos-library';
export const RECENTLY_VIEWED_MAX = 12;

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

export function addRecentlyViewed(s: LibraryState, id: string): LibraryState {
  return { ...s, recentlyViewed: [id, ...s.recentlyViewed.filter(x => x !== id)].slice(0, RECENTLY_VIEWED_MAX) };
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

export function removeFromCollection(s: LibraryState, collectionId: string, wallpaperId: string): LibraryState {
  return {
    ...s,
    collections: s.collections.map(c => c.id === collectionId ? { ...c, wallpaperIds: c.wallpaperIds.filter(x => x !== wallpaperId) } : c),
  };
}
