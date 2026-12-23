/**
 * AmbientCanvas — ONE canvas and ONE scheduler subscription for every ambient
 * effect of the overlay (Blossom Petals, Spring Pollen, Fireflies,
 * Starfall). Replaces the former per-effect canvases, each of which
 * ran its own requestAnimationFrame loop.
 *
 * The engine (src/ambient/engine.ts) only creates systems for enabled effects;
 * when nothing is alive the canvas is cleared once, its backing store released,
 * and the scheduler is told the surface is idle.
 */
import { memo, useEffect, useRef } from 'react';
import { AmbientEngine, AMBIENT_KEYS, type AmbientKey } from '../ambient/engine';
import type { AmbientParams, Region } from '../ambient/common';
import { wallClock } from '../rain/atmosphere';
import { fitCanvasToDisplay, releaseCanvas } from './canvasHiDpi';
import { getScheduler, type FrameStatus } from '../engine/scheduler';

export interface AmbientCanvasProps {
  /** Settings per ambient effect (enabled already combined with global on/pause). */
  effects: Readonly<Record<AmbientKey, AmbientParams>>;
  /** Suspended regions per effect (large-window pause), CSS px. */
  suspend: Readonly<Record<AmbientKey, readonly Region[]>>;
  particleScale: number;
  textureScale: number;
}

function AmbientCanvas({ effects, suspend, particleScale, textureScale }: AmbientCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<AmbientEngine | null>(null);
  if (!engineRef.current) engineRef.current = new AmbientEngine(Math.random, wallClock());
  const engine = engineRef.current;
  const anyOn = AMBIENT_KEYS.some(k => effects[k].enabled);

  // Read-only diagnostics hook for the test harness (particle counts, live systems); costs nothing unless called.
  useEffect(() => {
    const w = window as unknown as { __atmosAmbient?: unknown };
    w.__atmosAmbient = { stats: () => engine.stats(), keys: () => engine.activeKeys() };
    return () => { delete w.__atmosAmbient; };
  }, [engine]);

  useEffect(() => {
    for (const k of AMBIENT_KEYS) engine.setEffect(k, effects[k]);
    getScheduler().wake();
  }, [engine, effects]);

  useEffect(() => {
    for (const k of AMBIENT_KEYS) engine.setSuspended(k, suspend[k]);
    getScheduler().wake();
  }, [engine, suspend]);

  useEffect(() => {
    // textureScale already includes the render scale (sprites match the backing store).
    engine.setQuality(particleScale, (window.devicePixelRatio || 1) * textureScale);
  }, [engine, particleScale, textureScale]);

  // One scheduler subscription while any ambient effect is on or still fading out;
  // it removes itself once everything is off and gone (no idle callback left).
  const anyOnRef = useRef(anyOn);
  anyOnRef.current = anyOn;
  const subRef = useRef<(() => void) | null>(null);
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !anyOn || subRef.current) return;
    let cleared = false;
    const frame = (dt: number): FrameStatus => {
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      engine.setViewport(w, h);
      engine.advance(dt);
      if (engine.isIdle()) {
        if (!cleared) { ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.clearRect(0, 0, canvas.width, canvas.height); releaseCanvas(canvas); cleared = true; }
        if (!anyOnRef.current) {
          // Everything off and faded: free pools + atlas, stop being scheduled.
          engine.dispose();
          subRef.current?.(); subRef.current = null;
        }
        return 'idle';
      }
      cleared = false;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      engine.draw(ctx, dpr);
      // Slow scenes (fireflies, pollen, stars between meteors) are drawn at the
      // scheduler's slow rate; a meteor or petals bring back the full rate.
      getScheduler().setSlow('ambient', engine.isSlowMotion());
      return 'active';
    };
    subRef.current = getScheduler().subscribe('ambient', frame);
  }, [engine, anyOn]);

  useEffect(() => () => { subRef.current?.(); subRef.current = null; engine.dispose(); }, [engine]);

  return (
    <canvas
      ref={canvasRef}
      data-atmos-ambient=""
      style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', pointerEvents: 'none', display: 'block' }}
    />
  );
}

export default memo(AmbientCanvas);
