/**
 * SpriteAtlas — pre-rendered particle textures packed into one canvas.
 *
 * Each sprite is painted ONCE (at device resolution × texture scale) and then
 * drawn with drawImage(atlas, sx, sy, sw, sh, …): no per-frame gradients,
 * paths, colour strings or canvases. One atlas per window is shared by all
 * ambient effects; it is released explicitly when the last user goes away.
 *
 * The packer (shelf algorithm) is pure and unit-tested; the canvas part is a
 * thin wrapper.
 */

export interface Frame { sx: number; sy: number; sw: number; sh: number }

/** Shelf packer: rows of sprites, left to right, new row when full. */
export class ShelfPacker {
  readonly width: number;
  height = 0;
  private x = 0; private y = 0; private rowH = 0;
  constructor(width: number) { this.width = width; }
  place(w: number, h: number, pad = 2): Frame {
    const W = Math.ceil(w) + pad, H = Math.ceil(h) + pad;
    if (W > this.width) throw new Error(`sprite wider than atlas (${W} > ${this.width})`);
    if (this.x + W > this.width) { this.y += this.rowH; this.x = 0; this.rowH = 0; }
    const f = { sx: this.x + pad / 2, sy: this.y + pad / 2, sw: Math.ceil(w), sh: Math.ceil(h) };
    this.x += W; this.rowH = Math.max(this.rowH, H);
    this.height = Math.max(this.height, this.y + this.rowH);
    return f;
  }
}

export type Painter = (g: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, w: number, h: number) => void;

interface Pending { key: string; w: number; h: number; paint: Painter }

export class SpriteAtlas {
  canvas: HTMLCanvasElement | OffscreenCanvas | null = null;
  private frames = new Map<string, Frame>();
  private pending: Pending[] = [];
  private dirty = false;
  readonly maxWidth: number;
  constructor(maxWidth = 1024) { this.maxWidth = maxWidth; }

  /** Register (or re-use) a sprite of w × h device px. Packed lazily on the next build(). */
  define(key: string, w: number, h: number, paint: Painter): void {
    if (this.frames.has(key) || this.pending.some(p => p.key === key)) return;
    this.pending.push({ key, w: Math.max(1, Math.ceil(w)), h: Math.max(1, Math.ceil(h)), paint });
    this.dirty = true;
  }

  has(key: string): boolean { return this.frames.has(key) || this.pending.some(p => p.key === key); }

  /** Paint all sprites into one canvas (repacks everything when new sprites were added). */
  build(): void {
    if (!this.dirty) return;
    const all: Pending[] = [...this.painters.values(), ...this.pending];
    this.pending = [];
    const packer = new ShelfPacker(this.maxWidth);
    const frames = new Map<string, Frame>();
    for (const p of all) frames.set(p.key, packer.place(p.w, p.h));
    const h = Math.max(1, packer.height);
    const c = typeof OffscreenCanvas !== 'undefined' ? new OffscreenCanvas(this.maxWidth, h) : Object.assign(document.createElement('canvas'), { width: this.maxWidth, height: h });
    const g = c.getContext('2d') as CanvasRenderingContext2D | null;
    if (!g) return;
    for (const p of all) {
      const f = frames.get(p.key)!;
      g.save(); g.translate(f.sx, f.sy);
      g.beginPath(); g.rect(0, 0, f.sw, f.sh); g.clip();
      p.paint(g, f.sw, f.sh);
      g.restore();
      this.painters.set(p.key, p);
    }
    this.release();
    this.canvas = c;
    this.frames = frames;
    this.dirty = false;
  }
  private painters = new Map<string, Pending>();

  frame(key: string): Frame | undefined { return this.frames.get(key); }

  /** Texture memory in bytes (RGBA). */
  get bytes(): number { return this.canvas ? this.canvas.width * this.canvas.height * 4 : 0; }

  /** Drop the texture (GPU/CPU memory); sprites are repainted on the next build(). */
  release(): void {
    if (this.canvas) { this.canvas.width = 1; this.canvas.height = 1; }
    this.canvas = null;
  }

  /** Forget everything (e.g. device pixel ratio or texture quality changed). */
  reset(): void { this.release(); this.frames.clear(); this.painters.clear(); this.pending = []; this.dirty = false; }
}
