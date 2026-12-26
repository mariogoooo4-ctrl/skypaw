/**
 * My wallpapers at runtime: the shared store every window reads (main, desktop layer, overlay,
 * Quick Controls), and the file bridge to src-tauri/src/user_wallpapers.rs.
 *
 *  • The metadata lives in localStorage (LS_USER_WALLPAPERS): every window parses it on start and
 *    again on its storage event, then refreshes the library list (wallpapers.ts) and the scene
 *    registry (wallpaperProfiles.ts) and re-renders through useUserLibrary().
 *  • Only the main window writes (commitUserLibrary); it also mirrors the metadata to index.json.
 *  • Pictures load through the asset protocol (convertFileSrc). Outside Tauri (the Vite page in a
 *    plain browser) the files are kept in memory for the session, so the creator can be tried there.
 */
import { useSyncExternalStore } from 'react';
import { convertFileSrc, invoke } from '@tauri-apps/api/core';
import { setUserWallpaperEntries } from './wallpapers';
import { setRuntimeWallpaperScenes } from '../scene/wallpaperProfiles';
import {
  EMPTY_USER_LIBRARY, LS_USER_WALLPAPERS, expiredTrash, forgetTrash, parseUserLibrary, recoverFromFiles, sceneEntries, toWallpaper,
  type ImageFormat, type UserLibrary, type Variant,
} from './userWallpapers';

const inTauri = typeof window !== 'undefined' && !!(window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
/** Files of deleted wallpapers are removed once Undo is no longer offered. */
export const TRASH_GRACE_MS = 20_000;

// ── Session memory for a plain browser (no Tauri) ────────────────────────────
const memory = new Map<string, Blob>();
const memoryUrls = new Map<string, string>();

function joinPath(dir: string, file: string): string {
  const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/';
  return dir.endsWith(sep) ? dir + file : dir + sep + file;
}

function fileUrl(lib: UserLibrary, file: string, rev: number): string | null {
  if (!inTauri) return memoryUrls.get(file) ?? null;
  if (!lib.dir) return null;
  try { return `${convertFileSrc(joinPath(lib.dir, file))}?v=${rev}`; } catch { return null; }
}

// ── Store ─────────────────────────────────────────────────────────────────────
let state: UserLibrary = EMPTY_USER_LIBRARY;
let version = 0;
const listeners = new Set<() => void>();

function apply(next: UserLibrary): void {
  state = next;
  setUserWallpaperEntries(next.items.map(w => toWallpaper(w, f => fileUrl(next, f, w.updatedAt))));
  setRuntimeWallpaperScenes(sceneEntries(next));
  version++;
  for (const l of listeners) l();
}

function read(): UserLibrary {
  try { return parseUserLibrary(localStorage.getItem(LS_USER_WALLPAPERS)); } catch { return EMPTY_USER_LIBRARY; }
}

/** Load once per window (main.tsx imports this module before rendering) and follow the other windows. */
export function initUserLibrary(): void {
  if (typeof window === 'undefined') return;
  apply(read());
  window.addEventListener('storage', e => { if (e.key === LS_USER_WALLPAPERS) apply(read()); });
}

export const userLibrary = (): UserLibrary => state;

export function subscribeUserLibrary(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** The user's wallpapers; re-renders when they change in any window. */
export function useUserLibrary(): UserLibrary {
  useSyncExternalStore(subscribeUserLibrary, () => version, () => version);
  return state;
}

let indexTimer: ReturnType<typeof setTimeout> | null = null;
/** Main window only: store, tell the other windows (storage event), mirror to index.json. */
export function commitUserLibrary(next: UserLibrary): void {
  if (next === state) return;
  try { localStorage.setItem(LS_USER_WALLPAPERS, JSON.stringify(next)); } catch { /* quota: the in-memory copy still works */ }
  apply(next);
  if (!inTauri) return;
  if (indexTimer) clearTimeout(indexTimer);
  indexTimer = setTimeout(() => { indexTimer = null; invoke('user_wallpapers_save_index', { json: JSON.stringify(state) }).catch(() => {}); }, 400);
}

// ── Files ─────────────────────────────────────────────────────────────────────

/** The folder the files live in (asked once; part of the stored library). */
export async function ensureDir(): Promise<string | null> {
  if (!inTauri) return null;
  if (state.dir) return state.dir;
  const dir = await invoke<string>('user_wallpapers_dir');
  commitUserLibrary({ ...state, dir });
  return dir;
}

export async function newWallpaperId(): Promise<string> {
  if (inTauri) return invoke<string>('user_wallpaper_new_id');
  return `uw-${Date.now().toString(36)}${Math.floor(Math.random() * 1e9).toString(36)}`.slice(0, 43);
}

const FORMAT_OF: Record<string, ImageFormat> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Store one variant; returns the stored file name. */
export async function writeVariant(id: string, variant: Variant, blob: Blob): Promise<string> {
  const format = FORMAT_OF[blob.type] ?? 'jpg';
  const name = `${id}.${variant}.${format}`;
  if (!inTauri) {
    memory.set(name, blob);
    const old = memoryUrls.get(name);
    if (old) URL.revokeObjectURL(old);
    memoryUrls.set(name, URL.createObjectURL(blob));
    return name;
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return invoke<string>('user_wallpaper_write', bytes, { headers: { 'x-skypaw-id': id, 'x-skypaw-variant': variant, 'x-skypaw-format': format } });
}

/** A stored file's bytes (the creator re-reads the original when editing). */
export async function readVariant(file: string): Promise<Blob> {
  if (!inTauri) {
    const b = memory.get(file);
    if (!b) throw new Error('missing');
    return b;
  }
  const buf = await invoke<ArrayBuffer>('user_wallpaper_read', { file });
  return new Blob([buf], { type: file.endsWith('.png') ? 'image/png' : file.endsWith('.webp') ? 'image/webp' : 'image/jpeg' });
}

async function deleteFiles(id: string): Promise<void> {
  if (!inTauri) {
    for (const k of [...memory.keys()]) if (k.startsWith(`${id}.`)) { memory.delete(k); const u = memoryUrls.get(k); if (u) URL.revokeObjectURL(u); memoryUrls.delete(k); }
    return;
  }
  await invoke('user_wallpaper_delete', { id });
}

/** Delete the files of trash entries whose Undo time has passed. */
export async function purgeTrash(now = Date.now()): Promise<void> {
  const ids = expiredTrash(state, now, TRASH_GRACE_MS);
  if (!ids.length) return;
  const done: string[] = [];
  for (const id of ids) { try { await deleteFiles(id); done.push(id); } catch { /* try again next time */ } }
  commitUserLibrary(forgetTrash(state, done));
}

/**
 * Main window start-up: learn the folder, take the index.json copy when the WebView storage has
 * none (a reset profile), recover pictures whose entry is missing, and finish old deletions.
 */
export async function reconcileUserLibrary(): Promise<void> {
  if (!inTauri) return;
  try {
    await ensureDir();
    if (state.items.length === 0 && state.trash.length === 0) {
      const raw = await invoke<string | null>('user_wallpapers_load_index');
      const disk = parseUserLibrary(raw);
      if (disk.items.length) commitUserLibrary({ ...disk, dir: state.dir });
    }
    const files = await invoke<{ file: string }[]>('user_wallpaper_list');
    commitUserLibrary(recoverFromFiles(state, files.map(f => f.file), Date.now()));
    await purgeTrash();
  } catch { /* the library still works with what localStorage has */ }
}
