/**
 * Dev-only effects lab (served by `npm run dev` at /lab.html; not part of the
 * app build). Shows one effect full-screen over a test background so its look
 * can be tuned without the Tauri overlay.
 *   ?fx=snow|sakura|pollen|fireflies|starfall|leaves  &bg=night|day|photo  &i=intensity &w=wind
 *   Snow: the mouse plays with the snow (sweep; press on a drift and drag to roll a snowball).
 */
import { createRoot } from 'react-dom/client';
import { useEffect, useRef } from 'react';
import { SnowSim } from '../snow/simulation';
import { seededRng } from '../snow/timestep';
import { drawSurface, drawFlakes, drawLoose, drawBalls, drawCarry } from '../snow/render';
import { AmbientEngine, AMBIENT_KEYS, type AmbientKey } from '../ambient/engine';
import { AMBIENT_DEFAULTS } from '../ambient/common';
import AutumnLeavesCanvas from '../components/AutumnLeavesCanvas';
import { fitCanvasToDisplay } from '../components/canvasHiDpi';

const q = new URLSearchParams(location.search);
const fx = q.get('fx') ?? 'snow';
const bg = q.get('bg') ?? 'night';
const I = Number(q.get('i') ?? 60), W = Number(q.get('w') ?? 30);

const BACKGROUNDS: Record<string, string> = {
  night: 'linear-gradient(180deg,#0b1626 0%,#1a2b45 55%,#2c3d55 100%)',
  day: 'linear-gradient(180deg,#9fb6cf 0%,#c9d6e3 60%,#e7edf3 100%)',
  photo: 'radial-gradient(ellipse at 30% 20%,#3d5a73 0%,#1d2c3c 45%,#0d141d 100%)',
  dusk: 'linear-gradient(180deg,#2a2140 0%,#6b4a6e 50%,#d39a7c 100%)',
};

function Snow() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    const sim = new SnowSim(seededRng(7));
    sim.setParams({ intensity: I, speed: 38, windStrength: W, windDirection: 12, accumulation: true,
      meltingEnabled: false, snowflakeSize: 50, snowDepth: 50 });
    // Cursor play, as in the overlay: here every press is a "desktop" press.
    sim.setCursorPlay(true);
    let down = false;
    const pt = (e: MouseEvent) => { const r = canvas.getBoundingClientRect(); sim.setPointer(e.clientX - r.left, e.clientY - r.top, down, true, performance.now() / 1000); };
    const onDown = (e: MouseEvent) => { if (e.button === 0) { down = true; pt(e); } };
    const onUp = (e: MouseEvent) => { if (e.button === 0) { down = false; pt(e); } };
    window.addEventListener('mousemove', pt); window.addEventListener('mousedown', onDown); window.addEventListener('mouseup', onUp);
    (window as unknown as { __snow: SnowSim }).__snow = sim;
    let raf = 0, last = performance.now(), acc = 0;
    const loop = (ts: number) => {
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      sim.setViewport(w, h);
      sim.setTaskbar({ left: 0, top: h - 48, right: w, bottom: h });
      acc += Math.min(0.1, (ts - last) / 1000); last = ts;
      while (acc >= 1 / 60) { sim.step(1 / 60); acc -= 1 / 60; }
      ctx.clearRect(0, 0, w, h);
      for (const s of sim.surfaceList) drawSurface(ctx, s, 0);
      drawLoose(ctx, sim.loose);
      drawBalls(ctx, sim.balls, false);
      drawCarry(ctx, sim.carry);
      drawFlakes(ctx, sim.flakes, dpr);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('mousemove', pt); window.removeEventListener('mousedown', onDown); window.removeEventListener('mouseup', onUp);
    };
  }, []);
  return <canvas ref={ref} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
}

function Ambient({ k }: { k: AmbientKey }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!, ctx = canvas.getContext('2d')!;
    const eng = new AmbientEngine(Math.random, 0);
    eng.setQuality(1, window.devicePixelRatio || 1);
    for (const key of AMBIENT_KEYS) eng.setEffect(key, { ...AMBIENT_DEFAULTS, enabled: key === k, intensity: I, windStrength: W });
    let raf = 0, last = performance.now();
    const loop = (ts: number) => {
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      eng.setViewport(w, h);
      eng.advance(Math.min(0.1, (ts - last) / 1000)); last = ts;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      eng.draw(ctx, dpr);
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [k]);
  return <canvas ref={ref} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />;
}

function Lab() {
  return (
    <div style={{ position: 'absolute', inset: 0, background: BACKGROUNDS[bg] ?? BACKGROUNDS.night }}>
      {fx === 'snow' && <Snow />}
      {fx === 'leaves' && <AutumnLeavesCanvas enabled intensity={I} speed={40} windStrength={W} windDirection={10}
        leafSize={50} decay gustEnabled clearSignal={0} trackedWindows={[]} />}
      {(AMBIENT_KEYS as readonly string[]).includes(fx) && <Ambient k={fx as AmbientKey} />}
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Lab />);
