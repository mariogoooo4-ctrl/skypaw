/**
 * Effect registry — the Scene Engine's knowledge about each effect.
 *
 * Every effect ATMOS can render is listed here with its kind and its relative
 * cost. The scene rules use the kind ("one primary falling effect at a time")
 * and the cost (scene performance budget). Effects that exist only as a plan
 * are listed separately: profiles and scenes may mention them, but nothing can
 * ever activate them (they have no key in EffectsState and no renderer).
 */
import { EFFECT_KEYS, EFFECT_LABELS, type EffectKey } from '../data/effectsState.ts';

/**
 * falling = a primary precipitation layer (snow, rain, leaves, petals);
 * ambient = a light accent (fireflies, starfall, pollen).
 */
export type EffectKind = 'falling' | 'ambient';

export interface EffectInfo {
  key: EffectKey;
  label: string;
  kind: EffectKind;
  /**
   * Relative runtime cost, from the TASK 040/041 measurements at 3840×2400:
   * Rain (two full-screen 4K layers) 3, Snow (physics + its own canvas) and
   * Autumn Leaves (own canvas) 2, ambient effects (one shared canvas) 1.
   */
  cost: number;
}

export const EFFECT_REGISTRY: Readonly<Record<EffectKey, EffectInfo>> = {
  snow:         { key: 'snow',         label: EFFECT_LABELS.snow.label,         kind: 'falling', cost: 2 },
  rain:         { key: 'rain',         label: EFFECT_LABELS.rain.label,         kind: 'falling', cost: 3 },
  sakura:       { key: 'sakura',       label: EFFECT_LABELS.sakura.label,       kind: 'falling', cost: 1 },
  autumnLeaves: { key: 'autumnLeaves', label: EFFECT_LABELS.autumnLeaves.label, kind: 'falling', cost: 2 },
  pollen:       { key: 'pollen',       label: EFFECT_LABELS.pollen.label,       kind: 'ambient', cost: 1 },
  fireflies:    { key: 'fireflies',    label: EFFECT_LABELS.fireflies.label,    kind: 'ambient', cost: 1 },
  starfall:     { key: 'starfall',     label: EFFECT_LABELS.starfall.label,     kind: 'ambient', cost: 1 },
};

/**
 * Effects that are planned but not implemented. A profile or scene may list
 * them (so the data can describe a wallpaper's intended look), but they are
 * reported as unavailable and never activated. Empty today: every effect the
 * TASK 043 profiles call for exists (Campfire Embers was removed in TASK 050).
 */
export const PLANNED_EFFECTS: readonly string[] = [];

/** No scene or profile may exceed this total cost (Rain + Autumn Leaves = 5). */
export const HARD_COST_CAP = 5;

export function isEffectKey(x: unknown): x is EffectKey {
  return typeof x === 'string' && (EFFECT_KEYS as readonly string[]).includes(x);
}

/** Implemented and renderable (planned or unknown ids are not). */
export function isAvailableEffect(x: unknown): x is EffectKey {
  return isEffectKey(x);
}

export const isFalling = (k: EffectKey): boolean => EFFECT_REGISTRY[k].kind === 'falling';
export const isAmbient = (k: EffectKey): boolean => EFFECT_REGISTRY[k].kind === 'ambient';

export function costOf(set: readonly EffectKey[]): number {
  return set.reduce((s, k) => s + EFFECT_REGISTRY[k].cost, 0);
}

/**
 * Pairs that never run together unless a scene explicitly defines them
 * (e.g. Rain + Snow only in a dedicated sleet scene, which none defines yet).
 */
export const EXCLUSIVE_PAIRS: readonly (readonly [EffectKey, EffectKey])[] = [['rain', 'snow']];
