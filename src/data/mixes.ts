/**
 * "Save this mix" and the My mixes row (RC8, owner's decision §12.4).
 *
 * A mix is a SavedConfig in 'atmos-saved-configs' (same key, same format as
 * the saved settings of earlier versions). New mixes also record the wallpaper
 * they were saved with (an optional extra field older versions ignore), so
 * applying one brings back the picture as well as the effects. Mixes saved by
 * older versions have no wallpaper and apply to the wallpaper on the desktop.
 * Pure functions.
 */
import type { EffectsState, SavedConfig } from './effectsState.ts';

export interface Mix extends SavedConfig {
  /** Wallpaper the mix was saved with (RC8+). */
  wallpaperId?: string;
}

/** Most characters in a mix name. */
export const MIX_NAME_MAX = 60;

/** "Winter Lake · Snow", made unique against existing mix names with " 2", " 3"… */
export function defaultMixName(wallpaperTitle: string | null, lookName: string | null, existing: readonly SavedConfig[]): string {
  const base = [wallpaperTitle, lookName].filter(Boolean).join(' · ') || 'My mix';
  const names = new Set(existing.map(c => c.name));
  if (!names.has(base)) return base;
  for (let i = 2; ; i++) if (!names.has(`${base} ${i}`)) return `${base} ${i}`;
}

/** Trimmed, length-limited name; empty input falls back to `fallback`. */
export function cleanMixName(name: string, fallback: string): string {
  const n = name.replace(/\s+/g, ' ').trim().slice(0, MIX_NAME_MAX);
  return n || fallback;
}

/** A new mix (a deep copy of the effects, so later changes never alter it), placed first in the list. */
export function addMix(list: readonly SavedConfig[], name: string, effects: EffectsState, wallpaperId: string | null, now: number): Mix[] {
  let id = String(now);
  for (let i = 1; list.some(c => c.id === id); i++) id = `${now}-${i}`;
  const mix: Mix = { id, name, state: JSON.parse(JSON.stringify(effects)) as EffectsState, createdAt: now };
  if (wallpaperId) mix.wallpaperId = wallpaperId;
  return [mix, ...list];
}

/** The wallpaper a mix brings back, if it recorded one that still exists. */
export function mixWallpaper(c: SavedConfig, available: ReadonlySet<string>): string | null {
  const id = (c as Mix).wallpaperId;
  return typeof id === 'string' && available.has(id) ? id : null;
}
