/**
 * Effects of the user's own wallpapers (Add wallpaper / Edit): which effects play over the
 * picture, each at its own amount. Pure data and rules; no React, no Tauri.
 *
 * Everything is derived from the Scene Engine, so the picker never offers what the engine
 * cannot run:
 *   • the effects that suit a season are the effects of that season's scene profiles
 *     (profiles.ts), the season's default profile first; "Any season" uses the profiles
 *     that belong to no season (city rain, the coast at night);
 *   • a season's recommended effects are its default profile's default scene, at that
 *     scene's amounts (the same starting point the creator offered in 1.1.0);
 *   • a set of effects may run together when it follows the engine's rules (enforce.ts):
 *     at most two at once (the default budget), one falling effect at a time unless a scene
 *     explicitly lets two fall together (Rain + Autumn Leaves), never an exclusive pair
 *     (Rain + Snow, no sleet scene exists), within the cost cap.
 *
 * On the desktop the picks become a small scene profile of their own (userEffectsProfile):
 * the chosen mix is its default look, and each picked effect on its own is another look, so
 * the hero, Quick Controls and the Amount control work as they do for the built-in pictures.
 *
 * 1.1.0 stored a scene profile and a look (profileId, lookId) instead: picksFromLegacy turns
 * them into the effects that look played, at the look's amounts.
 */
import { EFFECT_KEYS, EFFECT_LABELS, type EffectKey } from '../data/effectsState.ts';
import { amountPatch, isAmountLevel, levelOfMode, type AmountLevel } from '../data/amount.ts';
import { EXCLUSIVE_PAIRS, HARD_COST_CAP, costOf, isAvailableEffect, isEffectKey, isFalling } from './effectRegistry.ts';
import { SCENE_DEFS, type SceneDef } from './scenes.ts';
import { SCENE_PROFILES, defineProfile, profileById, sceneEffectKeys, sceneInProfile, type SceneProfile, type ScenePreset } from './profiles.ts';
import { HIDDEN_LOOKS, lookIdOf } from './looks.ts';

/** A season the user can give their picture ('any': no season). */
export type PickSeason = 'winter' | 'spring' | 'summer' | 'autumn' | 'any';

/** One chosen effect and how much of it. */
export interface EffectPick { key: EffectKey; level: AmountLevel }

/** Most effects at once (the engine's default budget, profiles.ts). */
export const MAX_PICKS = 2;

/** "No effects": the profile a picture without effects uses (the open profile, as in 1.1.0). */
export const NO_EFFECTS_PROFILE = 'open';

/** Season → the profile the creator starts from (its default scene is the recommendation). */
const SEASON_DEFAULT_PROFILE: Readonly<Record<PickSeason, string | null>> = {
  winter: 'winter-night', spring: 'spring-blossom', summer: 'summer-night', autumn: 'sunny-autumn', any: null,
};

/** Friendly names in the picker (the engine's own labels, as in Settings › Fine-tune). */
export const effectName = (k: EffectKey): string => EFFECT_LABELS[k].label;

const inOrder = (keys: Iterable<EffectKey>): EffectKey[] => { const s = new Set(keys); return EFFECT_KEYS.filter(k => s.has(k)); };

// ── Which effects suit a season ──────────────────────────────────────────────

/** The effects that suit a season, best first: the default profile's, then the other profiles' of that season. */
export function seasonEffects(season: PickSeason): EffectKey[] {
  const profiles = SCENE_PROFILES.filter(p => p.season === season);
  const first = SEASON_DEFAULT_PROFILE[season];
  profiles.sort((a, b) => (a.id === first ? -1 : b.id === first ? 1 : 0));
  const out: EffectKey[] = [];
  for (const p of profiles) for (const k of p.compatible) if (isAvailableEffect(k) && !out.includes(k)) out.push(k);
  return out;
}

/** Every effect the engine can run that does not suit the season ("Show all effects"). */
export function otherEffects(season: PickSeason): EffectKey[] {
  const fit = seasonEffects(season);
  return EFFECT_KEYS.filter(k => isAvailableEffect(k) && !fit.includes(k));
}

/** A scene's effects with the amount each one plays at. */
function picksOfScene(scene: Pick<ScenePreset, 'effects'>, heavy = false): EffectPick[] {
  return sceneEffectKeys(scene).map(key => ({ key, level: heavy ? 'heavy' : levelOfMode(key, scene.effects[key]?.mode) ?? 'medium' }));
}

/** What the creator starts with for a season: its default profile's default look ("Any season": no effects). */
export function recommendedPicks(season: PickSeason): EffectPick[] {
  const pid = SEASON_DEFAULT_PROFILE[season];
  if (!pid) return [];
  const p = profileById(pid);
  const scene = sceneInProfile(p, p.defaultScene) ?? p.presets[0];
  return scene ? picksOfScene(scene) : [];
}

// ── Which effects may run together ───────────────────────────────────────────

export type PickProblem = 'too-many' | 'rain-snow' | 'two-falling' | 'over-cost' | 'unavailable';

const within = (set: readonly EffectKey[], sup: readonly EffectKey[]) => set.every(k => sup.includes(k));
/** A scene that explicitly lets these falling effects run together (Rain + Autumn Leaves). */
const fallingTogether = (keys: readonly EffectKey[]) => SCENE_DEFS.some(d => d.allowsMultipleFalling && !d.planned?.length && within(keys, Object.keys(d.effects) as EffectKey[]));
const sleetScene = (keys: readonly EffectKey[]) => SCENE_DEFS.some(d => d.sleet && within(keys, Object.keys(d.effects) as EffectKey[]));

/** The first engine rule this set of effects breaks, or null when it may run. */
export function pickProblem(keys: readonly EffectKey[]): PickProblem | null {
  if (!keys.every(isAvailableEffect)) return 'unavailable';
  if (keys.length > MAX_PICKS) return 'too-many';
  for (const [a, b] of EXCLUSIVE_PAIRS) if (keys.includes(a) && keys.includes(b) && !sleetScene(keys)) return 'rain-snow';
  if (keys.filter(isFalling).length > 1 && !fallingTogether(keys)) return 'two-falling';
  if (costOf(keys) > HARD_COST_CAP) return 'over-cost';
  return null;
}

/** Why `key` cannot be added to the picks (a short reason for the tile), or null when it can. */
export function addReason(picks: readonly EffectPick[], key: EffectKey): string | null {
  if (picks.some(p => p.key === key)) return null;
  const keys = [...picks.map(p => p.key), key];
  const problem = pickProblem(keys);
  if (!problem) return null;
  const other = picks.find(p => isFalling(p.key) && p.key !== key);
  switch (problem) {
    case 'too-many': return 'Two at most: turn one off first';
    case 'rain-snow': return 'Rain and snow don’t fall together';
    case 'two-falling': return other ? `One falling effect at a time (${effectName(other.key)} is on)` : 'One falling effect at a time';
    case 'over-cost': return 'Too heavy together';
    default: return 'Not available';
  }
}

/** Picks in display order, each effect once, valid levels, cut to the first allowed set (stored data is never trusted). */
export function cleanPicks(raw: unknown): EffectPick[] {
  if (!Array.isArray(raw)) return [];
  const out: EffectPick[] = [];
  for (const x of raw) {
    if (!x || typeof x !== 'object') continue;
    const { key, level } = x as Record<string, unknown>;
    if (!isEffectKey(key) || !isAvailableEffect(key) || out.some(p => p.key === key)) continue;
    const pick: EffectPick = { key, level: isAmountLevel(level) ? level : 'medium' };
    if (!pickProblem([...out.map(p => p.key), pick.key])) out.push(pick);
  }
  const keys = inOrder(out.map(p => p.key));
  return keys.map(k => out.find(p => p.key === k)!);
}

/** Turn an effect on (at Medium, or `level`) or off. Unchanged (same array) when it may not be added. */
export function togglePick(picks: readonly EffectPick[], key: EffectKey, level: AmountLevel = 'medium'): EffectPick[] {
  if (picks.some(p => p.key === key)) return picks.filter(p => p.key !== key);
  if (addReason(picks, key)) return picks as EffectPick[];
  return cleanPicks([...picks, { key, level }]);
}

/** Change one effect's amount. */
export function setPickLevel(picks: readonly EffectPick[], key: EffectKey, level: AmountLevel): EffectPick[] {
  return picks.map(p => (p.key === key ? { key, level } : p));
}

/**
 * The season changed: start from the new season's recommended effects, keeping the earlier
 * picks that suit the new season (with their amounts), as many as may run together.
 */
export function reseasonPicks(picks: readonly EffectPick[], season: PickSeason): EffectPick[] {
  const fit = seasonEffects(season);
  const kept = picks.filter(p => fit.includes(p.key));
  const out: EffectPick[] = [];
  for (const p of [...kept, ...recommendedPicks(season)]) {
    if (out.some(x => x.key === p.key) || addReason(out, p.key)) continue;
    out.push(p);
  }
  return cleanPicks(out);
}

export const samePicks = (a: readonly EffectPick[], b: readonly EffectPick[]): boolean =>
  a.length === b.length && a.every(p => b.some(q => q.key === p.key && q.level === p.level));

/** "Snow + Starfall", "Autumn Leaves + Starfall" (the falling effect first, as the built-in looks are named), or "No effects". */
export function picksName(picks: readonly EffectPick[]): string {
  const ordered = [...picks].sort((a, b) => Number(isFalling(b.key)) - Number(isFalling(a.key)));
  return ordered.length ? ordered.map(p => effectName(p.key)).join(' + ') : 'No effects';
}

// ── 1.1.0 records (profileId, lookId) ────────────────────────────────────────

/** The effects a 1.1.0 record played: its look (or its profile's default look) at that look's amounts; none for "No effects". */
export function picksFromLegacy(profileId: unknown, lookId: unknown): EffectPick[] {
  if (typeof profileId !== 'string' || profileId === NO_EFFECTS_PROFILE) return [];
  const profile = profileById(profileId);
  if (profile.id !== profileId) return [];
  const id = typeof lookId === 'string' && lookId ? lookId : null;
  const look = (id ? sceneInProfile(profile, lookIdOf(id)) : null) ?? sceneInProfile(profile, profile.defaultScene) ?? profile.presets[0] ?? null;
  if (!look) return [];
  return cleanPicks(picksOfScene(look, !!id && id in HIDDEN_LOOKS && look.id === HIDDEN_LOOKS[id].base));
}

/**
 * The 1.1.0 fields for a set of picks, kept in step so an older Skypaw still shows something
 * close: the built-in look with exactly these effects (the season's profiles first), else a
 * profile that can run them all, else "No effects".
 */
export function legacyFields(picks: readonly EffectPick[], season: PickSeason): { profileId: string; lookId: string | null } {
  const keys = inOrder(picks.map(p => p.key));
  if (!keys.length) return { profileId: NO_EFFECTS_PROFILE, lookId: null };
  const ordered = [...SCENE_PROFILES].sort((a, b) => Number(b.season === season) - Number(a.season === season));
  for (const p of ordered) {
    const look = p.presets.find(s => { const k = sceneEffectKeys(s); return k.length === keys.length && within(k, keys); });
    if (look) return { profileId: p.id, lookId: lookIdOf(look.id) };
  }
  const p = ordered.find(x => within(keys, x.compatible) && (keys.length < 2 || x.combos.some(c => within(keys, c))));
  return p ? { profileId: p.id, lookId: null } : { profileId: NO_EFFECTS_PROFILE, lookId: null };
}

// ── On the desktop: the picks as a scene profile ─────────────────────────────

/** Looks of a user's own picture have ids "my-<effect>[-<effect>]" (sceneState.ts keeps them in the saved selection). */
const sceneIdOf = (keys: readonly EffectKey[]) => `my-${keys.join('-')}`;

/**
 * The scene profile of one of the user's pictures with effects. Its id names the effect set, so
 * editing the effects is a profile change and the engine re-resolves what runs (App.tsx).
 * Looks: the chosen mix first (the default), then each effect on its own.
 */
export function userEffectsProfile(wallpaperId: string, picks: readonly EffectPick[], season: PickSeason): SceneProfile {
  const clean = cleanPicks(picks);
  const keys = clean.map(p => p.key);
  const id = `own:${wallpaperId}:${keys.join('+')}`;
  const scene = (set: readonly EffectPick[]): SceneDef => ({
    id: sceneIdOf(set.map(p => p.key)),
    name: picksName(set),
    profiles: [id],
    effects: Object.fromEntries(set.map(p => [p.key, { enabled: true, ...amountPatch(p.key, p.level) }])),
    intensity: set.some(p => p.level === 'heavy') ? 'intense' : set.every(p => p.level === 'light') ? 'calm' : 'moderate',
    budget: { costCap: Math.max(1, costOf(set.map(p => p.key))), particleScale: 1 },
    allowsMultipleFalling: set.filter(p => isFalling(p.key)).length > 1,
  });
  const defs = clean.length ? [scene(clean), ...(clean.length > 1 ? clean.map(p => scene([p])) : [])] : [];
  return defineProfile({
    id, name: 'Your effects', season, environment: 'your own picture',
    compatible: keys, combos: keys.length ? [keys] : [], defaultScene: defs[0]?.id ?? '',
  }, defs);
}
