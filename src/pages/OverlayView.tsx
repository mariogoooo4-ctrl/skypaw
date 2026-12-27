/**
 * OverlayView — renders in the transparent, click-through atmos-overlay window
 * that sits above all normal application windows.
 *
 * Configuration arrives exclusively through typed Tauri IPC (src/data/overlaySync.ts):
 *   • atmos://overlay-config — full effects + Snow Play settings + diagnostics flag.
 *     On mount the latest snapshot is pulled with get_overlay_config, so a
 *     restarted overlay always starts from the current configuration.
 *   • atmos://effects-state  — global enable / pause (tray).
 *   • atmos://snow-play-mode — Snow Play on/off (Rust owns the click-through style).
 * The overlay never writes configuration back, so no update loops are possible.
 */

import { useState, useEffect, useRef, useMemo } from 'react';
import { invoke }  from '@tauri-apps/api/core';
import { emitTo }  from '@tauri-apps/api/event';
import { LargeWindowDetector, regionsFor } from '../data/largeWindow';
import { useDisplayLayout, useTaskbarRect } from '../hooks/useDisplayLayout';
import { QUICK_ACTION_EVENT, type QuickAction } from '../data/quickActions';
import { loadState, EffectsState, EFFECT_DEFAULTS, loadSnowPlaySettings, SnowPlaySettings } from '../data/effectsState';
import {
  OVERLAY_CONFIG_EVENT, EFFECTS_STATE_EVENT, SNOW_PLAY_EVENT, DIAGNOSTICS_AVAILABLE,
  OverlayConfigEnvelope, EffectsStatePayload, SnowPlayModePayload, AppSettingsSnapshot,
  useTauriEvent,
} from '../data/overlaySync';
import { useWindowTrackerState } from '../hooks/useWindowTracker';
import { useOcclusionEngine } from '../hooks/useOcclusionEngine';
import SnowCanvas     from '../components/SnowCanvas';
import RainCanvas     from '../components/RainCanvas';
import AmbientCanvas  from '../components/AmbientCanvas';
import { AMBIENT_KEYS, type AmbientKey } from '../ambient/engine';
import type { Region } from '../ambient/common';
import { useAmbientScene } from '../hooks/useAmbientScene';
import { ambientParamsFor, ambientPauseWanted } from '../ambient/layers';
import { useFramePolicy } from '../hooks/useFramePolicy';
import AutumnLeavesCanvas from '../components/AutumnLeavesCanvas';
import DiagnosticOverlay from '../components/DiagnosticOverlay';

export default function OverlayView() {
  // localStorage only seeds the first paint; the Rust snapshot replaces it immediately.
  const [effects, setEffects] = useState<EffectsState>(() => {
    try { return loadState(); } catch { return EFFECT_DEFAULTS as unknown as EffectsState; }
  });

  const [globalEnabled,    setGlobalEnabled]    = useState(true);
  const [globalPaused,     setGlobalPaused]     = useState(false);
  const [snowPlayMode,     setSnowPlayMode]      = useState(false);
  const [snowPlaySettings, setSnowPlaySettings] = useState<SnowPlaySettings>(loadSnowPlaySettings);
  const [diagnostics,      setDiagnostics]      = useState(false);

  const lastSeqRef        = useRef(0);
  const gotGlobalEventRef = useRef(false);
  const gotSnowEventRef   = useRef(false);

  const applyConfig = (cfg: OverlayConfigEnvelope) => {
    if (cfg.seq <= lastSeqRef.current) return; // stale snapshot
    lastSeqRef.current = cfg.seq;
    setEffects(cfg.effects);
    setSnowPlaySettings(cfg.snowPlay);
    setDiagnostics(DIAGNOSTICS_AVAILABLE && cfg.diagnostics);
  };

  useTauriEvent<OverlayConfigEnvelope>(OVERLAY_CONFIG_EVENT, applyConfig);

  useTauriEvent<EffectsStatePayload>(EFFECTS_STATE_EVENT, ({ enabled, paused }) => {
    gotGlobalEventRef.current = true;
    setGlobalEnabled(enabled);
    setGlobalPaused(paused);
  });

  useTauriEvent<SnowPlayModePayload>(SNOW_PLAY_EVENT, ({ enabled }) => {
    gotSnowEventRef.current = true;
    setSnowPlayMode(enabled);
  });

  // Pull current state once on (re)start. Events that arrived first win.
  useEffect(() => {
    let disposed = false;
    invoke<OverlayConfigEnvelope | null>('get_overlay_config')
      .then(cfg => { if (!disposed && cfg) applyConfig(cfg); })
      .catch(() => {});
    invoke<AppSettingsSnapshot>('get_app_settings')
      .then(s => {
        if (disposed) return;
        if (!gotGlobalEventRef.current) { setGlobalEnabled(s.effectsEnabled); setGlobalPaused(s.effectsPaused); }
        if (!gotSnowEventRef.current) setSnowPlayMode(s.snowPlayMode);
      })
      .catch(() => {});
    return () => { disposed = true; };
  }, []);

  // Parked windows (other virtual desktop / Space) are not in trackedWindows: only their ids,
  // so the snow keeps them for their return. Nothing else sees them.
  const { windows: trackedWindows, parked: parkedIds } = useWindowTrackerState();
  const occludedWindows = useOcclusionEngine(trackedWindows);

  // Taskbar position (refreshed every 5 s; the value only changes when the taskbar moved).
  const taskbarRect = useTaskbarRect();

  // ── Automatic Snow suspension for large foreground windows ────────────────
  const displays = useDisplayLayout();
  const detectorRef = useRef(new LargeWindowDetector());
  const [suspendedIdx, setSuspendedIdx] = useState<number[]>([]);
  const pauseOnLarge = (effects.snow?.pauseOnLargeWindow ?? true) && (effects.snow?.enabled ?? false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const r = detectorRef.current.update(trackedWindows, displays, performance.now(), pauseOnLarge);
      setSuspendedIdx(prev => (prev.join() === r.suspended.join() ? prev : r.suspended));
      if (r.recheckAt !== null) timer = setTimeout(run, Math.max(10, r.recheckAt - performance.now() + 5));
    };
    run();
    return () => clearTimeout(timer);
  }, [trackedWindows, displays, pauseOnLarge]);
  const suspendRegions = useMemo(() => {
    const dpr = window.devicePixelRatio || 1;
    return regionsFor(suspendedIdx, displays, { x: window.screenX * dpr, y: window.screenY * dpr }, dpr)
      .filter(r => r.x < window.innerWidth && r.y < window.innerHeight && r.x + r.w > 0 && r.y + r.h > 0);
  }, [suspendedIdx, displays]);
  const snowSuspended = suspendRegions.length > 0;

  // ── Automatic Rain suspension (same detector, rain's own setting) ─────────
  // Rain-only: Snow, Leaves and the other effects are not affected.
  const rainDetectorRef = useRef(new LargeWindowDetector());
  const [rainSuspendedIdx, setRainSuspendedIdx] = useState<number[]>([]);
  const rainPauseOnLarge = (effects.rain?.pauseOnLargeWindow ?? true) && (effects.rain?.enabled ?? false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const r = rainDetectorRef.current.update(trackedWindows, displays, performance.now(), rainPauseOnLarge);
      setRainSuspendedIdx(prev => (prev.join() === r.suspended.join() ? prev : r.suspended));
      if (r.recheckAt !== null) timer = setTimeout(run, Math.max(10, r.recheckAt - performance.now() + 5));
    };
    run();
    return () => clearTimeout(timer);
  }, [trackedWindows, displays, rainPauseOnLarge]);
  const rainSuspendRegions = useMemo(() => {
    const dpr = window.devicePixelRatio || 1;
    return regionsFor(rainSuspendedIdx, displays, { x: window.screenX * dpr, y: window.screenY * dpr }, dpr)
      .filter(r => r.x < window.innerWidth && r.y < window.innerHeight && r.x + r.w > 0 && r.y + r.h > 0);
  }, [rainSuspendedIdx, displays]);
  // Snow Play keeps its setting, but the overlay stops capturing the mouse.
  useEffect(() => { invoke('set_snow_input_suspended', { suspended: snowSuspended }).catch(() => {}); }, [snowSuspended]);

  // ── Performance mode + wallpaper scene (shared localStorage, storage events) ──
  const { perf, particleScale: ambientScale } = useAmbientScene(effects);
  // Frame caps (slow effects, battery) and the pause while the screen is off or locked.
  useFramePolicy(perf);

  // ── Ambient effects: one large-window detector shared by all of them ──────
  const ambientDetectorRef = useRef(new LargeWindowDetector());
  const [ambientSuspendedIdx, setAmbientSuspendedIdx] = useState<number[]>([]);
  // Overlay-layer ambient effects only (Blossom Petals are drawn on the desktop layer, behind windows).
  const ambientPause = ambientPauseWanted(effects, 'overlay');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const r = ambientDetectorRef.current.update(trackedWindows, displays, performance.now(), ambientPause);
      setAmbientSuspendedIdx(prev => (prev.join() === r.suspended.join() ? prev : r.suspended));
      if (r.recheckAt !== null) timer = setTimeout(run, Math.max(10, r.recheckAt - performance.now() + 5));
    };
    run();
    return () => clearTimeout(timer);
  }, [trackedWindows, displays, ambientPause]);
  const ambientRegions = useMemo(() => {
    const dpr = window.devicePixelRatio || 1;
    return regionsFor(ambientSuspendedIdx, displays, { x: window.screenX * dpr, y: window.screenY * dpr }, dpr)
      .filter(r => r.x < window.innerWidth && r.y < window.innerHeight && r.x + r.w > 0 && r.y + r.h > 0);
  }, [ambientSuspendedIdx, displays]);

  const sendAction = (a: QuickAction) => { emitTo('main', QUICK_ACTION_EVENT, a).catch(() => {}); };
  const tool = snowPlaySettings.tool ?? 'snowball';

  // Make the entire window transparent (override any default body background).
  useEffect(() => {
    document.body.classList.add('overlay-mode');
    document.documentElement.classList.add('overlay-mode');
    return () => {
      document.body.classList.remove('overlay-mode');
      document.documentElement.classList.remove('overlay-mode');
    };
  }, []);

  const e = effects as unknown as Record<string, {
    enabled: boolean; intensity: number; speed: number;
    windStrength: number; windDirection: number;
    accumulation?: boolean; meltingEnabled?: boolean;
    snowflakeSize?: number; snowDepth?: number; icicleFrequency?: number;
    clearSignal?: number; snowCursorPlay?: boolean;
    glowIntensity?: number; glowSize?: number;
    trailLength?: number; brightness?: number;
    leafSize?: number; decay?: boolean; gustEnabled?: boolean;
    // Rain-specific
    dropletSize?: number; trailDensity?: number; mergeFrequency?: number;
    splashIntensity?: number; surfaceDroplets?: boolean; windowTrails?: boolean;
    rainCursor?: boolean; evaporation?: boolean;
  }>;

  // When effects are globally disabled or paused, canvases receive enabled=false
  // which clears them and stops animation. On resume they restart from current state.
  const effectsActive = globalEnabled && !globalPaused;

  const ambientEffects = useMemo(() => ambientParamsFor(effects, effectsActive, 'overlay'), [effects, effectsActive]);
  const ambientSuspend = useMemo(() => {
    const out = {} as Record<AmbientKey, readonly Region[]>;
    for (const k of AMBIENT_KEYS) out[k] = (effects[k]?.pauseOnLargeWindow ?? true) ? ambientRegions : [];
    return out;
  }, [effects, ambientRegions]);

  if (!globalEnabled) {
    return (
      <div style={{
        position: 'fixed', inset: 0,
        width: '100vw', height: '100vh',
        overflow: 'hidden',
        background: 'transparent',
        pointerEvents: 'none',
      }} />
    );
  }

  return (
    <div style={{
      position: 'fixed', inset: 0,
      width: '100vw', height: '100vh',
      overflow: 'hidden',
      background: 'transparent',
      pointerEvents: snowPlayMode ? 'auto' : 'none',
    }}>
      <SnowCanvas
        enabled={(e.snow?.enabled ?? false) && effectsActive}
        intensity={e.snow?.intensity ?? 48}
        speed={e.snow?.speed ?? 38}
        windStrength={e.snow?.windStrength ?? 30}
        windDirection={e.snow?.windDirection ?? 12}
        accumulation={e.snow?.accumulation ?? true}
        meltingEnabled={e.snow?.meltingEnabled ?? false}
        snowflakeSize={e.snow?.snowflakeSize ?? 50}
        snowDepth={e.snow?.snowDepth ?? 50}
        icicleFrequency={e.snow?.icicleFrequency ?? 40}
        clearSignal={e.snow?.clearSignal ?? 0}
        trackedWindows={occludedWindows}
        allWindows={trackedWindows}
        parkedIds={parkedIds}
        taskbarRect={taskbarRect}
        cursorPlay={e.snow?.snowCursorPlay ?? true}
        snowPlayMode={snowPlayMode}
        snowPlaySettings={snowPlaySettings}
        diagnostics={diagnostics}
        suspendRegions={suspendRegions}
      />
      {snowPlayMode && !snowSuspended && (
        <div className="snowplay-bar" role="toolbar" aria-label="Snow Play">
          <button aria-pressed={tool === 'snowball'} className={tool === 'snowball' ? 'on' : ''}
            onClick={() => sendAction({ type: 'snowPlay', patch: { tool: 'snowball' } })}
            title="Drag through snow to gather a ball; flick to throw, release slowly to drop">● Snowball</button>
          <button aria-pressed={tool === 'shovel'} className={tool === 'shovel' ? 'on' : ''}
            onClick={() => sendAction({ type: 'snowPlay', patch: { tool: 'shovel' } })}
            title="Drag to push snow aside and clear paths">⌁ Clear Snow</button>
          <span className="snowplay-bar-sep" />
          <button onClick={() => invoke('toggle_snow_play_mode', { enable: false }).catch(() => {})}>✕ Exit Snow Play</button>
        </div>
      )}
      <RainCanvas
        enabled={(e.rain?.enabled ?? false) && effectsActive}
        intensity={e.rain?.intensity ?? 55}
        speed={e.rain?.speed ?? 58}
        windStrength={e.rain?.windStrength ?? 35}
        windDirection={e.rain?.windDirection ?? 20}
        trackedWindows={occludedWindows}
        parkedIds={parkedIds}
        taskbarRect={taskbarRect}
        dropletSize={e.rain?.dropletSize ?? 50}
        trailDensity={e.rain?.trailDensity ?? 50}
        mergeFrequency={e.rain?.mergeFrequency ?? 50}
        splashIntensity={e.rain?.splashIntensity ?? 55}
        surfaceDroplets={e.rain?.surfaceDroplets ?? true}
        windowTrails={e.rain?.windowTrails ?? true}
        cursorInteraction={e.rain?.rainCursor ?? true}
        evaporation={e.rain?.evaporation ?? true}
        clearSignal={e.rain?.clearSignal ?? 0}
        suspendRegions={rainSuspendRegions}
        diagnostics={diagnostics}
      />
      <AmbientCanvas
        effects={ambientEffects}
        suspend={ambientSuspend}
        particleScale={ambientScale}
        textureScale={perf.textureScale * perf.renderScale}
      />
      <AutumnLeavesCanvas
        enabled={(e.autumnLeaves?.enabled ?? false) && effectsActive}
        intensity={e.autumnLeaves?.intensity ?? 50}
        speed={e.autumnLeaves?.speed ?? 40}
        windStrength={e.autumnLeaves?.windStrength ?? 25}
        windDirection={e.autumnLeaves?.windDirection ?? 10}
        leafSize={e.autumnLeaves?.leafSize ?? 50}
        decay={e.autumnLeaves?.decay ?? true}
        gustEnabled={e.autumnLeaves?.gustEnabled ?? true}
        clearSignal={e.autumnLeaves?.clearSignal ?? 0}
        trackedWindows={occludedWindows}
      />
      {DIAGNOSTICS_AVAILABLE && diagnostics && (
        <DiagnosticOverlay windows={occludedWindows} allWindows={trackedWindows} />
      )}
    </div>
  );
}
