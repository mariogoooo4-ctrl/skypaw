/**
 * My wallpapers — the user's own pictures and generated skies (pure data, no React, no Tauri).
 *
 * The picture files live in the app's data folder (src-tauri/src/user_wallpapers.rs), named only by
 * a generated id: `<id>.<variant>.<ext>`. The user's original file is copied, never referenced, and
 * its name is never used for a path. This module owns the metadata:
 *   title, season, the effects that suit the picture (a scene profile), the look it starts with,
 *   framing (the creator's focal point + zoom on the kept original; the zoom is baked into `full`,
 *   `focal` is the point the desktop centres inside `full`), tone, the manual order, and for a
 *   generated sky the generator settings.
 * Persisted in localStorage ('atmos-user-wallpapers', shared by every window of the app) and mirrored
 * to `index.json` next to the files, so a lost WebView profile does not lose the titles.
 */
import type { Wallpaper, WallpaperCategory } from './wallpapers.ts';
import type { FocalPoint } from './wallpaperFraming.ts';
import { SCENE_PROFILES } from '../scene/profiles.ts';
import { SEASON_KEYS, type SeasonKey } from '../scene/seasonExperience.ts';

export const LS_USER_WALLPAPERS = 'atmos-user-wallpapers';
export const USER_ID_PREFIX = 'uw-';
export const TITLE_MAX = 60;
export const ZOOM_MIN = 1;
export const ZOOM_MAX = 3;
export const TONE_MAX = 50;
/** Long side of the stored pictures, px. */
export const FULL_MAX = 3840;
export const PREVIEW_MAX = 1920;
export const THUMB_W = 480;
export const THUMB_H = 270;

export type UserSeason = SeasonKey | 'any';
export const USER_SEASONS: readonly UserSeason[] = [...SEASON_KEYS, 'any'];
export const SEASON_NAMES: Readonly<Record<UserSeason, string>> = { winter: 'Winter', spring: 'Spring', summer: 'Summer', autumn: 'Autumn', any: 'Any season' };

/** Picture variants on disk: the untouched (downscaled) original, the framed + toned picture, a ≤1920 px preview and a 480 × 270 thumbnail. */
export type Variant = 'source' | 'full' | 'preview' | 'thumb';
export const VARIANTS: readonly Variant[] = ['source', 'full', 'preview', 'thumb'];
export type ImageFormat = 'jpg' | 'png' | 'webp';
export const FORMATS: readonly ImageFormat[] = ['jpg', 'png', 'webp'];

/** No effects: the picture alone (the effects stop when it goes on the desktop). */
export const STILL_PROFILE = 'open';

export interface Tone { brightness: number; warmth: number }
export const NEUTRAL_TONE: Tone = { brightness: 0, warmth: 0 };

export type GradientStyle = 'linear' | 'radial' | 'horizon';
export interface GradientSpec { preset: string; top: string; bottom: string; style: GradientStyle; glow: boolean }

export interface UserWallpaper {
  id: string;
  title: string;
  kind: 'photo' | 'gradient';
  createdAt: number;
  updatedAt: number;
  season: UserSeason;
  /** Scene profile whose looks suit the picture; STILL_PROFILE for none. */
  profileId: string;
  /** The look it starts with (a scene of that profile), null: the profile's own choice. */
  lookId: string | null;
  /** Where the desktop layer centres the saved picture (0–1 inside `full`; wallpaperFraming.ts). */
  focal: FocalPoint;
  /** The creator's framing on the kept original (`source`): reopened as it was left. */
  framing: { focal: FocalPoint; zoom: number };
  tone: Tone;
  /** Size of the stored `full` picture, px. */
  width: number;
  height: number;
  /** Stored file names by variant (`source` is absent for generated skies). */
  files: Partial<Record<Variant, string>>;
  /** Average colour of the picture: the gradient shown while it loads. */
  color: string;
  pixel: boolean;
  gradient?: GradientSpec;
}

export interface UserLibrary {
  v: 1;
  /** Absolute folder of the files (from Rust), null until known. */
  dir: string | null;
  /** In the user's order (My wallpapers). */
  items: UserWallpaper[];
  /** Deleted ids whose files are removed once Undo is no longer offered. */
  trash: { id: string; at: number }[];
}

export const EMPTY_USER_LIBRARY: UserLibrary = { v: 1, dir: null, items: [], trash: [] };

// ── Ids and file names (mirrors user_wallpapers.rs) ───────────────────────────

const ID_RE = /^uw-[0-9a-z]{6,40}$/;
const FILE_RE = /^(uw-[0-9a-z]{6,40})\.(source|full|preview|thumb)\.(jpg|png|webp)$/;

export const isUserWallpaperId = (id: unknown): id is string => typeof id === 'string' && ID_RE.test(id);
export const fileNameOf = (id: string, variant: Variant, format: ImageFormat): string => `${id}.${variant}.${format}`;
export function parseFileName(name: string): { id: string; variant: Variant; format: ImageFormat } | null {
  const m = FILE_RE.exec(name);
  return m ? { id: m[1], variant: m[2] as Variant, format: m[3] as ImageFormat } : null;
}

// ── Profiles a season offers ─────────────────────────────────────────────────

/** The effect styles that suit a season: that season's scene profiles, the season-less ones for Any, and always "No effects". */
export function profilesForSeason(season: UserSeason): string[] {
  const want = season === 'any' ? 'any' : season;
  return [...SCENE_PROFILES.filter(p => p.season === want).map(p => p.id), STILL_PROFILE];
}
export const DEFAULT_PROFILE: Readonly<Record<UserSeason, string>> = {
  winter: 'winter-night', spring: 'spring-blossom', summer: 'summer-night', autumn: 'sunny-autumn', any: STILL_PROFILE,
};
const knownProfile = (id: string) => id === STILL_PROFILE || SCENE_PROFILES.some(p => p.id === id);

// ── Validation ───────────────────────────────────────────────────────────────

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const num = (x: unknown, d: number, lo: number, hi: number) => (typeof x === 'number' && Number.isFinite(x) ? clamp(x, lo, hi) : d);
const COLOR_RE = /^#[0-9a-f]{6}$/i;
const color = (x: unknown, d: string) => (typeof x === 'string' && COLOR_RE.test(x) ? x.toLowerCase() : d);

/** Title as stored: one line, no control characters, collapsed spaces, at most TITLE_MAX; a fallback when empty. */
export function cleanTitle(raw: unknown, fallback = 'My wallpaper'): string {
  // eslint-disable-next-line no-control-regex
  const t = (typeof raw === 'string' ? raw : '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, TITLE_MAX).trim();
  return t || fallback;
}

/** A readable title from an imported file's name (shown only; never used for the file on disk). */
export function titleFromFileName(name: string): string {
  const base = name.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/[_.-]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!base || /^(img|dsc|pxl|image|photo|screenshot)?\s*\d[\d\s]*$/i.test(base)) return 'My wallpaper';
  return cleanTitle(base.charAt(0).toUpperCase() + base.slice(1));
}

function parseGradient(x: unknown): GradientSpec | undefined {
  if (!x || typeof x !== 'object') return undefined;
  const g = x as Record<string, unknown>;
  const style: GradientStyle = g.style === 'radial' || g.style === 'horizon' ? g.style : 'linear';
  return { preset: typeof g.preset === 'string' ? g.preset.slice(0, 40) : 'custom', top: color(g.top, '#1b2a4a'), bottom: color(g.bottom, '#e8a87c'), style, glow: g.glow !== false };
}

/** One stored entry, or null when it cannot be used (bad id, no picture files). Values out of range are clamped. */
export function parseUserWallpaper(x: unknown): UserWallpaper | null {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const o = x as Record<string, unknown>;
  if (!isUserWallpaperId(o.id)) return null;
  const files: Partial<Record<Variant, string>> = {};
  if (o.files && typeof o.files === 'object') {
    for (const v of VARIANTS) {
      const f = (o.files as Record<string, unknown>)[v];
      const p = typeof f === 'string' ? parseFileName(f) : null;
      if (p && p.id === o.id && p.variant === v) files[v] = f as string;
    }
  }
  if (!files.full) return null;
  const season: UserSeason = (USER_SEASONS as readonly unknown[]).includes(o.season) ? o.season as UserSeason : 'any';
  const profileId = typeof o.profileId === 'string' && knownProfile(o.profileId) ? o.profileId : STILL_PROFILE;
  const f = (o.focal ?? {}) as Record<string, unknown>;
  const fr = (o.framing ?? {}) as Record<string, unknown>;
  const ff = (fr.focal ?? {}) as Record<string, unknown>;
  const t = (o.tone ?? {}) as Record<string, unknown>;
  const createdAt = num(o.createdAt, 0, 0, 8.64e15);
  const out: UserWallpaper = {
    id: o.id,
    title: cleanTitle(o.title),
    kind: o.kind === 'gradient' ? 'gradient' : 'photo',
    createdAt,
    updatedAt: num(o.updatedAt, createdAt, 0, 8.64e15),
    season,
    profileId,
    lookId: typeof o.lookId === 'string' && o.lookId ? o.lookId.slice(0, 60) : null,
    focal: { x: num(f.x, 0.5, 0, 1), y: num(f.y, 0.5, 0, 1) },
    framing: { focal: { x: num(ff.x, 0.5, 0, 1), y: num(ff.y, 0.5, 0, 1) }, zoom: num(fr.zoom, 1, ZOOM_MIN, ZOOM_MAX) },
    tone: { brightness: num(t.brightness, 0, -TONE_MAX, TONE_MAX), warmth: num(t.warmth, 0, -TONE_MAX, TONE_MAX) },
    width: Math.round(num(o.width, 1920, 1, 20000)),
    height: Math.round(num(o.height, 1080, 1, 20000)),
    files,
    color: color(o.color, '#1a1e25'),
    pixel: o.pixel === true,
  };
  const g = out.kind === 'gradient' ? parseGradient(o.gradient) : undefined;
  if (g) out.gradient = g;
  return out;
}

/** Tolerant parse of the stored library: garbage gives the empty library, bad entries are dropped, ids stay unique. */
export function parseUserLibrary(raw: string | null | undefined): UserLibrary {
  if (!raw) return EMPTY_USER_LIBRARY;
  let p: unknown;
  try { p = JSON.parse(raw); } catch { return EMPTY_USER_LIBRARY; }
  if (!p || typeof p !== 'object' || Array.isArray(p)) return EMPTY_USER_LIBRARY;
  const o = p as Record<string, unknown>;
  const items: UserWallpaper[] = [];
  if (Array.isArray(o.items)) for (const x of o.items) { const w = parseUserWallpaper(x); if (w && !items.some(i => i.id === w.id)) items.push(w); }
  const trash: { id: string; at: number }[] = [];
  if (Array.isArray(o.trash)) for (const t of o.trash as Record<string, unknown>[]) {
    if (t && isUserWallpaperId(t.id) && !items.some(i => i.id === t.id) && !trash.some(x => x.id === t.id)) trash.push({ id: t.id, at: num(t.at, 0, 0, 8.64e15) });
  }
  const dir = typeof o.dir === 'string' && o.dir.length > 0 && o.dir.length < 1024 ? o.dir : null;
  return { v: 1, dir, items, trash };
}

// ── Changes (pure; same object when nothing changes) ─────────────────────────

export function addUserWallpaper(lib: UserLibrary, w: UserWallpaper, atStart = true): UserLibrary {
  const rest = lib.items.filter(i => i.id !== w.id);
  return { ...lib, items: atStart ? [w, ...rest] : [...rest, w], trash: lib.trash.filter(t => t.id !== w.id) };
}

export function updateUserWallpaper(lib: UserLibrary, id: string, patch: Partial<Omit<UserWallpaper, 'id'>>): UserLibrary {
  const i = lib.items.findIndex(w => w.id === id);
  if (i < 0) return lib;
  const next = parseUserWallpaper({ ...lib.items[i], ...patch, id });
  if (!next) return lib;
  const items = [...lib.items];
  items[i] = next;
  return { ...lib, items };
}

export function renameUserWallpaper(lib: UserLibrary, id: string, title: string, now: number): UserLibrary {
  const w = lib.items.find(i => i.id === id);
  const t = cleanTitle(title, w?.title);
  return !w || w.title === t ? lib : updateUserWallpaper(lib, id, { title: t, updatedAt: now });
}

/** Remove from the library and remember it in the trash (its files are deleted later; Undo puts it back). */
export function trashUserWallpaper(lib: UserLibrary, id: string, now: number): { lib: UserLibrary; removed: UserWallpaper | null; index: number } {
  const index = lib.items.findIndex(w => w.id === id);
  if (index < 0) return { lib, removed: null, index };
  const removed = lib.items[index];
  return { lib: { ...lib, items: lib.items.filter(w => w.id !== id), trash: [...lib.trash.filter(t => t.id !== id), { id, at: now }] }, removed, index };
}

/** Undo a delete: back at its old place, out of the trash. */
export function restoreUserWallpaper(lib: UserLibrary, w: UserWallpaper, index: number): UserLibrary {
  if (lib.items.some(i => i.id === w.id)) return lib;
  const items = [...lib.items];
  items.splice(clamp(index, 0, items.length), 0, w);
  return { ...lib, items, trash: lib.trash.filter(t => t.id !== w.id) };
}

/** Trash entries old enough to delete for good (no Undo is offered for them any more). */
export function expiredTrash(lib: UserLibrary, now: number, graceMs: number): string[] {
  return lib.trash.filter(t => now - t.at >= graceMs).map(t => t.id);
}
export function forgetTrash(lib: UserLibrary, ids: readonly string[]): UserLibrary {
  if (!ids.length || !lib.trash.some(t => ids.includes(t.id))) return lib;
  return { ...lib, trash: lib.trash.filter(t => !ids.includes(t.id)) };
}

/** Move an item to a new place in an ordered id list (same list when nothing moves). */
export function moveId(ids: readonly string[], id: string, to: number): string[] {
  const from = ids.indexOf(id);
  const dest = clamp(Math.round(to), 0, ids.length - 1);
  if (from < 0 || from === dest) return ids as string[];
  const out = ids.filter(x => x !== id);
  out.splice(dest, 0, id);
  return out;
}

export function moveUserWallpaper(lib: UserLibrary, id: string, to: number): UserLibrary {
  const ids = lib.items.map(w => w.id);
  const next = moveId(ids, id, to);
  if (next === ids) return lib;
  const byId = new Map(lib.items.map(w => [w.id, w]));
  return { ...lib, items: next.map(i => byId.get(i)!) };
}

/**
 * Files on disk that have no entry (the WebView storage was lost, or the app closed between
 * writing the files and the entry): entries rebuilt from their names, so nothing the user
 * added disappears. Ids in the trash are not recovered.
 */
export function recoverFromFiles(lib: UserLibrary, files: readonly string[], now: number): UserLibrary {
  const known = new Set([...lib.items.map(w => w.id), ...lib.trash.map(t => t.id)]);
  const found = new Map<string, Partial<Record<Variant, string>>>();
  for (const f of files) {
    const p = parseFileName(f);
    if (!p || known.has(p.id)) continue;
    const m = found.get(p.id) ?? {};
    m[p.variant] = f;
    found.set(p.id, m);
  }
  let out = lib;
  let n = 0;
  for (const [id, fs] of found) {
    if (!fs.full) continue;
    const w = parseUserWallpaper({ id, title: `Recovered picture${++n > 1 ? ` ${n}` : ''}`, files: fs, createdAt: now, season: 'any', profileId: STILL_PROFILE });
    if (w) out = addUserWallpaper(out, w, false);
  }
  return out;
}

// ── As a library wallpaper ───────────────────────────────────────────────────

const CATEGORY: Readonly<Record<UserSeason, WallpaperCategory>> = { winter: 'winter', spring: 'spring', summer: 'summer', autumn: 'autumn', any: 'nature' };

/** Darker shade of a #rrggbb colour (the fallback gradient's lower end). */
function shade(hex: string, k: number): string {
  const n = parseInt(hex.slice(1), 16);
  const c = (s: number) => Math.round(((n >> s) & 255) * k).toString(16).padStart(2, '0');
  return `#${c(16)}${c(8)}${c(0)}`;
}

/** The entry as a library wallpaper (cards, search, rows, the desktop layer). `url` turns a stored file name into a loadable URL. */
export function toWallpaper(w: UserWallpaper, url: (file: string) => string | null): Wallpaper {
  const full = url(w.files.full!);
  const thumb = w.files.thumb ? url(w.files.thumb) : null;
  const preview = w.files.preview ? url(w.files.preview) : null;
  return {
    id: w.id,
    title: w.title,
    description: w.kind === 'gradient' ? 'A sky you made in Skypaw.' : 'Your own picture.',
    category: CATEGORY[w.season],
    type: w.pixel ? 'pixel-art' : 'photo',
    tags: ['my wallpapers', 'mine', 'own', w.kind === 'gradient' ? 'gradient' : 'photo', SEASON_NAMES[w.season].toLowerCase()],
    imageFile: full,
    thumbFile: thumb ?? preview ?? full,
    previewFile: preview ?? full,
    gradient: `linear-gradient(170deg, ${w.color} 0%, ${shade(w.color, 0.45)} 100%)`,
    resolution: `${w.width}×${w.height}`,
    focal: w.focal,
    user: true,
  };
}

/** id → profile and season, for the scene registry (wallpaperProfiles.ts). */
export function sceneEntries(lib: UserLibrary): [string, { profile: string; season: SeasonKey | null }][] {
  return lib.items.map(w => [w.id, { profile: w.profileId, season: w.season === 'any' ? null : w.season }]);
}
