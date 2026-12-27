/**
 * Canvas work for My wallpapers (browser only; the maths is in imageMath.ts).
 *
 * Import: decode the user's file (JPEG, PNG, WebP, BMP, GIF, AVIF; HEIC where the system can
 * decode it, i.e. on a Mac), keep a copy downscaled to ≤ 3840 px as `source`, then export:
 *   full     the zoomed part, toned, ≤ 3840 px, JPEG 0.9   (the desktop layer shows this)
 *   preview  ≤ 1920 px, JPEG 0.86                           (the hero and Details)
 *   thumb    480 × 270 framed like a 16:9 screen, JPEG 0.82 (cards, Quick Controls)
 * A generated sky is drawn at the screen's resolution and exported the same way.
 */
import { visibleSourceRect } from './wallpaperFraming';
import { applyTone, averageColor, fitWithin, isNeutralTone, screenTarget, skyStops, zoomCrop } from './imageMath';
import { FULL_MAX, PREVIEW_MAX, THUMB_H, THUMB_W, type GradientSpec, type Tone } from './userWallpapers';
import type { FocalPoint, Size } from './wallpaperFraming';

export type Source = ImageBitmap | HTMLImageElement | HTMLCanvasElement;
export const sizeOf = (s: Source): Size => ('naturalWidth' in s ? { w: s.naturalWidth, h: s.naturalHeight } : { w: s.width, h: s.height });

/** File types offered in the picker (HEIC only where it can be decoded: a Mac). */
export function acceptTypes(mac: boolean): string {
  return ['image/jpeg', 'image/png', 'image/webp', 'image/bmp', 'image/gif', 'image/avif', '.jpg', '.jpeg', '.png', '.webp', '.bmp', '.gif', '.avif',
    ...(mac ? ['image/heic', 'image/heif', '.heic', '.heif'] : [])].join(',');
}

const IMAGE_NAME = /\.(jpe?g|png|webp|bmp|gif|avif|heic|heif)$/i;
export const looksLikeImage = (f: File) => f.type.startsWith('image/') || IMAGE_NAME.test(f.name);

/** Largest file accepted (camera RAW-size JPEGs are ~30 MB). */
export const MAX_FILE_BYTES = 80 * 1024 * 1024;

export class ImportError extends Error {}

/** Decode a picture file; HEIC and other formats the WebView cannot read fail with a plain message. */
export async function decode(blob: Blob): Promise<Source> {
  if (blob.size > MAX_FILE_BYTES) throw new ImportError('That file is too large (over 80 MB).');
  try {
    if (typeof createImageBitmap === 'function') return await createImageBitmap(blob);
  } catch { /* fall through to <img>, which decodes more formats on a Mac */ }
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.decoding = 'async';
    img.src = url;
    await img.decode();
    if (!img.naturalWidth) throw new Error('empty');
    return img;
  } catch {
    throw new ImportError('Skypaw can’t open this kind of picture here. Try a JPEG or PNG copy of it.');
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d', { willReadFrequently: false });
  if (!ctx) throw new ImportError('The picture could not be prepared (no canvas).');
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
}

function toBlob(c: HTMLCanvasElement, type: string, q: number): Promise<Blob> {
  return new Promise((resolve, reject) => c.toBlob(b => (b ? resolve(b) : reject(new ImportError('The picture could not be saved.'))), type, q));
}

/**
 * Downscale with good quality: halve repeatedly, then the last step (one big drawImage from 8K to
 * 480 px aliases badly in some engines).
 */
function scaled(src: Source, sx: number, sy: number, sw: number, sh: number, w: number, h: number, pixel = false): HTMLCanvasElement {
  let cur: Source = src, cx = sx, cy = sy, cw = sw, ch = sh;
  if (!pixel) {
    while (cw / 2 >= w * 1.5 && ch / 2 >= h * 1.5) {
      const [c, ctx] = canvas(Math.round(cw / 2), Math.round(ch / 2));
      ctx.drawImage(cur, cx, cy, cw, ch, 0, 0, c.width, c.height);
      cur = c; cx = 0; cy = 0; cw = c.width; ch = c.height;
    }
  }
  const [c, ctx] = canvas(w, h);
  if (pixel) ctx.imageSmoothingEnabled = false;
  ctx.drawImage(cur, cx, cy, cw, ch, 0, 0, w, h);
  return c;
}

/** The kept copy of the original: ≤ 3840 px, JPEG 0.92 (PNG for pixel art, so its edges stay hard). */
export async function makeSource(src: Source, pixel: boolean): Promise<{ blob: Blob; canvas: HTMLCanvasElement }> {
  const s = sizeOf(src);
  const t = fitWithin(s.w, s.h, FULL_MAX);
  const c = scaled(src, 0, 0, s.w, s.h, t.w, t.h, pixel);
  return { blob: await toBlob(c, pixel ? 'image/png' : 'image/jpeg', 0.92), canvas: c };
}

export interface Exported { full: Blob; preview: Blob; thumb: Blob; width: number; height: number; color: string; focal: FocalPoint }

/** Framed + toned picture and its previews (see the module comment). */
export async function exportPicture(src: Source, opts: { zoom: number; focal: FocalPoint; tone: Tone; pixel: boolean }): Promise<Exported> {
  const crop = zoomCrop(sizeOf(src), opts.zoom, opts.focal);
  const t = fitWithin(crop.w, crop.h, FULL_MAX);
  const full = scaled(src, crop.x, crop.y, crop.w, crop.h, t.w, t.h, opts.pixel);
  if (!isNeutralTone(opts.tone)) {
    const ctx = full.getContext('2d')!;
    const img = ctx.getImageData(0, 0, full.width, full.height);
    applyTone(img.data, opts.tone);
    ctx.putImageData(img, 0, 0);
  }
  return finish(full, crop.focal, opts.pixel);
}

async function finish(full: HTMLCanvasElement, focal: FocalPoint, pixel: boolean): Promise<Exported> {
  const p = fitWithin(full.width, full.height, PREVIEW_MAX);
  const preview = scaled(full, 0, 0, full.width, full.height, p.w, p.h, pixel);
  const r = visibleSourceRect({ w: full.width, h: full.height }, { w: THUMB_W, h: THUMB_H }, focal);
  const thumb = scaled(full, r.x, r.y, r.w, r.h, THUMB_W, THUMB_H, pixel);
  const [, tctx] = canvas(16, 9);
  tctx.drawImage(thumb, 0, 0, 16, 9);
  const color = averageColor(tctx.getImageData(0, 0, 16, 9).data);
  return {
    full: await toBlob(full, pixel ? 'image/png' : 'image/jpeg', 0.9),
    preview: await toBlob(preview, 'image/jpeg', 0.86),
    thumb: await toBlob(thumb, 'image/jpeg', 0.82),
    width: full.width, height: full.height, color, focal,
  };
}

/** Draw a sky on a canvas of the given size (also the creator's live preview). */
export function drawSky(ctx: CanvasRenderingContext2D, w: number, h: number, spec: GradientSpec): void {
  const stops = skyStops(spec);
  const g = spec.style === 'radial'
    ? ctx.createRadialGradient(w / 2, h * 1.08, 0, w / 2, h * 1.08, Math.hypot(w / 2, h * 1.08))
    : ctx.createLinearGradient(0, 0, 0, h);
  for (const s of spec.style === 'radial' ? [...stops].reverse().map(x => ({ ...x, at: 1 - x.at })) : stops) g.addColorStop(s.at, s.color);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, w, h);
  if (spec.glow) {
    const gy = spec.style === 'horizon' ? h * 0.8 : h * 0.95;
    const glow = ctx.createRadialGradient(w * 0.5, gy, 0, w * 0.5, gy, Math.max(w, h) * 0.55);
    glow.addColorStop(0, 'rgba(255, 236, 210, 0.30)');
    glow.addColorStop(0.35, 'rgba(255, 220, 190, 0.10)');
    glow.addColorStop(1, 'rgba(255, 220, 190, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, w, h);
  }
  // Fine grain: no colour banding on large, smooth gradients (8-bit displays show steps otherwise).
  const tile = 128;
  const [n, nctx] = canvas(tile, tile);
  const img = nctx.createImageData(tile, tile);
  let seed = 7;
  for (let i = 0; i < img.data.length; i += 4) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff;
    const v = (seed >> 16) & 255;
    img.data[i] = img.data[i + 1] = img.data[i + 2] = v; img.data[i + 3] = 9;
  }
  nctx.putImageData(img, 0, 0);
  const pat = ctx.createPattern(n, 'repeat');
  if (pat) { ctx.fillStyle = pat; ctx.fillRect(0, 0, w, h); }
}

/** A generated sky at the screen's resolution, exported like a picture. */
export async function exportSky(spec: GradientSpec): Promise<Exported> {
  const t = screenTarget(window.screen?.width ?? 1920, window.screen?.height ?? 1080, window.devicePixelRatio || 1, FULL_MAX);
  const [c, ctx] = canvas(t.w, t.h);
  drawSky(ctx, t.w, t.h, spec);
  return finish(c, { x: 0.5, y: 0.5 }, false);
}
