/**
 * Sorting the Browse rows and grids (pure).
 *
 *   recommended  the library's own order (rows: season, then pictures before placeholders;
 *                My wallpapers and collections: the user's manual order)
 *   recent       last put on the desktop first, then the rest in recommended order
 *   name         A–Z by title (locale-aware, numbers in natural order)
 *   newest       newest added first: the user's own pictures by date, then the built-ins
 *   favorites    favourites first, each part in recommended order
 *
 * Sorting is stable: equal items keep the recommended order. The choice persists ('atmos-browse-sort').
 */
export type SortMode = 'recommended' | 'recent' | 'name' | 'newest' | 'favorites';
export const SORT_MODES: readonly SortMode[] = ['recommended', 'recent', 'name', 'newest', 'favorites'];
export const SORT_LABELS: Readonly<Record<SortMode, string>> = {
  recommended: 'Recommended', recent: 'Recently used', name: 'Name A–Z', newest: 'Newest added', favorites: 'Favorites first',
};
export const LS_BROWSE_SORT = 'atmos-browse-sort';

export const isSortMode = (x: unknown): x is SortMode => typeof x === 'string' && (SORT_MODES as readonly string[]).includes(x);

export interface SortContext {
  title: (id: string) => string;
  /** When a wallpaper was added (0: built in). */
  addedAt: (id: string) => number;
  /** When it was last put on the desktop (0: never). */
  usedAt: (id: string) => number;
  isFavorite: (id: string) => boolean;
}

const collator = typeof Intl !== 'undefined' ? new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' }) : null;
const byName = (a: string, b: string) => (collator ? collator.compare(a, b) : a.localeCompare(b));

/** The ids in the chosen order (a new array; the input order is "recommended"). */
export function sortIds(ids: readonly string[], mode: SortMode, ctx: SortContext): string[] {
  const idx = new Map(ids.map((id, i) => [id, i]));
  const stable = (cmp: (a: string, b: string) => number) => [...ids].sort((a, b) => cmp(a, b) || idx.get(a)! - idx.get(b)!);
  switch (mode) {
    case 'recent': return stable((a, b) => ctx.usedAt(b) - ctx.usedAt(a));
    case 'name': return stable((a, b) => byName(ctx.title(a), ctx.title(b)));
    case 'newest': return stable((a, b) => ctx.addedAt(b) - ctx.addedAt(a));
    case 'favorites': return stable((a, b) => Number(ctx.isFavorite(b)) - Number(ctx.isFavorite(a)));
    default: return [...ids];
  }
}

/** Same, for objects with an id. */
export function sortItems<T extends { id: string }>(items: readonly T[], mode: SortMode, ctx: SortContext): T[] {
  if (mode === 'recommended') return [...items];
  const byId = new Map(items.map(w => [w.id, w]));
  return sortIds(items.map(w => w.id), mode, ctx).map(id => byId.get(id)!);
}

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadSortMode(s: KV | null = store()): SortMode {
  try { const v = s?.getItem(LS_BROWSE_SORT); return isSortMode(v) ? v : 'recommended'; } catch { return 'recommended'; }
}
export function persistSortMode(m: SortMode, s: KV | null = store()): void {
  try { s?.setItem(LS_BROWSE_SORT, m); } catch { /* ignore */ }
}

/** Manual reordering (drag and drop, Move earlier / later) only makes sense in the user's own order. */
export const canReorder = (mode: SortMode): boolean => mode === 'recommended';
