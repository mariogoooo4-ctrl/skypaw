/**
 * Hub facets (RC2, Direction B): style and time of day for every wallpaper, the one-line meta used under
 * cards ("Winter · Art deco night"), and the season calendar shown on Home. Derived from the catalogue
 * (tags, type, scene profile), so new wallpapers get facets without extra data. No React imports.
 */
import type { Wallpaper } from './wallpapers.ts';
import { SEASON_DEFS, seasonOfWallpaper, type SeasonKey } from '../scene/seasonExperience.ts';

export type StyleFacet = 'art-deco' | 'painterly' | 'pixel';
export type TimeFacet = 'day' | 'night';

export const STYLE_LABEL: Record<StyleFacet, string> = { 'art-deco': 'Art deco nights', painterly: 'Painterly landscapes', pixel: 'Pixel art' };
const STYLE_SHORT: Record<StyleFacet, string> = { 'art-deco': 'Art deco', painterly: 'Painterly', pixel: 'Pixel art' };

const NIGHT_TAGS = ['night', 'moon', 'midnight', 'aurora', 'stars', 'starry', 'fireflies', 'blue hour', 'neon', 'lantern', 'dusk'];

export function styleOf(w: Pick<Wallpaper, 'tags' | 'type'>): StyleFacet {
  if (w.type === 'pixel-art') return 'pixel';
  return w.tags.some(t => t.toLowerCase() === 'art deco') ? 'art-deco' : 'painterly';
}

export function timeOf(w: Pick<Wallpaper, 'tags' | 'id' | 'title' | 'type'>): TimeFacet {
  const tags = w.tags.map(t => t.toLowerCase());
  if (tags.some(t => NIGHT_TAGS.includes(t))) return 'night';
  // The art-deco set is lit as amber night scenes unless a tag says it is daytime.
  if (styleOf(w) === 'art-deco' && !tags.some(t => ['sunny', 'day', 'noon', 'morning'].includes(t))) return 'night';
  return /night|midnight|moon|aurora|fireflies|blue hour/i.test(`${w.id} ${w.title}`) ? 'night' : 'day';
}

/** "Winter · Art deco night", "Painterly day" when the wallpaper has no season. */
export function metaLine(w: Wallpaper): string {
  const s = seasonOfWallpaper(w.id);
  if (w.user) {
    // The user's own wallpapers: "Winter · My sky", "My picture" (no guessed art style).
    const own = w.tags.includes('gradient') ? 'My sky' : 'My picture';
    return s ? `${SEASON_DEFS[s].name} · ${own}` : own;
  }
  const look = `${STYLE_SHORT[styleOf(w)]} ${timeOf(w)}`;
  return s ? `${SEASON_DEFS[s].name} · ${look}` : look.charAt(0).toUpperCase() + look.slice(1);
}

/** Astronomical seasons for the northern hemisphere (equinox and solstice dates rounded to a day). */
const STARTS: Array<{ season: SeasonKey; month: number; day: number }> = [
  { season: 'spring', month: 2, day: 20 }, { season: 'summer', month: 5, day: 21 },
  { season: 'autumn', month: 8, day: 22 }, { season: 'winter', month: 11, day: 21 },
];

export interface SeasonSpan { season: SeasonKey; start: Date; end: Date; next: SeasonKey; day: number; days: number }

/** The calendar season of a date, with its start, the next season's start, and the day number in it. */
export function calendarSeason(d = new Date()): SeasonSpan {
  const at = (y: number, i: number) => new Date(y, STARTS[i].month, STARTS[i].day);
  const y = d.getFullYear();
  const day0 = new Date(y, d.getMonth(), d.getDate());
  let idx = -1, year = y;
  for (let i = STARTS.length - 1; i >= 0; i--) if (day0 >= at(y, i)) { idx = i; break; }
  if (idx < 0) { idx = 3; year = y - 1; }
  const start = at(year, idx);
  const nextIdx = (idx + 1) % 4;
  const end = at(nextIdx === 0 ? year + 1 : year, nextIdx);
  const ms = 86_400_000;
  return {
    season: STARTS[idx].season, start, end, next: STARTS[nextIdx].season,
    day: Math.round((day0.getTime() - start.getTime()) / ms) + 1,
    days: Math.round((end.getTime() - start.getTime()) / ms),
  };
}
