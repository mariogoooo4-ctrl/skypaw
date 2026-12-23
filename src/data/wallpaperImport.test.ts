// TASK 047 — imported (local-only) wallpapers: metadata, scene profiles, provenance and exclusion from public builds.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, createReadStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { profileById, profileForWallpaper, sceneInProfile, SCENE_PROFILES, WALLPAPER_SCENES } from '../scene/profiles.ts';
import { classificationOf, classifyWallpaper } from '../scene/wallpaperProfiles.ts';
import { localWallpapers as publicList, LOCAL_WALLPAPER_DEFS as publicDefs } from './localWallpapers.public.ts';

const read = (rel: string) => readFileSync(new URL(rel, import.meta.url), 'utf8');
// localWallpapers.ts uses import.meta.glob (Vite only), so it is read as text here.
const SRC = read('./localWallpapers.ts');
const DEFS = [...SRC.matchAll(/id: '([^']+)', title: '([^']+)', file: '([^']+)',[\s\S]*?category: '([^']+)', type: '[^']+', tags: \[([^\]]*)\][\s\S]*?resolution: '([^']+)'([\s\S]*?)source: \{ origin: '([^']+)', license: '([^']+)', localOnly: (true|false), original: '([^']+)' \}/g)]
  .map(m => ({ id: m[1], title: m[2], file: m[3], category: m[4], tags: [...m[5].matchAll(/'([^']+)'/g)].map(t => t[1]),
    resolution: m[6], extra: m[7], origin: m[8], license: m[9], localOnly: m[10] === 'true', original: m[11] }));
const BUILT_IN_IDS = [...read('./wallpapers.ts').matchAll(/^\s+id: '([^']+)',/gm)].map(m => m[1]);
const MANIFEST = JSON.parse(read('../../assets/wallpapers/import_manifest.json')) as { id: string; original: string; sha256: string; originalSize: [number, number]; displaySize: [number, number]; display: string; thumb: string }[];

test('import: nine wallpapers, unique stable ids, searchable metadata', () => {
  assert.equal(DEFS.length, 9, 'all nine available originals imported (Moonlit Castle original not found: skipped)');
  const ids = DEFS.map(d => d.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const id of ids) {
    assert.match(id, /^[a-z0-9]+(-[a-z0-9]+)*$/, 'kebab-case stable id');
    assert.ok(!BUILT_IN_IDS.includes(id), `${id} does not collide with a built-in wallpaper`);
  }
  for (const d of DEFS) {
    assert.ok(d.tags.length >= 5, `${d.id} has search tags`);
    assert.ok(['spring', 'summer', 'autumn', 'winter', 'christmas', 'night'].includes(d.category), `${d.id} category ${d.category}`);
  }
});

test('import: every wallpaper has an explicit scene profile that suits it', () => {
  const expected: Record<string, string> = {
    'spring-garden-cottage': 'spring', 'summer-campfire': 'summer', 'autumn-rain-cottage': 'autumn', 'christmas-aurora': 'winter',
    'snowy-street': 'winter', 'winter-village': 'winter', 'rio-sunset': 'summer', 'island-lighthouse': 'any', 'neon-highway': 'any',
  };
  for (const d of DEFS) {
    const c = classificationOf(d.id, d);
    assert.equal(c.source, 'explicit', d.id);
    const p = profileById(c.profile);
    assert.ok(SCENE_PROFILES.includes(p), `${d.id} → ${c.profile}`);
    assert.equal(p.season, expected[d.id], `${d.id} season`);
    assert.ok(p.presets.length >= 1 && sceneInProfile(p, p.defaultScene), `${d.id}: default scene ${p.defaultScene} available`);
    const inferred = classifyWallpaper(d);
    if (inferred) {
      const s = profileById(inferred).season;
      assert.ok(s === p.season || s === 'any' || p.season === 'any', `${d.id}: metadata says ${inferred}`);
    }
  }
  // Effects are only the ones that fit each picture.
  assert.deepEqual([...profileForWallpaper('summer-campfire').compatible].sort(), ['fireflies', 'starfall']);
  assert.ok(!profileForWallpaper('rio-sunset').compatible.includes('rain'), 'no rain on the sunny coast');
  assert.ok(profileForWallpaper('island-lighthouse').compatible.includes('starfall'));
  assert.ok(profileForWallpaper('spring-garden-cottage').compatible.includes('sakura'));
  assert.ok(profileForWallpaper('autumn-rain-cottage').compatible.includes('rain'));
  assert.equal(WALLPAPER_SCENES['snowy-street'], 'winter-night');
});

test('import: the Summer Campfire wallpaper stays, without ember emitters (Campfire Embers removed, TASK 050)', () => {
  const camp = DEFS.find(d => d.id === 'summer-campfire');
  assert.ok(camp, 'the wallpaper itself is kept');
  assert.equal(DEFS.filter(d => d.extra.includes('emitters:')).length, 0, 'no wallpaper declares ember emitters any more');
});

test('licensing: every import is local-only, unverified, and its original is recorded byte-exactly', async () => {
  for (const d of DEFS) {
    assert.equal(d.localOnly, true, `${d.id} local-only`);
    assert.notEqual(d.license, 'verified', `${d.id}: licence not claimed`);
    if (/likeapic/i.test(d.original)) assert.equal(d.license, 'unverified-third-party', `${d.id}: LikeAPic → third-party`);
    const m = MANIFEST.find(x => x.id === d.id);
    assert.ok(m, `${d.id} in the import manifest`);
    assert.equal(m!.original, d.original);
    // Never upscaled: the display master is at most the original size and covers 3840×2400 when the original does.
    assert.ok(m!.displaySize[0] <= m!.originalSize[0] && m!.displaySize[1] <= m!.originalSize[1]);
    const covers = Math.max(3840 / m!.originalSize[0], 2400 / m!.originalSize[1]) <= 1;
    if (covers) assert.ok(m!.displaySize[0] >= 3840 && m!.displaySize[1] >= 2400, `${d.id} covers 4K`);
    // When the local original exists (developer machine), it still matches its recorded hash.
    const orig = new URL(`../../assets/wallpapers/incoming/${d.original}`, import.meta.url);
    if (existsSync(orig)) {
      const h = createHash('sha256');
      await new Promise<void>((res, rej) => createReadStream(orig).on('data', c => h.update(c)).on('end', () => res()).on('error', rej));
      assert.equal(h.digest('hex'), m!.sha256, `${d.id}: original unchanged`);
    }
  }
  assert.match(read('../../.gitignore'), /assets\/wallpapers\/incoming\//, 'originals never committed');
  assert.match(read('../../.gitignore'), /src\/assets\/wallpapers\/local\//, 'display copies never committed');
});

test('public distribution builds contain none of the local-only wallpapers', () => {
  assert.deepEqual(publicList, []);
  assert.deepEqual(publicDefs, []);
  const vite = read('../../vite.config.ts');
  assert.match(vite, /ATMOS_PUBLIC_BUILD === "1"/);
  assert.match(vite, /localWallpapers\.public\.ts/);
  assert.match(read('./wallpapers.ts'), /from '\.\/localWallpapers'/, 'the library imports exactly the aliased specifier');
});
