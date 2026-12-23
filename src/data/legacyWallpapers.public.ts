/**
 * Public distribution build (ATMOS_PUBLIC_BUILD=1): replaces legacyWallpapers.ts
 * (see vite.config.ts) so no wallpaper of unknown provenance is bundled.
 */
import type { Wallpaper } from './wallpapers';

export const legacyWallpapers: Wallpaper[] = [];
