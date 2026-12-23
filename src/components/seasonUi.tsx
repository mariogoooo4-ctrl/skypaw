/** Season presentation shared by the main window and Quick Controls (TASK 050). */
import type { ComponentType } from 'react';
import { IconAutumn, IconFirefly, IconPollen, IconRain, IconSpring, IconStarfall, IconSummer, IconWinter } from './Icons';
import type { SeasonKey } from '../scene/seasonExperience';
import { EFFECT_LABELS, EFFECT_KEYS, type EffectKey, type EffectsState } from '../data/effectsState';

export const SEASON_UI: Readonly<Record<SeasonKey, { Icon: ComponentType<{ className?: string; size?: number }>; accent: string }>> = {
  winter: { Icon: IconWinter, accent: '#9ad4ff' },
  spring: { Icon: IconSpring, accent: '#ffadd2' },
  summer: { Icon: IconSummer, accent: '#ffd27a' },
  autumn: { Icon: IconAutumn, accent: '#ffa36b' },
};

/** Names of the running effects, in display order ("Snow · Starfall"). */
export function runningEffectNames(s: EffectsState): string[] {
  return EFFECT_KEYS.filter(k => s[k].enabled).map(k => EFFECT_LABELS[k].label);
}

/** One line-icon per effect (TASK 051), drawn in the same style as the navigation icons. */
export const EFFECT_ICON: Readonly<Record<EffectKey, ComponentType<{ className?: string; size?: number }>>> = {
  snow: IconWinter, rain: IconRain, sakura: IconSpring, pollen: IconPollen,
  fireflies: IconFirefly, starfall: IconStarfall, autumnLeaves: IconAutumn,
};

/** The seasons whose default experiences use an effect (TASK 050 season-first mapping). */
export const EFFECT_SEASONS: Readonly<Record<EffectKey, readonly SeasonKey[]>> = {
  snow: ['winter'], starfall: ['winter', 'summer'], sakura: ['spring'], pollen: ['spring'],
  fireflies: ['summer'], rain: ['autumn'], autumnLeaves: ['autumn'],
};
