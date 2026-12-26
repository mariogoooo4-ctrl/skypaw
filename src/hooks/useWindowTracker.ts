import { useState, useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';

export interface TrackedWindow {
  hwnd:         number;
  title:        string;
  className:    string;
  left:         number;
  top:          number;
  right:        number;
  bottom:       number;
  isMinimized:  boolean;
  isMaximized:  boolean;
  zOrder:       number; // 0 = frontmost, increasing = further back
  /** ATMOS's own windows: they hide windows behind them but never receive effects. */
  occluderOnly: boolean;
  /** The application window the user is working in (sticky across ATMOS / shell activations). */
  isForeground?: boolean;
  /**
   * Hidden but not closed: on another virtual desktop (Windows) or Space / minimized (macOS).
   * Listed after the visible windows; never a surface, an occluder or a large window.
   */
  parked?: boolean;
}

const NONE: TrackedWindow[] = [];
const NO_IDS: number[] = [];

export interface WindowTrackerState {
  /** Visible windows, front to back (no minimized, no parked ones). */
  windows: TrackedWindow[];
  /** Ids of the parked windows (stable reference while the set is unchanged). */
  parked: number[];
}

/** Split a backend payload into visible windows and parked ids. */
export function splitTracked(payload: readonly TrackedWindow[]): WindowTrackerState {
  const windows: TrackedWindow[] = [];
  const parked: number[] = [];
  for (const w of payload) {
    if (w.parked) parked.push(w.hwnd);
    else if (!w.isMinimized) windows.push(w);
  }
  return { windows, parked: parked.length ? parked : NO_IDS };
}

/**
 * Returns live list of tracked windows (front-to-back) from the Rust backend.
 * With enabled = false nothing is listened to (no IPC payload, no re-render on
 * every window move) and a stable empty list is returned.
 */
export function useWindowTracker(enabled = true): TrackedWindow[] {
  return useWindowTrackerState(enabled).windows;
}

/**
 * Like useWindowTracker, plus the ids of the parked windows (the snow overlay keeps their
 * snow while the user is on another desktop). Both come from the same backend update.
 */
export function useWindowTrackerState(enabled = true): WindowTrackerState {
  const [state, setState] = useState<WindowTrackerState>({ windows: NONE, parked: NO_IDS });

  useEffect(() => {
    if (!enabled) { setState({ windows: NONE, parked: NO_IDS }); return; }
    let disposed = false;
    let gotEvent = false;
    let unlisten: (() => void) | undefined;
    const apply = (payload: TrackedWindow[]) => {
      const next = splitTracked(payload);
      // Keep the parked array's identity while the set is the same (no needless re-sync).
      setState(prev => ({ windows: next.windows, parked: prev.parked.join() === next.parked.join() ? prev.parked : next.parked }));
    };

    listen<TrackedWindow[]>('atmos://windows-updated', e => {
      gotEvent = true;
      apply(e.payload);
    })
      .then(fn => { if (disposed) fn(); else unlisten = fn; })
      .catch(() => { /* Tauri not available (browser preview) */ });

    // Initial snapshot; ignored if a (newer) event already arrived.
    invoke<TrackedWindow[]>('get_tracked_windows')
      .then(initial => { if (!disposed && !gotEvent) apply(initial); })
      .catch(() => { /* not in Tauri context */ });

    return () => { disposed = true; unlisten?.(); };
  }, [enabled]);

  return state;
}
