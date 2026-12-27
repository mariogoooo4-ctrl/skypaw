/**
 * Scene selection — which scene is active, persistence, and what happens when
 * the wallpaper (and so the profile) changes. Pure functions; the settings
 * store in App.tsx owns the state and other windows read the persisted copy.
 *
 * The effects themselves stay in the existing effects store
 * ('atmos-effects-state'); this only records the user's scene choice:
 *   selected  — the scene last chosen or matched (null = custom combination);
 *   byProfile — the last scene per profile, used when returning to a profile.
 * Pausing (tray / Quick Controls / large-window pause) never touches either,
 * so the scene survives pause and resume.
 */
import type { EffectKey, EffectsState } from '../data/effectsState.ts';
import { activeEffects, applyScenePreset, enforceScene, isAllowedCombination } from './enforce.ts';
import { sceneEffectKeys, sceneInProfile, type SceneProfile, type ScenePreset } from './profiles.ts';
import { sceneDefById } from './scenes.ts';

export const LS_SCENE = 'atmos-scene-state';

export interface SceneSelection {
  v: 1;
  selected: string | null;
  byProfile: Readonly<Record<string, string>>;
}

export const EMPTY_SELECTION: SceneSelection = { v: 1, selected: null, byProfile: {} };

/** A built-in scene, or a look of the user's own picture ("my-snow-starfall", userEffects.ts; checked against its profile on use). */
const OWN_SCENE_RE = /^my-[a-zA-Z]+(-[a-zA-Z]+)?$/;
const known = (id: unknown): id is string => typeof id === 'string' && (sceneDefById(id) !== undefined || OWN_SCENE_RE.test(id));

/** Tolerant parse: unknown, obsolete or malformed scene ids are dropped. */
export function parseSelection(raw: string | null | undefined): SceneSelection {
  if (!raw) return EMPTY_SELECTION;
  try {
    const p = JSON.parse(raw) as Partial<SceneSelection> | null;
    if (!p || typeof p !== 'object') return EMPTY_SELECTION;
    const byProfile: Record<string, string> = {};
    if (p.byProfile && typeof p.byProfile === 'object') {
      for (const [k, v] of Object.entries(p.byProfile)) if (known(v)) byProfile[k] = v;
    }
    return { v: 1, selected: known(p.selected) ? p.selected : null, byProfile };
  } catch { return EMPTY_SELECTION; }
}

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadSceneSelection(s: KV | null = store()): SceneSelection {
  try { return parseSelection(s?.getItem(LS_SCENE)); } catch { return EMPTY_SELECTION; }
}

export function persistSceneSelection(sel: SceneSelection, s: KV | null = store()): void {
  try { s?.setItem(LS_SCENE, JSON.stringify(sel)); } catch { /* ignore */ }
}

export type ActiveScene =
  | { kind: 'off' }
  | { kind: 'scene'; preset: ScenePreset }
  | { kind: 'custom'; effects: EffectKey[] };

const sameSet = (a: readonly EffectKey[], b: readonly EffectKey[]) => a.length === b.length && a.every(k => b.includes(k));

/**
 * The scene that is running: the selected scene if its effects are the ones
 * running, otherwise the first scene of the profile with exactly those effects,
 * otherwise a custom combination.
 */
export function activeSceneOf(effects: EffectsState, profile: SceneProfile, selectedId: string | null): ActiveScene {
  const act = activeEffects(effects);
  if (act.length === 0) return { kind: 'off' };
  const sel = sceneInProfile(profile, selectedId);
  if (sel && sameSet(sceneEffectKeys(sel), act)) return { kind: 'scene', preset: sel };
  const match = profile.presets.find(p => sameSet(sceneEffectKeys(p), act));
  return match ? { kind: 'scene', preset: match } : { kind: 'custom', effects: act };
}

/** Record an explicit scene choice. Same object when nothing changes. */
export function selectScene(sel: SceneSelection, profile: SceneProfile, sceneId: string): SceneSelection {
  if (sel.selected === sceneId && sel.byProfile[profile.id] === sceneId) return sel;
  return { v: 1, selected: sceneId, byProfile: { ...sel.byProfile, [profile.id]: sceneId } };
}

/**
 * Keep the selection in step with what is running (after any effect change):
 * a matching scene becomes the selection; a custom combination clears it;
 * "everything off" keeps the last choice. Same object when nothing changes.
 */
export function syncSelection(sel: SceneSelection, effects: EffectsState, profile: SceneProfile): SceneSelection {
  const a = activeSceneOf(effects, profile, sel.selected);
  if (a.kind === 'off') return sel;
  if (a.kind === 'custom') return sel.selected === null ? sel : { ...sel, selected: null };
  return selectScene(sel, profile, a.preset.id);
}

export interface SwitchResult {
  effects: EffectsState;
  selection: SceneSelection;
  /** Scene applied because the running one did not fit the new wallpaper (null = none). */
  applied: string | null;
}

/**
 * The wallpaper changed from one profile to another:
 *   - nothing running → nothing starts;
 *   - what is running is allowed by the new profile → it keeps running unchanged;
 *   - otherwise the new profile's last-used scene (or its default) replaces it,
 *     or, for a profile without scenes, the running set is trimmed to fit.
 */
export function resolveWallpaperSwitch(effects: EffectsState, sel: SceneSelection, from: SceneProfile, to: SceneProfile): SwitchResult {
  const act = activeEffects(effects);
  if (from.id === to.id || act.length === 0 || isAllowedCombination(act, to)) {
    const e = enforceScene(effects, effects, to);
    return { effects: e, selection: syncSelection(sel, e, to), applied: null };
  }
  const target = sceneInProfile(to, sel.byProfile[to.id]) ?? sceneInProfile(to, to.defaultScene);
  if (target) {
    const e = applyScenePreset(effects, target, to);
    return { effects: e, selection: selectScene(sel, to, target.id), applied: target.id };
  }
  const e = enforceScene(effects, effects, to);
  return { effects: e, selection: syncSelection(sel, e, to), applied: null };
}
