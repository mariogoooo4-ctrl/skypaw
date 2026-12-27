/**
 * RainCanvas — overlay part of ATMOS Rain Physics 2.0 (src/rain/simulation.ts).
 *
 * The overlay sits above all windows, so it draws ONLY water that has landed on
 * something: droplets resting on and moving sideways along window top frames,
 * corner drips, the taskbar water strip and the taskbar impact splashes.
 * Atmospheric rainfall is drawn by the desktop layer behind icons and windows
 * (DesktopRain), so rain never covers application content.
 *
 * Coordinates: CSS px. Tracked windows / taskbar arrive in physical px and are
 * divided by devicePixelRatio.
 */

import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import type { OccludedWindow } from '../data/occlusion';
import { fitCanvasToDisplay, releaseCanvas } from './canvasHiDpi';
import { RainSim, type RainWindowInput } from '../rain/simulation';
import { wallClock, type Region } from '../rain/atmosphere';
import { drawLedges, drawDrips, drawTaskbar, drawFx } from '../rain/render';
import { FixedStepper } from '../snow/timestep';
import { getScheduler, type FrameStatus } from '../engine/scheduler';
import { windowOrigin } from '../data/screenOrigin';
import { IS_MAC } from '../data/platform';
import { SnowSim } from '../snow/simulation';
import { dockCornerRadius } from '../snow/constants';

export interface RainParams {
  enabled: boolean;
  intensity: number;
  speed: number;
  windStrength: number;
  windDirection: number;
  trackedWindows?: OccludedWindow[];
  /**
   * Windows hidden by a virtual desktop / Space switch (not closed): their frame water is
   * kept for their return instead of dripping onto the desktop where they are not.
   */
  parkedIds?: readonly number[];
  /** [left, top, right, bottom] in physical pixels, from get_taskbar_rect */
  taskbarRect?: [number, number, number, number] | null;
  dropletSize?: number;
  trailDensity?: number;
  mergeFrequency?: number;
  splashIntensity?: number;
  surfaceDroplets?: boolean;
  windowTrails?: boolean;
  cursorInteraction?: boolean;
  evaporation?: boolean;
  clearSignal?: number;
  /** Regions (CSS px) where rainfall is suspended by a large foreground window. */
  suspendRegions?: Region[];
  /** Developer surface HUD. Ignored in production builds. */
  diagnostics?: boolean;
}

export default function RainCanvas({
  enabled, intensity, speed, windStrength, windDirection,
  trackedWindows,
  parkedIds,
  taskbarRect = null,
  dropletSize      = 50,
  trailDensity     = 50,
  mergeFrequency   = 50,
  splashIntensity  = 55,
  surfaceDroplets  = true,
  windowTrails     = true,
  cursorInteraction = true,
  evaporation      = true,
  clearSignal      = 0,
  suspendRegions,
  diagnostics      = false,
}: RainParams) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<RainSim | null>(null);
  if (!simRef.current) simRef.current = new RainSim(Math.random, wallClock());
  const sim = simRef.current;
  const diagRef = useRef(import.meta.env.DEV && diagnostics);
  const trailsRef = useRef(windowTrails);
  const prevClearRef = useRef(clearSignal);
  const perfRef = useRef({ interval: 16.7, sim: 0, draw: 0, skipped: 0 });

  useEffect(() => { diagRef.current = import.meta.env.DEV && diagnostics; }, [diagnostics]);
  useEffect(() => { trailsRef.current = windowTrails; sim.dirty = true; }, [sim, windowTrails]);

  useEffect(() => {
    sim.setParams({
      intensity, speed, windStrength, windDirection, dropletSize, trailDensity, mergeFrequency, splashIntensity,
      surfaceDroplets, windowTrails, cursorInteraction, evaporation,
    });
  }, [sim, intensity, speed, windStrength, windDirection, dropletSize, trailDensity, mergeFrequency, splashIntensity,
      surfaceDroplets, windowTrails, cursorInteraction, evaporation]);

  useEffect(() => { sim.setSuspended(suspendRegions ?? []); }, [sim, suspendRegions]);

  // Window frames: water is window-local, keyed by HWND. Fully hidden windows
  // keep (and freeze) their water instead of losing it.
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const wins: RainWindowInput[] = (trackedWindows ?? []).filter(w => !w.isMinimized).map(w => ({
      id: w.hwnd,
      left: w.left / dpr, top: w.top / dpr, right: w.right / dpr, bottom: w.bottom / dpr,
      z: w.zOrder, edge: w.edgeRects, fullyOccluded: w.fullyOccluded,
      // Same corner radii the snow rests on (Windows 11 ≈ 8 px, macOS ≈ 10 px, maximized 0).
      cornerR: SnowSim.cornerRadiusFor(w.isMaximized, IS_MAC),
    }));
    sim.syncWindows(wins, parkedIds);
  }, [sim, trackedWindows, parkedIds]);

  useEffect(() => {
    if (!taskbarRect) { sim.setTaskbar(null); return; }
    const dpr = window.devicePixelRatio || 1;
    const rect = { left: taskbarRect[0] / dpr, top: taskbarRect[1] / dpr, right: taskbarRect[2] / dpr, bottom: taskbarRect[3] / dpr };
    // The Mac Dock has rounded ends (as for snow); the Windows taskbar is square, edge to edge.
    sim.setTaskbar(rect, IS_MAC ? dockCornerRadius(rect.bottom - rect.top) : 0);
  }, [sim, taskbarRect]);

  useEffect(() => {
    if (clearSignal !== prevClearRef.current) { prevClearRef.current = clearSignal; sim.clear(); }
  }, [sim, clearSignal]);

  // Cursor: global position from Rust (overlay is click-through) + local events.
  // Only while rain runs: otherwise every mouse move would also wake the
  // scheduler out of its idle mode for the other effects.
  useEffect(() => {
    if (!enabled) return;
    const onMove = (e: MouseEvent) => { sim.setCursor(e.clientX, e.clientY, performance.now() / 1000); if (sim.params.cursorInteraction) getScheduler().wake(); };
    window.addEventListener('mousemove', onMove, { passive: true });
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<{ x: number; y: number }>('atmos://cursor-pos', ev => {
      const dpr = window.devicePixelRatio || 1;
      const o = windowOrigin();
      sim.setCursor(ev.payload.x / dpr - o.x, ev.payload.y / dpr - o.y, performance.now() / 1000);
      if (sim.params.cursorInteraction) getScheduler().wake();
    }).then(fn => { if (disposed) fn(); else unlisten = fn; }).catch(() => {});
    return () => { disposed = true; unlisten?.(); window.removeEventListener('mousemove', onMove); };
  }, [sim, enabled]);

  // ── Fixed-step simulation + render loop (one loop, no work while disabled) ──
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (!enabled) { sim.clear(); releaseCanvas(canvas); return; }

    const stepper = new FixedStepper();
    const step = (dt: number) => sim.step(dt);
    let last: number | null = null;
    let lastW = 0, lastH = 0;

    // Driven by the window's single FrameScheduler (no own rAF loop).
    const frame = (_dt: number, ts: number): FrameStatus => {
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      if (w !== lastW || h !== lastH) { lastW = w; lastH = h; sim.dirty = true; }
      sim.setViewport(w, h);
      const frameDt = last === null ? 1 / 60 : (ts - last) / 1000;
      last = ts;
      const perf = perfRef.current;
      perf.interval += (frameDt * 1000 - perf.interval) * 0.05;

      const t0 = performance.now();
      stepper.advance(frameDt, step);
      const t1 = performance.now();

      // Nothing visible changed (e.g. everything suspended and settled): keep the last frame.
      const changed = sim.dirty || diagRef.current;
      if (changed) {
        sim.dirty = false;
        ctx.clearRect(0, 0, w, h);
        drawLedges(ctx, sim, trailsRef.current);
        drawTaskbar(ctx, sim);
        drawDrips(ctx, sim);
        drawFx(ctx, sim.fx, dpr, sim.blockers);
      } else perf.skipped++;
      const t2 = performance.now();
      perf.sim += ((t1 - t0) - perf.sim) * 0.05;
      perf.draw += ((t2 - t1) - perf.draw) * 0.05;

      if (import.meta.env.DEV && diagRef.current) {
        ctx.save();
        ctx.fillStyle = 'rgba(10,15,25,0.72)';
        ctx.fillRect(w - 300, 4, 295, 58);
        ctx.font = '10px monospace';
        ctx.fillStyle = '#7ecfff';
        let beads = 0; for (const s of sim.ledgeList) beads += s.beads.n;
        const st = sim.stats;
        ctx.fillText(`RAIN 2.0 ledges:${sim.ledgeList.length} beads:${beads} drips:${sim.drips.n} fx:${sim.fx.n} susp:${sim.suspendedRegions.length}`, w - 295, 16);
        ctx.fillText(`water ${sim.totalVolume().toFixed(0)} +${st.added.toFixed(0)} evap ${st.evaporated.toFixed(0)} lost ${st.lost.toFixed(0)}`, w - 295, 30);
        ctx.fillText(`frame ${perf.interval.toFixed(1)}ms sim ${perf.sim.toFixed(2)}ms draw ${perf.draw.toFixed(2)}ms`, w - 295, 44);
        ctx.restore();
      }
      return changed ? 'active' : 'idle';
    };
    sim.dirty = true;
    return getScheduler().subscribe('rain', frame);
  }, [sim, enabled]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute', inset: 0,
        width: '100%', height: '100%',
        pointerEvents: 'none', display: 'block',
      }}
    />
  );
}
