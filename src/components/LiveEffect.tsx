/**
 * LiveEffect (RC8) — a light CSS impression of the running effects over the hero picture
 * (the desktop itself shows the real renderer). Particles are plain elements animated with
 * transform and opacity only (compositor work, no script loop); the count follows Amount.
 * Not rendered while paused or with reduced motion; paused while the window is hidden
 * (.atmos-hidden .particle).
 */
import { memo, useMemo, type CSSProperties } from 'react';
import type { EffectKey } from '../data/effectsState';
import type { Amount } from '../data/amount';

interface Spec { n: number; kind: 'fall' | 'float' | 'streak'; size: [number, number]; dur: [number, number]; color: string[]; w?: number; h?: number; round?: string; rot?: number; glow?: string }

const SPECS: Record<EffectKey, Spec> = {
  snow:         { n: 54, kind: 'fall',   size: [2.5, 5.5],   dur: [7, 13],   color: ['rgba(235,242,255,0.92)'], round: '50%' },
  rain:         { n: 54, kind: 'fall',   size: [1, 1],   dur: [0.7, 1.1], color: ['rgba(170,200,240,0.55)'], w: 1, h: 16, round: '1px' },
  sakura:       { n: 18, kind: 'fall',   size: [5, 8],   dur: [8, 13],   color: ['rgba(252,182,214,0.92)', 'rgba(255,214,231,0.9)'], round: '60% 0 60% 0', rot: 300 },
  autumnLeaves: { n: 14, kind: 'fall',   size: [7, 10],  dur: [7, 11],   color: ['rgba(217,119,6,0.92)', 'rgba(185,65,20,0.9)', 'rgba(234,170,30,0.9)'], round: '60% 40% 60% 40% / 50%', rot: 420 },
  pollen:       { n: 26, kind: 'float',  size: [2, 3],   dur: [6, 10],   color: ['rgba(255,232,160,0.85)'], round: '50%', glow: '0 0 4px rgba(255,220,140,0.6)' },
  fireflies:    { n: 18, kind: 'float',  size: [3, 4],   dur: [4, 7],    color: ['rgba(246,204,92,0.95)'], round: '50%', glow: '0 0 8px rgba(246,204,92,0.85)' },
  starfall:     { n: 4,  kind: 'streak', size: [1, 1],   dur: [5, 9],    color: ['rgba(236,240,250,0.95)'], w: 1.5, h: 56, round: '1px' },
};

const SCALE: Record<Amount, number> = { off: 0, light: 0.55, medium: 1, heavy: 1.6 };

/** Deterministic 0–1 noise, so particles do not jump on re-render. */
const rnd = (i: number, salt: number) => { const x = Math.sin(i * 12.9898 + salt * 78.233) * 43758.5453; return x - Math.floor(x); };
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function particles(key: EffectKey, amount: Amount): CSSProperties[] {
  const s = SPECS[key];
  const n = Math.max(s.kind === 'streak' ? 2 : 4, Math.round(s.n * SCALE[amount]));
  const out: CSSProperties[] = [];
  for (let i = 0; i < n; i++) {
    const size = lerp(s.size[0], s.size[1], rnd(i, 1));
    const dur = lerp(s.dur[0], s.dur[1], rnd(i, 2));
    const base: Record<string, string | number> = {
      left: `${rnd(i, 3) * 100}%`,
      width: `${s.w ?? size}px`, height: `${s.h ?? size}px`,
      background: s.color[i % s.color.length], borderRadius: s.round ?? '50%',
      animationDuration: `${dur}s`, animationDelay: `${-rnd(i, 4) * dur}s`,
      animationIterationCount: 'infinite', animationTimingFunction: s.kind === 'float' ? 'ease-in-out' : 'linear',
      '--o': s.kind === 'float' ? 0.9 : 0.85,
    };
    if (s.glow) base.boxShadow = s.glow;
    if (s.kind === 'fall') {
      Object.assign(base, { top: '-24px', animationName: 'sp-fall', '--dx': `${(rnd(i, 5) - 0.3) * (key === 'rain' ? 40 : 90)}px`, '--rot': `${(s.rot ?? 0) * (rnd(i, 6) - 0.5) * 2}deg` });
      if (key === 'rain') base.transformOrigin = 'top';
    } else if (s.kind === 'float') {
      Object.assign(base, { top: `${15 + rnd(i, 7) * 75}%`, animationName: 'sp-float', '--dx': `${(rnd(i, 8) - 0.5) * 60}px`, '--dy': `${(rnd(i, 9) - 0.6) * 40}px` });
    } else {
      Object.assign(base, { top: `${rnd(i, 10) * 35}%`, animationName: 'sp-streak', '--dx': '-140px', '--fall': '170px', '--rot': '40deg' });
    }
    out.push(base as CSSProperties);
  }
  return out;
}

/** `levels`: an amount per effect (the creator's picks), else `amount` for every effect. */
function LiveEffect({ effects, amount, levels }: { effects: readonly EffectKey[]; amount: Amount; levels?: Readonly<Partial<Record<EffectKey, Amount>>> }) {
  const list = useMemo(() => effects.flatMap(k => particles(k, levels?.[k] ?? amount).map((style, i) => ({ key: `${k}-${i}`, style }))), [effects, amount, levels]);
  if (list.length === 0) return null;
  return (
    <span className="live-fx" aria-hidden>
      {list.map(p => <span key={p.key} className="particle live-p" style={p.style} />)}
    </span>
  );
}

export default memo(LiveEffect);
