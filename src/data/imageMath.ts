/**
 * Picture maths for My wallpapers (pure; the canvas work is in imagePipeline.ts).
 *
 * Framing in the creator is two steps, and the live preview uses exactly the same two:
 *   1. zoom: keep a 1/zoom part of the picture around the focal point (baked into `full`);
 *   2. cover: the desktop layer covers each monitor with that picture, centred on the focal
 *      point as far as the edges allow (wallpaperFraming.ts coverFrame, unchanged).
 * Tone (brightness, warmth) is a per-channel multiply, baked into `full` at export.
 */
import { CENTER, coverFrame, type FocalPoint, type Frame, type Size } from './wallpaperFraming.ts';
import { TONE_MAX, ZOOM_MAX, ZOOM_MIN, type Tone } from './userWallpapers.ts';

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Scale (w, h) down to fit `max` on the long side (never up), whole pixels, aspect kept. */
export function fitWithin(w: number, h: number, max: number): Size {
  if (!(w > 0 && h > 0)) return { w: 0, h: 0 };
  const k = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * k)), h: Math.max(1, Math.round(h * k)) };
}

/** Step 1: the part of the source kept at this zoom (source px), and where the focal point lies inside it (0–1). */
export function zoomCrop(src: Size, zoom: number, focal: FocalPoint = CENTER): Frame & { focal: FocalPoint } {
  const z = clamp(Number.isFinite(zoom) ? zoom : 1, ZOOM_MIN, ZOOM_MAX);
  const w = Math.max(1, Math.round(src.w / z)), h = Math.max(1, Math.round(src.h / z));
  const fx = clamp(focal.x, 0, 1) * src.w, fy = clamp(focal.y, 0, 1) * src.h;
  const x = Math.round(clamp(fx - w / 2, 0, src.w - w));
  const y = Math.round(clamp(fy - h / 2, 0, src.h - h));
  return { x, y, w, h, focal: { x: clamp((fx - x) / w, 0, 1), y: clamp((fy - y) / h, 0, 1) } };
}

/** Both steps: where the zoomed picture lands on a screen of `screen` size (screen px). */
export function previewFrame(src: Size, screen: Size, zoom: number, focal: FocalPoint): { crop: Frame; frame: Frame } {
  const c = zoomCrop(src, zoom, focal);
  return { crop: c, frame: coverFrame({ w: c.w, h: c.h }, screen, c.focal) };
}

/**
 * Dragging the picture by (dx, dy) screen px moves the focal point the other way, so the
 * picture follows the pointer. `frame` is the zoomed picture's frame on that screen.
 */
export function dragFocal(focal: FocalPoint, dx: number, dy: number, frame: Size, zoom: number): FocalPoint {
  const z = clamp(zoom, ZOOM_MIN, ZOOM_MAX);
  if (!(frame.w > 0 && frame.h > 0)) return focal;
  return { x: clamp(focal.x - dx / (frame.w * z), 0, 1), y: clamp(focal.y - dy / (frame.h * z), 0, 1) };
}

/** Per-channel multipliers for a tone: brightness ±50 → ×0.7…×1.3; warmth ±50 → red up / blue down (or back). */
export function toneMultipliers(t: Tone): [number, number, number] {
  const b = 1 + (clamp(t.brightness, -TONE_MAX, TONE_MAX) / TONE_MAX) * 0.3;
  const w = clamp(t.warmth, -TONE_MAX, TONE_MAX) / TONE_MAX;
  return [b * (1 + 0.16 * w), b * (1 + 0.03 * w), b * (1 - 0.18 * w)];
}
export const isNeutralTone = (t: Tone) => Math.round(t.brightness) === 0 && Math.round(t.warmth) === 0;

/** Apply a tone to RGBA pixels in place (alpha untouched). */
export function applyTone(px: Uint8ClampedArray | number[], t: Tone): void {
  if (isNeutralTone(t)) return;
  const [r, g, b] = toneMultipliers(t);
  for (let i = 0; i + 3 < px.length; i += 4) {
    px[i] = Math.min(255, Math.round(px[i] * r));
    px[i + 1] = Math.min(255, Math.round(px[i + 1] * g));
    px[i + 2] = Math.min(255, Math.round(px[i + 2] * b));
  }
}

/** Average colour of RGBA pixels as #rrggbb (the card's fallback while the picture loads). */
export function averageColor(px: Uint8ClampedArray | number[]): string {
  let r = 0, g = 0, b = 0, n = 0;
  for (let i = 0; i + 3 < px.length; i += 4) { if (px[i + 3] < 8) continue; r += px[i]; g += px[i + 1]; b += px[i + 2]; n++; }
  if (!n) return '#1a1e25';
  const h = (v: number) => Math.round(v / n).toString(16).padStart(2, '0');
  return `#${h(r)}${h(g)}${h(b)}`;
}
