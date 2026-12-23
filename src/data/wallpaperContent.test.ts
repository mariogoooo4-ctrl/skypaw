// Wallpaper content & licensing (RC2, 2026-12-22): the owner-supplied library, ATMOS original art and the
// legacy (dev-only) built-ins. Every built-in has a licence status, every referenced file exists with its
// previews, a public build ships only distributable wallpapers, and seasonal coverage is reported.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { BUILT_IN_LICENCES, ORIGINAL_ART_SCRIPT, isDistributable, type LicenceStatus } from './wallpaperLicences.ts';
import { OWNER_WALLPAPER_FILES, OWNER_WALLPAPER_IDS } from './ownerWallpaperMeta.ts';
import { profileForWallpaper } from '../scene/profiles.ts';
import { localWallpapers as publicLocal } from './localWallpapers.public.ts';
import { legacyWallpapers as publicLegacy } from './legacyWallpapers.public.ts';
import { OWNER, ORIGINAL, LEGACY, LOCAL_IDS, BUILT_IN, PUBLIC } from './libraryFixture.ts';

const url = (rel: string) => new URL(rel, import.meta.url);
const read = (rel: string) => readFileSync(url(rel), 'utf8');
const asset = (file: string) => url(`../assets/wallpapers/${file}`);
const SEASONS = ['winter', 'spring', 'summer', 'autumn'] as const;
const STATUSES: LicenceStatus[] = ['verified', 'original', 'owner-supplied', 'unknown', 'unverified-third-party', 'ai-generated-unconfirmed'];
const DISTRIBUTABLE: LicenceStatus[] = ['verified', 'original', 'owner-supplied'];

/** Native pixel size from the PNG IHDR, the JPEG SOF segment or the WebP VP8 / VP8L / VP8X header. */
function imageSize(file: string): { w: number; h: number } {
  const b = readFileSync(asset(file));
  if (b.readUInt32BE(0) === 0x89504e47) return { w: b.readUInt32BE(16), h: b.readUInt32BE(20) };
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8 ') return { w: b.readUInt16LE(26) & 0x3fff, h: b.readUInt16LE(28) & 0x3fff };
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return { w: (v & 0x3fff) + 1, h: ((v >> 14) & 0x3fff) + 1 }; }
    if (kind === 'VP8X') return { w: 1 + b.readUIntLE(24, 3), h: 1 + b.readUIntLE(27, 3) };
  }
  let i = 2;
  while (i < b.length && b[i] === 0xff) {
    const m = b[i + 1], n = b.readUInt16BE(i + 2);
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { h: b.readUInt16BE(i + 5), w: b.readUInt16BE(i + 7) };
    i += 2 + n;
  }
  throw new Error(`no size in ${file}`);
}
/** Preview base name: owner and original wallpapers use their id; legacy ones their old source name. */
const LEGACY_BASE = new Map([...read('./legacyWallpapers.ts').slice(read('./legacyWallpapers.ts').indexOf('const BASE')).matchAll(/'([\w-]+)': '([\w-]+)'/g)].map(m => [m[1], m[2]]));
const previewBase = (w: { id: string; origin: string }) => (w.origin === 'legacy' ? LEGACY_BASE.get(w.id) : w.id);

test('content: 41 owner-supplied + 5 original + 13 legacy built-ins, unique ids (also against local imports)', () => {
  assert.equal(OWNER.length, 41, `owner ${OWNER.length}`);
  assert.equal(ORIGINAL.length, 5, `original ${ORIGINAL.length}`);
  assert.equal(LEGACY.length, 13, `legacy ${LEGACY.length}`);
  const ids = [...BUILT_IN.map(w => w.id), ...LOCAL_IDS];
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  assert.deepEqual(OWNER.map(w => w.id), [...OWNER_WALLPAPER_IDS], 'generated module and metadata agree');
});

test('licensing: every built-in has a licence status backed by evidence; distributable follows the status', () => {
  for (const w of BUILT_IN) {
    const l = BUILT_IN_LICENCES[w.id];
    assert.ok(l, `${w.id} has a licence entry`);
    assert.ok(STATUSES.includes(l.status), `${w.id}: status ${l.status}`);
    assert.ok(l.source.length > 10 && l.evidence.length > 20, `${w.id}: source and evidence recorded`);
    assert.equal(l.distributable, DISTRIBUTABLE.includes(l.status), `${w.id}: distributable follows the status`);
    if (l.status === 'original') assert.match(l.source, /tools\/wallpaper_art\//, `${w.id}: names the generating script`);
  }
  for (const w of OWNER) assert.equal(BUILT_IN_LICENCES[w.id].status, 'owner-supplied', `${w.id} is owner-supplied`);
  for (const w of ORIGINAL) assert.equal(BUILT_IN_LICENCES[w.id].status, 'original', `${w.id} is original`);
  for (const w of LEGACY) assert.equal(BUILT_IN_LICENCES[w.id].distributable, false, `${w.id} (legacy) is not distributable`);
  assert.deepEqual(Object.keys(BUILT_IN_LICENCES).sort(), BUILT_IN.map(w => w.id).sort(), 'no stale licence entries');
  assert.equal(BUILT_IN.filter(w => BUILT_IN_LICENCES[w.id].status === 'verified').length, 0, 'nothing claimed as verified');
  assert.ok(existsSync(url(`../../${ORIGINAL_ART_SCRIPT}`)), 'the original-art script is committed');
});

test('owner set: every stored file is byte-identical to what the owner supplied (sha256 record)', () => {
  for (const w of OWNER) {
    const sha = createHash('sha256').update(readFileSync(asset(w.file!))).digest('hex');
    assert.equal(sha, OWNER_WALLPAPER_FILES[w.id].sha256, `${w.id}: ${w.file} unchanged since import`);
  }
  // Five supplied files carry Magnific C2PA credentials (AI-generated); this is recorded, not hidden.
  assert.equal(Object.values(OWNER_WALLPAPER_FILES).filter(f => f.aiCredentials).length, 5);
});

test('files: every image the library imports exists, with thumb + preview, and the declared size matches', () => {
  // The public repository leaves out the legacy images (unknown provenance); public builds never ship them.
  const legacyPresent = LEGACY.every(w => w.file && existsSync(asset(w.file)));
  for (const w of legacyPresent ? BUILT_IN : [...OWNER, ...ORIGINAL]) {
    assert.ok(w.file && !w.file.startsWith('UNRESOLVED'), `${w.id}: imageFile is an imported asset`);
    assert.ok(existsSync(asset(w.file!)), `${w.id}: ${w.file} exists`);
    const base = previewBase(w);
    assert.ok(base, `${w.id} has a preview base name`);
    for (const k of ['thumb', 'preview']) assert.ok(existsSync(asset(`previews/${base}.${k}.jpg`)), `${w.id}: ${base}.${k}.jpg`);
    const size = imageSize(w.file!);
    assert.ok(w.resolution, `${w.id} declares a resolution`);
    assert.deepEqual(w.resolution, [size.w, size.h], `${w.id}: resolution metadata matches the file (${size.w}×${size.h})`);
  }
  // Owner masters keep their real format; the five supplied WebP files are not renamed .jpg.
  for (const w of OWNER) {
    const b = readFileSync(asset(w.file!));
    const isWebp = b.toString('ascii', 0, 4) === 'RIFF';
    assert.equal(w.file!.endsWith('.webp'), isWebp, `${w.id}: extension matches the format`);
  }
});

test('public build: only distributable wallpapers ship; legacy and local imports are swapped for empty stubs', () => {
  assert.deepEqual(publicLocal, [], 'no local-only wallpapers');
  assert.deepEqual(publicLegacy, [], 'no legacy wallpapers');
  for (const w of PUBLIC) {
    assert.ok(isDistributable(w.id), `${w.id} is distributable`);
    assert.ok(w.file && !w.placeholder, `${w.id}: a real picture`);
  }
  const vite = read('../../vite.config.ts');
  assert.match(vite, /find: \/\^\\\.\\\/localWallpapers\$\/, replacement: publicStub/);
  assert.match(vite, /find: \/\^\\\.\\\/legacyWallpapers\$\/, replacement: legacyStub/);
  // The library module must not glob previews broadly (that would bundle the legacy previews).
  assert.ok(!/previews\/\*\.jpg/.test(read('./wallpapers.ts')), 'no broad preview glob in wallpapers.ts');
});

test('original artwork: 3840×2400 masters for the five former placeholders', () => {
  assert.deepEqual(ORIGINAL.map(w => w.id).sort(), ['cherry-blossom-lake', 'midnight-forest', 'morning-mist', 'pixel-night-town', 'winter-lake']);
  const render = read(`../../${ORIGINAL_ART_SCRIPT}`);
  for (const w of ORIGINAL) {
    assert.deepEqual(imageSize(w.file!), { w: 3840, h: 2400 }, `${w.id} covers 3840×2160 and 3840×2400 without upscaling`);
    assert.ok(render.includes(`'${w.file}'`), `${w.id}: ${w.file} is produced by the render script`);
  }
});

test('seasons: every season has distributable wallpapers in a public build (real counts reported)', (t) => {
  const count = (list: readonly { id: string }[]) => Object.fromEntries([...SEASONS, 'any'].map(s => [s, list.filter(w => profileForWallpaper(w.id).season === s).length]));
  const pub = count(PUBLIC);
  const all = count(BUILT_IN);
  t.diagnostic(`public build by season: ${JSON.stringify(pub)}`);
  t.diagnostic(`development build by season: ${JSON.stringify(all)}`);
  // Minimums = today's real counts, so a lost wallpaper fails. Autumn is no longer empty in public builds.
  assert.ok(pub.winter >= 12, `winter ${pub.winter}`);
  assert.ok(pub.spring >= 10, `spring ${pub.spring}`);
  assert.ok(pub.summer >= 13, `summer ${pub.summer}`);
  assert.ok(pub.autumn >= 10, `autumn ${pub.autumn}`);
  assert.equal(pub.any, 1, 'only Pixel Night Town (rainy city) is season-less');
});

test('manifest: WALLPAPER_LICENSES.md lists every built-in and local wallpaper', () => {
  const md = read('../../WALLPAPER_LICENSES.md');
  assert.equal(LOCAL_IDS.length, 9);
  for (const id of [...BUILT_IN.map(w => w.id), ...LOCAL_IDS]) assert.ok(md.includes(`\`${id}\``), `${id} in WALLPAPER_LICENSES.md`);
});
