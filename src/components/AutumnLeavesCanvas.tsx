/**
 * AutumnLeavesCanvas — premium interactive autumn leaf physics
 *
 * Features:
 *   • 6 botanical silhouettes: maple (5-lobe), oak (scalloped), birch (serrated),
 *     ginkgo (fan), poplar (oval), elm (asymmetric)
 *   • Depth / parallax: near leaves faster, larger, more saturated
 *   • Multi-frequency wind + per-leaf sway phase
 *   • Gradient + vein rendering
 *   • Per-window settled-leaf tracking; window-move spills leaves
 *   • Global cursor from Tauri atmos://cursor-pos (no click interception)
 *   • dt-based physics (frame-rate independent)
 */

import { useEffect, useRef } from 'react';
import { listen } from '@tauri-apps/api/event';
import { isEdgeVisibleAt } from '../data/occlusion';
import type { OccludedWindow, VisibleRect } from '../data/occlusion';
import { fitCanvasToDisplay, releaseCanvas } from './canvasHiDpi';
import { getScheduler, type FrameStatus } from '../engine/scheduler';
import { windowOrigin } from '../data/screenOrigin';

// ── Constants ─────────────────────────────────────────────────────────────────

const MAX_FALLING  = 200;
const MAX_SETTLED  = 400;
const SCATTER_R    = 130;
const SCATTER_F    = 5.0;
const FLOOR_PAD    = 4;
const MAX_VY       = 220;  // px/s terminal

// Autumn colour palette — base hue for gradient fill
const LEAF_COLORS: [string, string][] = [
  ['#c94040', '#8b1a1a'],  // deep crimson
  ['#d85a20', '#8b3010'],  // burnt orange
  ['#e07015', '#954800'],  // amber orange
  ['#d4a010', '#8b6500'],  // golden yellow
  ['#b88020', '#6b4800'],  // dark gold
  ['#a05020', '#5a2808'],  // brown
  ['#c86010', '#7a3600'],  // rust
  ['#dcc020', '#8a7000'],  // bright yellow
  ['#e08830', '#955000'],  // warm honey
  ['#b04030', '#601818'],  // wine red
];

// ── Types ─────────────────────────────────────────────────────────────────────

interface Leaf {
  x: number; y: number;
  vx: number; vy: number;
  size: number;
  rotation: number;
  rotSpd: number;
  colorIdx: number;
  shape: number;      // 0-5
  alpha: number;
  depth: number;      // 0=far, 1=near
  phase: number;      // individual sway phase
  phaseRate: number;  // sway frequency
  settled: boolean;
  decayRate: number;
  /** Flip angle about the leaf's long axis (3-D roll); drawn as a squash by |cos tilt|. */
  tilt: number;
  tiltSpd: number;
  /** Falling regime: false = flutter (rock and glide), true = tumble end over end. */
  tumble: boolean;
  /** Mean fall speed, px/s. */
  fall: number;
  winIdx: number;     // -1 = floor, ≥0 = window index it settled on
}

interface WinLeafStore {
  hwnd: number;
  left: number; top: number; right: number;
  leaves: Leaf[];
  visibleRects: VisibleRect[];
  /** Visible pieces of the band above the top edge; empty = edge hidden. */
  edgeRects: VisibleRect[];
}

export interface AutumnLeavesParams {
  enabled: boolean;
  intensity: number;
  speed: number;
  windStrength: number;
  windDirection: number;
  leafSize: number;
  decay: boolean;
  gustEnabled: boolean;
  clearSignal: number;
  trackedWindows?: OccludedWindow[];
  cursorInteraction?: boolean;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function targetCount(intensity: number) {
  return Math.round(15 + (intensity / 100) * 165);
}

function sizeMul(leafSize: number) {
  return 0.5 + (leafSize / 100) * 1.0;
}

function mkLeaf(w: number, h: number, scatter: boolean, sm: number): Leaf {
  const depth = Math.pow(Math.random(), 1.3);         // near bias
  const depthScale = 0.55 + depth * 0.9;
  const size = (12 + Math.random() * 15) * sm * depthScale;
  return {
    x: Math.random() * (w + 60) - 30,
    y: scatter
      ? (0.06 + Math.random() * 0.88) * h
      : -size * 2 - Math.random() * 400,
    vx: (Math.random() - 0.5) * 20,
    vy: 10 + Math.random() * 30,
    size,
    rotation: Math.random() * Math.PI * 2,
    rotSpd: (Math.random() - 0.5) * 2.8,
    colorIdx: Math.floor(Math.random() * LEAF_COLORS.length),
    shape: Math.floor(Math.random() * 6),
    alpha: 0.72 + Math.random() * 0.28,
    depth,
    phase: Math.random() * Math.PI * 2,
    phaseRate: 0.6 + Math.random() * 1.4,
    settled: false,
    decayRate: 0,
    winIdx: -1,
    ...fallRegime(depth),
  };
}

/** Real leaves either flutter like a pendulum or tumble end over end — about half each (curled, dry leaves tumble). */
function fallRegime(depth: number): Pick<Leaf, 'tilt' | 'tiltSpd' | 'tumble' | 'fall'> {
  const tumble = Math.random() < 0.45;
  return {
    tilt: Math.random() * Math.PI * 2,
    tiltSpd: tumble ? (Math.random() < 0.5 ? -1 : 1) * (5 + Math.random() * 7) : 0,
    tumble,
    fall: (42 + depth * 70) * (0.8 + Math.random() * 0.4) * (tumble ? 1.15 : 1),
  };
}

function recycleLeaf(l: Leaf, w: number, h: number, sm: number) {
  Object.assign(l, mkLeaf(w, h, false, sm));
}

// ── Leaf shape drawing ────────────────────────────────────────────────────────

type Path2DCtx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/** Symmetric blade along the midrib: tip at y = top·s, base at y = bot·s, half-width w(t) (t = 0 tip … 1 base). */
function blade(ctx: Path2DCtx, s: number, top: number, bot: number, w: (t: number) => number, n = 40): void {
  ctx.moveTo(0, top * s);
  for (let i = 1; i <= n; i++) { const t = i / n; ctx.lineTo(w(t) * s, (top + (bot - top) * t) * s); }
  for (let i = n - 1; i >= 1; i--) { const t = i / n; ctx.lineTo(-w(t) * s * 0.97, (top + (bot - top) * t) * s); }
  ctx.closePath();
}

/** Leaf outlines (tip up, stem down), all symmetric about the midrib except the elm. */
function drawLeafPath(ctx: Path2DCtx, shape: number, s: number) {
  ctx.beginPath();
  switch (shape) {
    case 0: { // Maple: five pointed, toothed lobes, a notch at the stem.
      const lobes = [-90, -35, -145, 15, -195].map(d => d * Math.PI / 180);
      const len = [0.86, 0.78, 0.78, 0.5, 0.5];
      const N = 96;
      for (let i = 0; i <= N; i++) {
        const th = -Math.PI / 2 + (i / N) * Math.PI * 2;
        let r = 0.26;
        for (let k = 0; k < 5; k++) {
          const c = Math.cos(th - lobes[k]);
          if (c > 0) r = Math.max(r, 0.26 + (len[k] - 0.26) * Math.pow(c, 9));
        }
        r += 0.035 * Math.abs(Math.sin(th * 11));             // teeth
        const down = Math.cos(th - Math.PI / 2);                // stem notch
        if (down > 0.9) r *= 0.55 + 0.45 * (1 - (down - 0.9) / 0.1);
        const x = Math.cos(th) * r * s, y = Math.sin(th) * r * s + s * 0.08;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.closePath();
      break;
    }
    case 1: // Oak: long blade with deep rounded lobes.
      blade(ctx, s, -0.9, 0.5, t => 0.42 * Math.pow(Math.sin(Math.PI * Math.min(1, t * 1.05)), 0.7) * (0.6 + 0.4 * Math.abs(Math.cos(t * Math.PI * 4.5))) + 0.02, 60);
      break;
    case 2: // Birch: pointed oval with fine double teeth.
      blade(ctx, s, -0.92, 0.48, t => 0.4 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.8)), 0.9) + (t > 0.08 && t < 0.92 ? 0.025 * ((Math.floor(t * 26) % 2) ? 1 : -0.4) : 0), 52);
      break;
    case 3: { // Ginkgo: a fan from the stem with a shallow notch at the top edge.
      ctx.moveTo(0, s * 0.42);
      const N = 30;
      for (let i = 0; i <= N; i++) {
        const t = i / N, a = (-160 + 140 * t) * Math.PI / 180;
        const notch = 1 - 0.18 * Math.exp(-Math.pow((t - 0.5) / 0.05, 2));
        const r = s * 0.86 * notch * (1 + 0.03 * Math.sin(t * 40));
        ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r + s * 0.42);
      }
      ctx.closePath();
      break;
    }
    case 4: // Aspen/poplar: rounded, broad near the base, short tip, small teeth.
      blade(ctx, s, -0.78, 0.46, t => 0.5 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 0.75) + 0.018 * Math.sin(t * 60), 48);
      break;
    case 5: { // Elm — slightly asymmetric pointed
      ctx.moveTo(0, -s * 0.85);
      ctx.bezierCurveTo( s * 0.5, -s * 0.25,  s * 0.52,  s * 0.28, 0, s * 0.46);
      ctx.bezierCurveTo(-s * 0.42, s * 0.28, -s * 0.44, -s * 0.30, 0, -s * 0.85);
      ctx.closePath();
      break;
    }
  }
}

// Leaf sprites: each shape × colour × side is painted once (device px) and then drawn with drawImage.
const SPR = 128;                       // sprite cell, device px
const SPR_SCALE = 0.42;                // leaf "size" unit as a share of the cell
const spriteCache = new Map<number, HTMLCanvasElement | OffscreenCanvas>();

function paintLeafSprite(shape: number, colorIdx: number, back: boolean): HTMLCanvasElement | OffscreenCanvas | null {
  let cv: HTMLCanvasElement | OffscreenCanvas;
  if (typeof OffscreenCanvas !== 'undefined') cv = new OffscreenCanvas(SPR, SPR);
  else { cv = document.createElement('canvas'); cv.width = SPR; cv.height = SPR; }
  const g = cv.getContext('2d') as CanvasRenderingContext2D | null;
  if (!g) return null;
  const s = SPR * SPR_SCALE;
  g.translate(SPR / 2, SPR / 2);
  const [c1, c2] = LEAF_COLORS[colorIdx];
  const grad = g.createRadialGradient(-s * 0.1, -s * 0.3, s * 0.06, 0, 0, s * 0.95);
  grad.addColorStop(0, c1);
  grad.addColorStop(0.7, c2);
  grad.addColorStop(1, c2);
  g.fillStyle = grad;
  drawLeafPath(g, shape, s);
  g.fill();
  // Underside: paler, matte, veins stand out. Top side: a soft sheen.
  g.fillStyle = back ? 'rgba(255,236,200,0.28)' : 'rgba(255,255,255,0.06)';
  drawLeafPath(g, shape, s);
  g.fill();
  // Dry edge: slightly darker rim.
  g.strokeStyle = 'rgba(60,24,4,0.28)';
  g.lineWidth = Math.max(1, s * 0.035);
  drawLeafPath(g, shape, s);
  g.stroke();
  // A few age spots on some leaves.
  if ((shape * 7 + colorIdx * 3) % 4 === 0) {
    g.fillStyle = 'rgba(70,30,8,0.22)';
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.arc(Math.sin(k * 2.4 + shape) * s * 0.3, Math.cos(k * 1.7 + colorIdx) * s * 0.25, s * (0.04 + k * 0.015), 0, Math.PI * 2);
      g.fill();
    }
  }
  // Veins: midrib and side veins.
  g.strokeStyle = back ? 'rgba(255,240,210,0.42)' : 'rgba(0,0,0,0.16)';
  g.lineWidth = Math.max(1, s * 0.03);
  g.beginPath();
  const top = shape === 2 ? -0.9 : -0.65, bot = shape === 3 ? 0.4 : 0.45;
  g.moveTo(0, s * top); g.lineTo(0, s * bot);
  for (let k = 1; k <= 3; k++) {
    const y = s * (bot - (bot - top) * k / 4.2);
    g.moveTo(0, y); g.lineTo(-s * 0.32, y - s * 0.2);
    g.moveTo(0, y); g.lineTo(s * 0.32, y - s * 0.2);
  }
  g.stroke();
  // Stem.
  g.strokeStyle = back ? 'rgba(150,110,60,0.8)' : 'rgba(90,50,20,0.8)';
  g.lineWidth = Math.max(1, s * 0.04);
  g.beginPath(); g.moveTo(0, s * bot); g.lineTo(s * 0.04, s * (bot + 0.22)); g.stroke();
  return cv;
}

function leafSprite(shape: number, colorIdx: number, back: boolean): HTMLCanvasElement | OffscreenCanvas | null {
  const key = (shape * 16 + colorIdx) * 2 + (back ? 1 : 0);
  let cv = spriteCache.get(key);
  if (!cv) {
    const made = paintLeafSprite(shape, colorIdx, back);
    if (!made) return null;
    cv = made;
    spriteCache.set(key, cv);
  }
  return cv;
}

function drawLeaf(ctx: CanvasRenderingContext2D, leaf: Leaf, dpr: number) {
  // Falling leaves roll about their long axis: squash across the blade and show the paler underside.
  const ct = leaf.settled ? 1 : Math.cos(leaf.tilt);
  const flip = Math.max(0.07, Math.abs(ct));
  const sprite = leafSprite(leaf.shape, leaf.colorIdx, ct < 0);
  if (!sprite) return;
  // Edge-on leaves catch less light.
  ctx.globalAlpha = leaf.alpha * (0.65 + leaf.depth * 0.35) * (0.8 + 0.2 * flip);
  const c = Math.cos(leaf.rotation) * dpr, sn = Math.sin(leaf.rotation) * dpr;
  ctx.setTransform(c * flip, sn * flip, -sn, c, leaf.x * dpr, leaf.y * dpr);
  const d = leaf.size / SPR_SCALE;
  ctx.drawImage(sprite, -d / 2, -d / 2, d, d);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function AutumnLeavesCanvas({
  enabled, intensity, speed, windStrength, windDirection,
  leafSize, decay, gustEnabled, clearSignal, trackedWindows,
  cursorInteraction = true,
}: AutumnLeavesParams) {

  const canvasRef = useRef<HTMLCanvasElement>(null);

  const fallingRef    = useRef<Leaf[]>([]);
  const floorRef      = useRef<Leaf[]>([]);
  const winStoresRef  = useRef<WinLeafStore[]>([]);
  const cursorRef     = useRef({ x: -9999, y: -9999 });
  const paramsRef     = useRef({ intensity, speed, windStrength, windDirection, leafSize, decay, gustEnabled, cursorInteraction });
  const gustRef       = useRef({ strength: 0, timer: 0, next: 300 + Math.random() * 600 });
  const timeRef       = useRef(0);     // seconds since start, for wind formula
  const liveRef       = useRef(false);
  const prevClearRef  = useRef(clearSignal);
  const windowsRef    = useRef<OccludedWindow[]>([]);
  const prevWinPosRef = useRef<Map<number, { left: number; top: number }>>(new Map());
  const lastTRef      = useRef<number | null>(null);

  // Sync params ref
  useEffect(() => {
    paramsRef.current = { intensity, speed, windStrength, windDirection, leafSize, decay, gustEnabled, cursorInteraction };
  }, [intensity, speed, windStrength, windDirection, leafSize, decay, gustEnabled, cursorInteraction]);

  // Sync tracked windows ref + spill leaves when windows move.
  // Occluded windows keep their leaves (hidden); they are released only when
  // the window moves, closes or minimises.
  useEffect(() => {
    const active = (trackedWindows ?? []).filter(w => !w.isMinimized);
    windowsRef.current = active;
    for (const win of active) {
      const store = winStoresRef.current.find(s => s.hwnd === win.hwnd);
      if (store) { store.visibleRects = win.visibleRects; store.edgeRects = win.edgeRects; }
    }

    // Detect window-position changes → spill settled leaves
    const dpr = window.devicePixelRatio || 1;
    for (const win of active) {
      const prev = prevWinPosRef.current.get(win.hwnd);
      if (prev) {
        const dl = (win.left  / dpr) - (prev.left  / dpr);
        const dt = (win.top   / dpr) - (prev.top   / dpr);
        const moved = Math.abs(dl) + Math.abs(dt);
        if (moved > 2) {
          const store = winStoresRef.current.find(s => s.hwnd === win.hwnd);
          if (store) {
            const spill = Math.floor(store.leaves.length * Math.min(1, moved / 40));
            const toSpill = store.leaves.splice(0, spill);
            for (const l of toSpill) {
              l.settled = false;
              l.vx = dl * 4 + (Math.random() - 0.5) * 30;
              l.vy = dt * 2 + Math.random() * 20;
              l.rotSpd = (Math.random() - 0.5) * 3;
              l.winIdx = -1;
              if (fallingRef.current.length < MAX_FALLING) fallingRef.current.push(l);
            }
            // Translate remaining leaves with window
            for (const l of store.leaves) {
              l.x += dl; l.y += dt;
            }
            store.left  = win.left  / dpr;
            store.top   = win.top   / dpr;
            store.right = win.right / dpr;
          }
        }
      }
      prevWinPosRef.current.set(win.hwnd, { left: win.left, top: win.top });
    }

    // Release leaves from windows that disappeared (closed/minimized)
    const activeHwnds = new Set(active.map(w => w.hwnd));
    winStoresRef.current = winStoresRef.current.filter(store => {
      if (!activeHwnds.has(store.hwnd)) {
        for (const l of store.leaves) {
          // Leaves that were hidden behind another window must not fly out over it.
          if (!isEdgeVisibleAt(store, store.top, l.x)) continue;
          l.settled = false;
          l.vy = -(10 + Math.random() * 20);
          l.vx = (Math.random() - 0.5) * 40;
          l.winIdx = -1;
          if (fallingRef.current.length < MAX_FALLING) fallingRef.current.push(l);
        }
        return false;
      }
      return true;
    });
  }, [trackedWindows]);

  // Clear signal
  useEffect(() => {
    if (clearSignal !== prevClearRef.current) {
      prevClearRef.current = clearSignal;
      floorRef.current.length = 0;
      for (const store of winStoresRef.current) store.leaves.length = 0;
    }
  }, [clearSignal]);

  // Cursor — local mouse (passive, no click blocking). Only while leaves run.
  useEffect(() => {
    if (!enabled) return;
    const onMove = (e: MouseEvent) => {
      cursorRef.current = { x: e.clientX, y: e.clientY };
    };
    window.addEventListener('mousemove', onMove, { passive: true });
    return () => window.removeEventListener('mousemove', onMove);
  }, [enabled]);

  // Cursor — global Tauri cursor position (only while leaves run: no 60 Hz IPC otherwise)
  useEffect(() => {
    if (!enabled) return;
    let disposed = false;
    let unlisten: (() => void) | undefined;
    listen<{ x: number; y: number }>('atmos://cursor-pos', (ev) => {
      const dpr = window.devicePixelRatio || 1;
      cursorRef.current = {
        x: ev.payload.x / dpr - windowOrigin().x,
        y: ev.payload.y / dpr - windowOrigin().y,
      };
    }).then(fn => { if (disposed) fn(); else unlisten = fn; }).catch(() => {});
    return () => { disposed = true; unlisten?.(); cursorRef.current = { x: -9999, y: -9999 }; };
  }, [enabled]);

  // ── Main animation loop ────────────────────────────────────────────────────
  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;

    if (!enabled) {
      liveRef.current = false;
      releaseCanvas(canvas);
      return;
    }

    if (fallingRef.current.length === 0) {
      const p = paramsRef.current;
      const sm = sizeMul(p.leafSize);
      const n = Math.min(targetCount(p.intensity), MAX_FALLING);
      const r = canvas.getBoundingClientRect();
      fallingRef.current = Array.from({ length: n }, () =>
        mkLeaf(r.width, r.height, true, sm)
      );
    }

    liveRef.current = true;
    lastTRef.current = null;

    // Driven by the window's single FrameScheduler (no own rAF loop).
    const frame = (_dt: number, ts: number): FrameStatus => {
      if (!liveRef.current) return 'idle';

      // dt capped at 50ms to avoid huge jumps on tab resume
      const dtMs = lastTRef.current === null ? 16 : Math.min(ts - lastTRef.current, 50);
      lastTRef.current = ts;
      const dt = dtMs / 1000;
      timeRef.current += dt;
      const T = timeRef.current;

      const p = paramsRef.current;
      const { w, h, dpr } = fitCanvasToDisplay(canvas, ctx);
      const speedMul = 0.4 + (p.speed / 100) * 1.6;
      const sm = sizeMul(p.leafSize);

      // ── Multi-frequency wind ───────────────────────────────────────────────
      const ws = p.windStrength / 100;
      const rawWind = Math.sin(T * 0.08) * 8 + Math.sin(T * 0.21 + 1.1) * 5 + Math.sin(T * 0.47 + 3.1) * 2;
      const dirBias = (p.windDirection / 100) * 2.0;
      const gust = gustRef.current;
      if (p.gustEnabled) {
        gust.timer += dt;
        if (gust.timer >= gust.next) {
          gust.strength = (Math.random() - 0.3) * 80 * ws;
          gust.timer = 0;
          gust.next = 2 + Math.random() * 6;
        }
        gust.strength *= Math.pow(0.985, dtMs);
      } else {
        gust.strength = 0;
      }
      const totalWind = (rawWind * ws + dirBias + gust.strength / 60) * speedMul;

      // ── Manage falling count ───────────────────────────────────────────────
      const target = Math.min(targetCount(p.intensity), MAX_FALLING);
      while (fallingRef.current.length < target)
        fallingRef.current.push(mkLeaf(w, h, false, sm));
      if (fallingRef.current.length > target)
        fallingRef.current.length = target;

      // ── Cursor scatter ─────────────────────────────────────────────────────
      if (p.cursorInteraction) {
        const { x: cx, y: cy } = cursorRef.current;
        if (cx > -200) {
          const scattered: number[] = [];
          for (let i = 0; i < floorRef.current.length; i++) {
            const sl = floorRef.current[i];
            const dx = sl.x - cx, dy = sl.y - cy;
            const dist = Math.sqrt(dx * dx + dy * dy);
            if (dist < SCATTER_R && dist > 0.5) {
              const force = (1 - dist / SCATTER_R) * SCATTER_F;
              sl.vx = (dx / dist) * force * 60;
              sl.vy = (dy / dist) * force * 60 - 60;
              sl.rotSpd = (Math.random() - 0.5) * 3;
              sl.settled = false;
              sl.decayRate = 0;
              if (fallingRef.current.length < MAX_FALLING) fallingRef.current.push(sl);
              scattered.push(i);
            }
          }
          for (let i = scattered.length - 1; i >= 0; i--)
            floorRef.current.splice(scattered[i], 1);

          // Also scatter window-top leaves
          for (const store of winStoresRef.current) {
            const scattered2: number[] = [];
            for (let i = 0; i < store.leaves.length; i++) {
              const sl = store.leaves[i];
              // A cursor over a front window must not disturb leaves hidden behind it.
              if (!isEdgeVisibleAt(store, store.top, sl.x)) continue;
              const dx = sl.x - cx, dy = sl.y - cy;
              const dist = Math.sqrt(dx * dx + dy * dy);
              if (dist < SCATTER_R * 0.7 && dist > 0.5) {
                const force = (1 - dist / (SCATTER_R * 0.7)) * SCATTER_F;
                sl.vx = (dx / dist) * force * 60;
                sl.vy = (dy / dist) * force * 60 - 50;
                sl.rotSpd = (Math.random() - 0.5) * 3;
                sl.settled = false;
                sl.winIdx = -1;
                if (fallingRef.current.length < MAX_FALLING) fallingRef.current.push(sl);
                scattered2.push(i);
              }
            }
            for (let i = scattered2.length - 1; i >= 0; i--)
              store.leaves.splice(scattered2[i], 1);
          }
        }
      }

      // ── Update falling leaves ──────────────────────────────────────────────
      for (const f of fallingRef.current) {
        f.phase += f.phaseRate * dt;

        // Air: shared wind (near leaves feel it more on screen) and a gentle response lag.
        let glide: number, fallNow: number;
        if (f.tumble) {
          // Tumbling: spins end over end, glides steadily to one side, fall pulses twice per turn.
          f.tilt += f.tiltSpd * dt;
          glide = Math.sign(f.tiltSpd) * f.fall * 0.3;
          fallNow = f.fall * (0.9 + 0.22 * Math.cos(2 * f.tilt));
        } else {
          // Fluttering (falling-plate pendulum): rocks side to side, fastest at mid-swing,
          // nearly hanging — even lifting — at each turning point.
          f.tilt = 1.05 * Math.sin(f.phase);
          glide = Math.cos(f.phase) * (26 + 22 * f.depth);
          fallNow = f.fall * (1 - 0.7 * Math.cos(2 * f.phase));
        }
        const targetVx = (totalWind * 60) * (0.35 + 0.65 * f.depth) + glide * (0.6 + 0.4 * ws + 0.4);
        f.vx += (targetVx - f.vx) * Math.min(1, dt * 2.4);
        f.vy += (fallNow * speedMul - f.vy) * Math.min(1, dt * 3);
        f.vy = Math.min(f.vy, MAX_VY * speedMul);

        f.x += f.vx * dt;
        f.y += f.vy * dt;
        // Rocking leaves also swing their tip with the pendulum.
        f.rotation += f.rotSpd * dt * (f.tumble ? 0.6 : 0.35) + (f.tumble ? 0 : Math.cos(f.phase) * f.phaseRate * dt * 0.5);

        // Horizontal wrap
        if      (f.x < -f.size * 2) f.x = w + f.size;
        else if (f.x > w + f.size)  f.x = -f.size * 2;

        // Settle on canvas floor
        if (f.y + f.size * 0.6 >= h - FLOOR_PAD) {
          f.y = h - FLOOR_PAD - f.size * 0.1;
          f.settled = true;
          f.vx = 0; f.vy = 0;
          f.decayRate = p.decay ? 0.012 + Math.random() * 0.018 : 0;
          f.winIdx = -1;
          if (floorRef.current.length < MAX_SETTLED) floorRef.current.push({ ...f });
          recycleLeaf(f, w, h, sm);
          continue;
        }

        // Settle on window tops
        let didSettle = false;
        for (let wi = 0; wi < windowsRef.current.length; wi++) {
          const win = windowsRef.current[wi];
          const wl = win.left  / dpr;
          const wr = win.right / dpr;
          const wt = win.top   / dpr;
          if (f.x >= wl && f.x <= wr && f.y + f.size * 0.5 >= wt && f.y < wt + 22 && f.vy > 0) {
            // Only settle where this window's top edge is actually visible.
            if (!isEdgeVisibleAt(win, wt, f.x)) continue;
            f.y = wt - f.size * 0.1;
            f.settled = true;
            // Preserve lateral momentum so the leaf slides and tumbles to a stop.
            f.vx *= 0.3;
            f.vy = 0;
            f.rotSpd *= 0.35;
            f.decayRate = p.decay ? 0.012 + Math.random() * 0.018 : 0;
            f.winIdx = wi;
            // Find or create store
            let store = winStoresRef.current.find(s => s.hwnd === win.hwnd);
            if (!store) {
              store = {
                hwnd: win.hwnd, left: wl, top: wt, right: wr, leaves: [],
                visibleRects: win.visibleRects, edgeRects: win.edgeRects,
              };
              winStoresRef.current.push(store);
            } else {
              store.visibleRects = win.visibleRects;
              store.edgeRects    = win.edgeRects;
            }
            const totalWinLeaves = winStoresRef.current.reduce((a, s) => a + s.leaves.length, 0);
            if (totalWinLeaves < MAX_SETTLED / 2) store.leaves.push({ ...f });
            recycleLeaf(f, w, h, sm);
            didSettle = true;
            break;
          }
        }
        if (didSettle) continue;
      }

      // ── Update settled leaves (decay + wind sway) ──────────────────────────
      const decayThisFrame = p.decay;
      let si = 0;
      while (si < floorRef.current.length) {
        const sl = floorRef.current[si];
        if (decayThisFrame && sl.decayRate > 0) {
          sl.alpha -= sl.decayRate * dt;
          if (sl.alpha <= 0) { floorRef.current.splice(si, 1); continue; }
        }
        // Gentle wind sway for settled leaves
        if (Math.abs(totalWind) > 1.2) {
          sl.rotation += totalWind * 0.0004 * Math.sin(T * 2 + sl.phase);
        }
        si++;
      }
      for (const store of winStoresRef.current) {
        let wi2 = 0;
        while (wi2 < store.leaves.length) {
          const sl = store.leaves[wi2];
          if (decayThisFrame && sl.decayRate > 0) {
            sl.alpha -= sl.decayRate * dt;
            if (sl.alpha <= 0) { store.leaves.splice(wi2, 1); continue; }
          }
          if (Math.abs(sl.vx) > 0.5 || Math.abs(sl.rotSpd) > 0.02) {
            // Leaf still sliding/tumbling from landing impact.
            const edgeMargin = sl.size * 0.5;
            sl.x = Math.max(store.left + edgeMargin, Math.min(store.right - edgeMargin, sl.x + sl.vx * dt));
            sl.vx    *= Math.pow(0.88, dtMs / 16);
            sl.rotation += sl.rotSpd * dt;
            sl.rotSpd *= Math.pow(0.90, dtMs / 16);
          } else if (Math.abs(totalWind) > 1.2) {
            sl.rotation += totalWind * 0.0004 * Math.sin(T * 2 + sl.phase);
          }
          wi2++;
        }
      }

      // ── Render ────────────────────────────────────────────────────────────
      ctx.clearRect(0, 0, w, h);

      // Sort falling by depth (far first)
      fallingRef.current.sort((a, b) => a.depth - b.depth);

      // Floor settled
      for (const sl of floorRef.current) drawLeaf(ctx, sl, dpr);
      // Window-top settled — clipped to the visible edge band and the visible
      // top strip of the window face, so leaves never paint over a front window.
      for (const store of winStoresRef.current) {
        if (store.leaves.length === 0 || store.edgeRects.length === 0) continue;
        ctx.save();
        ctx.beginPath();
        for (const er of store.edgeRects) ctx.rect(er.x, er.y, er.w, er.h);
        for (const vr of store.visibleRects) {
          const y0 = Math.max(vr.y, store.top), y1 = Math.min(vr.y + vr.h, store.top + 40);
          if (y1 > y0) ctx.rect(vr.x, y0, vr.w, y1 - y0);
        }
        ctx.clip();
        for (const sl of store.leaves) drawLeaf(ctx, sl, dpr);
        ctx.restore();
      }
      // Falling (near over far)
      for (const fl of fallingRef.current) drawLeaf(ctx, fl, dpr);

      ctx.globalAlpha = 1;
      return 'active';
    };

    const unsubscribe = getScheduler().subscribe('autumn', frame);
    return () => {
      liveRef.current = false;
      unsubscribe();
    };
  }, [enabled]);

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
