/**
 * Amount (RC8 simplification, design/UX_SIMPLIFY.md §6) — the one effects control:
 * Off · Light · Medium · Heavy. It replaces the style buttons, the intensity /
 * count / frequency sliders and the rain styles with four plain words.
 *
 * A level maps to an existing mode of each effect (the mode tables in
 * effectsState.ts), so the renderers need no change. Every write still goes
 * through the settings store (setEffectsState → normalizeEffects → enforceScene).
 *
 *   Off    = every effect off (the main window's turnOffScene; the look is remembered).
 *   Light / Medium / Heavy = each running effect gets that level's mode.
 *
 * The chosen level carries over to the next look ('atmos-amount'). Without the
 * key (users from before RC8) the scene's own values stay and the level shown is
 * derived from what runs (the falling effect's mode, else the first effect's).
 * Pure functions; no React, no Tauri.
 */
import {
  EFFECT_KEYS, SNOW_MODES, RAIN_MODES, SAKURA_MODES, FIREFLY_MODES, STARFALL_MODES, POLLEN_MODES, AUTUMN_MODES,
  type EffectConfig, type EffectKey, type EffectsState,
} from './effectsState.ts';
import { isFalling } from '../scene/effectRegistry.ts';

export type Amount = 'off' | 'light' | 'medium' | 'heavy';
export type AmountLevel = Exclude<Amount, 'off'>;

export const AMOUNTS: readonly Amount[] = ['off', 'light', 'medium', 'heavy'];
export const AMOUNT_LEVELS: readonly AmountLevel[] = ['light', 'medium', 'heavy'];
/** The same four words everywhere: window, Quick Controls, tray tooltip, first run. */
export const AMOUNT_LABELS: Readonly<Record<Amount, string>> = { off: 'Off', light: 'Light', medium: 'Medium', heavy: 'Heavy' };

export const isAmount = (x: unknown): x is Amount => typeof x === 'string' && (AMOUNTS as readonly string[]).includes(x);
export const isAmountLevel = (x: unknown): x is AmountLevel => typeof x === 'string' && (AMOUNT_LEVELS as readonly string[]).includes(x);

/** §6 table: the mode each level uses for each effect. */
export const AMOUNT_MODES: Readonly<Record<EffectKey, Readonly<Record<AmountLevel, string>>>> = {
  snow:         { light: 'gentle', medium: 'normal',  heavy: 'heavy' },
  rain:         { light: 'gentle', medium: 'evening', heavy: 'heavy' },
  sakura:       { light: 'gentle', medium: 'normal',  heavy: 'heavy' },
  pollen:       { light: 'gentle', medium: 'normal',  heavy: 'dense' },
  fireflies:    { light: 'gentle', medium: 'normal',  heavy: 'magical' },
  starfall:     { light: 'gentle', medium: 'normal',  heavy: 'intense' },
  autumnLeaves: { light: 'gentle', medium: 'breezy',  heavy: 'gusty' },
};

/** Modes that no level writes any more, shown as the nearest level (§6 "Legacy modes shown as"). */
export const LEGACY_MODE_LEVELS: Readonly<Partial<Record<EffectKey, Readonly<Record<string, AmountLevel>>>>> = {
  snow: { blizzard: 'heavy' },
  rain: { midnight: 'medium', windy: 'heavy' },
  autumnLeaves: { storm: 'heavy' },
};

const MODE_TABLES: Readonly<Record<EffectKey, Readonly<Record<string, Partial<EffectConfig>>>>> = {
  snow: SNOW_MODES, rain: RAIN_MODES, sakura: SAKURA_MODES, fireflies: FIREFLY_MODES,
  starfall: STARFALL_MODES, pollen: POLLEN_MODES, autumnLeaves: AUTUMN_MODES,
};

/**
 * Fields a mode table sets that are the user's own choice, not part of the
 * amount: Size (leaf size) and the Fine-tune switch "Raindrops on windows".
 * Changing Amount keeps them (§6: it resets Speed and Wind, keeps Size and switches).
 */
const KEPT_FIELDS: ReadonlySet<keyof EffectConfig> = new Set<keyof EffectConfig>(['leafSize', 'surfaceDroplets']);

/** Level a stored mode is shown as (null for an unknown mode). */
export function levelOfMode(key: EffectKey, mode: string | null | undefined): AmountLevel | null {
  if (!mode) return null;
  const row = AMOUNT_MODES[key];
  for (const l of AMOUNT_LEVELS) if (row[l] === mode) return l;
  return LEGACY_MODE_LEVELS[key]?.[mode] ?? null;
}

/** The running effects, in display order. */
const running = (s: EffectsState): EffectKey[] => EFFECT_KEYS.filter(k => s[k]?.enabled);

/**
 * The level shown for what runs: Off when nothing runs; otherwise the level of
 * the falling effect's mode (the look's main layer), else of the first effect.
 * An unknown mode counts as Medium (the default level).
 */
export function amountOf(state: EffectsState): Amount {
  const on = running(state);
  if (on.length === 0) return 'off';
  const lead = on.find(isFalling) ?? on[0];
  return levelOfMode(lead, state[lead].mode) ?? 'medium';
}

/** The mode-table patch a level applies to one effect (without the user's own fields). */
export function amountPatch(key: EffectKey, level: AmountLevel): Partial<EffectConfig> {
  const table = MODE_TABLES[key][AMOUNT_MODES[key][level]] ?? {};
  const out: Partial<EffectConfig> = {};
  for (const [f, v] of Object.entries(table)) if (!KEPT_FIELDS.has(f as keyof EffectConfig)) (out as Record<string, unknown>)[f] = v;
  return out;
}

/**
 * Apply a level to every running effect (nothing starts here: with nothing on,
 * the main window starts the look first). Returns `state` itself when nothing
 * changes, so the store does not persist or re-broadcast a no-op.
 */
export function applyAmount(state: EffectsState, level: AmountLevel): EffectsState {
  let out: EffectsState | null = null;
  for (const k of running(state)) {
    const patch = amountPatch(k, level);
    const cur = state[k] as unknown as Record<string, unknown>;
    if (!Object.entries(patch).some(([f, v]) => cur[f] !== v)) continue;
    out ??= { ...state };
    out[k] = { ...state[k], ...patch };
  }
  return out ?? state;
}

// ── Persistence ('atmos-amount', new in RC8) ─────────────────────────────────

export const LS_AMOUNT = 'atmos-amount';

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** Tolerant parse: only a level is kept ("off" is not a level that carries over). */
export function parseAmount(raw: string | null | undefined): AmountLevel | null {
  if (!raw) return null;
  try {
    const p = JSON.parse(raw) as unknown;
    const v = p && typeof p === 'object' ? (p as { level?: unknown }).level : p;
    return isAmountLevel(v) ? v : null;
  } catch { return isAmountLevel(raw) ? raw : null; }
}

export function loadAmount(s: KV | null = store()): AmountLevel | null {
  try { return parseAmount(s?.getItem(LS_AMOUNT)); } catch { return null; }
}

export function persistAmount(level: AmountLevel, s: KV | null = store()): void {
  try { s?.setItem(LS_AMOUNT, JSON.stringify({ v: 1, level })); } catch { /* ignore */ }
}
