/**
 * Quick import of several pictures at once (files dropped on the window, or picked together):
 * each one is copied into My wallpapers with sensible defaults (its name as the title, the calendar
 * season and that season's effects, centred), ready to fine-tune later with Edit.
 * One picture opens the creator instead (App.tsx).
 */
import { calendarSeason } from './hubFacets';
import { decode, exportPicture, makeSource } from './imagePipeline';
import { addUserWallpaper, DEFAULT_PROFILE, NEUTRAL_TONE, titleFromFileName, type UserWallpaper } from './userWallpapers';
import { commitUserLibrary, ensureDir, newWallpaperId, userLibrary, writeVariant } from './userLibraryStore';

export async function importPictureFile(file: File): Promise<string> {
  await ensureDir();
  const src = await decode(file);
  const id = await newWallpaperId();
  const s = await makeSource(src, false);
  const files: UserWallpaper['files'] = { source: await writeVariant(id, 'source', s.blob) };
  const out = await exportPicture(s.canvas, { zoom: 1, focal: { x: 0.5, y: 0.5 }, tone: NEUTRAL_TONE, pixel: false });
  files.full = await writeVariant(id, 'full', out.full);
  files.preview = await writeVariant(id, 'preview', out.preview);
  files.thumb = await writeVariant(id, 'thumb', out.thumb);
  const now = Date.now();
  const season = calendarSeason().season;
  commitUserLibrary(addUserWallpaper(userLibrary(), {
    id, title: titleFromFileName(file.name), kind: 'photo', createdAt: now, updatedAt: now, season, profileId: DEFAULT_PROFILE[season], lookId: null,
    focal: out.focal, framing: { focal: { x: 0.5, y: 0.5 }, zoom: 1 }, tone: NEUTRAL_TONE, width: out.width, height: out.height,
    files, color: out.color, pixel: false,
  }));
  if ('close' in src && typeof src.close === 'function') src.close();
  return id;
}
