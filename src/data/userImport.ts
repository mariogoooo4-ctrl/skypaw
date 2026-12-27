/**
 * Importing pictures into My wallpapers without the creator (browser only).
 *
 *   readPicture        Add several (BulkAddSheet): a small preview and the suggested season, tags
 *                      and effects (autoTag.ts), from a ≤ 320 px copy decoded straight from the file
 *                      (nothing large stays in memory) and the photo's date (EXIF, first 64 KB).
 *   importPictureFile  copy one picture in: the kept original (≤ 3840 px), the framed picture, its
 *                      preview and thumbnail, centred, with the given details (by default: its name
 *                      as the title, the calendar season and that season's recommended effects).
 * One picture on its own opens the creator instead (App.tsx).
 */
import { calendarSeason } from './hubFacets';
import { decode, exportPicture, makeSource, sizeOf, type Source } from './imagePipeline';
import { exifDate, guessSeason, pixelStats, type SeasonGuess } from './autoTag';
import { addUserWallpaper, defaultEffects, moveUserWallpaper, NEUTRAL_TONE, titleFromFileName, type UserSeason, type UserWallpaper } from './userWallpapers';
import { commitUserLibrary, ensureDir, newWallpaperId, userLibrary, writeVariant } from './userLibraryStore';
import type { EffectPick } from '../scene/userEffects';

const closeSource = (s: Source) => { if ('close' in s && typeof s.close === 'function') s.close(); };

/** Long side of the preview shown in the bulk sheet, and width of the copy the colours are read from. */
const PREVIEW_W = 320;
const STATS_W = 160;

/** A small decoded copy: resized while decoding where the WebView can (WebView2), else decoded and drawn smaller. */
async function smallBitmap(file: File): Promise<Source> {
  if (typeof createImageBitmap === 'function') {
    try {
      const b = await createImageBitmap(file, { resizeWidth: PREVIEW_W, resizeQuality: 'medium' });
      if (b.width <= PREVIEW_W * 1.5) return b;
      b.close();
    } catch { /* fall back to a full decode (HEIC on a Mac, or no resize options) */ }
  }
  const full = await decode(file);
  const s = sizeOf(full);
  const k = Math.min(1, PREVIEW_W / Math.max(1, s.w));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(s.w * k)); c.height = Math.max(1, Math.round(s.h * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'medium';
  ctx.drawImage(full, 0, 0, c.width, c.height);
  closeSource(full);
  return c;
}

async function monthOf(file: File): Promise<number | null> {
  if (!/\.jpe?g$/i.test(file.name) && file.type !== 'image/jpeg') return null;
  try { return exifDate(new Uint8Array(await file.slice(0, 65536).arrayBuffer()))?.month ?? null; } catch { return null; }
}

/** Read one picture for the bulk sheet: a preview (object URL; the caller revokes it) and the suggestion. */
export async function readPicture(file: File): Promise<{ thumb: string; guess: SeasonGuess }> {
  const [small, month] = await Promise.all([smallBitmap(file), monthOf(file)]);
  try {
    const s = sizeOf(small);
    // Colours from a 160 px copy.
    const k = STATS_W / Math.max(1, s.w);
    const sc = document.createElement('canvas');
    sc.width = Math.max(1, Math.round(s.w * k)); sc.height = Math.max(1, Math.round(s.h * k));
    const sctx = sc.getContext('2d', { willReadFrequently: true })!;
    sctx.drawImage(small, 0, 0, sc.width, sc.height);
    const stats = pixelStats(sctx.getImageData(0, 0, sc.width, sc.height).data, sc.width, sc.height);
    const guess = guessSeason({ stats, fileName: file.name, month, fallback: calendarSeason().season });
    // The preview: the small copy as a JPEG.
    const pc = document.createElement('canvas');
    pc.width = s.w; pc.height = s.h;
    pc.getContext('2d')!.drawImage(small, 0, 0);
    const blob = await new Promise<Blob | null>(r => pc.toBlob(r, 'image/jpeg', 0.8));
    return { thumb: blob ? URL.createObjectURL(blob) : '', guess };
  } finally {
    closeSource(small);
  }
}

export interface ImportDetails {
  title?: string;
  season?: UserSeason;
  effects?: EffectPick[];
  profileId?: string;
  lookId?: string | null;
  tags?: string[];
  /** Place in My wallpapers (default: first). */
  at?: number;
}

export async function importPictureFile(file: File, details: ImportDetails = {}): Promise<string> {
  await ensureDir();
  const src = await decode(file);
  try {
    const id = await newWallpaperId();
    const s = await makeSource(src, false);
    const files: UserWallpaper['files'] = { source: await writeVariant(id, 'source', s.blob) };
    const out = await exportPicture(s.canvas, { zoom: 1, focal: { x: 0.5, y: 0.5 }, tone: NEUTRAL_TONE, pixel: false });
    files.full = await writeVariant(id, 'full', out.full);
    files.preview = await writeVariant(id, 'preview', out.preview);
    files.thumb = await writeVariant(id, 'thumb', out.thumb);
    const now = Date.now();
    const season = details.season ?? calendarSeason().season;
    const fx = details.effects ? { effects: details.effects, profileId: details.profileId ?? 'open', lookId: details.lookId ?? null } : defaultEffects(season);
    let lib = addUserWallpaper(userLibrary(), {
      id, title: details.title ?? titleFromFileName(file.name), kind: 'photo', createdAt: now, updatedAt: now, season, ...fx, tags: details.tags ?? [],
      focal: out.focal, framing: { focal: { x: 0.5, y: 0.5 }, zoom: 1 }, tone: NEUTRAL_TONE, width: out.width, height: out.height,
      files, color: out.color, pixel: false,
    });
    if (details.at) lib = moveUserWallpaper(lib, id, details.at);
    commitUserLibrary(lib);
    return id;
  } finally {
    closeSource(src);
  }
}
