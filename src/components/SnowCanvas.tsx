/**
 * SnowCanvas — React shell around the ATMOS snow simulation (src/snow/).
 *
 * The simulation (heightfield surfaces per window, shelter map, loose snow,
 * snowballs, interaction) is pure TypeScript and runs on a fixed 60 Hz step;
 * this component feeds it window geometry / settings / pointer input and
 * renders it with DPR-correct Canvas 2D.
 *
 */

import { getScheduler, type FrameStatus } from '../engine/scheduler';
import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { invoke } from '@tauri-apps/api/core';
import type { OccludedWindow, VisibleRect } from '../data/occlusion';
import type { TrackedWindow } from '../hooks/useWindowTracker';
import type { SnowPlaySettings } from '../data/effectsState';
import { fitCanvasToDisplay, releaseCanvas } from './canvasHiDpi';
import { SnowSim, type WindowInput } from '../snow/simulation';
import { FixedStepper } from '../snow/timestep';
import { FIXED_DT, SURFACE_ID_TASKBAR } from '../snow/constants';
import { maxHeight } from '../snow/surface';
import type { SnowSurface } from '../snow/surface';
import { drawSurface, drawFlakes, drawLoose, drawBalls, drawCarry, drawExposure, drawToolCursor } from '../snow/render';
import { brushRadius } from '../snow/simulation';
import { windowOrigin } from '../data/screenOrigin';
import { IS_MAC } from '../data/platform';
import { dockCornerRadius } from '../snow/constants';

export interface SnowParams {
  enabled: boolean;
  intensity: number; speed: number;
  windStrength: number; windDirection: number;
  accumulation: boolean; meltingEnabled: boolean;
  snowflakeSize: number; snowDepth: number; icicleFrequency: number;
  clearSignal: number;
  trackedWindows?: OccludedWindow[];
  /** Every tracked window incl. ATMOS occluders (hides the ground behind them). */
  allWindows?: TrackedWindow[];
  /**
   * Windows hidden by a virtual desktop / Space switch (not closed): their snow is parked
   * and comes back with them instead of falling off.
   */
  parkedIds?: readonly number[];
  /** [left, top, right, bottom] in physical pixels from get_taskbar_rect */
  taskbarRect?: [number, number, number, number] | null;
  /**
   * "Play with snow" (overlay only): the global cursor sweeps snow and a press
   * that begins on a desktop/taskbar drift rolls a snowball. Needs the Rust
   * cursor poll (button + desk); the app preview leaves it off.
   */
  cursorPlay?: boolean;
  snowPlayMode?: boolean;
  snowPlaySettings?: SnowPlaySettings;
  /** Developer HUD + exposure map. Ignored in production builds. */
  diagnostics?: boolean;
  /** Large-window suspension: overlay regions (CSS px) where snow is hidden and frozen. */
  suspendRegions?: VisibleRect[];
}

function drawOrder(a: SnowSurface, b: SnowSurface): number {
  const rank = (s: SnowSurface) => (s.kind === 'ground' ? 0 : s.kind === 'window' ? 1 : 2);
  return rank(a) - rank(b) || b.z - a.z;
}

export default function SnowCanvas({
  enabled, intensity, speed, windStrength, windDirection,
  accumulation, meltingEnabled, snowflakeSize, snowDepth, icicleFrequency,
  clearSignal, trackedWindows, allWindows, parkedIds, taskbarRect = null, cursorPlay = false, snowPlayMode = false, snowPlaySettings,
  diagnostics = false, suspendRegions,
}: SnowParams) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const simRef = useRef<SnowSim | null>(null);
  if (!simRef.current) simRef.current = new SnowSim(Math.random);
  const sim = simRef.current;

  const diagRef = useRef(import.meta.env.DEV && diagnostics);
  const iceRef  = useRef(icicleFrequency);
  const perfRef = useRef({ interval: 16.7, sim: 0, render: 0, steps: 0, worstSim: 0 });
  const physNoteRef = useRef('simple (rapier loads with Snow Play)');
  const prevClearRef = useRef(clearSignal);

  useEffect(() => { diagRef.current = import.meta.env.DEV && diagnostics; }, [diagnostics]);
  useEffect(() => { iceRef.current = icicleFrequency; }, [icicleFrequency]);

  useEffect(() => {
    sim.setParams({ intensity, speed, windStrength, windDirection, accumulation, meltingEnabled, snowflakeSize, snowDepth });
  }, [sim, intensity, speed, windStrength, windDirection, accumulation, meltingEnabled, snowflakeSize, snowDepth]);

  useEffect(() => { sim.setPlay(snowPlaySettings, snowPlayMode); }, [sim, snowPlaySettings, snowPlayMode]);
  useEffect(() => { sim.setCursorPlay(cursorPlay); }, [sim, cursorPlay]);

  const regionsKey = JSON.stringify(suspendRegions ?? []);
  useEffect(() => { sim.setSuspended(JSON.parse(regionsKey)); }, [sim, regionsKey]);

  // Rapier is only needed for snowballs; load it lazily the first time Snow
  // Play is turned on. The analytic backend stays as the fallback.
  useEffect(() => {
    if (!snowPlayMode || sim.physics.name !== 'simple') return;
    let cancelled = false;
    physNoteRef.current = 'loading rapier…';
    import('../snow/rapierPhysics')
      .then(m => m.createRapierPhysics())
      .then(ph => {
        if (cancelled || sim.physics.name !== 'simple') { ph.dispose(); return; }
        sim.setPhysics(ph);
        physNoteRef.current = ph.name;
      })
      .catch(err => { physNoteRef.current = `simple (rapier failed: ${String(err).slice(0, 40)})`; });
    return () => { cancelled = true; };
  }, [sim, snowPlayMode]);

  useEffect(() => {
    if (clearSignal !== prevClearRef.current) { prevClearRef.current = clearSignal; sim.clear(); }
  }, [sim, clearSignal]);

  // Window surfaces (CSS px). Snow is keyed by HWND inside the simulation.
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const wins: WindowInput[] = (trackedWindows ?? []).filter(w => !w.isMinimized).map(w => ({
      id: w.hwnd,
      left: w.left / dpr, top: w.top / dpr, right: w.right / dpr, bottom: w.bottom / dpr,
      z: w.zOrder,
      cornerR: SnowSim.cornerRadiusFor(w.isMaximized, IS_MAC),
      clip: w.edgeRects,
    }));
    const blockers: VisibleRect[] = (allWindows ?? trackedWindows ?? []).filter(w => !w.isMinimized).map(w => ({
      x: w.left / dpr, y: w.top / dpr, w: (w.right - w.left) / dpr, h: (w.bottom - w.top) / dpr,
    }));
    sim.syncWindows(wins, blockers, performance.now() / 1000, parkedIds);
  }, [sim, trackedWindows, allWindows, parkedIds]);

  useEffect(() => {
    if (!taskbarRect) { sim.setTaskbar(null); return; }
    const dpr = window.devicePixelRatio || 1;
    const rect = { left: taskbarRect[0] / dpr, top: taskbarRect[1] / dpr, right: taskbarRect[2] / dpr, bottom: taskbarRect[3] / dpr };
    // The Mac Dock has rounded ends (about a fifth of its height): the snow follows them down
    // instead of overhanging the corners. A Windows taskbar is square.
    sim.setTaskbar(rect, IS_MAC ? dockCornerRadius(rect.bottom - rect.top) : 0);
  }, [sim, taskbarRect]);

  // Cursor, local events (the app preview; the click-through overlay gets none).
  useEffect(() => {
    if (!enabled) return;
    const onMove = (e: MouseEvent) => {
      const r = canvasRef.current?.getBoundingClientRect();
      if (r) sim.setCursor(e.clientX - r.left, e.clientY - r.top, performance.now() / 1000);
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [sim, enabled]);

  // Cursor, global (Rust poll, physical px): position, primary button and
  // whether the press went to the desktop/taskbar. Only while snow runs and
  // something uses it: a disabled canvas takes no 60 Hz cursor IPC.
  useEffect(() => {
    if (!enabled) return;
    if (!cursorPlay && !snowPlayMode) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    const scheduler = getScheduler();
    listen<{ x: number; y: number; down?: boolean; desk?: boolean }>('atmos://cursor-pos', ev => {
      const dpr = window.devicePixelRatio || 1;
      const { x, y, down = false, desk = false } = ev.payload;
      const o = windowOrigin();
      sim.setPointer(x / dpr - o.x, y / dpr - o.y, down, desk, performance.now() / 1000);
      // Cursor activity: make sure the loop runs (it may idle while nothing moves).
      if (!sim.isFullySuspended()) scheduler.wake();
    }).then(fn => { if (disposed) fn(); else unlisten = fn; }).catch(() => {});
    return () => { disposed = true; unlisten?.(); };
  }, [sim, enabled, cursorPlay, snowPlayMode]);

  // Mac lab only (SKYPAW_LAB set; lab_enabled is false everywhere else): one line a second with
  // the pointer and the ground as the overlay sees them.
  useEffect(() => {
    if (!enabled || !cursorPlay) return;
    let disposed = false;
    let id: ReturnType<typeof setInterval> | undefined;
    invoke<boolean>('lab_enabled').then(on => {
      if (!on || disposed) return;
      id = setInterval(() => {
        const tb = sim.surfaces.get(SURFACE_ID_TASKBAR);
        const line = JSON.stringify({
          cx: Math.round(sim.cursorX), cy: Math.round(sim.cursorY), down: sim['buttonDown'],
          sl: window.screenLeft, st: window.screenTop, origin: windowOrigin(), dpr: window.devicePixelRatio, vw: innerWidth, vh: innerHeight,
          ground: sim['taskbar'], groundSnow: tb ? Math.round(tb.h.reduce((a, b) => a + b, 0)) : null,
          blockers: sim['blockers'].length, surfaces: sim.surfaceList.length, balls: sim.balls.length, carry: sim.carry.active,
        });
        invoke('lab_log', { line }).catch(() => {});
      }, 1000);
    }).catch(() => {});
    return () => { disposed = true; if (id) clearInterval(id); };
  }, [sim, enabled, cursorPlay]);

  // Snow Play: the overlay only receives mouse input while play mode is on.
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !snowPlayMode) return;
    const pos = (e: MouseEvent) => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top, performance.now() / 1000] as const;
    };
    const down = (e: MouseEvent) => { if (e.button === 0) sim.pointerDown(...pos(e)); };
    const move = (e: MouseEvent) => sim.pointerMove(...pos(e));
    const up   = (e: MouseEvent) => { if (e.button === 0) sim.pointerUp(...pos(e)); };
    const leave = (e: MouseEvent) => sim.pointerUp(...pos(e));
    const noMenu = (e: MouseEvent) => e.preventDefault();
    canvas.addEventListener('mousedown', down);
    canvas.addEventListener('mousemove', move);
    canvas.addEventListener('mouseup', up);
    canvas.addEventListener('mouseleave', leave);
    canvas.addEventListener('contextmenu', noMenu);
    return () => {
      canvas.removeEventListener('mousedown', down);
      canvas.removeEventListener('mousemove', move);
      canvas.removeEventListener('mouseup', up);
      canvas.removeEventListener('mouseleave', leave);
      canvas.removeEventListener('contextmenu', noMenu);
    };
  }, [sim, snowPlayMode]);

  // ── Fixed-timestep simulation + render loop ─────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    if (!enabled) { releaseCanvas(canvas); return; }

    const stepper = new FixedStepper();
    const step = (dt: number) => sim.step(dt);
    const order: SnowSurface[] = [];
    let last: number | null = null;
    let staticDrawn = false, lastW = 0, lastH = 0;

    // Driven by the window's single FrameScheduler (no own rAF loop).
    const frame = (_dt: number, ts: number): FrameStatus => {
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      sim.setViewport(w, h);
      const frameDt = last === null ? FIXED_DT : (ts - last) / 1000;
      last = ts;
      const perf = perfRef.current;
      perf.interval += (frameDt * 1000 - perf.interval) * 0.05;

      const t0 = performance.now();
      perf.steps = stepper.advance(frameDt, step);
      const t1 = performance.now();

      // Fully suspended under a large window: only the (static) taskbar drift is
      // visible. Draw it once, then leave the canvas untouched until something moves.
      const frozen = sim.isFullySuspended() && sim.loose.n === 0 && sim.balls.length === 0 && !sim.carry.active;
      if (frozen && staticDrawn && w === lastW && h === lastH) return 'idle';
      staticDrawn = frozen; lastW = w; lastH = h;

      ctx.clearRect(0, 0, w, h);
      // Suspended regions (large foreground window): everything except the
      // taskbar/ground drift is clipped out there; the snow itself is kept.
      const regions = sim.suspendRegions;
      const clipOut = () => {
        ctx.save();
        if (!regions.length) return;
        ctx.beginPath();
        ctx.rect(0, 0, w, h);
        for (const r of regions) ctx.rect(r.x, r.y, r.w, r.h);
        ctx.clip('evenodd');
      };
      if (sim.params.accumulation) {
        order.length = 0;
        for (const s of sim.surfaceList) order.push(s);
        order.sort(drawOrder);
        const ice = (iceRef.current / 100) * 0.45;
        for (const s of order) {
          if (s.kind === 'window') {
            if (sim.isSurfaceSuspended(s)) continue;
            clipOut(); drawSurface(ctx, s, ice); ctx.restore();
          } else drawSurface(ctx, s, ice);
        }
      }
      clipOut();
      drawLoose(ctx, sim.loose);
      drawBalls(ctx, sim.balls, sim.play.trailEnabled);
      drawCarry(ctx, sim.carry);
      drawFlakes(ctx, sim.flakes, dpr);
      if (sim.playMode) drawToolCursor(ctx, sim.cursorX, sim.cursorY, sim.tool, brushRadius(sim.play.brushSize), sim.shovelActive || sim.carry.active);
      ctx.restore();
      const t2 = performance.now();

      perf.sim += ((t1 - t0) - perf.sim) * 0.05;
      perf.render += ((t2 - t1) - perf.render) * 0.05;
      perf.worstSim = Math.max(perf.worstSim * 0.995, t1 - t0);

      if (import.meta.env.DEV && diagRef.current) drawHud(ctx, sim, canvas, w, h, dpr, perf, physNoteRef.current);
      return 'active';
    };
    return getScheduler().subscribe('snow', frame);
  }, [sim, enabled]);

  return (
    <canvas
      ref={canvasRef}
      style={{
        position: 'absolute', inset: 0,
        width: '100%', height: '100%',
        pointerEvents: snowPlayMode ? 'auto' : 'none',
        display: 'block',
        cursor: snowPlayMode ? 'none' : 'default',   // the tool cursor is drawn on the canvas
      }}
    />
  );
}

/** Used JS heap (Chromium/WebView2 only). */
function jsHeapMb(): string {
  const m = (performance as unknown as { memory?: { usedJSHeapSize: number; totalJSHeapSize: number } }).memory;
  return m ? `${(m.usedJSHeapSize / 1048576).toFixed(1)}/${(m.totalJSHeapSize / 1048576).toFixed(0)}MB` : 'n/a';
}

function drawHud(
  ctx: CanvasRenderingContext2D, sim: SnowSim, canvas: HTMLCanvasElement,
  w: number, h: number, dpr: number,
  perf: { interval: number; sim: number; render: number; steps: number; worstSim: number },
  phys: string,
): void {
  for (const s of sim.surfaceList) drawExposure(ctx, s);
  const st = sim.stats;
  const lines: Array<[string, string]> = [
    ['#8cf', `SNOW 2.0  surfaces:${sim.surfaceList.length} flakes:${sim.flakes.n} loose:${sim.loose.n} balls:${sim.balls.length}`],
    ['#8cf', `canvas ${canvas.width}x${canvas.height} = css ${w.toFixed(0)}x${h.toFixed(0)} @dpr ${dpr.toFixed(2)}  phys:${phys}`],
    ['#8cf', `frame ${perf.interval.toFixed(1)}ms (${(1000 / perf.interval).toFixed(0)} fps)  sim ${perf.sim.toFixed(2)}ms (max ${perf.worstSim.toFixed(1)})  draw ${perf.render.toFixed(2)}ms  steps ${perf.steps}`],
    ['#8cf', `mass ${sim.totalMass().toFixed(0)}  +${st.massAdded.toFixed(0)} melt ${st.massMelted.toFixed(0)} lost ${st.massLost.toFixed(0)} gone ${st.massRemoved.toFixed(0)}  wind ${sim.windPx.toFixed(0)}px/s slope ${sim.slope.toFixed(2)}`],
    ['#8cf', `js heap ${jsHeapMb()}  bodies ${sim.physics.bodyCount}  t ${sim.time.toFixed(0)}s`],
  ];
  for (const s of sim.surfaceList) {
    if (lines.length > 14) break;
    let vis = 0, exp = 0;
    for (let c = 0; c < s.cols; c++) { vis += s.vis[c]; exp += s.exposure[c]; }
    const label = s.kind === 'window' ? `win ${s.id} z${s.z}` : s.kind;
    lines.push([s.kind === 'window' ? '#fc8' : '#8f8',
      `${label} (${s.left.toFixed(0)},${s.top.toFixed(0)}) w${s.width.toFixed(0)} max:${maxHeight(s).toFixed(1)}px vis:${(100 * vis / s.cols).toFixed(0)}% exp:${(100 * exp / Math.max(1, vis)).toFixed(0)}%`]);
  }
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = 'rgba(10,15,25,0.85)';
  ctx.fillRect(4, 4, 470, lines.length * 14 + 8);
  ctx.font = '10px monospace';
  lines.forEach(([color, text], i) => { ctx.fillStyle = color; ctx.fillText(text, 8, 16 + i * 14); });
  ctx.restore();
}
