/**
 * DesktopAmbient — atmospheric ambient effects on the desktop layer
 * (atmos-desktop), BEHIND the desktop icons and every application window
 * (TASK 044 Blossom Petals, TASK 045 Spring Pollen; Fireflies and Starfall when no
 * overlay effect runs, TASK 050). Same AmbientCanvas / engine as the overlay — one
 * canvas, one subscription to this window's single FrameScheduler — with only
 * the desktop-layer effects enabled (src/ambient/layers.ts), so nothing is
 * drawn twice.
 *
 * Settings: the same Rust snapshot / events as the overlay and DesktopRain.
 * Large-window suspension: each effect's own setting; no new petals appear on a
 * monitor covered by a large window (they could not be seen there anyway).
 * The renderer (window tracking, display polling, canvas) is mounted only while
 * a desktop-layer effect is on, plus a grace period so petals in flight can
 * finish falling; at idle this component costs nothing.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import AmbientCanvas from './AmbientCanvas';
import { AMBIENT_KEYS, type AmbientKey } from '../ambient/engine';
import type { Region } from '../ambient/common';
import { ambientParamsFor, ambientPauseWanted, ambientLayerOf } from '../ambient/layers';
import { useAmbientScene } from '../hooks/useAmbientScene';
import { useWindowTracker } from '../hooks/useWindowTracker';
import { LargeWindowDetector, regionsFor } from '../data/largeWindow';
import { useDisplayLayout } from '../hooks/useDisplayLayout';
import { loadState, EFFECT_DEFAULTS, type EffectsState } from '../data/effectsState';
import {
  OVERLAY_CONFIG_EVENT, EFFECTS_STATE_EVENT, useTauriEvent,
  type OverlayConfigEnvelope, type EffectsStatePayload, type AppSettingsSnapshot,
} from '../data/overlaySync';

/** How long the renderer stays mounted after the last desktop-layer effect was turned off. */
const GRACE_MS = 30_000;

export default function DesktopAmbient() {
  const [effects, setEffects] = useState<EffectsState>(() => {
    try { return loadState(); } catch { return EFFECT_DEFAULTS as unknown as EffectsState; }
  });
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

  const wanted = globalOn && AMBIENT_KEYS.some(k => effects[k]?.enabled && ambientLayerOf(k, effects) === 'desktop');
  const [mounted, setMounted] = useState(wanted);
  useEffect(() => {
    if (wanted) { setMounted(true); return; }
    const id = setTimeout(() => setMounted(false), GRACE_MS);
    return () => clearTimeout(id);
  }, [wanted]);

  return mounted ? <DesktopAmbientRenderer effects={effects} active={globalOn} /> : null;
}

function DesktopAmbientRenderer({ effects, active }: { effects: EffectsState; active: boolean }) {
  const { perf, particleScale } = useAmbientScene(effects);

  // Display layout (physical px). The desktop layer covers the primary monitor.
  const displays = useDisplayLayout();
  const origin = useMemo(() => {
    const p = displays.find(d => d.primary) ?? displays[0];
    return p ? { x: p.rect[0], y: p.rect[1] } : { x: 0, y: 0 };
  }, [displays]);

  const windows = useWindowTracker();
  const detector = useRef(new LargeWindowDetector());
  const [suspendedIdx, setSuspendedIdx] = useState<number[]>([]);
  const pause = active && ambientPauseWanted(effects, 'desktop');
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = () => {
      const r = detector.current.update(windows, displays, performance.now(), pause);
      setSuspendedIdx(prev => (prev.join() === r.suspended.join() ? prev : r.suspended));
      if (r.recheckAt !== null) timer = setTimeout(run, Math.max(10, r.recheckAt - performance.now() + 5));
    };
    run();
    return () => clearTimeout(timer);
  }, [windows, displays, pause]);
  const regions = useMemo(() => {
    const dpr = window.devicePixelRatio || 1;
    return regionsFor(suspendedIdx, displays, origin, dpr)
      .filter(r => r.x < window.innerWidth && r.y < window.innerHeight && r.x + r.w > 0 && r.y + r.h > 0);
  }, [suspendedIdx, displays, origin]);

  const params = useMemo(() => ambientParamsFor(effects, active, 'desktop'), [effects, active]);
  const suspend = useMemo(() => {
    const out = {} as Record<AmbientKey, readonly Region[]>;
    for (const k of AMBIENT_KEYS) out[k] = (effects[k]?.pauseOnLargeWindow ?? true) ? regions : [];
    return out;
  }, [effects, regions]);

  return (
    <AmbientCanvas
      effects={params}
      suspend={suspend}
      particleScale={particleScale}
      textureScale={perf.textureScale * perf.renderScale}
    />
  );
}
