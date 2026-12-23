/** Falling snowflakes, structure-of-arrays. Slots are kept sorted by depth so
 *  rendering can batch by depth bucket without a per-frame sort. */
export class FlakePool {
  readonly capacity: number;
  n = 0;
  x: Float32Array; y: Float32Array; vx: Float32Array; vy: Float32Array;
  fall: Float32Array; depth: Float32Array; size: Float32Array; alpha: Float32Array;
  soft: Float32Array; phase: Float32Array; swayRate: Float32Array; swayAmt: Float32Array;
  /** Sprite rotation (rad), spin (rad/s), sprite shape index, drag response time (s). */
  rot: Float32Array; spin: Float32Array; shape: Float32Array; tau: Float32Array;

  constructor(capacity: number) {
    this.capacity = capacity;
    const f = () => new Float32Array(capacity);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f();
    this.fall = f(); this.depth = f(); this.size = f(); this.alpha = f();
    this.soft = f(); this.phase = f(); this.swayRate = f(); this.swayAmt = f();
    this.rot = f(); this.spin = f(); this.shape = f(); this.tau = f();
  }

  /** Re-order slots by ascending depth (only after the slot count changes). */
  sortByDepth(): void {
    const n = this.n;
    const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => this.depth[a] - this.depth[b]);
    for (const arr of [this.x, this.y, this.vx, this.vy, this.fall, this.depth, this.size,
                       this.alpha, this.soft, this.phase, this.swayRate, this.swayAmt,
                       this.rot, this.spin, this.shape, this.tau]) {
      const copy = arr.slice(0, n);
      for (let i = 0; i < n; i++) arr[i] = copy[order[i]];
    }
  }
}

export const LOOSE_GRAIN  = 0;  // compact fragment of solid snow (opaque)
export const LOOSE_POWDER = 1;  // fine airborne powder (translucent)

/**
 * Loose snow particles. Grains and powder with mass > 0 carry real snow mass
 * and deposit it where they land; powder with mass 0 is a purely visual puff
 * that fades out.
 */
export class LoosePool {
  readonly capacity: number;
  n = 0;
  x: Float32Array; y: Float32Array; vx: Float32Array; vy: Float32Array;
  size: Float32Array; mass: Float32Array; alpha: Float32Array; life: Float32Array;
  kind: Uint8Array;

  constructor(capacity: number) {
    this.capacity = capacity;
    const f = () => new Float32Array(capacity);
    this.x = f(); this.y = f(); this.vx = f(); this.vy = f();
    this.size = f(); this.mass = f(); this.alpha = f(); this.life = f();
    this.kind = new Uint8Array(capacity);
  }

  get full(): boolean { return this.n >= this.capacity; }

  add(kind: number, x: number, y: number, vx: number, vy: number,
      size: number, mass: number, alpha: number): boolean {
    if (this.n >= this.capacity) return false;
    const i = this.n++;
    this.kind[i] = kind; this.x[i] = x; this.y[i] = y; this.vx[i] = vx; this.vy[i] = vy;
    this.size[i] = size; this.mass[i] = mass; this.alpha[i] = alpha; this.life[i] = 1;
    return true;
  }

  remove(i: number): void {
    const j = --this.n;
    if (i === j) return;
    this.kind[i] = this.kind[j]; this.x[i] = this.x[j]; this.y[i] = this.y[j];
    this.vx[i] = this.vx[j]; this.vy[i] = this.vy[j]; this.size[i] = this.size[j];
    this.mass[i] = this.mass[j]; this.alpha[i] = this.alpha[j]; this.life[i] = this.life[j];
  }

  totalMass(): number {
    let m = 0;
    for (let i = 0; i < this.n; i++) m += this.mass[i];
    return m;
  }
}
