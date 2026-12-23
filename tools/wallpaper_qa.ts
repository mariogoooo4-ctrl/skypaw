/**
 * ATMOS wallpaper inventory + 4K / framing QA.
 *
 *   node tools/wallpaper_qa.ts [--local <dir>] [--out WALLPAPER_QA_REPORT.md]
 *
 * For every built-in wallpaper (src/data/wallpapers.ts) and every local-only
 * import (src/data/localWallpapers.ts; files read from --local, default
 * src/assets/wallpapers/local/) it records: file, native pixel size, bytes,
 * sha256, previews present, season (scene profile), licence status and the
 * provenance evidence found inside the file (PNG chunks / JPEG APP segments:
 * EXIF, XMP, C2PA/JUMBF, ICC, text), then computes, with the app's own
 * coverFrame / visibleSourceRect (src/data/wallpaperFraming.ts) and each
 * wallpaper's focal point:
 *   • the scale needed to cover 3840×2160 and 3840×2400 (> 1 = upscaled, i.e. below 4K);
 *   • the share of each axis that is cropped away at 16:9, 16:10, 21:9 (3440×1440) and 4:3.
 * Flags: SUB-4K (scale > 1 at 3840×2160), CROP (> 35 % of one axis lost at any ratio).
 * Read-only: it never modifies an image.
 */
import { readFileSync, writeFileSync, existsSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { coverFrame, visibleSourceRect, type FocalPoint, type Size } from '../src/data/wallpaperFraming.ts';
import { BUILT_IN_LICENCES } from '../src/data/wallpaperLicences.ts';
import { profileForWallpaper } from '../src/scene/profiles.ts';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const opt = (k: string, d: string) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : d; };
const LOCAL_DIR = resolve(opt('--local', join(ROOT, 'src/assets/wallpapers/local')));
const OUT = resolve(ROOT, opt('--out', 'WALLPAPER_QA_REPORT.md'));

// ── image probing ───────────────────────────────────────────────────────────

interface Probe { w: number; h: number; meta: string[]; keywords: string[] }
const KEYWORDS = ['c2pa', 'OpenAI', 'Midjourney', 'Adobe', 'Firefly', 'Copyright', 'likeapic', 'Stable Diffusion', 'DALL', 'Google', 'Photoshop', 'GIMP', 'Creator', 'Artist', 'Rights'];

function probe(path: string): Probe {
  const b = readFileSync(path);
  const meta: string[] = []; const metaBytes: Buffer[] = [];
  let w = 0, h = 0;
  if (b.readUInt32BE(0) === 0x89504e47) {
    let i = 8;
    const counts = new Map<string, number>();
    while (i + 8 <= b.length) {
      const n = b.readUInt32BE(i); const t = b.toString('latin1', i + 4, i + 8);
      if (t === 'IHDR') { w = b.readUInt32BE(i + 8); h = b.readUInt32BE(i + 12); }
      if (!['IHDR', 'IDAT', 'IEND', 'PLTE'].includes(t)) metaBytes.push(b.subarray(i + 8, i + 8 + n));
      counts.set(t, (counts.get(t) ?? 0) + 1);
      i += 12 + n;
    }
    for (const [t, c] of counts) if (!['IDAT', 'IEND', 'IHDR'].includes(t)) meta.push(t === 'caBX' ? 'caBX (C2PA manifest)' : `${t}${c > 1 ? `×${c}` : ''}`);
  } else if (b[0] === 0xff && b[1] === 0xd8) {
    let i = 2;
    while (i + 4 <= b.length && b[i] === 0xff) {
      const m = b[i + 1];
      if (m === 0xd8 || (m >= 0xd0 && m <= 0xd7)) { i += 2; continue; }
      const n = b.readUInt16BE(i + 2);
      const seg = b.subarray(i + 4, i + 2 + n);
      if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) { h = seg.readUInt16BE(1); w = seg.readUInt16BE(3); }
      if (m >= 0xe1 && m <= 0xef) {
        const tag = seg.toString('latin1', 0, 30);
        const name = m === 0xe1 ? (tag.startsWith('Exif') ? 'EXIF' : tag.includes('ns.adobe.com/xap') ? 'XMP' : 'APP1')
          : m === 0xe2 ? (tag.startsWith('ICC_PROFILE') ? 'ICC' : 'APP2')
          : m === 0xeb ? 'APP11 (JUMBF/C2PA)' : m === 0xed ? 'APP13 (Photoshop IRB)' : `APP${m - 0xe0}`;
        if (!meta.includes(name)) meta.push(name);
        if (name !== 'ICC') metaBytes.push(seg);
      }
      if (m === 0xfe) { meta.push('COM'); metaBytes.push(seg); }
      if (m === 0xda) break;
      i += 2 + n;
    }
    if (b.includes(Buffer.from('JFIF'))) meta.unshift('JFIF');
  }
  const all = Buffer.concat(metaBytes).toString('latin1');
  const keywords = KEYWORDS.filter(k => all.toLowerCase().includes(k.toLowerCase()));
  return { w, h, meta, keywords };
}

const sha256 = (p: string) => createHash('sha256').update(readFileSync(p)).digest('hex');

// ── wallpaper lists (read as text: the modules import image assets / use import.meta.glob) ──

interface Entry { id: string; kind: 'built-in' | 'local'; file: string | null; path: string | null; focal: FocalPoint | undefined; licence: string; distributable: boolean; previews: string; season: string; placeholder: boolean }
const src = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');

function builtIns(): Entry[] {
  const t = src('src/data/wallpapers.ts');
  const imports = new Map([...t.matchAll(/^import (\w+) from '\.\.\/assets\/wallpapers\/([^']+)';/gm)].map(m => [m[1], m[2]]));
  const base = new Map([...t.matchAll(/'([\w-]+)': '([\w-]+)'/g)].map(m => [m[1], m[2]]));
  const blocks = t.slice(t.indexOf('const BUILT_IN'), t.indexOf('];', t.indexOf('const BUILT_IN'))).split(/\n  \{\n/).slice(1);
  return blocks.map(blk => {
    const id = /id: '([^']+)'/.exec(blk)![1];
    const imgVar = /imageFile: (\w+)/.exec(blk)![1];
    const file = imgVar === 'null' ? null : imports.get(imgVar) ?? null;
    const fm = /focal: \{ x: ([\d.]+), y: ([\d.]+) \}/.exec(blk);
    const b = base.get(id);
    const previews = b ? ['thumb', 'preview'].filter(k => existsSync(join(ROOT, `src/assets/wallpapers/previews/${b}.${k}.jpg`))).join('+') || 'none' : 'none';
    const lic = BUILT_IN_LICENCES[id];
    return { id, kind: 'built-in' as const, file, path: file ? join(ROOT, 'src/assets/wallpapers', file) : null, focal: fm ? { x: +fm[1], y: +fm[2] } : undefined,
      licence: lic?.status ?? 'MISSING', distributable: lic?.distributable ?? false, previews, season: profileForWallpaper(id).season, placeholder: /placeholder: true/.test(blk) };
  });
}

function locals(): Entry[] {
  const t = src('src/data/localWallpapers.ts');
  return [...t.matchAll(/id: '([^']+)', title: '[^']+', file: '([^']+)',[\s\S]*?\n  \},/g)].map(m => {
    const blk = m[0]; const id = m[1]; const file = m[2];
    const fm = /focal: \{ x: ([\d.]+), y: ([\d.]+) \}/.exec(blk);
    const lic = /license: '([^']+)'/.exec(blk)?.[1] ?? 'MISSING';
    const p = join(LOCAL_DIR, file);
    const stem = file.replace(/\.(jpg|png)$/, '');
    const previews = ['thumb', 'preview'].filter(k => existsSync(join(LOCAL_DIR, `${stem}.${k}.jpg`))).join('+') || 'none';
    return { id, kind: 'local' as const, file: `local/${file}`, path: existsSync(p) ? p : null, focal: fm ? { x: +fm[1], y: +fm[2] } : undefined,
      licence: lic, distributable: false, previews, season: profileForWallpaper(id).season, placeholder: false };
  });
}

// ── framing ─────────────────────────────────────────────────────────────────

const TARGETS: [string, Size][] = [['16:9', { w: 3840, h: 2160 }], ['16:10', { w: 3840, h: 2400 }], ['21:9', { w: 3440, h: 1440 }], ['4:3', { w: 2048, h: 1536 }]];
const pct = (v: number) => `${Math.round(v * 100)} %`;

function framing(s: Size, focal?: FocalPoint) {
  const scale169 = coverFrame(s, TARGETS[0][1], focal).w / s.w;
  const scale1610 = coverFrame(s, TARGETS[1][1], focal).w / s.w;
  const crops = TARGETS.map(([label, d]) => {
    const v = visibleSourceRect(s, d, focal);
    const lossX = Math.max(0, 1 - v.w / s.w), lossY = Math.max(0, 1 - v.h / s.h);
    return { label, lossX, lossY, worst: Math.max(lossX, lossY), axis: lossX > lossY ? 'width' : 'height' };
  });
  return { scale169, scale1610, crops };
}

// ── report ──────────────────────────────────────────────────────────────────

const rows = [...builtIns(), ...locals()];
const lines: string[] = [];
const flagged: string[] = [];
const sub4k: string[] = [];
const badCrop: string[] = [];
const inv: string[] = [];
for (const e of rows) {
  if (!e.path || !existsSync(e.path)) {
    inv.push(`| \`${e.id}\` | ${e.kind} | ${e.file ?? '— (gradient)'} | ${e.path ? '' : e.kind === 'local' ? 'file not present in this checkout' : 'no image'} | | | ${e.previews} | ${e.season} | ${e.licence} | ${e.distributable ? 'yes' : 'no'} | | |`);
    lines.push(`| \`${e.id}\` | — | — | — | — | — | — | — | not measured (no file) |`);
    continue;
  }
  const p = probe(e.path);
  const st = statSync(e.path);
  const hash = sha256(e.path).slice(0, 16);
  const f = framing({ w: p.w, h: p.h }, e.focal);
  const flags: string[] = [];
  if (f.scale169 > 1.0001) { flags.push(`SUB-4K ×${f.scale169.toFixed(2)}`); sub4k.push(`\`${e.id}\` (${p.w}×${p.h}, ×${f.scale169.toFixed(2)} at 3840×2160, ×${f.scale1610.toFixed(2)} at 3840×2400)`); }
  const bad = f.crops.filter(c => c.worst > 0.35);
  if (bad.length) { flags.push(`CROP ${bad.map(c => `${c.label} −${pct(c.worst)} ${c.axis}`).join(', ')}`); badCrop.push(`\`${e.id}\`: ${bad.map(c => `${c.label} loses ${pct(c.worst)} of the ${c.axis}`).join('; ')}`); }
  if (flags.length) flagged.push(e.id);
  inv.push(`| \`${e.id}\` | ${e.kind} | ${e.file} | ${p.w}×${p.h} | ${(st.size / 1024).toFixed(0)} KB | ${p.meta.join(', ') || 'none'}${p.keywords.length ? ` — keywords: ${p.keywords.join(', ')}` : ''} | ${e.previews} | ${e.season} | ${e.licence} | ${e.distributable ? 'yes' : 'no'} | \`${hash}\` | ${e.focal ? `${e.focal.x},${e.focal.y}` : 'centre'} |`);
  lines.push(`| \`${e.id}\` | ${p.w}×${p.h} | ×${f.scale169.toFixed(2)} | ×${f.scale1610.toFixed(2)} | ${f.crops.map(c => `${c.axis === 'width' ? 'W' : 'H'} −${pct(c.worst)}`).join(' | ')} | ${flags.join('; ') || 'OK'} |`);
}

const countBy = (k: (e: Entry) => string, list = rows) => { const m = new Map<string, number>(); for (const e of list) m.set(k(e), (m.get(k(e)) ?? 0) + 1); return [...m].map(([a, b]) => `${a}: ${b}`).join(', '); };
const withImage = rows.filter(e => e.kind === 'built-in' && e.file);
const md = `# Wallpaper QA report

Generated by \`node tools/wallpaper_qa.ts${args.length ? ' ' + args.join(' ') : ''}\` (read-only; uses the app's \`coverFrame\` / \`visibleSourceRect\` and each wallpaper's focal point).
Local-only files read from: \`${LOCAL_DIR.replace(/\\/g, '/')}\`.

## Summary

- Wallpapers: ${rows.length} (${rows.filter(e => e.kind === 'built-in').length} built-in, ${rows.filter(e => e.kind === 'local').length} local-only).
- Built-ins with an image: ${withImage.length} of ${rows.filter(e => e.kind === 'built-in').length}. Gradient-only built-ins: ${rows.filter(e => e.kind === 'built-in' && !e.file).map(e => `\`${e.id}\``).join(', ') || 'none'}.
- Licence status (all): ${countBy(e => e.licence)}.
- Distributable in a public build: ${rows.filter(e => e.distributable).length} (${rows.filter(e => e.distributable).map(e => `\`${e.id}\``).join(', ')}).
- Season (scene profile) of the built-ins with an image: ${countBy(e => e.season, withImage)}.
- Season of the distributable built-ins: ${countBy(e => e.season, withImage.filter(e => e.distributable))}.
- Below 4K (upscaled on a 3840×2160 screen): ${sub4k.length}.
- Crop worse than 35 % of one axis at some ratio: ${badCrop.length}.

### Sub-4K (would be upscaled)
${sub4k.map(s => `- ${s}`).join('\n') || '- none'}

### Heavy crops (> 35 % of one axis)
${badCrop.map(s => `- ${s}`).join('\n') || '- none'}

### Notes
- **1672×941 masters** (13 files) are scaled ×2.30 to ×2.55 on a 4K screen. They look soft there, and need higher-resolution originals or replacements.
- **Pixel-art masters at 2048 px** (\`rainy-workspace\`, \`christmas-shop\`, \`snowy-cabin\`) are scaled by non-integer factors: ×1.88 at 3840×2160 and ×2.08 at 3840×2400. Their art pixels therefore render with uneven widths.
- **The original pixel scenes** are drawn on a 480×300 canvas and stored ×8. At 3840×2400 every art pixel is exactly 8×8 device px.
- **The 16:10 masters** (3840×2400) lose 33 % of their height at 21:9, just under the 35 % flag. Their compositions keep the subject inside the central band: horizon, street, lake and moon path. \`cherry-blossom-lake\` uses focal y = 0.45, so its moon stays in frame on ultrawide screens.

## Framing

Scale = factor applied to cover the screen (> 1 means upscaling). Crop = share of the source lost on the cropped axis (W = width, H = height) for 16:9 (3840×2160), 16:10 (3840×2400), 21:9 (3440×1440) and 4:3 (2048×1536).

| id | native | scale 3840×2160 | scale 3840×2400 | 16:9 | 16:10 | 21:9 | 4:3 | flags |
|---|---|---|---|---|---|---|---|---|
${lines.join('\n')}

## Inventory

Metadata = non-pixel PNG chunks / JPEG APP segments found in the file (keywords searched only inside those, never in compressed pixel data). sha256 = first 16 hex digits.

| id | kind | file | native | bytes | embedded metadata | previews | season | licence | distributable | sha256 | focal |
|---|---|---|---|---|---|---|---|---|---|---|---|
${inv.join('\n')}
`;
writeFileSync(OUT, md.replace(/\r?\n/g, '\n'));
console.log(md);
