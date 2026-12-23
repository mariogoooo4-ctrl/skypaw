/**
 * Which window draws which ambient effect (TASK 044).
 *
 * ATMOS has two rendering surfaces:
 *   • the desktop layer (atmos-desktop) — parented into WorkerW, so Windows
 *     composites it BEHIND the desktop icons and every application window;
 *   • the overlay (atmos-overlay) — transparent, click-through, above windows.
 *
 * Atmospheric effects that belong to the scene itself (falling blossom petals,
 * TASK 044, and drifting spring pollen, TASK 045 — like atmospheric rain since
 * TASK 038) are drawn on the desktop layer: they never cover application
 * content or icons. The remaining ambient effects keep
 * their overlay placement. Both surfaces use the same AmbientCanvas / engine
 * (one canvas and one scheduler subscription per window), each with only its
 * own effects enabled — an effect is never drawn twice.
 *
 * TASK 050 — one composited window where possible. Every extra full-screen
 * window costs GPU composition and, for the overlay, a whole WebView2 renderer
 * (TASK 049: Embers on the desktop + Fireflies on the overlay cost 14 % GPU 3D
 * against 8 % in one window). So:
 *   • the overlay runs only while an effect that needs it is on — Snow
 *     (drifts on window tops), Rain (water on window edges) and Autumn Leaves
 *     (leaves settling on windows) — see overlayWanted();
 *   • Fireflies and Starfall are drawn wherever the scene already draws: on
 *     the overlay when it runs anyway, otherwise behind windows on the desktop
 *     layer, so a Fireflies or Starfall scene never starts a second window.
 */
import type { EffectsState } from '../data/effectsState.ts';
import type { AmbientParams } from './common.ts';
import { AMBIENT_KEYS, type AmbientKey } from './engine.ts';

export type AmbientLayer = 'desktop' | 'overlay';

/** Ambient effects always drawn behind icons and windows. */
export const DESKTOP_AMBIENT_KEYS: readonly AmbientKey[] = ['sakura', 'pollen'];

/** Ambient accents drawn on the overlay when it runs anyway, otherwise on the desktop layer. */
export const FLEX_AMBIENT_KEYS: readonly AmbientKey[] = ['fireflies', 'starfall'];

/** Effects only the overlay can draw: they interact with application windows. */
export const OVERLAY_EFFECT_KEYS = ['snow', 'rain', 'autumnLeaves'] as const;

/** Does a running effect need the overlay window (Snow, Rain or Autumn Leaves)? */
export function overlayWanted(s: Partial<EffectsState> | null | undefined): boolean {
  if (!s) return false;
  return OVERLAY_EFFECT_KEYS.some(k => s[k]?.enabled === true);
}

/**
 * Surface that draws an ambient effect. Without the effects state, the home
 * layer: desktop for petals and pollen, overlay for the flexible accents.
 */
export function ambientLayerOf(k: AmbientKey, s?: Partial<EffectsState> | null): AmbientLayer {
  if (DESKTOP_AMBIENT_KEYS.includes(k)) return 'desktop';
  if (s === undefined) return 'overlay';
  return overlayWanted(s) ? 'overlay' : 'desktop';
}

/** Does any running effect need the desktop layer (Rain or an ambient effect drawn there)? */
export function desktopLayerWanted(s: Partial<EffectsState> | null | undefined): boolean {
  if (!s) return false;
  if (s.rain?.enabled === true) return true;
  return AMBIENT_KEYS.some(k => s[k]?.enabled === true && ambientLayerOf(k, s) === 'desktop');
}

/**
 * Engine parameters for one surface: an effect is enabled only on its own
 * layer, and only while effects are globally on and not paused.
 */
export function ambientParamsFor(effects: Partial<EffectsState>, active: boolean, layer: AmbientLayer): Record<AmbientKey, AmbientParams> {
  const out = {} as Record<AmbientKey, AmbientParams>;
  for (const k of AMBIENT_KEYS) {
    const c = effects[k];
    out[k] = {
      enabled: (c?.enabled ?? false) && active && ambientLayerOf(k, effects) === layer,
      intensity: c?.intensity ?? 50, speed: c?.speed ?? 45,
      windStrength: c?.windStrength ?? 20, windDirection: c?.windDirection ?? 8,
      glowIntensity: c?.glowIntensity ?? 60, glowSize: c?.glowSize ?? 55,
      trailLength: c?.trailLength ?? 65, brightness: c?.brightness ?? 80,
    };
  }
  return out;
}

/** Does this surface's large-window detector need to run (an effect of the layer is on and wants the pause)? */
export function ambientPauseWanted(effects: Partial<EffectsState>, layer: AmbientLayer): boolean {
  return AMBIENT_KEYS.some(k => ambientLayerOf(k, effects) === layer && (effects[k]?.enabled ?? false) && (effects[k]?.pauseOnLargeWindow ?? true));
}
