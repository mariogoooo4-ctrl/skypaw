/**
 * Previous / next wallpaper for Quick Controls (TASK 051).
 * Steps through the wallpapers of the current wallpaper's season that have a
 * picture, so "next" never leaves the season and never lands on a gradient
 * placeholder. Falls back to every wallpaper with a picture when the current one
 * has no season (city and coast profiles) or its season has only one picture.
 * Returns null when there is nowhere else to go.
 */
export interface StepItem { id: string; hasPicture: boolean }

export function stepWallpaper(
  items: readonly StepItem[],
  currentId: string | null,
  dir: 1 | -1,
  seasonOf: (id: string | null) => string | null,
): string | null {
  const pics = items.filter(w => w.hasPicture);
  const season = seasonOf(currentId);
  const pool = season ? pics.filter(w => seasonOf(w.id) === season) : pics;
  const list = pool.length > 1 ? pool : pics;
  if (list.length === 0) return null;
  const i = list.findIndex(w => w.id === currentId);
  const next = list[((i < 0 ? (dir === 1 ? -1 : 0) : i) + dir + list.length) % list.length];
  return next && next.id !== currentId ? next.id : null;
}
