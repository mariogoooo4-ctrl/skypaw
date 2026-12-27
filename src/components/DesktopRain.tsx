/**
 * DesktopRain — atmospheric rainfall on the desktop layer (atmos-desktop).
 *
 * The desktop layer is parented into WorkerW, so Windows composites it behind
 * the desktop icons and behind every application window: rain shows over the
 * exposed desktop only and never covers application content or icons. Water
 * that lands on window frames and the taskbar is drawn by the overlay
 * (RainCanvas); both layers share the same flux and the same wind (wall clock).
 *
 * Settings: the same Rust snapshot / event the overlay uses (one source of
 * truth). Large-window suspension: the same detector with rain's own setting —
 * new rain stops spawning on a suspended monitor and drops in flight finish.
 */
import { useEffect, useRef, useState, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { RainAtmosphere, wallClock } from '../rain/atmosphere';
import { drawStreaks, drawMist, drawSplashes } from '../rain/render';
import { FixedStepper } from '../snow/timestep';
import { getScheduler, type FrameStatus } from '../engine/scheduler';
import { fitCanvasToDisplay, releaseCanvas } from './canvasHiDpi';
import { useWindowTracker } from '../hooks/useWindowTracker';
import { LargeWindowDetector, regionsFor } from '../data/largeWindow';
import { useDisplayLayout, useTaskbarRect } from '../hooks/useDisplayLayout';
import { loadState, type EffectsState } from '../data/effectsState';
import { IS_MAC } from '../data/platform';
import { dockCornerRadius } from '../snow/constants';
import {
  OVERLAY_CONFIG_EVENT, EFFECTS_STATE_EVENT, useTauriEvent,
  type OverlayConfigEnvelope, type EffectsStatePayload, type AppSettingsSnapshot,
} from '../data/overlaySync';

export default function DesktopRain() {
  const [effects, setEffects] = useState<EffectsState | null>(() => { try { return loadState(); } catch { return null; } });
  const [globalOn, setGlobalOn] = useState(true);
  const seqRef = useRef(0);
  const gotGlobal = useRef(false);

  const apply = (cfg: OverlayConfigEnvelope) => {
    if (cfg.seq <= seqRef.current) return;
    seqRef.current = cfg.seq;
    setEffects(cfg.effects);
  };
  useTauriEvent<OverlayConfigEnvelope>(OVERLAY_CONFIG_EVENT, apply);
  useTauriEvent<EffectsStatePayload>(EFFECTS_STATE_EVENT, ({ enabled, paused }) => { gotGlobal.current = true; setGlobalOn(enabled && !paused); });
  useEffect(() => {
    let disposed = false;
    invoke<OverlayConfigEnvelope | null>('get_overlay_config').then(c => { if (!disposed && c) apply(c); }).catch(() => {});
    invoke<AppSettingsSnapshot>('get_app_settings').then(s => {
      if (!disposed && !gotGlobal.current) setGlobalOn(s.effectsEnabled && !s.effectsPaused);
    }).catch(() => {});
    return () => { disposed = true; };
  }, []);

  // Performance mode (frame cap, idle rate, render scale): applied for the whole
  // desktop layer by DesktopView (useFramePolicy).

  const rain = effects?.rain;
  const enabled = !!rain?.enabled && globalOn;

  // Display layout + taskbar (physical px). The desktop layer covers the primary monitor.
  const displays = useDisplayLayout(enabled);
  const taskbar = useTaskbarRect(enabled);
  const origin = useMemo(() => {
    const p = displays.find(d => d.primary) ?? displays[0];
    return p ? { x: p.rect[0], y: p.rect[1] } : { x: 0, y: 0 };
  }, [displays]);

  // Large-window suspension (rain's own setting; other effects unaffected).
  // Window events are only followed while rain runs on this layer.
  const windows = useWindowTracker(enabled);
  const detector = useRef(new LargeWindowDetector());
  const [suspendedIdx, setSuspendedIdx] = useState<number[]>([]);
  const pauseOnLarge = enabled && (rain?.pauseOnLargeWindow ?? true);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const r = detector.current.update(windows, displays, performance.now(), pauseOnLarge);
      setSuspendedIdx(prev => (prev.join() === r.suspended.join() ? prev : r.suspended));
      if (r.recheckAt !== null) timer = setTimeout(run, Math.max(10, r.recheckAt - performance.now() + 5));
    };
    run();
    return () => clearTimeout(timer);
  }, [windows, displays, pauseOnLarge]);

  const canvasRef = useRef<HTMLCanvasElement>(null);
  const atmosRef = useRef<RainAtmosphere | null>(null);
  if (!atmosRef.current) atmosRef.current = new RainAtmosphere(Math.random, wallClock());
  const atmos = atmosRef.current;

  useEffect(() => {
    atmos.setParams({
      intensity: rain?.intensity ?? 55, speed: rain?.speed ?? 58,
      windStrength: rain?.windStrength ?? 35, windDirection: rain?.windDirection ?? 20,
      splashIntensity: rain?.splashIntensity ?? 55,
    });
  }, [atmos, rain?.intensity, rain?.speed, rain?.windStrength, rain?.windDirection, rain?.splashIntensity]);

  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    atmos.setSuspended(regionsFor(suspendedIdx, displays, origin, dpr));
  }, [atmos, suspendedIdx, displays, origin]);

  // The taskbar / Dock is the ground: rain ends exactly on its top. The Mac Dock is a
  // shorter bar with rounded ends; beside it the rain falls on to the bottom of the screen.
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const top = taskbar ? (taskbar[1] - origin.y) / dpr : 0;
    // A taskbar at the top of the screen is no ground (the rain would end in the sky).
    if (!taskbar || top < window.innerHeight * 0.5) { atmos.setGroundRect(null); return; }
    const left = (taskbar[0] - origin.x) / dpr, right = (taskbar[2] - origin.x) / dpr;
    const h = (taskbar[3] - taskbar[1]) / dpr;
    atmos.setGroundRect({ left, top, right, cornerR: IS_MAC ? dockCornerRadius(h) : 0 });
  }, [atmos, taskbar, origin]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (!enabled) { atmos.clear(); releaseCanvas(canvas); return; }
    const stepper = new FixedStepper();
    const step = (dt: number) => atmos.step(dt);
    let last: number | null = null, idleDrawn = false;
    // Driven by the desktop layer's single FrameScheduler.
    const frame = (_dt: number, ts: number): FrameStatus => {
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      atmos.setViewport(w, h);
      const dt = last === null ? 1 / 60 : (ts - last) / 1000;
      last = ts;
      stepper.advance(dt, step);
      // Fully suspended and settled: clear once, then stop drawing.
      if (atmos.isIdle()) {
        if (!idleDrawn) { ctx.clearRect(0, 0, w, h); idleDrawn = true; }
        return 'idle';
      } else {
        idleDrawn = false;
        ctx.clearRect(0, 0, w, h);
        drawMist(ctx, atmos.mist);
        drawStreaks(ctx, atmos.streaks, dpr);
        drawSplashes(ctx, atmos.splashes, dpr);
      }
      return 'active';
    };
    return getScheduler().subscribe('desktop-rain', frame);
  }, [atmos, enabled]);

  return (
    <canvas
      ref={canvasRef}
      data-atmos-desktop-rain=""
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', display: 'block' }}
    />
  );
}
