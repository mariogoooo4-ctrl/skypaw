import { EFFECT_DEFAULTS, normalizeEffects, type EffectsState } from './effectsState.ts';

// ─── Monitor detection (returned by Rust get_monitors command) ───────────────

export interface MonitorInfo {
  id: number;
  name: string | null;
  width: number;
  height: number;
  x: number;
  y: number;
  scaleFactor: number;
  isPrimary: boolean;
}

/** Stable identifier for a monitor, derived from its physical position. */
export function monitorKey(m: Pick<MonitorInfo, 'x' | 'y'>): string {
  return `${m.x},${m.y}`;
}

/** Human-readable label: "Monitor N — Name (Primary)" */
export function monitorLabel(m: MonitorInfo, index: number): string {
  const num = `Monitor ${index + 1}`;
  const name = m.name ? ` — ${m.name}` : '';
  const primary = m.isPrimary ? ' (Primary)' : '';
  return `${num}${name}${primary}`;
}

// ─── Per-monitor configuration ───────────────────────────────────────────────

export interface MonitorConfig {
  key: string;
  wallpaperId: string | null;
  effects: EffectsState;
}

// ─── Top-level state ─────────────────────────────────────────────────────────

export interface MonitorManagementState {
  configs: Record<string, MonitorConfig>;
  linkAllWallpapers: boolean;
  linkAllEffects: boolean;
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

function defaultConfig(key: string): MonitorConfig {
  return { key, wallpaperId: null, effects: deepClone(EFFECT_DEFAULTS) };
}

/** Add configs for monitors not yet tracked; leave existing configs intact. */
export function initMissingConfigs(
  state: MonitorManagementState,
  monitors: MonitorInfo[],
): MonitorManagementState {
  const configs = { ...state.configs };
  for (const m of monitors) {
    const k = monitorKey(m);
    if (!configs[k]) configs[k] = defaultConfig(k);
  }
  return { ...state, configs };
}

// ─── Persistence ─────────────────────────────────────────────────────────────

const LS_KEY = 'atmos-monitor-configs';

/**
 * Tolerant parse. Configs saved by earlier versions may lack newer effects
 * (e.g. Spring Pollen) or carry removed ones (Campfire Embers, TASK 050); each
 * config's effects are normalised so every effect key exists exactly once —
 * the per-monitor effects panel indexes every key (it crashed on such data).
 */
export function parseMonitorState(raw: string | null | undefined): MonitorManagementState {
  const empty: MonitorManagementState = { configs: {}, linkAllWallpapers: false, linkAllEffects: false };
  if (!raw) return empty;
  try {
    const p = JSON.parse(raw) as Partial<MonitorManagementState> | null;
    if (!p || typeof p !== 'object') return empty;
    const configs: Record<string, MonitorConfig> = {};
    for (const [k, c] of Object.entries(p.configs ?? {})) {
      if (!c || typeof c !== 'object') continue;
      configs[k] = { key: typeof c.key === 'string' ? c.key : k, wallpaperId: typeof c.wallpaperId === 'string' ? c.wallpaperId : null, effects: normalizeEffects(c.effects) };
    }
    return { configs, linkAllWallpapers: p.linkAllWallpapers === true, linkAllEffects: p.linkAllEffects === true };
  } catch { return empty; }
}

export function loadMonitorState(): MonitorManagementState {
  try { return parseMonitorState(localStorage.getItem(LS_KEY)); } catch { return { configs: {}, linkAllWallpapers: false, linkAllEffects: false }; }
}

export function persistMonitorState(state: MonitorManagementState): void {
  try { localStorage.setItem(LS_KEY, JSON.stringify(state)); } catch { /* ignore */ }
}
