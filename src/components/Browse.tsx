/**
 * Browse (RC8, design/UX_SIMPLIFY.md §4; Direction 2 · season rail + player bar) — the content of
 * the main window: the view the season rail opened (src/data/shellView.ts).
 *   All looks: the short hero banner (what is on the desktop, Play with snow, Save this mix, Details),
 *   the view header with Sort, then the rows: favourites first, My wallpapers, the calendar season,
 *   recently used, the other seasons, any-season pictures, collections and My mixes.
 *   A season, Favorites, My wallpapers, My mixes: the view's header (name, count, Sort), then a grid.
 *   A click on a card puts that look on the desktop at once (Undo in the toast); ⓘ opens Details.
 *   Search (Ctrl+K in the rail) replaces the view with one result grid (within the open season).
 *   The player bar (bottom, every view): Now showing, Look, Amount, Pause, ◀ Shuffle ▶ through the
 *   open view, and ♥ for the wallpaper on the desktop.
 *   My wallpapers (the rail's view) is MyWallpapers.tsx: filters (season, effect, tag), search by
 *   tag, and Select for deleting or changing many at once.
 * Keys: ← / → step to the previous / next wallpaper (or move between cards when one has focus),
 * Enter puts the focused card on, F toggles the favourite (focused card, else the desktop's).
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { wallpapers, thumbOf, type Wallpaper } from '../data/wallpapers';
import type { LibraryAPI } from '../data/libraryState';
import type { EffectsAPI } from '../data/appTypes';
import { EFFECT_KEYS, type EffectKey, type SavedConfig } from '../data/effectsState';
import { buildRows, searchLooks, ROW_LIMIT, type LookRowData, type RowKind } from '../data/browseRows';
import { calendarSeason } from '../data/hubFacets';
import { mixWallpaper } from '../data/mixes';
import { filterBySeason, type SeasonFilter } from '../data/seasonFilter';
import { SORT_LABELS, SORT_MODES, canReorder, isSortMode, loadSortMode, persistSortMode, sortIds, type SortMode, type SortContext } from '../data/librarySort';
import { shuffleWallpaper, stepPool, stepWallpaper } from '../data/wallpaperStep';
import type { Amount } from '../data/amount';
import type { UserLibrary } from '../data/userWallpapers';
import { SEASON_DEFS, seasonOfWallpaper } from '../scene/seasonExperience';
import { sceneEffectKeys } from '../scene/profiles';
import { lookIdOf, visibleLooks } from '../scene/looks';
import { SEASON_UI } from './seasonUi';
import { EFFECT_ICON } from './seasonUi';
import { IconClose, IconGrid, IconHeart, IconHeartFilled, IconImagePlus, IconLayers, IconMore, IconPencil, IconSort, IconTrash } from './Icons';
import Hero from './Hero';
import LookCard from './LookCard';
import LookRow from './LookRow';
import Mascot from './Mascot';
import PlayerBar from './PlayerBar';
import PopMenu, { type MenuEntry } from './PopMenu';
import WallpaperImage from './WallpaperImage';
import { countWords, viewName, viewSeason, type ShellView } from '../data/shellView';
import MyWallpapers, { type Notice } from './MyWallpapers';

export interface BrowseProps {
  search: string;
  /** The view the season rail opened. */
  view: ShellView;
  onClearSearch: () => void;
  /** The player bar's Fine-tune…: Settings › Fine-tune. */
  onFineTune: () => void;
  library: LibraryAPI;
  /** The user's own wallpapers (re-renders Browse when they change). */
  userLibrary: UserLibrary;
  effectsAPI: EffectsAPI;
  amount: Amount;
  applyingId: string | null;
  mixName: string;
  onApply: (id: string, lookId?: string) => void;
  onDetails: (id: string, opts?: { newCollection?: boolean }) => void;
  onDeleteCollection: (id: string) => void;
  onDeleteMix: (id: string) => void;
  onAmount: (a: Amount) => void;
  onSaveMix: (name: string) => void;
  /** My wallpapers: open the file picker (then the creator), edit, delete, reorder. */
  onAddPicture: () => void;
  onEditUser: (id: string) => void;
  onDeleteUser: (id: string) => void;
  onMoveUser: (id: string, toIndex: number) => void;
  /** My wallpapers › Select: delete many with one Undo; short notes (toasts) for bulk changes. */
  onDeleteUsers: (ids: string[]) => void;
  onNotify: (n: Notice) => void;
  /** Open another view of the rail (the My wallpapers row's Select / Filter & manage). */
  onOpenView: (v: ShellView) => void;
}

const seasonOf = (id: string) => seasonOfWallpaper(id);
const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

export default function Browse({ search, view, onClearSearch, onFineTune, library, userLibrary: userLib, effectsAPI: fx, amount, applyingId, mixName, onApply, onDetails, onDeleteCollection, onDeleteMix, onAmount, onSaveMix,
  onAddPicture, onEditUser, onDeleteUser, onMoveUser, onDeleteUsers, onNotify, onOpenView }: BrowseProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // Direction 2: the rail's view replaces the season chips and the Favorites filter (same rules, same helpers).
  const filter: SeasonFilter = viewSeason(view);
  const favoritesOnly = view === 'favorites';
  const [sort, setSortState] = useState<SortMode>(loadSortMode);
  const setSort = (m: SortMode) => { setSortState(m); persistSortMode(m); };
  // My wallpapers as a page of its own (filters, Select), or null: the rows.
  const [mine, setMine] = useState<null | { selecting: boolean }>(null);
  const [renaming, setRenaming] = useState<{ kind: 'collection' | 'mix'; id: string; name: string } | null>(null);
  const toggle = (id: string) => setExpanded(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  // The library list includes the user's own wallpapers (updated in place; userLib changes with them).
  const { byId, AVAILABLE, PICTURES } = useMemo(() => {
    const pics = wallpapers.filter(w => !!thumbOf(w));
    return { byId: new Map(wallpapers.map(w => [w.id, w])), AVAILABLE: new Set(wallpapers.map(w => w.id)), PICTURES: pics };
  }, [userLib]);
  const userIds = useMemo(() => userLib.items.map(w => w.id), [userLib]);
  const addedAt = useMemo(() => new Map(userLib.items.map(w => [w.id, w.createdAt])), [userLib]);
  // A new picture goes first in My wallpapers: show it (scroll snapping would keep the old first card in view).
  const newest = userLib.items.reduce((m, w) => Math.max(m, w.createdAt), 0);
  useEffect(() => {
    if (newest) document.querySelector('.row-mine .look-strip')?.scrollTo({ left: 0 });
  }, [newest]);

  const onDesktopId = fx.sceneWallpaperId;
  const current = onDesktopId ? byId.get(onDesktopId) ?? null : null;
  const cal = calendarSeason().season;
  const looks = current ? visibleLooks(fx.scene) : [];
  // Blizzard / Downpour (kept for old saved data) show as Snow / Night Rain at Heavy.
  const activeLookId = fx.activeScene.kind === 'scene' ? lookIdOf(fx.activeScene.preset.id) : null;
  const running = EFFECT_KEYS.filter(k => fx.state[k].enabled);
  const paused = fx.playback.paused || !fx.playback.enabled;
  const favSet = useMemo(() => new Set(library.favorites), [library.favorites]);

  // Effects of the look each card starts (icons, hover preview).
  const lookEffects = useMemo(() => {
    const m = new Map<string, EffectKey[]>();
    for (const w of wallpapers) { const l = fx.lookFor(w.id); m.set(w.id, l ? sceneEffectKeys(l) : []); }
    return m;
  }, [fx.lookFor, userLib]); // eslint-disable-line react-hooks/exhaustive-deps

  const sortCtx: SortContext = useMemo(() => ({
    title: id => byId.get(id)?.title ?? '',
    addedAt: id => addedAt.get(id) ?? 0,
    usedAt: id => library.usedAt?.[id] ?? 0,
    isFavorite: id => favSet.has(id),
  }), [byId, addedAt, library.usedAt, favSet]);
  const sorted = useCallback((ids: string[]) => sortIds(ids, sort, sortCtx), [sort, sortCtx]);

  const rows = useMemo(() => buildRows({
    wallpapers, calendar: cal, favorites: [...library.favorites].reverse(), recent: library.recentlyViewed, collections: library.collections,
    mine: userIds, sort: sort === 'recommended' ? undefined : (ids: string[], _kind: RowKind) => sorted(ids),
  }), [cal, library.favorites, library.recentlyViewed, library.collections, userIds, sort, sorted]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestion = useMemo(() => {
    const first = rows.find(r => r.kind === 'season');
    return first?.ids.map(id => byId.get(id)).find((w): w is Wallpaper => !!w && !!thumbOf(w)) ?? null;
  }, [rows, byId]);

  // ── Stepping (Now showing ◀ ▶, Shuffle, ← →): what Browse shows, else Quick Controls' rule ──
  const mineSet = useMemo(() => new Set(userIds), [userIds]);
  const pool = view === 'mine' && mineSet.size > 1 ? (id: string) => mineSet.has(id) : stepPool(filter, favoritesOnly, seasonOf, id => favSet.has(id));
  const stepItems = useMemo(() => wallpapers.map(w => ({ id: w.id, hasPicture: !!thumbOf(w) })), [userLib]); // eslint-disable-line react-hooks/exhaustive-deps
  const step = useCallback((dir: 1 | -1) => {
    const id = stepWallpaper(stepItems, onDesktopId, dir, seasonOfWallpaper, pool);
    if (id) onApply(id);
  }, [stepItems, onDesktopId, pool, onApply]);
  const shuffle = useCallback(() => {
    const id = shuffleWallpaper(stepItems, onDesktopId, seasonOfWallpaper, Math.random, pool);
    if (id) onApply(id);
  }, [stepItems, onDesktopId, pool, onApply]);
  const canStep = stepWallpaper(stepItems, onDesktopId, 1, seasonOfWallpaper, pool) !== null;
  const scopeName = (() => {
    const s = filter === 'all' ? null : SEASON_DEFS[filter].name;
    if (favoritesOnly) return s ? `${s} favorites` : 'Your favorites';
    if (view === 'mine' && mineSet.size > 1) return 'My wallpapers';
    if (s) return `${s} looks`;
    const cs = seasonOfWallpaper(onDesktopId);
    return cs ? `${SEASON_DEFS[cs].name} looks` : 'All looks';
  })();

  // ── Keys ──
  const keys = useRef({ step, onApply, library, onDesktopId });
  keys.current = { step, onApply, library, onDesktopId };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || typing(e.target) || document.querySelector('[aria-modal="true"]')) return;
      const el = document.activeElement as HTMLElement | null;
      if (el?.closest('[role="menu"], [role="radiogroup"], [role="slider"], .row-rename')) return;
      const card = el?.closest<HTMLElement>('.look-card');
      if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        if (card) {
          // Move between the cards of the same row or grid.
          const list = card.parentElement ? [...card.parentElement.querySelectorAll<HTMLElement>(':scope > .look-card .look-open')] : [];
          const i = list.findIndex(b => card.contains(b));
          const next = list[i + dir];
          if (next) { e.preventDefault(); next.focus(); next.closest('.look-card')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }
          return;
        }
        if (el && el !== document.body && !el.closest('.player-bar') && el.tagName !== 'MAIN') return;
        e.preventDefault();
        keys.current.step(dir);
        return;
      }
      if ((e.key === 'f' || e.key === 'F') && !e.shiftKey) {
        const id = card?.dataset.cardId ?? keys.current.onDesktopId;
        if (!id) return;
        e.preventDefault();
        keys.current.library.toggleFavorite(id);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // ── Cards ──
  const card = (w: Wallpaper, row?: LookRowData) => {
    const extra: MenuEntry[] = [];
    const cols = library.collections.filter(c => c.id !== row?.collectionId && !c.wallpaperIds.includes(w.id)).slice(0, 6);
    if (cols.length) extra.push({ kind: 'separator' }, { kind: 'label', label: 'Add to collection' }, ...cols.map(c => ({ label: c.name, onSelect: () => library.addToCollection(c.id, w.id) })));
    extra.push({ label: 'New collection…', onSelect: () => onDetails(w.id, { newCollection: true }) });
    // Manual order (Recommended sort): My wallpapers and collections.
    const order = row && canReorder(sort) ? (row.kind === 'mine' ? userIds : row.collectionId ? row.ids : null) : null;
    const moveTo = row?.kind === 'mine' ? (id: string, to: number) => onMoveUser(id, to)
      : row?.collectionId ? (id: string, to: number) => library.moveInCollection(row.collectionId!, id, to) : null;
    const at = order ? order.indexOf(w.id) : -1;
    if (order && moveTo && at >= 0 && order.length > 1) {
      extra.push({ kind: 'separator' },
        { label: 'Move earlier', disabled: at === 0, onSelect: () => moveTo(w.id, at - 1) },
        { label: 'Move later', disabled: at === order.length - 1, onSelect: () => moveTo(w.id, at + 1) });
    }
    if (row?.collectionId) {
      const cid = row.collectionId;
      extra.push({ kind: 'separator' }, { label: 'Remove from this collection', onSelect: () => library.removeFromCollection(cid, w.id), danger: true });
    }
    if (w.user) {
      extra.push({ kind: 'separator' },
        { label: 'Edit…', icon: <IconPencil size={14} />, onSelect: () => onEditUser(w.id) },
        { label: w.id === onDesktopId ? 'Delete (put another look on first)' : 'Delete', icon: <IconTrash size={14} />, danger: true, disabled: w.id === onDesktopId, onSelect: () => onDeleteUser(w.id) });
    }
    const reorder = order && moveTo && at >= 0 && order.length > 1
      // A drop index counts the dragged card itself; moveTo takes the index after removing it.
      ? { group: row!.id, index: at, onDrop: (id: string, to: number) => { const from = order.indexOf(id); moveTo(id, from >= 0 && from < to ? to - 1 : to); } }
      : undefined;
    return (
      <LookCard key={w.id} wallpaper={w} effects={lookEffects.get(w.id) ?? []} onApply={onApply} onDetails={onDetails}
        isFavorite={favSet.has(w.id)} onToggleFavorite={library.toggleFavorite}
        current={w.id === onDesktopId} applying={applyingId === w.id} menu={extra} reorder={reorder} />
    );
  };

  const addCards = (
    <button className="look-card add-card" onClick={onAddPicture}>
      <span className="add-card-media"><IconImagePlus size={26} /><span className="add-card-big">Add wallpaper</span><span className="add-card-sub">Pick a picture (or drop one here), then its effects</span></span>
    </button>
  );

  const renameForm = (onDone: (name: string) => void) => renaming && (
    <form className="row-rename" onSubmit={e => { e.preventDefault(); const n = renaming.name.trim(); if (n) onDone(n); setRenaming(null); }}>
      <input className="mix-input" autoFocus aria-label="New name" value={renaming.name} maxLength={60}
        onChange={e => setRenaming({ ...renaming, name: e.target.value })}
        onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setRenaming(null); } }} />
      <button type="submit" className="btn-primary btn-sm">Rename</button>
      <button type="button" className="btn-ghost btn-sm" onClick={() => setRenaming(null)}>Cancel</button>
    </form>
  );

  const renderRow = (r: LookRowData) => {
    const items = r.ids.map(id => byId.get(id)).filter((w): w is Wallpaper => !!w);
    const isOpen = expanded.has(r.id);
    const shown = isOpen ? items : items.slice(0, ROW_LIMIT);
    const U = r.season ? SEASON_UI[r.season] : null;
    const isRenaming = r.collectionId && renaming?.kind === 'collection' && renaming.id === r.collectionId;
    const tools = r.collectionId ? (
      <PopMenu label={`More for ${r.title}`} entries={[
        { label: 'Rename', icon: <IconPencil size={14} />, onSelect: () => setRenaming({ kind: 'collection', id: r.collectionId!, name: r.title }) },
        { label: 'Delete collection', icon: <IconTrash size={14} />, danger: true, onSelect: () => onDeleteCollection(r.collectionId!) },
      ]} className="row-more"><IconMore size={16} /></PopMenu>
    ) : r.kind === 'mine' && items.length > 0 ? (
      <>
        {items.length > 1 && <button className="btn-ghost btn-sm" onClick={() => { setMine({ selecting: true }); onOpenView('mine'); }}>Select</button>}
        <button className="btn-ghost btn-sm" onClick={() => { setMine({ selecting: false }); onOpenView('mine'); }}>Filter &amp; manage</button>
        <button className="btn-secondary btn-sm row-add" onClick={onAddPicture}><IconImagePlus size={14} /> Add</button>
      </>
    ) : undefined;
    const title = r.kind === 'favorites' ? <><IconHeartFilled size={17} className="row-heart" />{r.title}</>
      : <>{U && <U.Icon size={18} />}{r.title}</>;
    return (
      <LookRow key={r.id} title={isRenaming ? renameForm(n => library.renameCollection(r.collectionId!, n)) : title}
        badge={r.badge} total={items.length} limit={ROW_LIMIT} expanded={isOpen} onToggleExpanded={() => toggle(r.id)}
        tools={isRenaming ? undefined : tools} accent={U?.accent} className={`row-${r.kind}`}
        empty={r.kind === 'collection' ? <Mascot>This collection is empty. Use <b>Add to collection</b> on any look.</Mascot>
          : r.kind === 'mine' ? <div className="look-strip add-strip">{addCards}</div> : undefined}>
        {shown.map(w => card(w, r))}
        {r.kind === 'mine' && (isOpen || items.length < ROW_LIMIT) && addCards}
      </LookRow>
    );
  };

  const mixes = fx.savedConfigs;
  const mixRow = mixes.length > 0 && (
    <LookRow title="My mixes" total={mixes.length} limit={ROW_LIMIT} expanded={expanded.has('mixes')} onToggleExpanded={() => toggle('mixes')}>
      {(expanded.has('mixes') ? mixes : mixes.slice(0, ROW_LIMIT)).map(c => (
        <MixCard key={c.id} mix={c} byId={byId} available={AVAILABLE} renaming={renaming?.kind === 'mix' && renaming.id === c.id ? renameForm(n => fx.renameConfig(c.id, n)) : null}
          onApply={() => fx.loadConfig(c)} onRename={() => setRenaming({ kind: 'mix', id: c.id, name: c.name })} onDelete={() => onDeleteMix(c.id)} />
      ))}
    </LookRow>
  );

  const q = search.trim();
  const results = useMemo(() => {
    const hits = q ? filterBySeason(searchLooks(q, wallpapers), filter, seasonOf) : [];
    const kept = favoritesOnly ? hits.filter(w => favSet.has(w.id)) : hits;
    return sort === 'recommended' ? kept : sorted(kept.map(w => w.id)).map(id => byId.get(id)!);
  }, [q, filter, favoritesOnly, favSet, sort, sorted, byId, userLib]); // eslint-disable-line react-hooks/exhaustive-deps
  const seasonLooks = useMemo(() => (filter === 'all' ? [] : filterBySeason(PICTURES, filter, seasonOf)), [filter, PICTURES]);
  const shownSeason = useMemo(() => (sort === 'recommended' ? seasonLooks : sorted(seasonLooks.map(w => w.id)).map(id => byId.get(id)!)), [seasonLooks, sort, sorted, byId]);
  const favoriteLooks = useMemo(() => {
    const ids = [...library.favorites].reverse().filter(id => byId.has(id) && (filter === 'all' || seasonOf(id) === filter));
    return (sort === 'recommended' ? ids : sorted(ids)).map(id => byId.get(id)!);
  }, [library.favorites, byId, filter, sort, sorted]);
  const FU = filter === 'all' ? null : SEASON_UI[filter];
  const forSeason = filter === 'all' ? '' : ` in ${SEASON_DEFS[filter].name.toLowerCase()}`;
  const favCount = library.favorites.filter(id => byId.has(id)).length;
  const mineRow = rows.find(r => r.kind === 'mine') ?? { id: 'mine', kind: 'mine' as const, title: 'My wallpapers', ids: userIds };
  const mineLooks = mineRow.ids.map(id => byId.get(id)).filter((w): w is Wallpaper => !!w);

  const sortControl = (
    <label className="sort-control" title="Sort the looks">
      <IconSort size={15} />
      <span className="sr-only">Sort looks</span>
      <select value={sort} onChange={e => { if (isSortMode(e.target.value)) setSort(e.target.value); }} aria-label="Sort looks">
        {SORT_MODES.map(m => <option key={m} value={m}>{SORT_LABELS[m]}</option>)}
      </select>
    </label>
  );

  // The open view's header: its name (with the season's icon), a count and a line, then Sort.
  const head = (icon: React.ReactNode, sub: string, tools: React.ReactNode = sortControl) => (
    <header className="view-head" style={FU ? { ['--row-accent' as string]: FU.accent } : undefined}>
      <h1 className="view-title" id="view-title" tabIndex={-1}>{icon}{viewName(view)}</h1>
      <span className="view-sub">{sub}</span>
      <span className="view-gap" />
      {tools}
    </header>
  );

  const grid = (list: Wallpaper[]) => <div className="look-grid">{list.map(w => card(w))}</div>;

  const content = q ? (
    <section className="look-row search-results" aria-label={`Results for ${q}`}>
      <header className="view-head">
        <h1 className="view-title" id="view-title" tabIndex={-1}>{results.length ? `${results.length} ${results.length === 1 ? 'look' : 'looks'} for “${q}”${forSeason}` : `Nothing for “${q}”${forSeason}`}</h1>
        <span className="view-gap" />
        {sortControl}
        <button className="btn-ghost btn-sm view-clear" onClick={onClearSearch}><IconClose size={11} /> Clear search</button>
      </header>
      {results.length ? grid(results) : (
        <Mascot size="lg">I couldn’t find “{q}”. Try “snow”, “night” or “city”.</Mascot>
      )}
    </section>
  ) : favoritesOnly ? (
    <section className="look-row favorites-results" aria-labelledby="view-title">
      {head(<IconHeartFilled size={20} className="row-heart" />, favoriteLooks.length ? `${countWords('favorites', favoriteLooks.length)} · The ones you keep coming back to` : 'Nothing here yet')}
      {favoriteLooks.length ? grid(favoriteLooks) : (
        <Mascot>{favCount ? `No favorites${forSeason} yet.` : 'No favorites yet.'} Tap <IconHeart size={13} className="inline-icon" /> on any look and it waits for you here.</Mascot>
      )}
    </section>
  ) : view === 'mine' ? (
    <section className="look-row mine-results row-mine" aria-labelledby="view-title">
      {head(<IconImagePlus size={20} />, mineLooks.length ? `${countWords('mine', mineLooks.length)} · Drop pictures on the window to add more` : 'Your own pictures, with the effects you pick',
        <>{sortControl}{userLib.items.length > 0 && !mine?.selecting && <button className="btn-secondary btn-sm" onClick={() => setMine({ selecting: true })}>Select</button>}<button className="btn-secondary btn-sm row-add" onClick={onAddPicture}><IconImagePlus size={14} /> Add</button></>)}
      {userLib.items.length ? (
        <MyWallpapers embedded userLibrary={userLib} byId={byId} query={q} onDesktopId={onDesktopId}
          selecting={!!mine?.selecting} onSelectingChange={on => setMine({ selecting: on })}
          renderCard={w => card(w, mineRow)} onBack={() => onOpenView('all')}
          onAddPicture={onAddPicture} onDeleteMany={onDeleteUsers} onNotify={onNotify} />
      ) : <div className="look-grid">{addCards}</div>}
    </section>
  ) : view === 'mixes' ? (
    <section className="look-row mixes-results" aria-labelledby="view-title">
      {head(<IconLayers size={20} />, mixes.length ? `${countWords('mixes', mixes.length)} · A picture and its effects, saved by you` : 'Nothing saved yet', null)}
      {mixes.length ? (
        <div className="look-grid">
          {mixes.map(c => (
            <MixCard key={c.id} mix={c} byId={byId} available={AVAILABLE} renaming={renaming?.kind === 'mix' && renaming.id === c.id ? renameForm(n => fx.renameConfig(c.id, n)) : null}
              onApply={() => fx.loadConfig(c)} onRename={() => setRenaming({ kind: 'mix', id: c.id, name: c.name })} onDelete={() => onDeleteMix(c.id)} />
          ))}
        </div>
      ) : (
        <Mascot>Pick a look and an amount you like, then choose <b>Save this mix</b> (on the banner of All looks, or under ⋯ in the bar at the bottom). It waits for you here.</Mascot>
      )}
    </section>
  ) : FU && filter !== 'all' ? (
    <section className="look-row season-results" aria-labelledby="view-title" style={{ ['--row-accent' as string]: FU.accent }}>
      {head(<FU.Icon size={22} />, `${countWords(filter, seasonLooks.length)} · ${SEASON_DEFS[filter].tagline}`)}
      {grid(shownSeason)}
    </section>
  ) : (
    <>
      {head(<IconGrid size={20} className="view-icon-all" />, `${countWords('all', PICTURES.length)} · ${SEASON_DEFS[cal].name} first, it’s in season`)}
      {rows.map((r, i) => (
        <Fragment key={r.id}>
          {renderRow(r)}
          {i === 0 && library.favorites.length === 0 && (
            <div className="browse-tip"><Mascot>Tap <IconHeart size={13} className="inline-icon" /> on any look and I’ll keep it here, in Your favorites.</Mascot></div>
          )}
        </Fragment>
      ))}
      {mixRow}
    </>
  );

  return (
    <div className="hub-page browse" data-view={view}>
      {view === 'all' && !q && (
        <Hero wallpaper={current} suggestion={suggestion} looks={looks} activeLookId={activeLookId} amount={amount} running={running}
          paused={paused && running.length > 0} snowRunning={fx.state.snow.enabled} playWithSnow={fx.state.snow.snowCursorPlay !== false}
          mixName={mixName} isFavorite={!!current && favSet.has(current.id)} onToggleFavorite={id => library.toggleFavorite(id)}
          onPlayWithSnow={on => fx.updateEffect('snow', { snowCursorPlay: on })}
          onSaveMix={onSaveMix} onDetails={id => onDetails(id)} onApply={id => onApply(id)} />
      )}

      {content}

      <PlayerBar wallpaper={current} scope={scopeName} canStep={canStep}
        isFavorite={!!current && favSet.has(current.id)} onStep={step} onShuffle={shuffle}
        onToggleFavorite={() => { if (current) library.toggleFavorite(current.id); }} onDetails={() => { if (current) onDetails(current.id); }}
        looks={looks} activeLookId={activeLookId} amount={amount} paused={paused && running.length > 0}
        snowRunning={fx.state.snow.enabled} playWithSnow={fx.state.snow.snowCursorPlay !== false} canSaveMix={running.length > 0} mixName={mixName}
        onLook={id => { if (current) onApply(current.id, id); }} onAmount={onAmount}
        onTogglePause={() => (paused ? fx.playback.setPaused(false) : fx.playback.setPaused(true))}
        onPlayWithSnow={on => fx.updateEffect('snow', { snowCursorPlay: on })} onSaveMix={onSaveMix} onFineTune={onFineTune} />
    </div>
  );
}

/** A saved mix: its picture (or the wallpaper on the desktop for mixes from older versions) and its effects. */
function MixCard({ mix, byId, available, renaming, onApply, onRename, onDelete }: { mix: SavedConfig; byId: ReadonlyMap<string, Wallpaper>; available: ReadonlySet<string>; renaming: React.ReactNode; onApply: () => void; onRename: () => void; onDelete: () => void }) {
  const wid = mixWallpaper(mix, available);
  const w = wid ? byId.get(wid) ?? null : null;
  const effects = EFFECT_KEYS.filter(k => mix.state?.[k]?.enabled);
  return (
    <div className="look-card mix-card">
      <div className="look-media">
        {w ? <WallpaperImage src={thumbOf(w)} fallback={w.gradient} className="look-img" pixel={w.type === 'pixel-art'} />
          : <span className="look-img mix-blank" />}
        {effects.length > 0 && <span className="look-fx" aria-hidden>{effects.map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}</span>}
      </div>
      {renaming ?? (
        <button className="look-open" onClick={onApply} aria-label={`${mix.name}${w ? `, ${w.title}` : ''}. Apply this mix`}>
          <span className="look-title">{mix.name}</span>
        </button>
      )}
      {!renaming && (
        <span className="look-tools">
          <PopMenu label={`More for ${mix.name}`} entries={[
            { label: 'Rename', icon: <IconPencil size={14} />, onSelect: onRename },
            { label: 'Delete mix', icon: <IconTrash size={14} />, danger: true, onSelect: onDelete },
          ]} className="look-more"><IconMore size={16} /></PopMenu>
        </span>
      )}
    </div>
  );
}
