/**
 * Wallpaper framing — "cover" placement of a source image on a target monitor.
 *
 * All geometry is in DEVICE (physical) pixels of the target, so the result can
 * be snapped to whole pixels: the image always reaches past every screen edge
 * (no seams, no gaps), keeps its proportions (uniform scale, rounding error
 * < 1 px), and is centred on a focal point unless that would expose an edge.
 * The source aspect ratio is never forced to 16:9; each monitor gets its own crop.
 */

export interface Size { w: number; h: number }
/** Normalised focal point inside the source image: (0,0) top-left … (1,1) bottom-right. */
export interface FocalPoint { x: number; y: number }
/** Placement of the scaled image relative to the target's top-left, device px. */
export interface Frame { x: number; y: number; w: number; h: number }

export const CENTER: FocalPoint = { x: 0.5, y: 0.5 };

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function coverFrame(src: Size, dst: Size, focal: FocalPoint = CENTER): Frame {
  if (!(src.w > 0 && src.h > 0 && dst.w > 0 && dst.h > 0)) return { x: 0, y: 0, w: Math.ceil(Math.max(0, dst.w)), h: Math.ceil(Math.max(0, dst.h)) };
  const dw = Math.ceil(dst.w), dh = Math.ceil(dst.h);
  const s = Math.max(dw / src.w, dh / src.h);
  // Round the scaled size UP so the image always reaches both edges.
  const w = Math.max(dw, Math.ceil(src.w * s - 1e-6));
  const h = Math.max(dh, Math.ceil(src.h * s - 1e-6));
  const fx = clamp(focal.x, 0, 1), fy = clamp(focal.y, 0, 1);
  // Put the focal point at the viewport centre, then clamp so no edge is exposed.
  const x = clamp(Math.round(dw / 2 - fx * w), dw - w, 0);
  const y = clamp(Math.round(dh / 2 - fy * h), dh - h, 0);
  return { x, y, w, h };
}

/** The part of the source that ends up visible (source px) — for previews and tests. */
export function visibleSourceRect(src: Size, dst: Size, focal: FocalPoint = CENTER): Frame {
  const f = coverFrame(src, dst, focal);
  const kx = src.w / f.w, ky = src.h / f.h;
  return { x: -f.x * kx, y: -f.y * ky, w: Math.ceil(dst.w) * kx, h: Math.ceil(dst.h) * ky };
}

/** CSS object-position equivalent of a focal point (thumbnails use object-fit: cover). */
export function objectPosition(focal: FocalPoint | undefined): string {
  const f = focal ?? CENTER;
  return `${(clamp(f.x, 0, 1) * 100).toFixed(1)}% ${(clamp(f.y, 0, 1) * 100).toFixed(1)}%`;
}

/** Thumbnail framing used everywhere in the UI (cards, strips, Quick Controls). */
export const THUMB_ASPECT = 16 / 9;
