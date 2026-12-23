/**
 * Looks (RC8 simplification, design/UX_SIMPLIFY.md §4.1–§4.2 and §12).
 *
 * A look is a wallpaper with one of its scenes. The window offers at most three
 * scenes per wallpaper ("Looks"), with plain names. Scenes that differ from
 * another one only in strength are not offered as looks: they are that look
 * with Amount = Heavy (owner's decision, §12.3):
 *   Blizzard (winter-blizzard)  → Snow (winter-quiet) at Heavy
 *   Downpour (rainy-city-heavy) → Night Rain (rainy-city-rain) at Heavy
 * Saved data that names a hidden scene (the scene selection, an old Quick
 * Controls intent) maps to the base look at Heavy. The Scene Engine keeps the
 * hidden scenes, so nothing stored is lost or rejected.
 * Pure functions; no React, no Tauri.
 */
import type { AmountLevel } from '../data/amount.ts';
import { sceneInProfile, type SceneProfile, type ScenePreset } from './profiles.ts';
import type { SceneSelection } from './sceneState.ts';
import { resolveSeasonScene, seasonOfWallpaper } from './seasonExperience.ts';

/** Hidden scene id → the look it is shown as, and the amount it stands for. */
export const HIDDEN_LOOKS: Readonly<Record<string, { base: string; amount: AmountLevel }>> = {
  'winter-blizzard': { base: 'winter-quiet', amount: 'heavy' },
  'rainy-city-heavy': { base: 'rainy-city-rain', amount: 'heavy' },
};

/** Most looks shown for one wallpaper. */
export const MAX_LOOKS = 3;

export const isHiddenLook = (id: string | null | undefined): boolean => !!id && id in HIDDEN_LOOKS;

/** The look id a scene id is shown as (a hidden scene → its base look). */
export function lookIdOf(sceneId: string): string {
  return HIDDEN_LOOKS[sceneId]?.base ?? sceneId;
}

/** The looks a profile offers: its available scenes without the hidden ones, at most MAX_LOOKS. */
export function visibleLooks(profile: SceneProfile): ScenePreset[] {
  return profile.presets.filter(p => !isHiddenLook(p.id)).slice(0, MAX_LOOKS);
}

/**
 * The look to start for a wallpaper when its card is clicked: the user's last
 * look for that wallpaper's profile, else the season's signature look, else the
 * profile default (hidden scenes map to their base). Null for a wallpaper
 * whose profile has no scenes.
 */
export function lookForWallpaper(wallpaperId: string, profile: SceneProfile, sel: SceneSelection): ScenePreset | null {
  const season = seasonOfWallpaper(wallpaperId);
  const resolved = season
    ? resolveSeasonScene(season, profile, sel)
    : sceneInProfile(profile, sel.byProfile[profile.id]) ?? sceneInProfile(profile, profile.defaultScene) ?? profile.presets[0] ?? null;
  if (!resolved) return null;
  const base = sceneInProfile(profile, lookIdOf(resolved.id));
  return base ?? visibleLooks(profile)[0] ?? resolved;
}

/**
 * Map hidden scene ids in a stored selection to their base looks. Returns the
 * same object when nothing names a hidden scene, and the amount the hidden
 * scene stood for (Heavy) when the selected scene was one.
 */
export function migrateSelection(sel: SceneSelection): { selection: SceneSelection; amount: AmountLevel | null } {
  const hiddenSel = sel.selected && HIDDEN_LOOKS[sel.selected];
  const hiddenProfile = Object.values(sel.byProfile).some(isHiddenLook);
  if (!hiddenSel && !hiddenProfile) return { selection: sel, amount: null };
  const byProfile: Record<string, string> = {};
  for (const [k, v] of Object.entries(sel.byProfile)) byProfile[k] = lookIdOf(v);
  return {
    selection: { v: 1, selected: sel.selected ? lookIdOf(sel.selected) : null, byProfile },
    amount: hiddenSel ? hiddenSel.amount : null,
  };
}
