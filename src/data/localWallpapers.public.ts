/**
 * Public distribution build (ATMOS_PUBLIC_BUILD=1): replaces localWallpapers.ts
 * (see vite.config.ts) so no local-only, licence-unverified image is bundled.
 */
import type { Wallpaper } from './wallpapers';

export const localWallpapers: Wallpaper[] = [];
export const LOCAL_WALLPAPER_DEFS: readonly Wallpaper[] = [];
