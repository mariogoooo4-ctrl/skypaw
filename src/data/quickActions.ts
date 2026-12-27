/**
 * Quick actions — the ONLY way Quick Controls (and the overlay's Snow Play
 * toolbar) change settings. They are intents sent to the main window, which
 * owns the single settings store (React state → localStorage → Rust overlay
 * config). Other windows only read that store, so there is no second copy of
 * the settings and no update loop: applying an action that changes nothing
 * returns the same object, so nothing is persisted or re-broadcast.
 */
import {
  PRESETS, stateFromPreset, EFFECT_KEYS,
  type EffectsState, type EffectKey, type EffectConfig, type SnowPlaySettings,
} from './effectsState.ts';
import { findScenePreset } from '../scene/profiles.ts';
import { isSeasonKey, type SeasonKey } from '../scene/seasonExperience.ts';
import { applyAmount, isAmount, type Amount } from './amount.ts';

export const QUICK_ACTION_EVENT = 'atmos://quick-action';
export const NAVIGATE_EVENT = 'atmos://navigate';
/** UI-geometry preferences of the floating Quick Controls (not effect settings). */
export const LS_QUICK_UI = 'atmos-quick-controls';

export type QuickAction =
  | { type: 'effect'; key: EffectKey; enabled: boolean }
  | { type: 'effectPatch'; key: EffectKey; patch: Partial<EffectConfig> }
  | { type: 'snowPlay'; patch: Partial<SnowPlaySettings> }
  | { type: 'preset'; id: string }
  /** A preset of the current wallpaper's scene profile (applied with enforcement by the main window). */
  | { type: 'scenePreset'; id: string }
  /** Turn every effect off (the scene choice is remembered). */
  | { type: 'sceneOff' }
  | { type: 'wallpaper'; id: string }
  /** Select a season: its wallpaper and scene in one step (TASK 050). */
  | { type: 'season'; id: SeasonKey }
  /** RC8: Off · Light · Medium · Heavy for the running look (Quick Controls; the main window starts the look if nothing runs). */
  | { type: 'amount'; amount: Amount }
  /** RC8: the next (1) or previous (-1) look in the current season (Quick Controls ◀ ▶, tray "Next look"). */
  | { type: 'nextLook'; dir: 1 | -1 }
  /** Favourite (on) or un-favourite the wallpaper on the desktop (Quick Controls ♥). */
  | { type: 'favorite'; id: string; on: boolean };

// snowCursorPlay: "Play with snow" (Quick Controls and the tray, RC8).
const PATCHABLE = new Set<keyof EffectConfig>(['intensity', 'mode', 'speed', 'windStrength', 'windDirection', 'pauseOnLargeWindow', 'enabled', 'snowCursorPlay']);
const SNOWPLAY_PATCHABLE = new Set<keyof SnowPlaySettings>(['enabled', 'tool', 'brushSize']);

/** Runtime validation: events cross a process boundary. */
export function isQuickAction(x: unknown): x is QuickAction {
  if (!x || typeof x !== 'object') return false;
  const a = x as Record<string, unknown>;
  switch (a.type) {
    case 'effect': return EFFECT_KEYS.includes(a.key as EffectKey) && typeof a.enabled === 'boolean';
    case 'effectPatch': return EFFECT_KEYS.includes(a.key as EffectKey) && !!a.patch && typeof a.patch === 'object'
      && Object.keys(a.patch as object).every(k => PATCHABLE.has(k as keyof EffectConfig));
    case 'snowPlay': return !!a.patch && typeof a.patch === 'object'
      && Object.keys(a.patch as object).every(k => SNOWPLAY_PATCHABLE.has(k as keyof SnowPlaySettings));
    case 'preset': return typeof a.id === 'string' && PRESETS.some(p => p.id === a.id);
    case 'scenePreset': return typeof a.id === 'string' && findScenePreset(a.id) !== null;
    case 'sceneOff': return true;
    case 'wallpaper': return typeof a.id === 'string' && a.id.length > 0;
    case 'season': return isSeasonKey(a.id);
    case 'amount': return isAmount(a.amount);
    case 'nextLook': return a.dir === 1 || a.dir === -1;
    case 'favorite': return typeof a.id === 'string' && a.id.length > 0 && a.id.length <= 200 && typeof a.on === 'boolean';
    default: return false;
  }
}

function patchChanges<T extends object>(cur: T, patch: Partial<T>): boolean {
  return (Object.keys(patch) as (keyof T)[]).some(k => cur[k] !== patch[k]);
}

/** Effects reducer. Returns `state` itself when nothing changes. */
export function reduceEffects(state: EffectsState, a: QuickAction): EffectsState {
  switch (a.type) {
    case 'effect':
      return state[a.key].enabled === a.enabled ? state : { ...state, [a.key]: { ...state[a.key], enabled: a.enabled } };
    case 'effectPatch':
      return patchChanges(state[a.key], a.patch) ? { ...state, [a.key]: { ...state[a.key], ...a.patch } } : state;
    case 'preset': {
      const p = PRESETS.find(x => x.id === a.id);
      return p ? stateFromPreset(p) : state;
    }
    // Off: every effect off. A level: the running effects only (with nothing on, the main window starts the look first).
    case 'amount': {
      if (a.amount !== 'off') return applyAmount(state, a.amount);
      if (!EFFECT_KEYS.some(k => state[k].enabled)) return state;
      const out = { ...state };
      for (const k of EFFECT_KEYS) if (out[k].enabled) out[k] = { ...out[k], enabled: false };
      return out;
    }
    default: return state;
  }
}

/** Snow Play reducer. Returns `s` itself when nothing changes. */
export function reduceSnowPlay(s: SnowPlaySettings, a: QuickAction): SnowPlaySettings {
  if (a.type !== 'snowPlay') return s;
  return patchChanges(s, a.patch) ? { ...s, ...a.patch } : s;
}

// ── Quick Controls UI geometry (position persists across restarts) ───────────
export interface QuickUiPrefs {
  enabled: boolean;
  /** Button top-left in physical screen px; null until first placed. */
  x: number | null; y: number | null;
  open: boolean;
}
export const QUICK_UI_DEFAULTS: QuickUiPrefs = { enabled: true, x: null, y: null, open: false };

export function loadQuickUi(): QuickUiPrefs {
  try { const raw = localStorage.getItem(LS_QUICK_UI); if (raw) return { ...QUICK_UI_DEFAULTS, ...JSON.parse(raw) }; } catch { /* ignore */ }
  return { ...QUICK_UI_DEFAULTS };
}
export function persistQuickUi(p: QuickUiPrefs): void {
  try { localStorage.setItem(LS_QUICK_UI, JSON.stringify(p)); } catch { /* ignore */ }
}

// ── Placement: keep on a monitor, snap near edges ────────────────────────────
export type R4 = [number, number, number, number];
export const SNAP_DIST = 28;     // physical px × dpr-scaled by the caller
export const EDGE_MARGIN = 12;

/**
 * Clamp a box (x, y, size) into the work area of the monitor it is mostly on
 * (or the nearest one), snapping to an edge margin when within `snap` px.
 */
export function placeButton(x: number, y: number, size: number, works: readonly R4[], snap: number, margin: number): { x: number; y: number } {
  if (!works.length) return { x, y };
  const cx = x + size / 2, cy = y + size / 2;
  let best = works[0], bestD = Infinity;
  for (const r of works) {
    const dx = Math.max(r[0] - cx, 0, cx - r[2]), dy = Math.max(r[1] - cy, 0, cy - r[3]);
    const d = dx * dx + dy * dy;
    if (d < bestD) { bestD = d; best = r; }
  }
  const [l, t, rr, b] = best;
  let nx = Math.min(Math.max(x, l + margin), rr - margin - size);
  let ny = Math.min(Math.max(y, t + margin), b - margin - size);
  if (nx - (l + margin) < snap) nx = l + margin;
  if (rr - margin - size - nx < snap) nx = rr - margin - size;
  if (ny - (t + margin) < snap) ny = t + margin;
  if (b - margin - size - ny < snap) ny = b - margin - size;
  return { x: Math.round(nx), y: Math.round(ny) };
}

/**
 * Where the expanded panel goes relative to the button so it stays on the
 * monitor: opens toward the side with more room (left/right, up/down).
 */
export function panelBounds(btn: { x: number; y: number; size: number }, panel: { w: number; h: number }, work: R4): { x: number; y: number } {
  const [l, t, r, b] = work;
  const openLeft = btn.x + btn.size / 2 > (l + r) / 2;
  const openUp = btn.y + btn.size / 2 > (t + b) / 2;
  let x = openLeft ? btn.x + btn.size - panel.w : btn.x;
  let y = openUp ? btn.y + btn.size - panel.h : btn.y;
  // Right/bottom first, then left/top: if the panel is larger than the work
  // area its top-left corner (header, close button) stays on screen.
  x = Math.max(Math.min(x, r - panel.w), l);
  y = Math.max(Math.min(y, b - panel.h), t);
  return { x: Math.round(x), y: Math.round(y) };
}
