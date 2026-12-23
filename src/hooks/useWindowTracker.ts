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
}

const NONE: TrackedWindow[] = [];

/**
 * Returns live list of tracked windows (front-to-back) from the Rust backend.
 * With enabled = false nothing is listened to (no IPC payload, no re-render on
 * every window move) and a stable empty list is returned.
 */
export function useWindowTracker(enabled = true): TrackedWindow[] {
  const [windows, setWindows] = useState<TrackedWindow[]>(NONE);

  useEffect(() => {
    if (!enabled) { setWindows(NONE); return; }
    let disposed = false;
    let gotEvent = false;
    let unlisten: (() => void) | undefined;

    listen<TrackedWindow[]>('atmos://windows-updated', e => {
      gotEvent = true;
      setWindows(e.payload.filter(w => !w.isMinimized));
    })
      .then(fn => { if (disposed) fn(); else unlisten = fn; })
      .catch(() => { /* Tauri not available (browser preview) */ });

    // Initial snapshot; ignored if a (newer) event already arrived.
    invoke<TrackedWindow[]>('get_tracked_windows')
      .then(initial => { if (!disposed && !gotEvent) setWindows(initial.filter(w => !w.isMinimized)); })
      .catch(() => { /* not in Tauri context */ });

    return () => { disposed = true; unlisten?.(); };
  }, [enabled]);

  return windows;
}
