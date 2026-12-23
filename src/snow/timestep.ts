import { FIXED_DT, MAX_SUBSTEPS } from './constants.ts';

export type Rng = () => number;

/** Deterministic PRNG (mulberry32) so simulations are reproducible in tests. */
export function seededRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Fixed-timestep accumulator: rendering runs at the display rate while the
 * simulation always advances in FIXED_DT steps. Excess time beyond
 * MAX_SUBSTEPS steps is dropped (e.g. after the window was hidden).
 */
export class FixedStepper {
  accumulator = 0;
  readonly dt: number;
  readonly maxSubsteps: number;

  constructor(dt = FIXED_DT, maxSubsteps = MAX_SUBSTEPS) {
    this.dt = dt;
    this.maxSubsteps = maxSubsteps;
  }

  /** Advances by frameDt seconds; returns the number of steps executed. */
  advance(frameDt: number, step: (dt: number) => void): number {
    if (!(frameDt > 0)) return 0;
    this.accumulator += Math.min(frameDt, 0.25);
    let n = 0;
    while (this.accumulator >= this.dt && n < this.maxSubsteps) {
      step(this.dt);
      this.accumulator -= this.dt;
      n++;
    }
    if (n === this.maxSubsteps && this.accumulator >= this.dt) this.accumulator = 0;
    return n;
  }
}
