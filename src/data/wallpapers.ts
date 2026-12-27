// ATMOS original artwork (created 2026-12-22 by tools/wallpaper_art/render.py, owned by the project).
// These replace the former gradient placeholders; see WALLPAPER_LICENSES.md.
import cherryBlossomUrl from '../assets/wallpapers/cherry-blossom-lake.png';
import midnightForestUrl from '../assets/wallpapers/midnight-forest.jpg';
import morningMistUrl from '../assets/wallpapers/morning-mist.jpg';
import pixelNightTownUrl from '../assets/wallpapers/pixel-night-town.png';
import winterLakeUrl from '../assets/wallpapers/winter-lake.jpg';

import type { FocalPoint } from './wallpaperFraming';
import { localWallpapers } from './localWallpapers';
import { legacyWallpapers } from './legacyWallpapers';
import { OWNER_WALLPAPERS } from './ownerWallpapers';
export { BUILT_IN_LICENCES, isDistributable, type LicenceStatus, type AssetLicence } from './wallpaperLicences';

export type WallpaperCategory = 'pixel-art' | 'cozy' | 'winter' | 'nature' | 'cinematic' | 'christmas' | 'autumn' | 'spring' | 'summer' | 'night';
export type WallpaperType = 'pixel-art' | 'photo';

export interface Wallpaper {
  id: string;
  title: string;
  description: string;
  category: WallpaperCategory;
  type: WallpaperType;
  tags: string[];
  imageFile: string | null;
  gradient: string;
  resolution: string;
  featured?: boolean;
  /** Optional crop focus (0–1) used by cover framing on the desktop and in thumbnails. Default: centre. */
  focal?: FocalPoint;
  /** Small pre-rendered preview for cards and strips (falls back to imageFile). */
  thumbFile?: string | null;
  /** Medium pre-rendered preview (~1920 px) for large cards and the Home hero (falls back to thumbFile / imageFile). */
  previewFile?: string | null;
  /** Provenance and licence (imported wallpapers). localOnly: never part of a public distribution build. */
  source?: WallpaperSource;
  /**
   * Explicit marker for an entry that intentionally ships without a picture (gradient only).
   * Every built-in must have an imageFile or this flag (src/data/wallpaperContent.test.ts).
   * Built-in licence status: BUILT_IN_LICENCES (src/data/wallpaperLicences.ts).
   */
  placeholder?: boolean;
  /** One of the user's own pictures (My wallpapers, src/data/userWallpapers.ts; skies made by 1.1.0 included). */
  user?: boolean;
}

export interface WallpaperSource {
  origin: string;
  license: 'unverified-third-party' | 'ai-generated-unconfirmed' | 'verified';
  localOnly: boolean;
  /** Original file name (kept byte-exact in assets/wallpapers/incoming/). */
  original: string;
}

/** Card / strip image: the thumbnail when there is one. */
export const thumbOf = (w: Wallpaper): string | null => w.thumbFile ?? w.imageFile;
export const previewOf = (w: Wallpaper): string | null => w.previewFile ?? w.thumbFile ?? w.imageFile;

const BUILT_IN: Wallpaper[] = [
  {
    id: 'cherry-blossom-lake',
    title: 'Cherry Blossom Lake',
    description:
      'A serene moonlit lake fringed with cherry blossom trees in full bloom. Pale pink petals drift across the still water, reflecting silver moonlight.',
    category: 'pixel-art',
    type: 'pixel-art',
    tags: ['cherry blossom', 'moon', 'lake', 'spring', 'sakura'],
    imageFile: cherryBlossomUrl,
    gradient:
      'linear-gradient(170deg, #0a0414 0%, #1a0828 25%, #2d1040 50%, #180630 75%, #0d0320 100%)',
    resolution: '3840×2400',
    featured: true,
    // keeps the moon inside the frame on 21:9 screens
    focal: { x: 0.5, y: 0.45 },
  },
  {
    id: 'midnight-forest',
    title: 'Midnight Forest',
    description:
      'Ancient trees silhouetted against a glowing violet sky. Starlight filters through the canopy and a low mist rolls across the forest floor.',
    category: 'nature',
    type: 'photo',
    tags: ['forest', 'night', 'stars', 'mist', 'violet'],
    imageFile: midnightForestUrl,
    gradient:
      'linear-gradient(185deg, #07041a 0%, #130930 30%, #0d1a24 65%, #060c0e 100%)',
    resolution: '3840×2400',
  },
  {
    id: 'morning-mist',
    title: 'Morning Mist',
    description:
      'A mountain valley emerging from soft morning mist, the first light painting the distant peaks in pale amber while the valley sleeps below.',
    category: 'cinematic',
    type: 'photo',
    tags: ['morning', 'mountains', 'mist', 'sunrise', 'peaceful'],
    imageFile: morningMistUrl,
    gradient:
      'linear-gradient(170deg, #1a1a2e 0%, #2d2a4a 25%, #4a3d5c 50%, #2a2040 80%, #120d20 100%)',
    resolution: '3840×2400',
  },
  {
    id: 'pixel-night-town',
    title: 'Pixel Night Town',
    description:
      'A quiet pixel-art town after a rain, neon signs bleeding colour onto wet cobblestones. A lone figure walks beneath a yellow streetlamp.',
    category: 'cozy',
    type: 'pixel-art',
    tags: ['night', 'town', 'neon', 'rain', 'street'],
    imageFile: pixelNightTownUrl,
    gradient:
      'linear-gradient(135deg, #06080f 0%, #0c1226 30%, #172040 60%, #0a0f1f 100%)',
    resolution: '3840×2400',
  },
  {
    id: 'winter-lake',
    title: 'Winter Lake',
    description:
      'A frozen lake reflects a pale winter sky, pine trees standing sentinel in the deep snow along the shoreline as silence settles over the water.',
    category: 'winter',
    type: 'photo',
    tags: ['lake', 'winter', 'ice', 'pine', 'serene'],
    imageFile: winterLakeUrl,
    gradient:
      'linear-gradient(185deg, #060f20 0%, #0e1f40 35%, #1a3060 65%, #0a1835 100%)',
    resolution: '3840×2400',
  },

  // ── Autumn Collection ────────────────────────────────────────────────────────
];

// Pre-rendered previews (tools/make_previews.py, TASK 050): cards and the Home hero never
// decode the 4K masters. Missing files simply fall back to the original image.
// Only the original art's previews are globbed here; owner and legacy wallpapers import their own
// (a broad glob would bundle legacy previews into public builds).
const _previews = import.meta.glob<string>(
  ['../assets/wallpapers/previews/{cherry-blossom-lake,midnight-forest,morning-mist,pixel-night-town,winter-lake}.{thumb,preview}.jpg'],
  { eager: true, import: 'default' },
);
const previewUrl = (base: string, kind: 'thumb' | 'preview'): string | null => _previews[`../assets/wallpapers/previews/${base}.${kind}.jpg`] ?? null;
/** Built-in wallpaper id → source file name (without extension). */
const SOURCE_BASE: Readonly<Record<string, string>> = {
  'cherry-blossom-lake': 'cherry-blossom-lake',
  'midnight-forest': 'midnight-forest',
  'morning-mist': 'morning-mist',
  'pixel-night-town': 'pixel-night-town',
  'winter-lake': 'winter-lake',
};
const withPreviews = (w: Wallpaper): Wallpaper => {
  const base = SOURCE_BASE[w.id];
  if (!base || !w.imageFile) return w;
  return { ...w, thumbFile: w.thumbFile ?? previewUrl(base, 'thumb'), previewFile: w.previewFile ?? previewUrl(base, 'preview') };
};

/**
 * The library, in gallery order: the owner-supplied set (2026-12-22, the commercial library),
 * ATMOS original art, then legacy wallpapers and local-only imports (development builds only;
 * both are swapped for empty lists in public builds, see vite.config.ts).
 */
export const BUILT_IN_WALLPAPERS: readonly Wallpaper[] = [...OWNER_WALLPAPERS, ...BUILT_IN.map(withPreviews), ...legacyWallpapers, ...localWallpapers];

/**
 * Everything the library offers: the built-ins above, then the user's own wallpapers (My wallpapers).
 * The list object is kept for the whole session and updated in place by setUserWallpaperEntries
 * (src/data/userLibraryStore.ts, in every window), so lookups by id find the user's pictures too;
 * React views re-render through useUserLibrary().
 */
export const wallpapers: Wallpaper[] = [...BUILT_IN_WALLPAPERS];

/** Replace the user's entries at the end of `wallpapers` (built-ins are never touched). */
export function setUserWallpaperEntries(list: readonly Wallpaper[]): void {
  wallpapers.splice(BUILT_IN_WALLPAPERS.length, wallpapers.length - BUILT_IN_WALLPAPERS.length, ...list.filter(w => w.user && !BUILT_IN_WALLPAPERS.some(b => b.id === w.id)));
}
