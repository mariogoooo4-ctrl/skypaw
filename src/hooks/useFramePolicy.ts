/**
 * Frame policy of a rendering surface (overlay or desktop layer): the
 * performance mode's frame caps, reduced on battery / energy saver, and a full
 * pause while the session is locked or the display is off (power state from the
 * Rust side, atmos://power-state). Applied to the window's single FrameScheduler
 * and to the canvas render scale.
 */
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { useTauriEvent } from '../data/overlaySync';
import { getScheduler } from '../engine/scheduler';
import { setRenderScale } from '../components/canvasHiDpi';
import {
  framePolicy, isPowerState, loadPerfMode, perfProfile, LS_PERF, POWER_DEFAULT,
  type PerfProfile, type PowerState,
} from '../engine/performance';

export const POWER_STATE_EVENT = 'atmos://power-state';

const samePower = (a: PowerState, b: PowerState) =>
  a.screenActive === b.screenActive && a.onBattery === b.onBattery && a.saver === b.saver;

/** Current power state; the default (screen on, AC power) outside Tauri or until Rust answers. */
export function usePowerState(): PowerState {
  const [power, setPower] = useState<PowerState>(POWER_DEFAULT);
  const gotEvent = useRef(false);
  const accept = (p: unknown) => { if (isPowerState(p)) setPower(prev => (samePower(prev, p) ? prev : p)); };
  useTauriEvent<PowerState>(POWER_STATE_EVENT, p => { gotEvent.current = true; accept(p); });
  useEffect(() => {
    let disposed = false;
    invoke<PowerState>('get_power_state')
      .then(p => { if (!disposed && !gotEvent.current) accept(p); })
      .catch(() => { /* not in Tauri context */ });
    return () => { disposed = true; };
  }, []);
  return power;
}

/** The performance mode's profile, kept current via storage events (the main window writes it). */
export function usePerfProfile(): PerfProfile {
  const [mode, setMode] = useState(loadPerfMode);
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === LS_PERF) setMode(loadPerfMode()); };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  return perfProfile(mode);
}

/** Apply the frame policy for this window. Call once per window, at its root. */
export function useFramePolicy(perf: PerfProfile): void {
  const power = usePowerState();
  useEffect(() => {
    const f = framePolicy(perf, power);
    setRenderScale(perf.renderScale);
    const s = getScheduler();
    s.setOptions({ fpsCap: f.fpsCap, slowFps: f.slowFps, idleHz: f.idleHz });
    s.setPaused(f.paused);
  }, [perf, power]);
}
