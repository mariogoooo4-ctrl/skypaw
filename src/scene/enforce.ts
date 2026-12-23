/**
 * Central scene enforcement — applied by the settings store (main window) to
 * every change, so no UI path (Effects page, Quick Controls, presets, seasons,
 * saved configurations, restored settings) can run an invalid combination.
 *
 * A set of running effects is allowed by a profile when (validateCombination):
 *   1. every effect is implemented and compatible with the wallpaper's profile;
 *   2. it fits the budget: count ≤ maxActive (never > HARD_MAX_ACTIVE),
 *      accents ≤ maxAmbient, total cost ≤ costCap (never > HARD_COST_CAP);
 *   3. at most one falling effect, unless a scene of this profile explicitly
 *      permits that combination (allowsMultipleFalling);
 *   4. exclusive pairs (Rain + Snow) only inside a scene marked `sleet`;
 *   5. two or more effects must fit inside one of the profile's combinations.
 *
 * When a change produces a set that is not allowed, the largest allowed subset
 * is kept, preferring the effects the user has just enabled, then the ones
 * that were already running. Returns the input object unchanged when nothing
 * has to change (no update loops).
 */
import {
  EFFECT_KEYS, SNOW_MODES, RAIN_MODES, SAKURA_MODES, FIREFLY_MODES, STARFALL_MODES, POLLEN_MODES, AUTUMN_MODES,
  type EffectConfig, type EffectKey, type EffectsState,
} from '../data/effectsState.ts';
import { EXCLUSIVE_PAIRS, HARD_COST_CAP, costOf, isAmbient, isAvailableEffect, isFalling } from './effectRegistry.ts';
import { sceneEffectKeys, type SceneProfile, type ScenePreset } from './profiles.ts';

/** No profile may ever run more effects than this at once. */
export const HARD_MAX_ACTIVE = 3;

export type CombinationProblem =
  | 'unavailable' | 'incompatible' | 'too-many' | 'too-many-ambient' | 'over-cost'
  | 'multiple-falling' | 'exclusive-pair' | 'not-a-combination';

export function activeEffects(s: EffectsState): EffectKey[] {
  return EFFECT_KEYS.filter(k => s[k]?.enabled);
}

const within = (set: readonly EffectKey[], superset: readonly EffectKey[]) => set.every(k => superset.includes(k));

/** Every rule the set breaks in this profile (empty = allowed). */
export function validateCombination(set: readonly string[], profile: SceneProfile): CombinationProblem[] {
  const problems: CombinationProblem[] = [];
  if (!set.every(isAvailableEffect)) return ['unavailable'];
  const keys = set as readonly EffectKey[];
  if (!keys.every(k => profile.compatible.includes(k))) problems.push('incompatible');
  if (keys.length > Math.min(profile.budget.maxActive, HARD_MAX_ACTIVE)) problems.push('too-many');
  if (keys.filter(isAmbient).length > profile.budget.maxAmbient) problems.push('too-many-ambient');
  if (costOf(keys) > Math.min(profile.budget.costCap, HARD_COST_CAP)) problems.push('over-cost');
  const falling = keys.filter(isFalling);
  if (falling.length > profile.budget.maxFalling
    && !profile.presets.some(p => p.allowsMultipleFalling && within(keys, sceneEffectKeys(p)))) problems.push('multiple-falling');
  for (const [a, b] of EXCLUSIVE_PAIRS) {
    if (keys.includes(a) && keys.includes(b) && !profile.presets.some(p => p.sleet && within(keys, sceneEffectKeys(p)))) problems.push('exclusive-pair');
  }
  if (keys.length >= 2 && !profile.combos.some(c => within(keys, c))) problems.push('not-a-combination');
  return problems;
}

/** Is this exact set of effects allowed by the profile? */
export function isAllowedCombination(set: readonly EffectKey[], profile: SceneProfile): boolean {
  return validateCombination(set, profile).length === 0;
}

function withDisabled(s: EffectsState, keys: readonly EffectKey[]): EffectsState {
  if (keys.length === 0) return s;
  const out = { ...s };
  for (const k of keys) out[k] = { ...out[k], enabled: false };
  return out;
}

/** Largest allowed subset: most freshly enabled effects first, then most of the running ones. */
function bestSubset(cands: readonly EffectKey[], fresh: ReadonlySet<EffectKey>, profile: SceneProfile): EffectKey[] {
  let best: EffectKey[] = [], bestScore = -1;
  const n = cands.length;
  for (let mask = (1 << n) - 1; mask >= 1; mask--) {
    const set = cands.filter((_, i) => mask & (1 << i));
    const nFresh = set.filter(k => fresh.has(k)).length;
    const score = nFresh * 100 + (set.length - nFresh);
    if (score <= bestScore) continue;
    if (!isAllowedCombination(set, profile)) continue;
    best = set; bestScore = score;
  }
  return best;
}

export function enforceScene(next: EffectsState, prev: EffectsState | null, profile: SceneProfile): EffectsState {
  const active = activeEffects(next);
  if (isAllowedCombination(active, profile)) return next;
  const before = new Set(prev ? activeEffects(prev) : []);
  const cands = active.filter(k => profile.compatible.includes(k));
  const fresh = new Set(cands.filter(k => !before.has(k)));
  const keep = bestSubset(cands, fresh, profile);
  return withDisabled(next, active.filter(k => !keep.includes(k)));
}

const MODE_TABLES: Record<EffectKey, Record<string, Partial<EffectConfig>>> = {
  snow: SNOW_MODES, rain: RAIN_MODES, sakura: SAKURA_MODES, fireflies: FIREFLY_MODES,
  starfall: STARFALL_MODES, pollen: POLLEN_MODES, autumnLeaves: AUTUMN_MODES,
};

/**
 * The motion "look" a scene defines. Taken from the scene's mode, then the
 * scene's own values, so a scene always looks the same (e.g. Snow + Starfall
 * after Blizzard does not keep Blizzard's wind). Everything else (accumulation,
 * drift depth, droplets, cursor, pause-over-large-windows…) stays the user's.
 */
const LOOK_FIELDS: readonly (keyof EffectConfig)[] = [
  'intensity', 'speed', 'windStrength', 'windDirection', 'glowIntensity', 'glowSize', 'trailLength', 'brightness',
];

function sceneLook(k: EffectKey, patch: Partial<EffectConfig>): Partial<EffectConfig> {
  const mode = typeof patch.mode === 'string' ? MODE_TABLES[k][patch.mode] : undefined;
  const look: Partial<EffectConfig> = {};
  if (mode) for (const f of LOOK_FIELDS) if (mode[f] !== undefined) (look as Record<string, unknown>)[f] = mode[f];
  return { ...look, ...patch };
}

/** Apply a scene preset: its effects on (with its look), everything else off; then enforce. */
export function applyScenePreset(state: EffectsState, preset: ScenePreset, profile: SceneProfile): EffectsState {
  if (preset.available === false) return state;
  const out = { ...state };
  for (const k of EFFECT_KEYS) {
    const patch = preset.effects[k];
    out[k] = patch ? { ...out[k], ...sceneLook(k, patch), enabled: patch.enabled !== false } : (out[k].enabled ? { ...out[k], enabled: false } : out[k]);
  }
  return enforceScene(out, null, profile);
}
