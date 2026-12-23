/**
 * Test fixture (Node only): the wallpaper library as the app builds it, read as TEXT, because the
 * library modules import image assets that Node cannot load.
 *
 *   owner     src/data/ownerWallpapers.ts     owner-supplied commercial library (2026-12-22)
 *   original  src/data/wallpapers.ts          ATMOS original art (BUILT_IN)
 *   legacy    src/data/legacyWallpapers.ts    unknown provenance, development builds only
 *   local     src/data/localWallpapers.ts     licence-unverified imports, development builds only
 *
 * A public build (ATMOS_PUBLIC_BUILD=1) contains owner + original only.
 */
import { readFileSync } from 'node:fs';

export type Origin = 'owner' | 'original' | 'legacy' | 'local';
export interface FixtureWallpaper {
  id: string;
  origin: Origin;
  category: string;
  tags: string[];
  /** Asset path relative to src/assets/wallpapers/ (null for a gradient placeholder). */
  file: string | null;
  /** Declared native size, e.g. [2816, 1584]. */
  resolution: [number, number] | null;
  placeholder: boolean;
}

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const q = `['"]`;

function parse(rel: string, origin: Origin, listStart: string): FixtureWallpaper[] {
  const src = read(rel);
  const imports = new Map([...src.matchAll(/^import (\w+) from '\.\.\/assets\/wallpapers\/([^']+)';/gm)].map(m => [m[1], m[2]]));
  const from = src.indexOf(listStart);
  const body = src.slice(from, src.indexOf('\n];', from));
  const blocks = body.split(/\n  \{\n/).slice(1);
  return blocks.map(b => {
    const v = new RegExp(`imageFile: (\\w+)`).exec(b)?.[1] ?? 'null';
    const res = /resolution: '(\d+)×(\d+)'/.exec(b);
    const tags = /tags: \[([^\]]*)\]/.exec(b)?.[1] ?? '';
    return {
      id: new RegExp(`id: ${q}([\\w-]+)${q}`).exec(b)![1],
      origin,
      category: new RegExp(`category: ${q}([\\w-]+)${q}`).exec(b)?.[1] ?? '',
      tags: [...tags.matchAll(/['"]([^'"]+)['"]/g)].map(t => t[1]),
      file: v === 'null' ? null : imports.get(v) ?? `UNRESOLVED:${v}`,
      resolution: res ? [Number(res[1]), Number(res[2])] : null,
      placeholder: /placeholder: true/.test(b),
    };
  });
}

export const OWNER = parse('./ownerWallpapers.ts', 'owner', 'export const OWNER_WALLPAPERS');
export const ORIGINAL = parse('./wallpapers.ts', 'original', 'const BUILT_IN');
export const LEGACY = parse('./legacyWallpapers.ts', 'legacy', 'const DEFS');
/** Local-only imports (ids only: their files are git-ignored and may be absent). */
export const LOCAL_IDS: string[] = [...read('./localWallpapers.ts').matchAll(/^\s+id: '([\w-]+)', title:/gm)].map(m => m[1]);

/** Every committed built-in (development build, without local imports). */
export const BUILT_IN = [...OWNER, ...ORIGINAL, ...LEGACY];
/** The library of a public (commercial) build. */
export const PUBLIC = [...OWNER, ...ORIGINAL];
export const BUILT_IN_IDS = BUILT_IN.map(w => w.id);
export const PUBLIC_IDS = PUBLIC.map(w => w.id);
