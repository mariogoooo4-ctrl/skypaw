/**
 * Scene presets — layer B of the Scene Engine.
 *
 * A scene is a named, ready-made combination of effects with their settings,
 * an intensity level and a performance budget. It lists the wallpaper profiles
 * it suits; a profile may override a scene's effect settings for its own
 * wallpapers (SceneProfile.sceneParams). Scenes are data: adding one never
 * requires touching the effect engine.
 *
 * Rules checked by the tests (scene.test.ts / sceneEngine.test.ts):
 *   - a scene runs at most one falling effect, unless `allowsMultipleFalling`;
 *   - Rain + Snow only in a scene marked `sleet` (none is defined);
 *   - its total effect cost fits its own budget and the profile's;
 *   - a scene that needs a planned (unimplemented) effect is never offered.
 */
import type { EffectConfig, EffectKey } from '../data/effectsState.ts';

export type SceneIntensity = 'calm' | 'moderate' | 'intense';

export interface SceneBudgetSpec {
  /** Most total effect cost this scene may use (see effectRegistry.ts). */
  costCap: number;
  /** Multiplies the performance mode's particle scale for ambient effects. */
  particleScale: number;
}

export type SceneEffects = Partial<Record<EffectKey, Partial<EffectConfig>>>;

export interface SceneDef {
  id: string;
  name: string;
  /** Wallpaper profiles this scene is offered for (order = display order there). */
  profiles: readonly string[];
  effects: SceneEffects;
  intensity: SceneIntensity;
  budget: SceneBudgetSpec;
  /** Explicitly permits more than one falling effect (e.g. Rain + Autumn Leaves). */
  allowsMultipleFalling?: boolean;
  /** Explicitly permits Rain + Snow (a dedicated sleet scene). */
  sleet?: boolean;
  /** Planned effects this scene needs; while any is listed the scene is unavailable. */
  planned?: readonly string[];
}

const B = (costCap: number, particleScale = 1): SceneBudgetSpec => ({ costCap, particleScale });

export const SCENE_DEFS: readonly SceneDef[] = [
  // ── Winter ───────────────────────────────────────────────────────────────
  { id: 'winter-quiet', name: 'Snow', profiles: ['winter-night'], intensity: 'calm', budget: B(2),
    effects: { snow: { enabled: true, mode: 'gentle', intensity: 22, speed: 25, windStrength: 8, windDirection: 5 } } },
  { id: 'winter-night', name: 'Snow + Starfall', profiles: ['winter-night'], intensity: 'moderate', budget: B(3),
    effects: { snow: { enabled: true, mode: 'normal', intensity: 48, speed: 38 }, starfall: { enabled: true, mode: 'gentle', intensity: 30, speed: 40, trailLength: 50, brightness: 65 } } },
  { id: 'winter-blizzard', name: 'Blizzard', profiles: ['winter-night'], intensity: 'intense', budget: B(2),
    effects: { snow: { enabled: true, mode: 'blizzard', intensity: 92, speed: 88, windStrength: 85, windDirection: 60 } } },

  // ── Autumn ───────────────────────────────────────────────────────────────
  { id: 'rainy-autumn-rain', name: 'Rain', profiles: ['rainy-autumn'], intensity: 'moderate', budget: B(3),
    effects: { rain: { enabled: true, mode: 'evening', intensity: 55, speed: 58 } } },
  { id: 'autumn-leaves', name: 'Autumn Leaves', profiles: ['rainy-autumn', 'sunny-autumn'], intensity: 'moderate', budget: B(2),
    effects: { autumnLeaves: { enabled: true, mode: 'breezy', intensity: 50, speed: 40 } } },
  { id: 'rainy-autumn-mix', name: 'Rain + Autumn Leaves', profiles: ['rainy-autumn'], intensity: 'moderate', budget: B(5), allowsMultipleFalling: true,
    effects: { rain: { enabled: true, mode: 'gentle', intensity: 35, speed: 45 }, autumnLeaves: { enabled: true, mode: 'gentle', intensity: 30, speed: 30 } } },
  { id: 'rainy-autumn-clearing', name: 'Rain + Starfall', profiles: ['rainy-autumn'], intensity: 'calm', budget: B(4, 0.8),
    effects: { rain: { enabled: true, mode: 'gentle', intensity: 28, speed: 40 }, starfall: { enabled: true, mode: 'gentle', intensity: 22, speed: 35, trailLength: 45, brightness: 55 } } },
  { id: 'sunny-autumn-haze', name: 'Leaves + Haze', profiles: ['sunny-autumn'], intensity: 'calm', budget: B(3),
    effects: { autumnLeaves: { enabled: true, mode: 'gentle', intensity: 35, speed: 30 }, pollen: { enabled: true, mode: 'gentle', intensity: 25 } } },

  // ── Rainy city (any season) ──────────────────────────────────────────────
  { id: 'rainy-city-rain', name: 'Night Rain', profiles: ['rainy-city'], intensity: 'moderate', budget: B(3),
    effects: { rain: { enabled: true, mode: 'midnight', intensity: 65, speed: 55 } } },
  { id: 'rainy-city-heavy', name: 'Downpour', profiles: ['rainy-city'], intensity: 'intense', budget: B(3),
    effects: { rain: { enabled: true, mode: 'heavy', intensity: 82, speed: 82 } } },

  // ── Spring ───────────────────────────────────────────────────────────────
  { id: 'spring-petals', name: 'Blossom Petals', profiles: ['spring-blossom'], intensity: 'moderate', budget: B(1),
    effects: { sakura: { enabled: true, mode: 'normal', intensity: 50, speed: 40 } } },
  { id: 'spring-pollen', name: 'Petals + Pollen', profiles: ['spring-blossom'], intensity: 'calm', budget: B(2),
    effects: { sakura: { enabled: true, mode: 'gentle', intensity: 35, speed: 32 }, pollen: { enabled: true, mode: 'normal', intensity: 40 } } },
  { id: 'spring-night', name: 'Petals + Fireflies', profiles: ['spring-blossom'], intensity: 'calm', budget: B(2),
    effects: { sakura: { enabled: true, mode: 'gentle', intensity: 30, speed: 30 }, fireflies: { enabled: true, mode: 'gentle', intensity: 30 } } },
  { id: 'morning-pollen', name: 'Spring Pollen', profiles: ['misty-morning', 'spring-blossom'], intensity: 'calm', budget: B(1),
    effects: { pollen: { enabled: true, mode: 'gentle', intensity: 30 } } },
  { id: 'misty-petals', name: 'Drifting Petals', profiles: ['misty-morning'], intensity: 'calm', budget: B(1),
    effects: { sakura: { enabled: true, mode: 'gentle', intensity: 25, speed: 25 } } },

  // ── Summer ───────────────────────────────────────────────────────────────
  { id: 'summer-fireflies', name: 'Fireflies', profiles: ['summer-night', 'summer-evening', 'summer-campfire', 'coastal-night'], intensity: 'moderate', budget: B(1),
    effects: { fireflies: { enabled: true, mode: 'normal', intensity: 55, speed: 45 } } },
  { id: 'summer-sky', name: 'Fireflies + Starfall', profiles: ['summer-night', 'summer-campfire', 'coastal-night'], intensity: 'moderate', budget: B(2),
    effects: { fireflies: { enabled: true, mode: 'magical', intensity: 60 }, starfall: { enabled: true, mode: 'gentle', intensity: 35 } } },
  { id: 'starfall-sky', name: 'Starfall', profiles: ['summer-night', 'rainy-city', 'summer-campfire', 'coastal-night'], intensity: 'calm', budget: B(1),
    effects: { starfall: { enabled: true, mode: 'normal', intensity: 40, speed: 50, trailLength: 60, brightness: 75 } } },
  { id: 'summer-rain', name: 'Summer Rain', profiles: ['summer-night', 'coastal-night'], intensity: 'calm', budget: B(3),
    effects: { rain: { enabled: true, mode: 'gentle', intensity: 30, speed: 40 } } },
  { id: 'evening-glow', name: 'Fireflies + Pollen', profiles: ['summer-evening', 'coastal-sunset'], intensity: 'calm', budget: B(2),
    effects: { fireflies: { enabled: true, mode: 'gentle', intensity: 35 }, pollen: { enabled: true, mode: 'gentle', intensity: 30 } } },
  { id: 'sunset-haze', name: 'Golden Haze', profiles: ['coastal-sunset'], intensity: 'calm', budget: B(1),
    effects: { pollen: { enabled: true, mode: 'gentle', intensity: 35 } } },
];

export function sceneDefById(id: string): SceneDef | undefined {
  return SCENE_DEFS.find(s => s.id === id);
}
