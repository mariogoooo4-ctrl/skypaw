/**
 * Wallpaper profiles — layer A of the Scene Engine.
 *
 * Every wallpaper maps to one profile (wallpaperProfiles.ts) that defines its
 * season, environment, which effects are compatible, which combinations may
 * run together, the scenes it offers (scenes.ts), the default scene, per-scene
 * parameter overrides and the performance budget. The settings store enforces
 * the profile (enforce.ts): only compatible effects in an allowed combination
 * can run, so ATMOS never runs arbitrary combinations of effects.
 *
 * Without an ATMOS wallpaper (or an unknown one) the 'open' profile applies:
 * any available effect, at most one falling effect plus one accent, or two
 * accents — never Rain + Snow.
 */
import type { EffectConfig, EffectKey } from '../data/effectsState.ts';
import { EFFECT_KEYS } from '../data/effectsState.ts';
import { EXCLUSIVE_PAIRS, HARD_COST_CAP, isAvailableEffect, isFalling } from './effectRegistry.ts';
import { SCENE_DEFS, type SceneBudgetSpec, type SceneDef, type SceneEffects, type SceneIntensity } from './scenes.ts';
import { classifyWallpaper, runtimeCustomProfile, runtimeWallpaperProfile, WALLPAPER_SCENES, type WallpaperMeta } from './wallpaperProfiles.ts';

export { WALLPAPER_SCENES } from './wallpaperProfiles.ts';

export type Season = 'winter' | 'spring' | 'summer' | 'autumn' | 'any';

/** A scene as offered by one profile (the profile's parameter overrides applied). */
export interface ScenePreset {
  id: string;
  /** Display name (same as `name`; kept for existing callers). */
  label: string;
  name: string;
  /** Effects enabled by this scene (all others are turned off). */
  effects: Partial<Record<EffectKey, Partial<EffectConfig>>>;
  intensity: SceneIntensity;
  budget: SceneBudgetSpec;
  allowsMultipleFalling: boolean;
  sleet: boolean;
  /** Profiles that offer this scene. */
  profiles: readonly string[];
  /** False when the scene needs a planned (unimplemented) effect. */
  available: boolean;
  /** Planned effects this scene is waiting for (empty when available). */
  planned: readonly string[];
}

export interface SceneBudget {
  /** Most effects that may run at the same time. */
  maxActive: number;
  /** Most falling effects at once (a scene may explicitly allow more). */
  maxFalling: number;
  /** Most ambient accents at once. */
  maxAmbient: number;
  /** Most total effect cost at once (effectRegistry.ts). */
  costCap: number;
  /** Multiplies the performance mode's particle scale for ambient effects. */
  particleScale: number;
}

export interface SceneProfile {
  id: string;
  name: string;
  season: Season;
  environment: string;
  compatible: readonly EffectKey[];
  /** Allowed combinations (every subset of one listed set is allowed). */
  combos: readonly (readonly EffectKey[])[];
  /** Scenes offered by this profile that can run now (in display order). */
  presets: readonly ScenePreset[];
  /** Scenes of this profile waiting for a planned effect (shown as unavailable, never applied). */
  unavailablePresets: readonly ScenePreset[];
  /** Default scene id ('' for the open profile). */
  defaultScene: string;
  /** Same as defaultScene (kept for existing callers). */
  defaultPreset: string;
  budget: SceneBudget;
  /** Planned effects this wallpaper should get one day (never activated). */
  planned: readonly string[];
}

export interface ProfileSpec {
  id: string; name: string; season: Season; environment: string;
  compatible: readonly EffectKey[];
  combos: readonly (readonly EffectKey[])[];
  defaultScene: string;
  budget?: Partial<SceneBudget>;
  /** Per-scene effect overrides for this profile's wallpapers. */
  sceneParams?: Readonly<Record<string, SceneEffects>>;
  planned?: readonly string[];
}

const DEFAULT_BUDGET: SceneBudget = { maxActive: 2, maxFalling: 1, maxAmbient: 2, costCap: HARD_COST_CAP, particleScale: 1 };

function mergeEffects(base: SceneEffects, over: SceneEffects | undefined): SceneEffects {
  if (!over) return base;
  const out: SceneEffects = { ...base };
  for (const k of Object.keys(over) as EffectKey[]) out[k] = { ...(base[k] ?? {}), ...over[k] };
  return out;
}

function resolveScenes(spec: ProfileSpec, defs: readonly SceneDef[]): { presets: ScenePreset[]; unavailable: ScenePreset[] } {
  const presets: ScenePreset[] = [], unavailable: ScenePreset[] = [];
  for (const d of defs) {
    if (!d.profiles.includes(spec.id)) continue;
    const effects = mergeEffects(d.effects, spec.sceneParams?.[d.id]);
    const planned = [...(d.planned ?? []), ...Object.keys(effects).filter(k => !isAvailableEffect(k))];
    const p: ScenePreset = {
      id: d.id, label: d.name, name: d.name, effects, intensity: d.intensity, budget: d.budget,
      allowsMultipleFalling: d.allowsMultipleFalling === true, sleet: d.sleet === true,
      profiles: d.profiles, available: planned.length === 0, planned,
    };
    (p.available ? presets : unavailable).push(p);
  }
  return { presets, unavailable };
}

/** Build a profile from its spec and the scene data (exported for tests with fixture data). */
export function defineProfile(spec: ProfileSpec, defs: readonly SceneDef[] = SCENE_DEFS): SceneProfile {
  const { presets, unavailable } = resolveScenes(spec, defs);
  const budget = { ...DEFAULT_BUDGET, ...spec.budget };
  const defaultScene = presets.some(p => p.id === spec.defaultScene) ? spec.defaultScene : (presets[0]?.id ?? '');
  return {
    id: spec.id, name: spec.name, season: spec.season, environment: spec.environment,
    compatible: spec.compatible.filter(isAvailableEffect), combos: spec.combos,
    presets, unavailablePresets: unavailable, defaultScene, defaultPreset: defaultScene,
    budget, planned: spec.planned ?? [],
  };
}

export const SCENE_PROFILES: readonly SceneProfile[] = [
  defineProfile({
    id: 'winter-night', name: 'Winter Night', season: 'winter', environment: 'snowy night',
    compatible: ['snow', 'starfall'],
    combos: [['snow', 'starfall']],
    defaultScene: 'winter-night',
  }),
  defineProfile({
    id: 'rainy-autumn', name: 'Rainy Autumn', season: 'autumn', environment: 'rain and falling leaves',
    compatible: ['rain', 'autumnLeaves', 'starfall'],
    // Rain + Leaves is two falling effects: allowed only because the
    // 'Rain + Autumn Leaves' scene explicitly permits it (enforce.ts).
    combos: [['rain', 'autumnLeaves'], ['rain', 'starfall']],
    defaultScene: 'rainy-autumn-rain',
  }),
  defineProfile({
    id: 'rainy-city', name: 'Rainy City Night', season: 'any', environment: 'city rain at night',
    compatible: ['rain', 'starfall'],
    combos: [['rain'], ['starfall']],
    defaultScene: 'rainy-city-rain',
    budget: { maxActive: 1 },
    sceneParams: { 'starfall-sky': { starfall: { mode: 'gentle', intensity: 28, brightness: 60 } } },
  }),
  defineProfile({
    id: 'sunny-autumn', name: 'Golden Autumn', season: 'autumn', environment: 'sunny countryside',
    compatible: ['autumnLeaves', 'pollen'],
    combos: [['autumnLeaves', 'pollen']],
    defaultScene: 'autumn-leaves',
  }),
  defineProfile({
    id: 'spring-blossom', name: 'Spring Blossom', season: 'spring', environment: 'blossom by moonlit water',
    compatible: ['sakura', 'pollen', 'fireflies'],
    combos: [['sakura', 'pollen'], ['sakura', 'fireflies']],
    defaultScene: 'spring-petals',
  }),
  defineProfile({
    id: 'summer-night', name: 'Summer Night', season: 'summer', environment: 'forest at night',
    compatible: ['fireflies', 'starfall', 'rain'],
    combos: [['fireflies', 'starfall'], ['rain']],
    defaultScene: 'summer-fireflies',
  }),
  defineProfile({
    id: 'summer-evening', name: 'Summer Evening', season: 'summer', environment: 'golden-hour landscape',
    compatible: ['fireflies', 'pollen'],
    combos: [['pollen', 'fireflies']],
    defaultScene: 'evening-glow',
  }),
  // ── TASK 047 imports ──
  defineProfile({
    // Profile id kept stable for saved per-profile scene choices; the wallpaper is a lakeside night.
    id: 'summer-campfire', name: 'Summer Lakeside', season: 'summer', environment: 'lakeside cabin at night',
    compatible: ['fireflies', 'starfall'],
    combos: [['fireflies', 'starfall']],
    defaultScene: 'summer-sky',
  }),
  defineProfile({
    id: 'coastal-night', name: 'Coastal Night', season: 'any', environment: 'moonlit sea and island',
    compatible: ['starfall', 'fireflies', 'rain'],
    combos: [['starfall', 'fireflies'], ['rain']],
    defaultScene: 'starfall-sky',
  }),
  defineProfile({
    id: 'coastal-sunset', name: 'Coastal Sunset', season: 'summer', environment: 'golden-hour coast and city',
    compatible: ['pollen', 'fireflies'],
    combos: [['pollen', 'fireflies']],
    defaultScene: 'sunset-haze',
  }),
  defineProfile({
    id: 'misty-morning', name: 'Misty Morning', season: 'spring', environment: 'mountain mist',
    compatible: ['pollen', 'sakura'],
    combos: [['pollen'], ['sakura']],
    defaultScene: 'morning-pollen',
    budget: { maxActive: 1 },
  }),
];

/** Open combinations: any single effect, or any pair that is not two falling effects or an exclusive pair. */
function openCombos(): EffectKey[][] {
  const keys = EFFECT_KEYS.filter(isAvailableEffect);
  const out: EffectKey[][] = keys.map(k => [k]);
  for (let i = 0; i < keys.length; i++) for (let j = i + 1; j < keys.length; j++) {
    const a = keys[i], b = keys[j];
    if (isFalling(a) && isFalling(b)) continue;
    if (EXCLUSIVE_PAIRS.some(([x, y]) => (x === a && y === b) || (x === b && y === a))) continue;
    out.push([a, b]);
  }
  return out;
}

/** Any wallpaper without its own profile (or no ATMOS wallpaper at all). */
export const OPEN_PROFILE: SceneProfile = {
  id: 'open', name: 'Open', season: 'any', environment: 'any wallpaper',
  compatible: EFFECT_KEYS.filter(isAvailableEffect),
  combos: openCombos(),
  presets: [], unavailablePresets: [],
  defaultScene: '', defaultPreset: '',
  budget: { ...DEFAULT_BUDGET },
  planned: [],
};

export function profileById(id: string): SceneProfile {
  return SCENE_PROFILES.find(p => p.id === id) ?? OPEN_PROFILE;
}

/**
 * Profile of the wallpaper on the desktop (null = no ATMOS wallpaper → open profile).
 * Explicit assignment first; a wallpaper without one is classified from its
 * metadata when given (category, tags); anything else gets the open profile.
 */
export function profileForWallpaper(wallpaperId: string | null | undefined, meta?: WallpaperMeta | null): SceneProfile {
  if (!wallpaperId) return OPEN_PROFILE;
  // The user's own wallpapers carry the effects they chose (runtime registry, wallpaperProfiles.ts; userEffects.ts).
  const custom = WALLPAPER_SCENES[wallpaperId] ? undefined : runtimeCustomProfile(wallpaperId);
  if (custom) return custom;
  const id = WALLPAPER_SCENES[wallpaperId] ?? runtimeWallpaperProfile(wallpaperId) ?? (meta ? classifyWallpaper(meta) : null);
  return id ? profileById(id) : OPEN_PROFILE;
}

/** Find an available scene by id (in any profile). */
export function findScenePreset(presetId: string): { profile: SceneProfile; preset: ScenePreset } | null {
  for (const profile of SCENE_PROFILES) {
    const preset = profile.presets.find(p => p.id === presetId);
    if (preset) return { profile, preset };
  }
  return null;
}

/** An available scene of this profile, or null (unknown, obsolete, unavailable, or another profile's). */
export function sceneInProfile(profile: SceneProfile, sceneId: string | null | undefined): ScenePreset | null {
  if (!sceneId) return null;
  return profile.presets.find(p => p.id === sceneId) ?? null;
}

/** Enabled effects of a scene, in EFFECT_KEYS order. */
export function sceneEffectKeys(preset: Pick<ScenePreset, 'effects'>): EffectKey[] {
  return EFFECT_KEYS.filter(k => preset.effects[k] && preset.effects[k]!.enabled !== false);
}
