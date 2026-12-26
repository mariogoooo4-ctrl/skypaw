/**
 * Lock screen sync (main window only; see src/data/lockScreen.ts). App calls
 * `useLockScreenSync(sceneWallpaper)` with the wallpaper Skypaw shows on the desktop; the
 * Settings row (components/LockScreenSetting.tsx) reads and changes the same runner through
 * `useLockScreenStatus`.
 *
 * Pictures: a bundled wallpaper's full-resolution `imageFile` URL is fetched (Vite serves it from
 * the app bundle) and its bytes go to Rust as the raw IPC body. Other sources (the user's own
 * wallpapers) plug in with `useLockScreenSync(id, source)`: anything that gives
 * `{ id, bytes, ext }` works.
 */
import { useEffect, useSyncExternalStore } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { wallpapers } from '../data/wallpapers';
import { detectPlatform } from '../data/platform';
import { isUserWallpaperId } from '../data/userWallpapers';
import { readVariant, userLibrary } from '../data/userLibraryStore';
import {
  createLockScreenSync, pictureExt,
  type LockScreenPicture, type LockScreenReport, type LockScreenStatus, type LockScreenSync, type PictureSource,
} from '../data/lockScreen';

const nav = typeof navigator === 'undefined' ? null : navigator;

/** Bundled wallpapers: the full-resolution picture (never the preview), none for gradient placeholders. */
export const builtInPictures: PictureSource = {
  has: id => { const w = wallpapers.find(x => x.id === id); return !!w?.imageFile && !w.placeholder; },
  async load(id): Promise<LockScreenPicture> {
    const url = wallpapers.find(x => x.id === id)?.imageFile;
    if (!url) throw new Error('This wallpaper has no picture.');
    const res = await fetch(url);
    if (!res.ok) throw new Error('Skypaw could not read this wallpaper’s picture.');
    const bytes = new Uint8Array(await res.arrayBuffer());
    return { id, bytes, ext: pictureExt(bytes, url, res.headers.get('content-type') ?? '') };
  },
};

/** The user's own wallpapers (My wallpapers): the stored full-size picture (JPEG, or PNG for pixel art). */
export const userPictures: PictureSource = {
  has: id => isUserWallpaperId(id) && !!userLibrary().items.find(w => w.id === id)?.files.full,
  async load(id): Promise<LockScreenPicture> {
    const file = userLibrary().items.find(w => w.id === id)?.files.full;
    if (!file) throw new Error('This wallpaper has no picture.');
    const bytes = new Uint8Array(await (await readVariant(file)).arrayBuffer());
    return { id, bytes, ext: pictureExt(bytes, file, '') };
  },
};

/** Built-in wallpapers first, then the user's own. */
export const allPictures: PictureSource = {
  has: id => builtInPictures.has(id) || userPictures.has(id),
  load: id => (builtInPictures.has(id) ? builtInPictures : userPictures).load(id),
};

let source: PictureSource = allPictures;
/** One runner for the main window; the source can be swapped without losing its state. */
const sync: LockScreenSync = createLockScreenSync({
  platform: detectPlatform(nav),
  source: { has: id => source.has(id), load: id => source.load(id) },
  apply: p => invoke<LockScreenReport>('set_lock_screen_image', p.bytes, { headers: { 'x-skypaw-id': encodeURIComponent(p.id), 'x-skypaw-ext': p.ext } }),
  restore: () => invoke<LockScreenReport>('restore_lock_screen'),
});

let supportAsked = false;
function askSupport() {
  if (supportAsked) return;
  supportAsked = true;
  invoke<{ supported: boolean }>('lock_screen_support')
    .then(r => sync.setSupported(!!r?.supported))
    .catch(() => sync.setSupported(false));   // plain Vite, or an older Rust side
}

/** Keeps the lock screen in step with `wallpaperId` (the wallpaper on the desktop, null for none). */
export function useLockScreenSync(wallpaperId: string | null, pictures: PictureSource = allPictures): void {
  useEffect(() => { source = pictures; }, [pictures]);
  useEffect(() => { askSupport(); }, []);
  useEffect(() => { sync.setWallpaper(wallpaperId); }, [wallpaperId]);
}

export function useLockScreenStatus(): LockScreenStatus & { setEnabled(on: boolean): void } {
  useEffect(() => { askSupport(); }, []);
  const s = useSyncExternalStore(sync.subscribe, sync.getStatus);
  return { ...s, setEnabled: sync.setEnabled };
}
