/**
 * Wallpaper → profile assignment (data only).
 *
 * Every built-in wallpaper is classified explicitly below. A wallpaper added
 * later without an entry is classified from its metadata (category and tags)
 * by `classifyWallpaper`; if nothing matches it gets the safe open profile.
 * Adding a wallpaper never requires changes to the effect engine.
 */
import { OWNER_WALLPAPER_SCENES } from '../data/ownerWallpaperMeta.ts';
import type { SceneProfile } from './profiles.ts';

/** Wallpaper id → profile id (explicit classification). */
export const WALLPAPER_SCENES: Readonly<Record<string, string>> = {
  // Owner-supplied library (2026-12-22): tools/owner_wallpapers/manifest.json.
  ...OWNER_WALLPAPER_SCENES,
  // ATMOS original art and legacy (dev-only) built-ins.
  'christmas-shop': 'winter-night', 'snowy-cabin': 'winter-night', 'winter-lake': 'winter-night',
  'budapest-christmas-1': 'winter-night', 'budapest-christmas-2': 'winter-night', 'budapest-christmas-3': 'winter-night',
  'budapest-christmas-4': 'winter-night', 'budapest-christmas-5': 'winter-night', 'budapest-christmas-6': 'winter-night',
  'autumn-rainy-lantern-path': 'rainy-autumn', 'autumn-misty-lake': 'rainy-autumn',
  'rainy-workspace': 'rainy-city', 'pixel-night-town': 'rainy-city',
  'autumn-tuscany-farmhouse': 'sunny-autumn',
  'cherry-blossom-lake': 'spring-blossom',
  'midnight-forest': 'summer-night',
  'golden-sunset': 'summer-evening',
  'morning-mist': 'misty-morning',
  // Local-only imports (TASK 047, src/data/localWallpapers.ts).
  'spring-garden-cottage': 'spring-blossom',
  'summer-campfire': 'summer-campfire',
  'autumn-rain-cottage': 'rainy-autumn',
  'island-lighthouse': 'coastal-night',
  'neon-highway': 'rainy-city',
  'rio-sunset': 'coastal-sunset',
  'christmas-aurora': 'winter-night',
  'snowy-street': 'winter-night',
  'winter-village': 'winter-night',
};

/**
 * The user's own wallpapers (src/data/userWallpapers.ts) choose their season and effects in the
 * creator. Every window keeps this registry current from the shared store (userLibraryStore.ts).
 * A picture with effects carries its own small scene profile (userEffects.ts); one without them
 * names the open profile. Built-in assignments above always win; an id here is never classified
 * from metadata.
 */
type SeasonId = 'winter' | 'spring' | 'summer' | 'autumn';
export interface RuntimeScene { profile: string; season: SeasonId | null; custom?: SceneProfile }
const RUNTIME = new Map<string, RuntimeScene>();
export function setRuntimeWallpaperScenes(entries: Iterable<[string, RuntimeScene]>): void {
  RUNTIME.clear();
  for (const [id, v] of entries) if (!(id in WALLPAPER_SCENES)) RUNTIME.set(id, v);
}
/** Profile id the user chose for one of their wallpapers (undefined: not one of theirs). */
export const runtimeWallpaperProfile = (id: string): string | undefined => RUNTIME.get(id)?.profile;
/** The scene profile built from the effects the user chose for one of their wallpapers (undefined: none). */
export const runtimeCustomProfile = (id: string): SceneProfile | undefined => RUNTIME.get(id)?.custom;
/** Season the user chose for one of their wallpapers: null for Any season, undefined: not one of theirs. */
export const runtimeWallpaperSeason = (id: string): SeasonId | null | undefined => RUNTIME.get(id)?.season;

/** The parts of a wallpaper's metadata used for classification. */
export interface WallpaperMeta {
  category?: string;
  tags?: readonly string[];
}

/**
 * Metadata rules, first match wins. Conservative: a rule needs a clear
 * season or weather word; anything else falls back to the open profile.
 */
const RULES: readonly { profile: string; any: readonly string[]; all?: readonly string[] }[] = [
  { profile: 'winter-night',   any: ['winter', 'christmas', 'snow'] },
  { profile: 'rainy-autumn',   any: ['autumn'], all: ['rain'] },
  { profile: 'sunny-autumn',   any: ['autumn'] },
  { profile: 'spring-blossom', any: ['spring', 'cherry blossom', 'sakura', 'blossom'] },
  { profile: 'rainy-city',     any: ['rain'] },
  { profile: 'summer-evening', any: ['summer', 'sunset', 'golden hour'] },
  { profile: 'summer-night',   any: ['forest'], all: ['night'] },
  { profile: 'misty-morning',  any: ['morning'], all: ['mist'] },
];

/** Profile id inferred from metadata, or null (→ open profile). */
export function classifyWallpaper(meta: WallpaperMeta): string | null {
  const words = new Set([meta.category ?? '', ...(meta.tags ?? [])].map(w => w.trim().toLowerCase()).filter(Boolean));
  for (const r of RULES) {
    if (r.any.some(w => words.has(w)) && (r.all ?? []).every(w => words.has(w))) return r.profile;
  }
  return null;
}

export type ClassificationSource = 'explicit' | 'inferred' | 'fallback';

/** How a wallpaper got its profile (for diagnostics and the delivery report). */
export function classificationOf(id: string, meta?: WallpaperMeta | null): { profile: string; source: ClassificationSource } {
  const explicit = WALLPAPER_SCENES[id];
  if (explicit) return { profile: explicit, source: 'explicit' };
  const inferred = meta ? classifyWallpaper(meta) : null;
  return inferred ? { profile: inferred, source: 'inferred' } : { profile: 'open', source: 'fallback' };
}
