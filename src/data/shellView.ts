/**
 * The main window's places (Direction 2 · season rail + player bar, chosen by the owner in
 * 2026-12): the left rail opens a view, the content shows it, the player bar steps through it.
 *
 *   all        All looks: the short hero banner, then the rows (home)
 *   winter … autumn   one season's own view: its header, then a grid
 *   favorites  Favorites, as a place (it was a filter chip)
 *   mine       My wallpapers
 *   mixes      My mixes
 *
 * Keys: Ctrl/⌘ 0 All, 1–4 the seasons, 5 Favorites. Pure helpers (no React, no Tauri), so the
 * Node test runner can load them.
 */
import { SEASON_DEFS, SEASON_KEYS, type SeasonKey } from '../scene/seasonExperience.ts';
import { AMOUNTS, type Amount } from './amount.ts';
import type { SeasonFilter } from './seasonFilter.ts';

export type ShellView = 'all' | SeasonKey | 'favorites' | 'mine' | 'mixes';
export const SHELL_VIEWS: readonly ShellView[] = ['all', ...SEASON_KEYS, 'favorites', 'mine', 'mixes'];

export const isShellView = (x: unknown): x is ShellView => typeof x === 'string' && (SHELL_VIEWS as readonly string[]).includes(x);
export const isSeasonView = (v: ShellView): v is SeasonKey => (SEASON_KEYS as readonly string[]).includes(v);

/** The season a view filters by ('all' for the views that are not a season). */
export const viewSeason = (v: ShellView): SeasonFilter => (isSeasonView(v) ? v : 'all');

/** Ctrl/⌘ + digit: 0 All looks, 1–4 Winter, Spring, Summer, Autumn, 5 Favorites. */
export const VIEW_DIGITS: readonly ShellView[] = ['all', ...SEASON_KEYS, 'favorites'];

/** The view a Ctrl/⌘ + digit opens (from KeyboardEvent.code, so it works on every keyboard layout), or null. */
export function viewForDigit(code: string, key: string): ShellView | null {
  const m = /^(?:Digit|Numpad)(\d)$/.exec(code) ?? /^(\d)$/.exec(key);
  if (!m) return null;
  return VIEW_DIGITS[Number(m[1])] ?? null;
}

/** `[` and `]`: one Amount step down / up, Off … Heavy, stopping at the ends. Null when nothing changes. */
export function stepAmount(a: Amount, dir: 1 | -1): Amount | null {
  const i = AMOUNTS.indexOf(a) + dir;
  return i < 0 || i >= AMOUNTS.length ? null : AMOUNTS[i];
}

/** F6 / Shift+F6: the next region (rail → content → player bar → rail). `from` −1: none has focus. */
export function nextRegion(from: number, count: number, back: boolean): number {
  if (count <= 0) return -1;
  if (from < 0) return back ? count - 1 : 0;
  return (from + (back ? count - 1 : 1)) % count;
}

/** The short labels of the narrow player bar; the accessible names keep the full words. */
export const AMOUNT_SHORT: Readonly<Record<Amount, string>> = { off: 'Off', light: 'Light', medium: 'Med', heavy: 'Heavy' };

/** What ◀ ▶ and Shuffle step through, said in the player bar ("Next and Shuffle: Summer looks"). */
export function scopeLine(scope: string): string {
  return `Next and Shuffle: ${scope}`;
}

/** The rail's name for a view, also the view's heading. */
export function viewName(v: ShellView): string {
  if (v === 'all') return 'All looks';
  if (v === 'favorites') return 'Favorites';
  if (v === 'mine') return 'My wallpapers';
  if (v === 'mixes') return 'My mixes';
  return SEASON_DEFS[v].name;
}

/** "14 looks", "1 picture", "2 mixes": the count of a place in its own words. */
export function countWords(v: ShellView, n: number): string {
  const word = v === 'mine' ? (n === 1 ? 'picture' : 'pictures') : v === 'mixes' ? (n === 1 ? 'mix' : 'mixes') : (n === 1 ? 'look' : 'looks');
  return `${n} ${word}`;
}
