/**
 * Smart tags on import (My wallpapers › Add several): a suggested season, a few descriptive tags
 * and that season's effects, guessed from the picture itself. Pure; no React, no Tauri, no network,
 * no model: cheap colour statistics of a small copy of the picture (the caller draws it on a
 * canvas, about 160 px wide), plus the file name and the photo's date as weak hints.
 *
 *   picture   each pixel falls in one colour class (white, pale blue, blue, orange, brown, red,
 *             yellow, pink, fresh green, deep green, sand, purple, grey, dark), counted for the
 *             whole picture and for its top third / lower two thirds:
 *               winter  white and pale blue low in the picture (snow), cool grey at night
 *               autumn  orange, brown, red and gold low in the picture (leaves)
 *               spring  pink (blossom) and fresh yellow-green
 *               summer  blue sky above, sand or deep green below
 *             plus tags: night (mostly dark), stars (isolated bright points in the dark), sunset
 *             (a warm sky), beach, forest, flowers, leaves, sky, snow, warm / cool
 *   name      words in the file name, in English and Bulgarian ("snow", "xmas", "beach",
 *             "leaves", "сняг", "плаж"…): a strong hint, and tags (city, rain, water…)
 *   date      the month the photo was taken (EXIF, JPEG only; exifDate): a weak hint
 *
 * It is a suggestion, and the UI says so ("Suggested: Winter"); the user confirms or changes it.
 * Northern-hemisphere months; the picture outweighs the date.
 */
import type { SeasonKey } from '../scene/seasonExperience.ts';
import { cleanPicks, recommendedPicks, type EffectPick, type PickSeason } from '../scene/userEffects.ts';
import { cleanTags } from './wallpaperTags.ts';

// ── Colour classes ───────────────────────────────────────────────────────────

export const CLASSES = ['dark', 'white', 'gray', 'pink', 'red', 'orange', 'brown', 'sand', 'yellow', 'freshGreen', 'deepGreen', 'iceBlue', 'slateBlue', 'blue', 'purple', 'other'] as const;
export type ColourClass = typeof CLASSES[number];

/** Hue 0–360, saturation and value 0–1 (HSV). */
export function hsv(r: number, g: number, b: number): [number, number, number] {
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d > 0) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [h, mx === 0 ? 0 : d / mx, mx / 255];
}

/** The one class a pixel belongs to (first match). */
export function classify(r: number, g: number, b: number): ColourClass {
  const [h, s, v] = hsv(r, g, b);
  if (v < 0.2) return 'dark';
  if (s < 0.14) return v >= 0.75 ? 'white' : 'gray';
  if ((h >= 295 || h < 12) && s < 0.5 && v >= 0.6) return 'pink';
  if ((h < 12 || h >= 345) && s >= 0.5 && v >= 0.3) return 'red';
  if (h >= 8 && h < 45 && s >= 0.5 && v >= 0.45) return 'orange';
  if (h >= 8 && h < 45 && s >= 0.3 && v < 0.45) return 'brown';
  if (h >= 28 && h < 58 && s < 0.45 && v >= 0.6) return 'sand';
  if (h >= 45 && h < 68 && s >= 0.45 && v >= 0.5) return 'yellow';
  if (h >= 68 && h < 150 && s >= 0.35 && v >= 0.5) return 'freshGreen';
  if (h >= 68 && h < 170 && v < 0.5) return 'deepGreen';
  if (h >= 175 && h < 240 && s < 0.32 && v >= 0.6) return 'iceBlue';
  if (h >= 190 && h < 240 && s < 0.4 && v < 0.6) return 'slateBlue';
  if (h >= 185 && h < 255 && s >= 0.25 && v >= 0.3) return 'blue';
  if (h >= 255 && h < 295 && s >= 0.25) return 'purple';
  return 'other';
}

type Shares = Record<ColourClass, number>;
const zero = (): Shares => Object.fromEntries(CLASSES.map(c => [c, 0])) as Shares;

export interface PixelStats {
  /** Pixels looked at. */
  n: number;
  /** Share of each class in the whole picture, its top third and its lower two thirds. */
  all: Shares;
  top: Shares;
  low: Shares;
  /**
   * How busy each class is: the mean brightness step to the next pixel right and down (0 smooth
   * … ~0.3 busy). Leaves and blossom are busy; a sunset sky, sand and snow are smooth.
   */
  texture: Shares;
  /** Isolated bright points (stars) per 1000 pixels. */
  stars: number;
  /** Mean value and saturation, 0–1. */
  meanV: number;
  meanS: number;
  /** Mean (red − blue), −1 (cool) … 1 (warm). */
  warmth: number;
  /** Grey pixels in the lower two thirds with a blue cast (snow by night, overcast snow). */
  coolGrayLow: number;
}

/** Colour statistics of RGBA pixels (a small copy of the picture, row by row). */
export function pixelStats(data: ArrayLike<number>, w: number, h: number): PixelStats {
  const all = zero(), top = zero(), low = zero(), texSum = zero();
  const n = Math.max(0, Math.min(w * h, Math.floor(data.length / 4)));
  const vals = new Float32Array(n);
  const cls = new Uint8Array(n);
  const topRows = Math.max(1, Math.round(h / 3));
  let sumV = 0, sumS = 0, sumWarm = 0, coolGray = 0, nTop = 0, nLow = 0;
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    const c = classify(r, g, b);
    const [, s, v] = hsv(r, g, b);
    vals[i] = v;
    cls[i] = CLASSES.indexOf(c);
    sumV += v; sumS += s; sumWarm += (r - b) / 255;
    all[c]++;
    if (Math.floor(i / w) < topRows) { top[c]++; nTop++; }
    else { low[c]++; nLow++; if (c === 'gray' && b > r + 6) coolGray++; }
  }
  const texN = zero();
  for (let i = 0; i < n; i++) {
    const x = i % w;
    if (x + 1 >= w || i + w >= n) continue;
    const c = CLASSES[cls[i]];
    texSum[c] += (Math.abs(vals[i] - vals[i + 1]) + Math.abs(vals[i] - vals[i + w])) / 2;
    texN[c]++;
  }
  // A star: a bright point whose neighbours two pixels away are all dark.
  let stars = 0;
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x;
    if (i >= n || vals[i] < 0.7) continue;
    const around = (vals[i - 2] + vals[i + 2] + vals[i - 2 * w] + vals[i + 2 * w]) / 4;
    if (around < 0.3) stars++;
  }
  const share = (s: Shares, k: number) => { for (const c of CLASSES) s[c] = k ? s[c] / k : 0; return s; };
  for (const c of CLASSES) texSum[c] = texN[c] ? texSum[c] / texN[c] : 0;
  return {
    n, all: share(all, n), top: share(top, nTop), low: share(low, nLow), texture: texSum,
    stars: n ? (stars / n) * 1000 : 0,
    meanV: n ? sumV / n : 0, meanS: n ? sumS / n : 0, warmth: n ? sumWarm / n : 0,
    coolGrayLow: nLow ? coolGray / nLow : 0,
  };
}

// ── Hints: the file name and the date ────────────────────────────────────────

/** Words ('*' at the end: any word starting so) → season and tags. */
const WORDS: ReadonlyArray<[string[], SeasonKey | null, string[]]> = [
  [['snow*', 'winter*', 'xmas', 'christmas*', 'ski', 'skiing', 'frost*', 'frozen', 'ice', 'icy', 'blizzard*', 'december', 'january', 'february', 'сняг*', 'снеж*', 'зим*', 'коледа*', 'коледн*', 'ски', 'лед*', 'декември', 'януари', 'февруари'], 'winter', []],
  [['spring*', 'blossom*', 'sakura', 'cherry', 'tulip*', 'bloom*', 'april', 'пролет*', 'цъфт*', 'череш*', 'лале*', 'април'], 'spring', []],
  [['summer*', 'beach*', 'tropic*', 'palm*', 'vacation', 'june', 'july', 'august', 'лят*', 'плаж*', 'юни', 'юли', 'август'], 'summer', []],
  [['autumn*', 'fall', 'leaves', 'leaf', 'foliage', 'halloween', 'pumpkin*', 'september', 'october', 'november', 'есен*', 'листа', 'листопад*', 'септември', 'октомври', 'ноември'], 'autumn', []],
  [['snow*', 'сняг*', 'снеж*'], null, ['snow']],
  [['beach*', 'плаж*'], null, ['beach']],
  [['sea', 'ocean*', 'lake*', 'river*', 'coast*', 'море', 'морск*', 'езер*', 'река', 'бряг'], null, ['water']],
  [['city', 'cities', 'street*', 'town*', 'skyline*', 'downtown', 'град', 'града', 'улиц*'], null, ['city']],
  [['forest*', 'wood', 'woods', 'tree', 'trees', 'гора', 'гори', 'горск*', 'дърв*'], null, ['forest']],
  [['sunset*', 'sunrise*', 'dusk', 'dawn', 'golden', 'залез*', 'изгрев*'], null, ['sunset']],
  [['rain*', 'storm*', 'дъжд*', 'бур*'], null, ['rain']],
  [['night*', 'moon*', 'нощ*', 'луна', 'лунн*'], null, ['night']],
  [['star', 'stars', 'starry', 'milky', 'galaxy', 'звезд*'], null, ['night', 'stars']],
  [['flower*', 'blossom*', 'sakura', 'цвет*', 'цвят*'], null, ['flowers']],
  [['leaves', 'leaf', 'foliage', 'листа'], null, ['leaves']],
  [['mountain*', 'alps', 'peak*', 'планин*', 'връх'], null, ['mountains']],
];

/** The words of a file name ("Snowy_Lake-2024.jpg" → snowy, lake, 2024; camelCase split). */
export function nameWords(fileName: string): string[] {
  const base = fileName.replace(/\.[a-z0-9]{2,5}$/i, '').replace(/([a-z])([A-Z])/g, '$1 $2');
  return base.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}

const matches = (word: string, key: string) => (key.endsWith('*') ? word.startsWith(key.slice(0, -1)) : word === key);

/** What a file name says: a season (when the words agree) and tags. */
export function nameHints(fileName: string): { season: SeasonKey | null; tags: string[]; words: string[] } {
  const words = nameWords(fileName);
  const votes = new Map<SeasonKey, number>();
  const tags: string[] = [];
  const hit: string[] = [];
  for (const [keys, season, t] of WORDS) {
    const w = words.find(x => keys.some(k => matches(x, k)));
    if (!w) continue;
    if (season) { votes.set(season, (votes.get(season) ?? 0) + 1); if (!hit.includes(w)) hit.push(w); }
    for (const x of t) if (!tags.includes(x)) tags.push(x);
  }
  const ranked = [...votes].sort((a, b) => b[1] - a[1]);
  const season = ranked.length && (ranked.length === 1 || ranked[0][1] > ranked[1][1]) ? ranked[0][0] : null;
  return { season, tags, words: hit };
}

/** The season of a month (1–12), northern hemisphere, meteorological seasons. */
export function seasonOfMonth(month: number): SeasonKey | null {
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  return month === 12 || month <= 2 ? 'winter' : month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'autumn';
}

/**
 * The date a JPEG photo was taken (EXIF DateTimeOriginal, else DateTime), from the first bytes
 * of the file (64 KB is plenty). Null for other formats or when there is none.
 */
export function exifDate(bytes: Uint8Array): { year: number; month: number } | null {
  const len = bytes.length;
  if (len < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;
  let p = 2;
  while (p + 4 <= len) {
    if (bytes[p] !== 0xff) return null;
    const marker = bytes[p + 1];
    if (marker === 0xd9 || marker === 0xda) return null;              // end of image / start of the picture data
    const size = (bytes[p + 2] << 8) | bytes[p + 3];
    if (size < 2) return null;
    if (marker === 0xe1 && p + 10 <= len && String.fromCharCode(...bytes.subarray(p + 4, p + 10)) === 'Exif\0\0') {
      return tiffDate(bytes.subarray(p + 10, Math.min(len, p + 2 + size)));
    }
    p += 2 + size;
  }
  return null;
}

function tiffDate(t: Uint8Array): { year: number; month: number } | null {
  if (t.length < 8) return null;
  const le = t[0] === 0x49 && t[1] === 0x49;
  if (!le && !(t[0] === 0x4d && t[1] === 0x4d)) return null;
  const u16 = (o: number) => (o + 2 <= t.length ? (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]) : -1);
  const u32 = (o: number) => (o + 4 <= t.length ? (le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16)) + t[o + 3] * 0x1000000 : t[o] * 0x1000000 + ((t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3])) : -1);
  const entries = (ifd: number): Map<number, number> => {
    const m = new Map<number, number>();
    const count = u16(ifd);
    if (count < 0 || count > 500) return m;
    for (let i = 0; i < count; i++) {
      const e = ifd + 2 + i * 12;
      const tag = u16(e);
      if (tag < 0 || e + 12 > t.length) break;
      m.set(tag, e);
    }
    return m;
  };
  const text = (e: number | undefined): { year: number; month: number } | null => {
    if (e === undefined || u16(e + 2) !== 2) return null;               // ASCII
    const count = u32(e + 4);
    const at = count <= 4 ? e + 8 : u32(e + 8);
    if (count < 7 || at < 0 || at + 7 > t.length) return null;
    const m = /^(\d{4}):(\d{2})/.exec(String.fromCharCode(...t.subarray(at, at + 7)));
    if (!m) return null;
    const year = Number(m[1]), month = Number(m[2]);
    return year >= 1900 && month >= 1 && month <= 12 ? { year, month } : null;
  };
  const ifd0 = u32(4);
  if (ifd0 < 8 || ifd0 >= t.length) return null;
  const e0 = entries(ifd0);
  const exifPtr = e0.has(0x8769) ? u32(e0.get(0x8769)! + 8) : -1;
  if (exifPtr >= 8 && exifPtr < t.length) {
    const ex = entries(exifPtr);
    const d = text(ex.get(0x9003)) ?? text(ex.get(0x9004));
    if (d) return d;
  }
  return text(e0.get(0x0132));
}

// ── The guess ────────────────────────────────────────────────────────────────

export type Confidence = 'high' | 'medium' | 'low';

export interface SeasonGuess {
  season: PickSeason;
  /** 0–1, and as a word for the UI. */
  confidence: number;
  level: Confidence;
  /** Descriptive tags, strongest first (at most 6). */
  tags: string[];
  /** The suggested effects: the season's recommended ones, fitted to the picture (night, rain). */
  effects: EffectPick[];
  /** Short reasons, for a tooltip ("lots of white low in the picture", "the name says “snow”"). */
  reasons: string[];
  /** Season scores (debugging, tests). */
  scores: Record<SeasonKey, number>;
}

export interface GuessInput {
  stats?: PixelStats | null;
  fileName?: string;
  /** Month the photo was taken, 1–12 (EXIF). */
  month?: number | null;
  /** When nothing points anywhere: the calendar season (a low-confidence guess). */
  fallback?: SeasonKey;
}

const SEASON_WORD: Record<SeasonKey, string> = { winter: 'Winter', spring: 'Spring', summer: 'Summer', autumn: 'Autumn' };
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Visual season scores (≥ 0) and tags from the statistics. */
export function pictureClues(s: PixelStats): { scores: Record<SeasonKey, number>; tags: [string, number][]; reasons: Partial<Record<SeasonKey, string>> } {
  const { all, top, low, texture } = s;
  // Busy (leaves, blossom) counts fully; smooth (a sunset glow, a pink sky) counts a quarter.
  const busy = (c: ColourClass) => 0.25 + 0.75 * clamp01((texture[c] - 0.02) / 0.05);
  const night = all.dark >= 0.5 || s.meanV < 0.28 || (top.dark >= 0.7 && s.meanV < 0.4);
  const snowLow = low.white + low.iceBlue + (night ? low.slateBlue : 0.3 * low.slateBlue);
  const leafy = low.orange * busy('orange') + low.brown * busy('brown') + low.red * busy('red') + low.yellow * busy('yellow');
  const pink = all.pink * busy('pink');
  const green = all.freshGreen + all.deepGreen;
  const warmSky = top.orange + top.red + top.pink + top.purple + top.yellow;
  const pos = (x: number) => Math.max(0, x);
  const scores: Record<SeasonKey, number> = {
    winter: pos(1.6 * snowLow + 0.5 * (all.white + all.iceBlue) + (night ? 0.9 : 0.3) * s.coolGrayLow - 0.7 * green - 0.9 * leafy - 0.6 * pink),
    autumn: pos(1.8 * leafy + 0.4 * all.brown * busy('brown') - 0.7 * all.freshGreen - 0.6 * snowLow),
    spring: pos(2.6 * pink + 1.4 * all.freshGreen + 0.2 * all.yellow - 0.6 * leafy - 0.5 * snowLow),
    summer: pos(1.1 * top.blue + 1.6 * low.sand + 0.9 * all.deepGreen + 0.3 * low.blue + 0.3 * warmSky - 0.7 * snowLow - 0.5 * leafy),
  };
  const tags: [string, number][] = [];
  const add = (t: string, strength: number, on: boolean) => { if (on) tags.push([t, strength]); };
  add('night', all.dark + 0.3, night);
  add('stars', s.stars / 4, night && s.stars >= 0.6);
  add('snow', snowLow, snowLow >= 0.25 && leafy < 0.15);
  add('sunset', warmSky, !night && warmSky >= 0.3 && warmSky > leafy);
  add('beach', low.sand, low.sand >= 0.15 && (top.blue >= 0.2 || all.blue >= 0.15));
  add('forest', green, green >= 0.35);
  add('flowers', pink * 3, pink >= 0.08);
  add('leaves', leafy, leafy >= 0.3 && scores.autumn > scores.winter);
  add('sky', top.blue, top.blue >= 0.4);
  add('warm', s.warmth * 3, s.warmth >= 0.12);
  add('cool', -s.warmth * 3, s.warmth <= -0.1);
  const reasons: Partial<Record<SeasonKey, string>> = {
    winter: `white and pale blue low in the picture (${pct(snowLow)})`,
    autumn: `orange, brown and gold low in the picture (${pct(leafy)})`,
    spring: pink >= all.freshGreen ? `pink, like blossom (${pct(pink)})` : `fresh green (${pct(all.freshGreen)})`,
    summer: low.sand >= 0.1 ? `blue sky over sand (${pct(top.blue)} sky, ${pct(low.sand)} sand)` : `blue sky and deep green (${pct(top.blue)} sky, ${pct(all.deepGreen)} green)`,
  };
  return { scores, tags, reasons };
}

/** The effects suggested for a season and what the picture shows. Always a set the engine can run. */
export function suggestEffects(season: PickSeason, tags: readonly string[]): EffectPick[] {
  const night = tags.includes('night');
  let picks = recommendedPicks(season);
  if (tags.includes('rain') && season !== 'winter') picks = season === 'autumn' ? [{ key: 'rain', level: 'medium' }, { key: 'autumnLeaves', level: 'light' }] : [{ key: 'rain', level: 'medium' }];
  else if (season === 'winter' && !night) picks = [{ key: 'snow', level: 'medium' }];
  else if (season === 'summer' && !night) picks = tags.includes('beach') || tags.includes('sunset') ? [{ key: 'pollen', level: 'light' }] : [{ key: 'fireflies', level: 'light' }];
  else if (season === 'any' && night) picks = [{ key: 'starfall', level: 'light' }];
  if (tags.includes('stars') && !picks.some(p => p.key === 'starfall') && picks.length < 2) picks = [...picks, { key: 'starfall', level: 'light' }];
  return cleanPicks(picks);
}

/** Season, confidence, tags and effects for one picture (see the module comment). */
export function guessSeason(input: GuessInput): SeasonGuess {
  const scores: Record<SeasonKey, number> = { winter: 0, spring: 0, summer: 0, autumn: 0 };
  const reasons: string[] = [];
  let tagged: [string, number][] = [];
  let visual: Partial<Record<SeasonKey, string>> = {};
  if (input.stats && input.stats.n > 0) {
    const c = pictureClues(input.stats);
    Object.assign(scores, c.scores);
    tagged = c.tags;
    visual = c.reasons;
  }
  const seasons = Object.keys(scores) as SeasonKey[];
  const visualBest = seasons.reduce((a, b) => (scores[b] > scores[a] ? b : a), 'winter' as SeasonKey);
  const visualStrong = scores[visualBest] >= 0.15;
  if (visualStrong) reasons.push(`The picture: ${visual[visualBest]}`);

  const name = input.fileName ? nameHints(input.fileName) : null;
  if (name?.season) {
    scores[name.season] += 0.6;
    reasons.push(`The name says “${name.words.join('”, “')}”`);
  }
  const fromDate = input.month ? seasonOfMonth(input.month) : null;
  if (fromDate) {
    scores[fromDate] += 0.12;
    reasons.push(`Taken in ${new Date(2000, input.month! - 1, 1).toLocaleString('en', { month: 'long' })}`);
  }
  for (const t of name?.tags ?? []) if (!tagged.some(([x]) => x === t)) tagged.push([t, 0.5]);
  const tags = cleanTags(tagged.sort((a, b) => b[1] - a[1]).map(([t]) => t)).slice(0, 6);

  const ranked = [...seasons].sort((a, b) => scores[b] - scores[a]);
  const best = scores[ranked[0]], second = scores[ranked[1]];
  let season: PickSeason;
  let confidence: number;
  if (best < 0.15 && !name?.season && !fromDate) {
    // Nothing points anywhere: a night picture suits any season; else the calendar season, as a guess.
    if (tags.includes('night')) { season = 'any'; confidence = 0.4; reasons.push('A night picture with no season in it'); }
    else { season = input.fallback ?? 'any'; confidence = 0.15; reasons.push(input.fallback ? `No clear clues: the season now (${SEASON_WORD[input.fallback]})` : 'No clear clues'); }
  } else {
    season = ranked[0];
    const margin = (best - second) / best;
    confidence = clamp01(0.25 + 0.5 * margin + 0.3 * Math.min(1, best));
    // Without the picture's own clues: a name is a fair hint, a date alone only a guess.
    if (!visualStrong) confidence = Math.min(confidence, name?.season === season ? 0.6 : 0.35);
  }
  confidence = Math.round(confidence * 100) / 100;
  const level: Confidence = confidence >= 0.7 ? 'high' : confidence >= 0.45 ? 'medium' : 'low';
  return { season, confidence, level, tags, effects: suggestEffects(season, tags), reasons, scores };
}

/** "Suggested: Winter" — what the UI shows (never more certain than it is). */
export function guessLabel(g: Pick<SeasonGuess, 'season' | 'level'>): string {
  const name = g.season === 'any' ? 'Any season' : SEASON_WORD[g.season];
  return g.level === 'low' ? `Suggested: ${name} (a guess)` : `Suggested: ${name}`;
}
