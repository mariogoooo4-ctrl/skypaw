/**
 * Selecting many cards (My wallpapers › Select, and the bulk add sheet). Pure; no React.
 *
 *   click / Space          toggles one card (and makes it the anchor)
 *   Shift + click / Space  selects every card from the anchor to this one, in the order shown
 *   Ctrl / Cmd + click     toggles one card (also outside Select mode: it starts selecting)
 *   Select all             every card the filters show (cards hidden by a filter stay as they were)
 *
 * The selection keeps the order of the list it is used with (selectedInOrder).
 */

export interface Selection {
  ids: readonly string[];
  /** The last card clicked without Shift: where a Shift range starts. */
  anchor: string | null;
}
export const EMPTY_SELECTION: Selection = { ids: [], anchor: null };

export const isSelected = (s: Selection, id: string) => s.ids.includes(id);

export function toggleOne(s: Selection, id: string): Selection {
  return { ids: s.ids.includes(id) ? s.ids.filter(x => x !== id) : [...s.ids, id], anchor: id };
}

/**
 * Shift: everything between the anchor and `id` in `shown` gets the state of the anchor
 * (selected, normally), added to what is already selected. No anchor (or not shown): just `id`.
 */
export function selectRange(s: Selection, shown: readonly string[], id: string): Selection {
  const to = shown.indexOf(id);
  const from = s.anchor ? shown.indexOf(s.anchor) : -1;
  if (to < 0) return s;
  if (from < 0) return { ids: s.ids.includes(id) ? s.ids : [...s.ids, id], anchor: id };
  const [a, b] = from <= to ? [from, to] : [to, from];
  const range = shown.slice(a, b + 1);
  const select = s.ids.includes(s.anchor!);
  const ids = select ? [...s.ids, ...range.filter(x => !s.ids.includes(x))] : s.ids.filter(x => !range.includes(x));
  return { ids, anchor: s.anchor };
}

/** A click on a card in Select mode. */
export function clickSelect(s: Selection, shown: readonly string[], id: string, mods: { shift?: boolean }): Selection {
  return mods.shift ? selectRange(s, shown, id) : toggleOne(s, id);
}

/** Every shown card selected (the hidden ones as they were); again: the shown ones off. */
export function selectAllShown(s: Selection, shown: readonly string[]): Selection {
  const all = shown.length > 0 && shown.every(id => s.ids.includes(id));
  if (all) return { ids: s.ids.filter(id => !shown.includes(id)), anchor: null };
  return { ids: [...s.ids, ...shown.filter(id => !s.ids.includes(id))], anchor: s.anchor };
}
export const allShownSelected = (s: Selection, shown: readonly string[]) => shown.length > 0 && shown.every(id => s.ids.includes(id));

/** Drop ids that are gone (deleted, or removed from the list). */
export function pruneSelection(s: Selection, existing: readonly string[]): Selection {
  const has = new Set(existing);
  const ids = s.ids.filter(id => has.has(id));
  const anchor = s.anchor && has.has(s.anchor) ? s.anchor : null;
  return ids.length === s.ids.length && anchor === s.anchor ? s : { ids, anchor };
}

/** The selected ids in the order of `list`. */
export function selectedInOrder(s: Selection, list: readonly string[]): string[] {
  const set = new Set(s.ids);
  return list.filter(id => set.has(id));
}

/** Which of the selected can be deleted: the wallpaper on the desktop cannot (skipped, and said so). */
export function deletable(ids: readonly string[], onDesktop: string | null): { ids: string[]; skipped: string | null } {
  return onDesktop && ids.includes(onDesktop) ? { ids: ids.filter(id => id !== onDesktop), skipped: onDesktop } : { ids: [...ids], skipped: null };
}
