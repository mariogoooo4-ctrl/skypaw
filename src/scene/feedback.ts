/**
 * Plain-language feedback for the scene rules (TASK 048).
 *
 * When the user turns an effect on and the scene engine has to switch another
 * one off (enforce.ts keeps every combination valid), the UI explains what
 * happened and why instead of silently changing other toggles.
 */
import { EFFECT_KEYS, EFFECT_LABELS, type EffectKey, type EffectsState } from '../data/effectsState.ts';
import { activeEffects, validateCombination, type CombinationProblem } from './enforce.ts';
import type { SceneProfile } from './profiles.ts';

const REASON: Record<CombinationProblem, (p: SceneProfile) => string> = {
  'unavailable': () => 'that effect is not available yet',
  'incompatible': p => `it is not part of the ${p.name} scenes`,
  'too-many': p => `this wallpaper runs up to ${p.budget.maxActive} effect${p.budget.maxActive === 1 ? '' : 's'} at a time`,
  'too-many-ambient': () => 'only a limited number of accent effects can run together',
  'over-cost': () => 'together they would exceed the performance budget',
  'multiple-falling': () => 'only one falling effect runs at a time unless a scene combines them',
  'exclusive-pair': () => 'Rain and Snow never run together',
  'not-a-combination': p => `that pair is not one of the ${p.name} combinations`,
};

const name = (k: EffectKey) => EFFECT_LABELS[k]?.label ?? k;
const list = (ks: readonly EffectKey[]) => ks.length <= 1 ? ks.map(name).join('') : `${ks.slice(0, -1).map(name).join(', ')} and ${name(ks[ks.length - 1])}`;

/**
 * Why `result` differs from what was `requested` (null when nothing had to change).
 * `prev` is the state before the request.
 */
export function explainChange(prev: EffectsState, requested: EffectsState, result: EffectsState, profile: SceneProfile): string | null {
  const want = activeEffects(requested), got = activeEffects(result);
  const dropped = want.filter(k => !got.includes(k));
  if (dropped.length === 0) return null;
  const problems = validateCombination(want, profile);
  const why = problems.length ? REASON[problems[0]](profile) : 'the scene rules do not allow that combination';
  const before = new Set(activeEffects(prev));
  const turnedOff = dropped.filter(k => before.has(k));
  const refused = dropped.filter(k => !before.has(k));
  const parts: string[] = [];
  if (turnedOff.length) parts.push(`${list(turnedOff)} ${turnedOff.length === 1 ? 'was' : 'were'} turned off`);
  if (refused.length) parts.push(`${list(refused)} could not start`);
  return `${parts.join('; ')}: ${why}.`;
}

/** Effects a request switched on that survived enforcement (for tests and announcements). */
export function startedBy(prev: EffectsState, result: EffectsState): EffectKey[] {
  return EFFECT_KEYS.filter(k => result[k]?.enabled && !prev[k]?.enabled);
}
