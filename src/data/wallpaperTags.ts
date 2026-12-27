/**
 * Tags on the user's own wallpapers (My wallpapers): short words the user (or the import's
 * suggestion, autoTag.ts) puts on a picture — "snow", "night", "beach", "holiday 2025" — so
 * many pictures can be filtered and searched. Pure; no React, no Tauri.
 *
 * A tag as stored: lower case, one line, letters / digits / spaces / - and ' only (any
 * script, so Bulgarian tags work), collapsed spaces, at most TAG_MAX characters. A picture
 * has at most TAGS_MAX tags, each once, in the order they were added.
 */

export const TAG_MAX = 24;
export const TAGS_MAX = 12;

/** One tag as stored, or null when nothing usable is left. */
export function cleanTag(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const t = raw.toLowerCase().normalize('NFC')
    .replace(/[^\p{L}\p{N}\s'-]+/gu, ' ')
    .replace(/\s+/g, ' ').trim()
    .slice(0, TAG_MAX).trim();
  return t ? t : null;
}

/** A tag list as stored (stored data is never trusted): clean, each once, at most TAGS_MAX. */
export function cleanTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const x of raw) {
    const t = cleanTag(x);
    if (t && !out.includes(t)) out.push(t);
    if (out.length >= TAGS_MAX) break;
  }
  return out;
}

/** Tags typed into one field: "snow, night; Sofia" → ["snow", "night", "sofia"]. */
export function parseTagInput(text: string): string[] {
  return cleanTags(text.split(/[,;\n]+/));
}

export function addTags(tags: readonly string[], more: readonly string[]): string[] {
  const out = cleanTags([...tags, ...more]);
  return out.length === tags.length && out.every((t, i) => t === tags[i]) ? tags as string[] : out;
}

export function removeTag(tags: readonly string[], tag: string): string[] {
  const t = cleanTag(tag);
  return t && tags.includes(t) ? tags.filter(x => x !== t) : tags as string[];
}

export const sameTags = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((t, i) => t === b[i]);
