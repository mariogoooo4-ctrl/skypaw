/**
 * My wallpapers — every picture the user added, as a grid with filters and Select (Browse opens it
 * from the My wallpapers row: Manage, Select).
 *
 *   Filters     season, effect and tag chips with counts, combinable; Clear filters. The search
 *               box (top bar) narrows the grid too and matches tags.
 *   Cards       as everywhere: a click puts the picture on the desktop; ⋯ has Edit, Delete, Move.
 *               Ctrl / Cmd + click, Shift + click or a long press starts selecting.
 *   Select      checkboxes on the cards (click, Space; Shift for a range), Select all (filtered),
 *               then Delete (one Undo; the wallpaper on the desktop is skipped, and the toast says
 *               so), Set season, Set effects, Add tag, Remove tag. Esc or Cancel leaves Select;
 *               Ctrl+A selects all shown; Delete deletes the selected.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import '../mywallpapers.css';
import { thumbOf, type Wallpaper } from '../data/wallpapers';
import { commitUserLibrary, userLibrary as currentLibrary } from '../data/userLibraryStore';
import { SEASON_NAMES, type UserLibrary, type UserSeason, type UserWallpaper } from '../data/userWallpapers';
import { NO_FILTER, describeFilter, filterCounts, filterMine, isFiltered, pruneFilter, type MyFilter } from '../data/myWallpapersFilter';
import { EMPTY_SELECTION, allShownSelected, clickSelect, pruneSelection, selectAllShown, selectedInOrder, toggleOne, type Selection } from '../data/selection';
import { addTagMany, removeTagMany, revertMany, setEffectsMany, setSeasonMany } from '../data/userBulk';
import { picksName, samePicks, seasonEffects, type EffectPick } from '../scene/userEffects';
import { cleanTag } from '../data/wallpaperTags';
import { IS_MAC } from '../data/platform';
import { EFFECT_ICON, SEASON_UI } from './seasonUi';
import { IconCheck, IconImagePlus } from './Icons';
import { EffectsPicker } from './WallpaperCreator';
import { MyFilters, SelectionBar } from './MyWallpapersToolbar';
import Mascot from './Mascot';
import WallpaperImage from './WallpaperImage';

export interface Notice { text: string; action?: { label: string; run: () => void }; mascot?: boolean }

interface Props {
  userLibrary: UserLibrary;
  byId: ReadonlyMap<string, Wallpaper>;
  /** The top bar's search. */
  query: string;
  onDesktopId: string | null;
  /** Open in Select mode. */
  selecting: boolean;
  onSelectingChange: (on: boolean) => void;
  /** Browse's card (LookCard with its menu) for a picture, outside Select mode. */
  renderCard: (w: Wallpaper) => ReactNode;
  onBack: () => void;
  onAddPicture: () => void;
  /** Delete with one Undo (App.tsx; it skips the wallpaper on the desktop). */
  onDeleteMany: (ids: string[]) => void;
  onNotify: (n: Notice) => void;
  /** Inside the rail's My wallpapers view: its header (title, Select, Add) is the view's own. */
  embedded?: boolean;
}

const LONG_PRESS_MS = 550;
const typing = (t: EventTarget | null) => { const el = t as HTMLElement | null; return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable); };

export default function MyWallpapers({ userLibrary: lib, byId, query, onDesktopId, selecting, onSelectingChange, renderCard, onBack, onAddPicture, onDeleteMany, onNotify, embedded }: Props) {
  const [filter, setFilterState] = useState<MyFilter>(NO_FILTER);
  const [sel, setSel] = useState<Selection>(EMPTY_SELECTION);
  const [fx, setFx] = useState<null | { season: UserSeason; picks: EffectPick[]; showAll: boolean }>(null);
  const items = lib.items;
  useEffect(() => setFilterState(f => pruneFilter(f, items)), [items]);
  useEffect(() => setSel(s => pruneSelection(s, items.map(w => w.id))), [items]);
  useEffect(() => { if (!selecting) { setSel(EMPTY_SELECTION); setFx(null); } }, [selecting]);

  const shownItems = useMemo(() => filterMine(items, filter, query), [items, filter, query]);
  const shown = useMemo(() => shownItems.map(w => w.id), [shownItems]);
  const counts = useMemo(() => filterCounts(items, filter, query), [items, filter, query]);
  const selected = selectedInOrder(sel, items.map(w => w.id));
  const selItems = selected.map(id => items.find(w => w.id === id)!).filter(Boolean);
  const knownTags = useMemo(() => [...new Set(items.flatMap(w => w.tags))].sort(), [items]);
  const selectedTags = useMemo(() => [...new Set(selItems.flatMap(w => w.tags))].sort(), [selItems]); // eslint-disable-line react-hooks/exhaustive-deps
  const currentTitle = onDesktopId && selected.includes(onDesktopId) ? items.find(w => w.id === onDesktopId)?.title ?? null : null;

  // ── Bulk changes (one Undo each) ──
  const change = useCallback((r: { lib: UserLibrary; changed: number; before: UserWallpaper[] }, text: string) => {
    if (!r.changed) { onNotify({ text: 'Nothing to change: they already were.' }); return; }
    commitUserLibrary(r.lib);
    const before = r.before;
    onNotify({ text, action: { label: 'Undo', run: () => commitUserLibrary(revertMany(currentLibrary(), before)) } });
  }, [onNotify]);
  const plural = (n: number) => `${n} ${n === 1 ? 'wallpaper' : 'wallpapers'}`;
  const setSeason = (s: UserSeason) => { const r = setSeasonMany(currentLibrary(), selected, s, Date.now()); change(r, `${SEASON_NAMES[s]} for ${plural(r.changed)}; their effects follow the season`); };
  const openFx = () => {
    if (!selItems.length) return;
    const season = selItems.every(w => w.season === selItems[0].season) ? selItems[0].season : 'any';
    const picks = selItems.every(w => samePicks(w.effects, selItems[0].effects)) ? selItems[0].effects : [];
    setFx({ season, picks, showAll: season === 'any' || picks.some(p => !seasonEffects(season).includes(p.key)) });
  };
  const applyFx = () => {
    if (!fx) return;
    const r = setEffectsMany(currentLibrary(), selected, fx.picks, Date.now());
    setFx(null);
    change(r, `${picksName(fx.picks)} on ${plural(r.changed)}`);
  };
  const addTag = (t: string) => { const tag = cleanTag(t); if (!tag) return; const r = addTagMany(currentLibrary(), selected, tag, Date.now()); change(r, `Tagged ${plural(r.changed)} “${tag}”`); };
  const removeTag = (t: string) => { const r = removeTagMany(currentLibrary(), selected, t, Date.now()); change(r, `Removed “${t}” from ${plural(r.changed)}`); };
  const del = () => { if (selected.length) onDeleteMany(selected); };

  // ── Keys in Select mode: Esc leaves, Ctrl+A selects all shown, Delete deletes ──
  const keys = useRef({ shown, del, onSelectingChange, fx: !!fx });
  keys.current = { shown, del, onSelectingChange, fx: !!fx };
  useEffect(() => {
    if (!selecting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('[aria-modal="true"]')) return;
      if ((e.target as HTMLElement | null)?.closest?.('[role="menu"]')) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (keys.current.fx) setFx(null); else keys.current.onSelectingChange(false);
        return;
      }
      if (typing(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A')) { e.preventDefault(); setSel(s => selectAllShown({ ids: s.ids.filter(id => !keys.current.shown.includes(id)), anchor: null }, keys.current.shown)); return; }
      if (e.key === 'Delete' && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); keys.current.del(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selecting]);

  // ── Starting to select from a card: Ctrl / Cmd / Shift + click, or a long press ──
  const press = useRef<{ id: string; x: number; y: number; t: ReturnType<typeof setTimeout> } | null>(null);
  const swallow = useRef(false);
  const startWith = (id: string) => { setSel(toggleOne(EMPTY_SELECTION, id)); onSelectingChange(true); };
  const cellHandlers = (id: string) => ({
    onClickCapture: (e: React.MouseEvent) => {
      if (!(e.ctrlKey || e.metaKey || e.shiftKey) || !(e.target as Element).closest('.look-open')) return;
      e.preventDefault(); e.stopPropagation();
      startWith(id);
    },
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0 || !(e.target as Element).closest('.look-open, .look-media')) return;
      const t = setTimeout(() => { press.current = null; swallow.current = true; startWith(id); }, LONG_PRESS_MS);
      press.current = { id, x: e.clientX, y: e.clientY, t };
    },
    onPointerMove: (e: React.PointerEvent) => {
      const p = press.current;
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 8) { clearTimeout(p.t); press.current = null; }
    },
    onPointerUp: () => { if (press.current) { clearTimeout(press.current.t); press.current = null; } },
    onPointerCancel: () => { if (press.current) { clearTimeout(press.current.t); press.current = null; } },
    onDragStart: () => { if (press.current) { clearTimeout(press.current.t); press.current = null; } },
  });
  useEffect(() => () => { if (press.current) clearTimeout(press.current.t); }, []);

  const filtered = isFiltered(filter) || !!query.trim();
  const pick = (id: string, shift: boolean) => setSel(s => clickSelect(s, shown, id, { shift }));

  return (
    // A long press ends in a click on whatever is under the pointer now (the Select grid): swallowed once.
    <section className="look-row mw-view" aria-label="My wallpapers"
      onPointerDownCapture={() => { swallow.current = false; }}
      onClickCapture={e => { if (swallow.current) { swallow.current = false; e.preventDefault(); e.stopPropagation(); } }}>
      {!embedded && <header className="look-row-head">
        <h2 className="look-row-title">My wallpapers<span className="look-row-count">{items.length}</span></h2>
        <div className="look-row-tools">
          {items.length > 0 && !selecting && <button type="button" className="btn-secondary btn-sm" onClick={() => onSelectingChange(true)}>Select</button>}
          <button type="button" className="btn-secondary btn-sm" onClick={onAddPicture}><IconImagePlus size={14} /> Add</button>
          <button type="button" className="btn-ghost btn-sm" onClick={onBack}>Show all looks</button>
        </div>
      </header>}

      {items.length > 0 && <MyFilters filter={filter} counts={counts} onChange={setFilterState} />}

      {selecting && (
        <SelectionBar count={selected.length} shown={shown.length} allShownSelected={allShownSelected(sel, shown)} filtered={filtered}
          includesCurrent={currentTitle} selectedTags={selectedTags} knownTags={knownTags}
          onSelectAll={() => setSel(s => selectAllShown(s, shown))} onDelete={del} onSeason={setSeason} onEffects={openFx}
          onAddTag={addTag} onRemoveTag={removeTag} onCancel={() => onSelectingChange(false)} />
      )}

      {fx && (
        <section className="bk-fx-panel mw-fx-panel" aria-label={`Effects for ${selected.length} selected`}>
          <h3 className="bk-fx-title">Effects for {plural(selected.length)}</h3>
          <EffectsPicker idBase="mw-fx" season={fx.season} picks={fx.picks} onChange={p => setFx(f => (f ? { ...f, picks: p } : f))}
            showAll={fx.showAll} onShowAll={on => setFx(f => (f ? { ...f, showAll: on } : f))} />
          <div className="bk-fx-actions">
            <button type="button" className="btn-primary btn-sm" onClick={applyFx} disabled={!selected.length}>Use {picksName(fx.picks)} on {plural(selected.length)}</button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setFx(null)}>Cancel</button>
          </div>
        </section>
      )}

      {items.length === 0 ? (
        <Mascot action={<button type="button" className="btn-primary btn-sm" onClick={onAddPicture}><IconImagePlus size={14} /> Add wallpapers</button>}>
          Your own pictures live here. Add one, or drop several on the window and I’ll suggest a season and effects for each.
        </Mascot>
      ) : shownItems.length === 0 ? (
        <Mascot action={isFiltered(filter) ? <button type="button" className="btn-secondary btn-sm" onClick={() => setFilterState(NO_FILTER)}>Clear filters</button> : undefined}>
          Nothing here matches {[describeFilter(filter), query.trim() && `“${query.trim()}”`].filter(Boolean).join(' and ')}.
        </Mascot>
      ) : selecting ? (
        <ul className="look-grid mw-grid" aria-label="Your wallpapers. Select with the checkboxes; Shift selects a range.">
          {shownItems.map(w => {
            const wp = byId.get(w.id);
            return (
              <SelectCard key={w.id} item={w} wallpaper={wp} selected={sel.ids.includes(w.id)} current={w.id === onDesktopId}
                onPick={shift => pick(w.id, shift)} />
            );
          })}
        </ul>
      ) : (
        <div className="look-grid mw-grid">
          {shownItems.map(w => { const wp = byId.get(w.id); return wp ? <div key={w.id} className="mw-cell" {...cellHandlers(w.id)}>{renderCard(wp)}</div> : null; })}
        </div>
      )}
      {!selecting && items.length > 1 && (
        <p className="mw-hint">Tip: {IS_MAC ? 'Cmd' : 'Ctrl'} + click, Shift + click or a long press on a picture starts selecting.</p>
      )}
    </section>
  );
}

function SelectCard({ item: w, wallpaper, selected, current, onPick }: { item: UserWallpaper; wallpaper: Wallpaper | undefined; selected: boolean; current: boolean; onPick: (shift: boolean) => void }) {
  const U = w.season === 'any' ? null : SEASON_UI[w.season];
  return (
    <li className={`look-card mw-card${selected ? ' selected' : ''}${current ? ' current' : ''}`} data-select-id={w.id}>
      <div className="look-media" onClick={e => onPick(e.shiftKey)}>
        <WallpaperImage src={wallpaper ? thumbOf(wallpaper) : null} fallback={wallpaper?.gradient ?? w.color} className="look-img" pixel={w.pixel} />
        {current && <span className="look-now"><IconCheck size={12} /> On now</span>}
        {w.effects.length > 0 && (
          <span className="look-fx" aria-hidden>{w.effects.map(p => { const I = EFFECT_ICON[p.key]; return <I key={p.key} size={14} />; })}</span>
        )}
      </div>
      <label className="mw-check" title="Select (Shift: a range)">
        <input type="checkbox" checked={selected}
          aria-label={`${w.title}, ${SEASON_NAMES[w.season]}, ${picksName(w.effects)}${w.tags.length ? `, tags ${w.tags.join(', ')}` : ''}${current ? ', on your desktop now' : ''}`}
          onClick={e => onPick(e.shiftKey)} onChange={() => { /* onClick: it knows Shift */ }}
          onKeyDown={e => { if (e.key === ' ' && e.shiftKey) { e.preventDefault(); onPick(true); } }} />
      </label>
      <span className="look-title" onClick={e => onPick(e.shiftKey)}>{w.title}</span>
      <span className="mw-meta">{U && <U.Icon size={12} />}{SEASON_NAMES[w.season]}{w.tags.length > 0 && <> · {w.tags.slice(0, 3).join(', ')}{w.tags.length > 3 ? '…' : ''}</>}</span>
    </li>
  );
}
