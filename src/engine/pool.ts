/**
 * ParticlePool — fixed-capacity Structure-of-Arrays particle storage.
 *
 * All particle data lives in preallocated Float32Arrays (one per field), so the
 * hot simulation loops allocate nothing. Removal is swap-with-last (O(1));
 * iterate backwards when removing during a pass.
 *
 * Capacity is fixed at construction (from the performance mode). When full:
 *   'drop'           — the new particle is rejected (spawn returns -1);
 *   'recycle-oldest' — the particle with the largest `age` is overwritten.
 */
export type OverflowPolicy = 'drop' | 'recycle-oldest';

export class ParticlePool<F extends string> {
  readonly capacity: number;
  readonly policy: OverflowPolicy;
  readonly f: Readonly<Record<F | 'age', Float32Array>>;
  n = 0;
  /** Spawns rejected or recycled because the pool was full (diagnostics). */
  overflowed = 0;
  private readonly fields: Float32Array[];

  constructor(fields: readonly F[], capacity: number, policy: OverflowPolicy = 'drop') {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.policy = policy;
    const rec: Record<string, Float32Array> = {};
    for (const k of [...fields, 'age']) rec[k] = new Float32Array(this.capacity);
    this.f = rec as Record<F | 'age', Float32Array>;
    this.fields = Object.values(rec);
  }

  get full(): boolean { return this.n >= this.capacity; }

  /** Index of a fresh slot (age reset to 0), or -1 if rejected. Other fields keep old values: set them all. */
  spawn(): number {
    if (this.n < this.capacity) { const i = this.n++; this.f.age[i] = 0; return i; }
    this.overflowed++;
    if (this.policy === 'drop') return -1;
    const age = this.f.age;
    let oldest = 0;
    for (let i = 1; i < this.n; i++) if (age[i] > age[oldest]) oldest = i;
    age[oldest] = 0;
    return oldest;
  }

  /** Remove particle i (swap with the last one). */
  kill(i: number): void {
    const j = --this.n;
    if (i === j || i < 0 || i > j) return;
    const fs = this.fields;
    for (let k = 0; k < fs.length; k++) fs[k][i] = fs[k][j];
  }

  /** Shrink to at most `max` live particles (e.g. lower intensity); keeps the first ones. */
  truncate(max: number): void { if (this.n > max) this.n = Math.max(0, max); }

  clear(): void { this.n = 0; }

  /** Bytes of preallocated storage. */
  get bytes(): number { return this.fields.length * this.capacity * 4; }
}
