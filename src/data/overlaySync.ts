import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { EffectsState, SnowPlaySettings } from './effectsState';

// Typed contract between the main window, the Rust backend and the overlay.
// Rust stores the latest OverlayConfig and replays it to a (re)started overlay.

export const OVERLAY_CONFIG_EVENT = 'atmos://overlay-config';
export const EFFECTS_STATE_EVENT  = 'atmos://effects-state';
export const SNOW_PLAY_EVENT      = 'atmos://snow-play-mode';

export interface OverlayConfig {
  effects:     EffectsState;
  snowPlay:    SnowPlaySettings;
  diagnostics: boolean;
}

export interface OverlayConfigEnvelope extends OverlayConfig {
  /** Monotonic sequence assigned by Rust; lets the overlay drop stale snapshots. */
  seq: number;
}

export interface EffectsStatePayload { enabled: boolean; paused: boolean; }
export interface SnowPlayModePayload { enabled: boolean; }

export interface AppSettingsSnapshot {
  effectsEnabled:   boolean;
  effectsPaused:    boolean;
  startWithWindows: boolean;
  snowPlayMode:     boolean;
}

// ── Developer diagnostics (never available in production builds) ─────────────

export const DIAGNOSTICS_AVAILABLE = import.meta.env.DEV;
const LS_DIAG = 'atmos-dev-diagnostics';

export function loadDiagnosticsPref(): boolean {
  if (!DIAGNOSTICS_AVAILABLE) return false;
  try { return localStorage.getItem(LS_DIAG) === '1'; } catch { return false; }
}

export function persistDiagnosticsPref(on: boolean): void {
  if (!DIAGNOSTICS_AVAILABLE) return;
  try { localStorage.setItem(LS_DIAG, on ? '1' : '0'); } catch { /* ignore */ }
}

/**
 * Subscribe to a Tauri event for the component's lifetime.
 * Safe under StrictMode: if cleanup runs before listen() resolves, the
 * listener is removed as soon as it is registered instead of leaking.
 */
export function useTauriEvent<T>(event: string, handler: (payload: T) => void): void {
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<T>(event, e => handlerRef.current(e.payload))
      .then(fn => { if (disposed) fn(); else unlisten = fn; })
      .catch(() => { /* not in Tauri context */ });
    return () => { disposed = true; unlisten?.(); };
  }, [event]);
}
