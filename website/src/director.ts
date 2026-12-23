/**
 * Effect director: owns every live canvas on the page and keeps the rule
 * "one live effect at a time". Loaded lazily after the page has loaded.
 *
 *   • An area's effect is created the first time it comes near the viewport.
 *   • The most visible area (≥ 15 % on screen) runs; every other area is paused and
 *     keeps its last frame. A card preview, while it plays, takes precedence.
 *   • A hidden tab stops everything (the effects library does that itself).
 *   • If an area's frames average over 8 ms for 2 s, its Amount drops one step.
 */
import { createEffect, type Amount, type EffectHandle, type Kind, type LedgeRect, type PlayEvent } from './effects/index.ts';

export interface AreaSpec {
  root: HTMLElement;
  canvas: HTMLCanvasElement;
  kind: Kind;
  amount?: Amount;
  ground?: () => number;
  ledges?: () => readonly (LedgeRect | null)[];
  pointerTarget?: HTMLElement;
  maxDpr?: number;
  interactive?: boolean;
  onPlay?: (e: PlayEvent) => void;
  /** Only runs while previewed (effect cards). */
  previewOnly?: boolean;
}

interface Area { spec: AreaSpec; fx: EffectHandle | null; ratio: number; off: boolean; kind: Kind; amount: Amount; slowSince: number }

const LEVELS: Amount[] = ['light', 'medium', 'heavy'];

export class Director {
  private areas = new Map<string, Area>();
  private userPaused = false;
  private forceMotion = false;
  private previewing: string | null = null;
  private active: string | null = null;
  private ratioIO: IntersectionObserver;
  private nearIO: IntersectionObserver;
  private byRoot = new Map<Element, string>();
  private timer = 0;

  constructor(opts: { paused: boolean; forceMotion: boolean }) {
    this.userPaused = opts.paused;
    this.forceMotion = opts.forceMotion;
    const th = [0, 0.05, 0.15, 0.25, 0.35, 0.5, 0.65, 0.8, 0.95, 1];
    this.ratioIO = new IntersectionObserver((entries) => {
      for (const e of entries) { const n = this.byRoot.get(e.target); const a = n ? this.areas.get(n) : null; if (a) a.ratio = e.isIntersecting ? e.intersectionRatio : 0; }
      this.pick();
    }, { threshold: th });
    this.nearIO = new IntersectionObserver((entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        const n = this.byRoot.get(e.target); const a = n ? this.areas.get(n) : null;
        if (a && !a.fx) this.create(n!, a);
      }
      this.pick();
    }, { rootMargin: '300px 0px' });
    this.timer = window.setInterval(() => this.adapt(), 1000);
  }

  add(name: string, spec: AreaSpec): void {
    const a: Area = { spec, fx: null, ratio: 0, off: false, kind: spec.kind, amount: spec.amount ?? 'medium', slowSince: 0 };
    this.areas.set(name, a);
    this.byRoot.set(spec.root, name);
    this.ratioIO.observe(spec.root);
    this.nearIO.observe(spec.root);
  }

  private create(name: string, a: Area): void {
    const s = a.spec;
    a.fx = createEffect(s.canvas, {
      kind: a.kind, amount: a.amount, ground: s.ground, ledges: s.ledges, onPlay: s.onPlay,
      pointerTarget: s.pointerTarget ?? s.root, maxDpr: s.maxDpr ?? 1.5, interactive: s.interactive !== false,
      reducedMotion: this.forceMotion ? false : undefined, seed: 7 + name.length,
    });
    a.fx.pause();
  }

  private pick(): void {
    let best: string | null = null, br = 0.15;
    if (this.previewing) best = this.previewing;
    else for (const [n, a] of this.areas) { if (!a.spec.previewOnly && !a.off && a.ratio >= br) { best = n; br = a.ratio; } }
    this.active = best;
    for (const [n, a] of this.areas) {
      if (!a.fx) continue;
      if (n === best && !this.userPaused && !a.off) a.fx.resume(); else a.fx.pause();
    }
  }

  /** Average frame cost over 8 ms for 2 s → one Amount step down (BRIEF §6.2). */
  private adapt(): void {
    const a = this.active ? this.areas.get(this.active) : null;
    if (!a?.fx || !a.fx.running) return;
    const st = a.fx.stats();
    if (st.frames < 90 || st.meanMs <= 8) { a.slowSince = 0; return; }
    const now = performance.now();
    if (!a.slowSince) { a.slowSince = now; return; }
    if (now - a.slowSince < 2000) return;
    a.slowSince = 0;
    const i = LEVELS.indexOf(a.amount);
    if (i > 0) { a.amount = LEVELS[i - 1]; a.fx.setAmount(a.amount); }
  }

  get(name: string): EffectHandle | null { return this.areas.get(name)?.fx ?? null; }
  isRunning(name: string): boolean { return !!this.areas.get(name)?.fx?.running; }

  setKind(name: string, kind: Kind): void {
    const a = this.areas.get(name); if (!a) return;
    a.kind = kind; a.fx?.setKind(kind);
  }
  setAmount(name: string, amount: Amount): void {
    const a = this.areas.get(name); if (!a) return;
    a.amount = amount; a.fx?.setAmount(amount);
  }
  /** Amount "Off" or a section's own pause. */
  setOff(name: string, off: boolean): void {
    const a = this.areas.get(name); if (!a) return;
    a.off = off; this.pick();
  }
  setPaused(paused: boolean): void { this.userPaused = paused; this.pick(); }

  /** Reduced-motion visitors who press Play effects: rebuild the effects with motion on. */
  setForceMotion(on: boolean): void {
    if (this.forceMotion === on) return;
    this.forceMotion = on;
    for (const [n, a] of this.areas) if (a.fx) { a.fx.destroy(); a.fx = null; this.create(n, a); }
    this.pick();
  }

  preview(name: string | null): void {
    if (name) { const a = this.areas.get(name); if (a && !a.fx) this.create(name, a); }
    this.previewing = name;
    this.pick();
  }

  shake(name: string, i: number, dir = 0): void { this.areas.get(name)?.fx?.shake(i, dir); }
  gesture(name: string, k: 'sweep' | 'throw'): boolean {
    const a = this.areas.get(name);
    if (!a?.fx) return false;
    if (this.active !== name) return false;
    return a.fx.gesture(k);
  }
  refreshLedges(name: string): void { this.areas.get(name)?.fx?.refreshLedges(); }

  destroy(): void {
    clearInterval(this.timer);
    this.ratioIO.disconnect(); this.nearIO.disconnect();
    for (const a of this.areas.values()) a.fx?.destroy();
    this.areas.clear();
  }
}
