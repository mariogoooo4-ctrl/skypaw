/**
 * Previous / next wallpaper for Quick Controls (TASK 051) and the main window's "Now showing" bar.
 * Steps through the wallpapers of the current wallpaper's season that have a
 * picture, so "next" never leaves the season and never lands on a gradient
 * placeholder. Falls back to every wallpaper with a picture when the current one
 * has no season (city and coast profiles) or its season has only one picture.
 * Returns null when there is nowhere else to go.
 *
 * The main window may narrow the pool to what Browse shows (a season chip, Favorites):
 * the same walk, inside that pool (stepWallpaper's `pool`). Shuffle picks any other
 * picture of the same pool.
 */
export interface StepItem { id: string; hasPicture: boolean }

export function stepWallpaper(
  items: readonly StepItem[],
  currentId: string | null,
  dir: 1 | -1,
  seasonOf: (id: string | null) => string | null,
  pool?: (id: string) => boolean,
): string | null {
  const pics = items.filter(w => w.hasPicture);
  const list = pool ? pics.filter(w => pool(w.id)) : (() => {
    const season = seasonOf(currentId);
    const inSeason = season ? pics.filter(w => seasonOf(w.id) === season) : pics;
    return inSeason.length > 1 ? inSeason : pics;
  })();
  if (list.length === 0) return null;
  const i = list.findIndex(w => w.id === currentId);
  const next = list[((i < 0 ? (dir === 1 ? -1 : 0) : i) + dir + list.length) % list.length];
  return next && next.id !== currentId ? next.id : null;
}

/** The pool the main window steps in: a season chip, Favorites, or both (null: Quick Controls' own rule). */
export function stepPool(filter: string, favoritesOnly: boolean, seasonOf: (id: string) => string | null, isFavorite: (id: string) => boolean): ((id: string) => boolean) | undefined {
  if (filter === 'all' && !favoritesOnly) return undefined;
  return id => (filter === 'all' || seasonOf(id) === filter) && (!favoritesOnly || isFavorite(id));
}

/** A random other picture of the same pool (Quick Controls' season rule without a pool). `rand` in [0, 1). */
export function shuffleWallpaper(
  items: readonly StepItem[],
  currentId: string | null,
  seasonOf: (id: string | null) => string | null,
  rand: () => number,
  pool?: (id: string) => boolean,
): string | null {
  const pics = items.filter(w => w.hasPicture);
  let list = pool ? pics.filter(w => pool(w.id)) : (() => {
    const season = seasonOf(currentId);
    const inSeason = season ? pics.filter(w => seasonOf(w.id) === season) : pics;
    return inSeason.length > 1 ? inSeason : pics;
  })();
  list = list.filter(w => w.id !== currentId);
  if (list.length === 0) return null;
  const r = Math.min(0.999999, Math.max(0, rand()));
  return list[Math.floor(r * list.length)].id;
}
