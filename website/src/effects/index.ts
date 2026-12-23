/**
 * Skypaw website effects: the app's own snow, blossom petals, fireflies and
 * autumn leaves on a plain Canvas 2D, with no dependencies.
 *
 *   const fx = createEffect(canvas, { kind: 'snow', amount: 'medium', ground: () => canvas.clientHeight, interactive: true });
 *   fx.setKind('petals'); fx.setAmount('heavy'); fx.pause(); fx.resume(); fx.destroy();
 *
 * Host behaviour
 *   • DPR-aware backing store (capped at 2), resized with a ResizeObserver.
 *   • Fixed 60 Hz simulation step, rendering at the display rate.
 *   • Stops its rAF loop when the tab is hidden, when the canvas is off screen
 *     (IntersectionObserver) and on pause(); resumes without a time jump.
 *   • prefers-reduced-motion: draws one static frame (and redraws it on resize
 *     or when the kind/amount changes) and never animates.
 *   • Pointer events (mouse, pen and touch). Snow: hover sweeps the drift,
 *     press-and-hold on the drift rolls a snowball, release drops it, a flick
 *     throws it. A touch that starts on the drift does not scroll the page;
 *     any other touch scrolls as usual. Presses on links, buttons and form
 *     controls are ignored. Listeners go on `pointerTarget` (default: the
 *     canvas's parent), so the canvas itself can sit under the page content
 *     with pointer-events: none.
 *   • `ground()` is the y of the pile/landing line in CSS px relative to the
 *     canvas top. It is read on resize and twice a second.
 */
import { AMOUNTS, FixedStepper, KINDS, TUNING, type Amount, type EffectSystem, type Kind, type PointerPhase } from './core.ts';
import { SnowSystem, type LedgeRect } from './snow.ts';
import { PetalSystem } from './petals.ts';
import { FireflySystem } from './fireflies.ts';
import { LeafSystem } from './leaves.ts';
import { PollenSystem, RainSystem, StarfallSystem } from './extras.ts';

export type { Amount, Kind } from './core.ts';
export type { LedgeRect } from './snow.ts';
export type PlayEvent = 'sweep' | 'throw';
export { AMOUNTS, KINDS } from './core.ts';

export interface EffectOptions {
  kind: Kind;
  amount?: Amount;
  /** y of the ground / snow-pile line in CSS px, relative to the canvas top. Default: canvas height. */
  ground?: () => number;
  /** Pointer play (sweep, snowballs, wakes). Default true. */
  interactive?: boolean;
  /** Element that receives pointer events. Default: canvas.parentElement (or the canvas). */
  pointerTarget?: HTMLElement;
  /** Backing-store DPR cap. Default 2. */
  maxDpr?: number;
  /** Force reduced motion on/off. Default: follow prefers-reduced-motion. */
  reducedMotion?: boolean;
  /** RNG seed (deterministic scenes). */
  seed?: number;
  /**
   * Ledges above the ground where snow also settles (button and window tops), CSS px
   * relative to the canvas top-left. Read with the ground, and on refreshLedges(). Keep the order stable.
   */
  ledges?: () => readonly (LedgeRect | null | undefined)[];
  /** Called (at most a few times a second) when the visitor sweeps snow or throws a snowball. */
  onPlay?: (e: PlayEvent) => void;
}

export interface EffectStats {
  /** Mean CPU ms per rendered frame (simulation steps + draw) over the last 120 frames. */
  meanMs: number;
  /** 95th percentile of the same window. */
  p95Ms: number;
  maxMs: number;
  /** Rendered frames per second over the last second. */
  fps: number;
  frames: number;
  width: number; height: number; dpr: number;
}

export interface EffectHandle {
  /** Switch effect. Live (not reduced motion) switches melt the settled snow and start the new weather from the top. */
  setKind(kind: Kind): void;
  /** Re-read the ledges now (call while a ledge moves, e.g. a dragged window). */
  refreshLedges(): void;
  /** Knock the snow off ledge i (button hover). */
  shake(i: number, dir?: number): void;
  /** Keyboard play: sweep the drift left to right, or roll and throw a snowball from the middle. */
  gesture(kind: 'sweep' | 'throw'): boolean;
  setAmount(amount: Amount): void;
  pause(): void;
  resume(): void;
  destroy(): void;
  readonly kind: Kind;
  readonly amount: Amount;
  /** True while the animation loop runs (not paused, visible, on screen, motion allowed). */
  readonly running: boolean;
  readonly reducedMotion: boolean;
  stats(): EffectStats;
  /**
   * Step the simulation by `seconds` (in 60 Hz steps) and draw once, synchronously, even while
   * paused or hidden. For tests, screenshots and benchmarks; returns the CPU ms it took.
   */
  advance(seconds: number): number;
  /** Debug view of the current system (counts, pile mass; snow depth at x if given). */
  inspect(x?: number): Record<string, number | string | boolean>;
}

const INTERACTIVE_SELECTOR = 'a, button, input, select, textarea, label, summary, [role="button"], [data-effect-ignore]';
const STAT_N = 120;

function makeSystem(kind: Kind, amount: Amount, seed?: number): EffectSystem {
  const t = TUNING[kind][amount];
  switch (kind) {
    case 'snow': return new SnowSystem(t, seed);
    case 'petals': return new PetalSystem(t, seed);
    case 'fireflies': return new FireflySystem(t, seed);
    case 'leaves': return new LeafSystem(t, seed);
    case 'rain': return new RainSystem(t, seed);
    case 'pollen': return new PollenSystem(t, seed);
    case 'starfall': return new StarfallSystem(t, seed);
  }
}

export function createEffect(canvas: HTMLCanvasElement, options: EffectOptions): EffectHandle {
  const ctxOrNull = canvas.getContext('2d', { alpha: true });
  if (!ctxOrNull) throw new Error('createEffect: 2D canvas is not available');
  const ctx: CanvasRenderingContext2D = ctxOrNull;
  if (!KINDS.includes(options.kind)) throw new Error(`createEffect: unknown kind "${options.kind}"`);

  let kind: Kind = options.kind;
  let amount: Amount = options.amount && AMOUNTS.includes(options.amount) ? options.amount : 'medium';
  const interactive = options.interactive !== false;
  const maxDpr = options.maxDpr ?? 2;
  const groundFn = options.ground;
  const target: HTMLElement = options.pointerTarget ?? canvas.parentElement ?? canvas;

  let sys = makeSystem(kind, amount, options.seed);
  /** The previous system while it melts away after a season switch. */
  let outgoing: EffectSystem | null = null;
  const stepper = new FixedStepper();
  // Scripted pointer samples for keyboard play: [phase(0 move,1 down,2 up,3 leave), x, y] per frame.
  let script: Float32Array | null = null, scriptI = 0;
  let lastSweeps = 0, lastThrows = 0;

  let cssW = 0, cssH = 0, dpr = 1, ground = 0;
  let userPaused = false, pageHidden = typeof document !== 'undefined' && document.hidden, onScreen = true;
  let destroyed = false;
  let raf = 0, last = -1, frameNo = 0, lastGroundCheck = 0;

  const mq = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : null;
  let reduced = options.reducedMotion ?? (mq ? mq.matches : false);

  // Frame-time ring (allocation-free).
  const ring = new Float32Array(STAT_N);
  const sorted = new Float32Array(STAT_N);
  let ringN = 0, ringHead = 0, frames = 0, fpsCount = 0, fpsT0 = 0, fps = 0;

  const readGround = (): number => {
    const g = groundFn ? groundFn() : cssH;
    return Number.isFinite(g) ? Math.max(0, Math.min(cssH, g)) : cssH;
  };

  function measure(): boolean {
    const w = canvas.clientWidth, h = canvas.clientHeight;
    const d = Math.min(maxDpr, Math.max(1, (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)));
    if (w <= 0 || h <= 0) return false;
    const bw = Math.round(w * d), bh = Math.round(h * d);
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    const changed = w !== cssW || h !== cssH || d !== dpr;
    cssW = w; cssH = h; dpr = d;
    ground = readGround();
    sys.resize(cssW, cssH, ground);
    readLedges();
    return changed;
  }

  function readLedges(): void {
    if (!options.ledges || !sys.setLedges) return;
    try { sys.setLedges(options.ledges()); } catch { /* layout not ready */ }
  }

  function render(): void {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (outgoing) outgoing.draw(ctx, dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sys.draw(ctx, dpr);
  }

  function drawStatic(): void {
    if (cssW <= 0) return;
    sys.prime();
    render();
  }

  function frame(ts: number): void {
    raf = 0;
    if (!shouldRun()) { last = -1; return; }
    raf = requestAnimationFrame(frame);
    const t0 = performance.now();
    const dt = last < 0 ? 1 / 60 : (ts - last) / 1000;
    last = ts;
    if (++frameNo - lastGroundCheck >= 30) {
      lastGroundCheck = frameNo;
      const g = readGround();
      if (Math.abs(g - ground) > 0.5) { ground = g; sys.resize(cssW, cssH, ground); }
      readLedges();
      if (options.onPlay && sys instanceof SnowSystem) {
        if (sys.sweeps !== lastSweeps) { lastSweeps = sys.sweeps; options.onPlay('sweep'); }
        if (sys.throws !== lastThrows) { lastThrows = sys.throws; options.onPlay('throw'); }
      }
    }
    if (script) {
      const k = scriptI * 3;
      if (k >= script.length) script = null;
      else {
        const ph = script[k], tSec = performance.now() / 1000;
        sys.pointer(ph === 0 ? 'move' : ph === 1 ? 'down' : ph === 2 ? 'up' : 'leave', script[k + 1], script[k + 2], tSec);
        scriptI++;
      }
    }
    if (outgoing) {
      outgoing.step(Math.min(dt, 0.05));
      if (outgoing.finished !== false) outgoing = null;
    }
    stepper.advance(dt, sys);
    render();
    const ms = performance.now() - t0;
    ring[ringHead] = ms; ringHead = (ringHead + 1) % STAT_N; if (ringN < STAT_N) ringN++;
    frames++; fpsCount++;
    if (ts - fpsT0 >= 1000) { fps = fpsCount * 1000 / (ts - fpsT0); fpsCount = 0; fpsT0 = ts; }
  }

  function shouldRun(): boolean { return !destroyed && !userPaused && !pageHidden && onScreen && !reduced && cssW > 0; }

  function update(): void {
    if (shouldRun()) {
      if (!raf) { last = -1; fpsT0 = performance.now(); fpsCount = 0; raf = requestAnimationFrame(frame); }
    } else if (raf) { cancelAnimationFrame(raf); raf = 0; last = -1; }
  }

  // ── observers ──────────────────────────────────────────────────────────────
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => {
    measure();
    if (reduced) drawStatic();
    else if (!raf) render();
    rectDirty = true;
    update();
  }) : null;
  ro?.observe(canvas);

  const io = typeof IntersectionObserver === 'function' ? new IntersectionObserver((entries) => {
    for (const e of entries) onScreen = e.isIntersecting;
    update();
  }, { rootMargin: '64px' }) : null;
  io?.observe(canvas);

  const onVisibility = () => { pageHidden = document.hidden; update(); };
  document.addEventListener('visibilitychange', onVisibility);

  const onMotion = () => {
    if (options.reducedMotion !== undefined || !mq) return;
    reduced = mq.matches;
    if (reduced) drawStatic();
    update();
  };
  mq?.addEventListener?.('change', onMotion);

  // ── pointer ────────────────────────────────────────────────────────────────
  let rect = canvas.getBoundingClientRect();
  let rectDirty = false;
  let capturing = -1;
  const onScroll = () => { rectDirty = true; };
  const local = (e: PointerEvent, phase: PointerPhase): boolean => {
    if (rectDirty) { rect = canvas.getBoundingClientRect(); rectDirty = false; }
    return sys.pointer(phase, e.clientX - rect.left, e.clientY - rect.top, e.timeStamp / 1000);
  };
  const onMove = (e: PointerEvent) => {
    if (!shouldRun()) return;
    if (e.pointerType !== 'mouse' && capturing !== e.pointerId) return;   // touch: only a gesture we own
    local(e, 'move');
  };
  const onDown = (e: PointerEvent) => {
    if (!shouldRun() || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const el = e.target as Element | null;
    if (el && el !== canvas && typeof el.closest === 'function' && el.closest(INTERACTIVE_SELECTOR)) return;
    rectDirty = true;
    if (local(e, 'down')) {
      capturing = e.pointerId;
      try { target.setPointerCapture(e.pointerId); } catch { /* not capturable */ }
      if (e.pointerType === 'mouse') e.preventDefault();   // no text selection while rolling
    }
  };
  const onUp = (e: PointerEvent) => {
    if (capturing === e.pointerId) {
      capturing = -1;
      try { target.releasePointerCapture(e.pointerId); } catch { /* already released */ }
      local(e, 'up');
    } else if (e.pointerType === 'mouse') local(e, 'up');
  };
  const onLeave = (e: PointerEvent) => {
    if (e.pointerType === 'mouse' && capturing !== e.pointerId) sys.pointer('leave', 0, 0, e.timeStamp / 1000);
  };
  // A touch that begins on the snow pile must not scroll the page (pointerdown fires first).
  const onTouchStart = (e: TouchEvent) => { if (capturing !== -1 && e.cancelable) e.preventDefault(); };

  if (interactive) {
    target.addEventListener('pointermove', onMove, { passive: true });
    target.addEventListener('pointerdown', onDown);
    target.addEventListener('pointerup', onUp, { passive: true });
    target.addEventListener('pointercancel', onUp, { passive: true });
    target.addEventListener('pointerleave', onLeave, { passive: true });
    target.addEventListener('touchstart', onTouchStart, { passive: false });
    window.addEventListener('scroll', onScroll, { passive: true, capture: true });
    window.addEventListener('resize', onScroll, { passive: true });
  }

  // First paint: a full scene straight away (no empty sky while particles arrive).
  measure();
  sys.prime();
  render();
  update();

  function switchSystem(next: EffectSystem): void {
    const prev = sys;
    const live = shouldRun() && !reduced;
    outgoing = null;
    if (live && prev.melt) { prev.melt(1.2); outgoing = prev; }
    sys = next;
    stepper.accumulator = 0;
    capturing = -1;
    script = null;
    lastSweeps = 0; lastThrows = 0;
    if (cssW > 0) {
      sys.resize(cssW, cssH, ground);
      readLedges();
      sys.prime();
      if (live && sys.enter) sys.enter();
      render();
    }
  }

  /** Keyboard play scripts, in canvas CSS px (one sample per rendered frame). */
  function makeScript(kind: 'sweep' | 'throw'): Float32Array | null {
    if (!(sys instanceof SnowSystem) || cssW <= 0) return null;
    const out: number[] = [];
    if (kind === 'sweep') {
      const y = ground - 3, n = 54;
      for (let i = 0; i <= n; i++) out.push(0, (i / n) * cssW, y);
      out.push(3, 0, 0);
    } else {
      let x = cssW * 0.5;
      const s = sys;
      let y = ground - s.heightAt(x) - 2;
      if (!s.wantsPress(x, y)) {
        for (let dx = 20; dx < cssW * 0.5; dx += 20) {
          if (s.wantsPress(x + dx, ground - s.heightAt(x + dx) - 2)) { x += dx; break; }
          if (s.wantsPress(x - dx, ground - s.heightAt(x - dx) - 2)) { x -= dx; break; }
        }
        y = ground - s.heightAt(x) - 2;
      }
      out.push(0, x, y, 1, x, y);
      for (let i = 1; i <= 30; i++) out.push(0, x + i * 4, ground - s.heightAt(x + i * 4) - 6);
      const x1 = x + 120;
      for (let i = 1; i <= 5; i++) out.push(0, x1 + i * 22, ground - 10 - i * 30);
      out.push(2, x1 + 110, ground - 160);
    }
    return new Float32Array(out);
  }

  return {
    setKind(k: Kind) {
      if (destroyed || k === kind || !KINDS.includes(k)) return;
      kind = k;
      switchSystem(makeSystem(kind, amount, options.seed));
    },
    setAmount(a: Amount) {
      if (destroyed || a === amount || !AMOUNTS.includes(a)) return;
      amount = a;
      sys.setTuning(TUNING[kind][amount]);
      if (reduced) drawStatic();
    },
    refreshLedges() { readLedges(); if (!raf && cssW > 0) render(); },
    shake(i: number, dir?: number) {
      if (destroyed || reduced || !sys.shakeLedge) return;
      sys.shakeLedge(i, dir);
      if (!raf) render();
    },
    gesture(k: 'sweep' | 'throw') {
      if (destroyed || !shouldRun()) return false;
      script = makeScript(k); scriptI = 0;
      return script !== null;
    },
    pause() { userPaused = true; update(); },
    resume() { userPaused = false; update(); },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      update();
      ro?.disconnect(); io?.disconnect();
      document.removeEventListener('visibilitychange', onVisibility);
      mq?.removeEventListener?.('change', onMotion);
      if (interactive) {
        target.removeEventListener('pointermove', onMove);
        target.removeEventListener('pointerdown', onDown);
        target.removeEventListener('pointerup', onUp);
        target.removeEventListener('pointercancel', onUp);
        target.removeEventListener('pointerleave', onLeave);
        target.removeEventListener('touchstart', onTouchStart);
        window.removeEventListener('scroll', onScroll, { capture: true });
        window.removeEventListener('resize', onScroll);
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      canvas.width = 0; canvas.height = 0;
    },
    get kind() { return kind; },
    get amount() { return amount; },
    get running() { return raf !== 0; },
    get reducedMotion() { return reduced; },
    stats(): EffectStats {
      const n = ringN;
      let sum = 0, max = 0;
      for (let i = 0; i < n; i++) { const v = ring[i]; sorted[i] = v; sum += v; if (v > max) max = v; }
      const view = sorted.subarray(0, n).sort();
      const p95 = n ? view[Math.min(n - 1, Math.floor(n * 0.95))] : 0;
      return { meanMs: n ? sum / n : 0, p95Ms: p95, maxMs: max, fps, frames, width: cssW, height: cssH, dpr };
    },
    advance(seconds: number): number {
      if (destroyed) return 0;
      const t0 = performance.now();
      if (canvas.clientWidth !== cssW || canvas.clientHeight !== cssH) { measure(); rectDirty = true; }
      const n = Math.max(1, Math.round(seconds * 60));
      for (let i = 0; i < n; i++) sys.step(1 / 60);
      render();
      return performance.now() - t0;
    },
    inspect(x?: number) {
      const s = sys as unknown as Record<string, unknown>;
      const out: Record<string, number | string | boolean> = { kind, amount, running: raf !== 0, ground };
      if (sys instanceof SnowSystem) {
        out.pileMass = Math.round(sys.pileMass()); out.snowballs = sys.ballCount(); out.carrying = sys.carrying;
        out.heightAtCenter = Math.round(sys.heightAt(cssW / 2) * 10) / 10;
        if (x !== undefined) out.heightAtX = Math.round(sys.heightAt(x) * 10) / 10;
      } else if (typeof s.count === 'number') out.particles = s.count;
      if (sys instanceof LeafSystem) out.settled = sys.settledCount;
      return out;
    },
  };
}
