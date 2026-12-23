/**
 * Browser-side profile lookup: explicit assignment, else classification from
 * the wallpaper's library metadata, else the open profile. (Kept apart from
 * profiles.ts because the wallpaper library imports image assets, which the
 * Node test runner cannot load.)
 */
import { wallpapers } from '../data/wallpapers';
import { profileForWallpaper, type SceneProfile } from './profiles';

export function sceneProfileFor(wallpaperId: string | null | undefined): SceneProfile {
  const w = wallpaperId ? wallpapers.find(x => x.id === wallpaperId) : undefined;
  return profileForWallpaper(wallpaperId, w ? { category: w.category, tags: w.tags } : null);
}
