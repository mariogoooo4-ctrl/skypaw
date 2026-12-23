/**
 * Browse (RC8, design/UX_SIMPLIFY.md §4) — the only page of the main window.
 *   Hero: what is on the desktop now, with Look, Amount, Pause, Play with snow, Save this mix.
 *   Rows: the calendar season first, favourites, recently used, the other seasons, any-season
 *   pictures, collections and My mixes. A click on a card puts that look on the desktop.
 *   Search (Ctrl+K in the top bar) replaces the rows with the results.
 * Season chips (RC9) under the hero filter everything below them: All, or one season's looks.
 * Replaces Home, Seasons, Wallpapers, Effects and Collection.
 */
import { Fragment, useMemo, useState } from 'react';
import { wallpapers, thumbOf, type Wallpaper } from '../data/wallpapers';
import type { LibraryAPI } from '../data/libraryState';
import type { EffectsAPI } from '../data/appTypes';
import { EFFECT_KEYS, type EffectKey, type SavedConfig } from '../data/effectsState';
import { buildRows, searchLooks, ROW_LIMIT, type LookRowData } from '../data/browseRows';
import { calendarSeason } from '../data/hubFacets';
import { mixWallpaper } from '../data/mixes';
import { SEASON_FILTERS, filterBySeason, seasonCounts, type SeasonFilter } from '../data/seasonFilter';
import { SEASON_DEFS, seasonOfWallpaper } from '../scene/seasonExperience';
import { sceneEffectKeys } from '../scene/profiles';
import { lookIdOf, visibleLooks } from '../scene/looks';
import { SEASON_UI } from './seasonUi';
import { EFFECT_ICON } from './seasonUi';
import { IconHeart, IconMore, IconPencil, IconTrash } from './Icons';
import Hero from './Hero';
import LookCard from './LookCard';
import LookRow from './LookRow';
import Mascot from './Mascot';
import PopMenu, { type MenuEntry } from './PopMenu';
import WallpaperImage from './WallpaperImage';
import type { Amount } from '../data/amount';

export interface BrowseProps {
  search: string;
  library: LibraryAPI;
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
}

const byId = new Map(wallpapers.map(w => [w.id, w]));
const AVAILABLE = new Set(wallpapers.map(w => w.id));
const PICTURES = wallpapers.filter(w => !!thumbOf(w));
const seasonOf = (id: string) => seasonOfWallpaper(id);
const COUNTS = seasonCounts(PICTURES, seasonOf);

export default function Browse({ search, library, effectsAPI: fx, amount, applyingId, mixName, onApply, onDetails, onDeleteCollection, onDeleteMix, onAmount, onSaveMix }: BrowseProps) {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState<SeasonFilter>('all');
  const [renaming, setRenaming] = useState<{ kind: 'collection' | 'mix'; id: string; name: string } | null>(null);
  const toggle = (id: string) => setExpanded(prev => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  const onDesktopId = fx.sceneWallpaperId;
  const current = onDesktopId ? byId.get(onDesktopId) ?? null : null;
  const cal = calendarSeason().season;
  const looks = current ? visibleLooks(fx.scene) : [];
  // Blizzard / Downpour (kept for old saved data) show as Snow / Night Rain at Heavy.
  const activeLookId = fx.activeScene.kind === 'scene' ? lookIdOf(fx.activeScene.preset.id) : null;
  const running = EFFECT_KEYS.filter(k => fx.state[k].enabled);
  const paused = fx.playback.paused || !fx.playback.enabled;

  // Effects of the look each card starts (icons, hover preview).
  const lookEffects = useMemo(() => {
    const m = new Map<string, EffectKey[]>();
    for (const w of wallpapers) { const l = fx.lookFor(w.id); m.set(w.id, l ? sceneEffectKeys(l) : []); }
    return m;
  }, [fx.lookFor]);

  const rows = useMemo(() => buildRows({
    wallpapers, calendar: cal, favorites: [...library.favorites].reverse(), recent: library.recentlyViewed, collections: library.collections,
  }), [cal, library.favorites, library.recentlyViewed, library.collections]);

  const suggestion = useMemo(() => {
    const first = rows.find(r => r.kind === 'season');
    return first?.ids.map(id => byId.get(id)).find((w): w is Wallpaper => !!w && !!thumbOf(w)) ?? null;
  }, [rows]);

  const card = (w: Wallpaper, row?: LookRowData) => {
    const extra: MenuEntry[] = [];
    const cols = library.collections.filter(c => c.id !== row?.collectionId && !c.wallpaperIds.includes(w.id)).slice(0, 6);
    if (cols.length) extra.push({ kind: 'separator' }, { kind: 'label', label: 'Add to collection' }, ...cols.map(c => ({ label: c.name, onSelect: () => library.addToCollection(c.id, w.id) })));
    extra.push({ label: 'New collection…', onSelect: () => onDetails(w.id, { newCollection: true }) });
    if (row?.collectionId) {
      const cid = row.collectionId;
      extra.push({ kind: 'separator' }, { label: 'Remove from this collection', onSelect: () => library.removeFromCollection(cid, w.id), danger: true });
    }
    return (
      <LookCard key={w.id} wallpaper={w} effects={lookEffects.get(w.id) ?? []} onApply={onApply} onDetails={onDetails}
        isFavorite={library.favorites.includes(w.id)} onToggleFavorite={library.toggleFavorite}
        current={w.id === onDesktopId} applying={applyingId === w.id} menu={extra} />
    );
  };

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
    ) : undefined;
    return (
      <LookRow key={r.id} title={isRenaming ? renameForm(n => library.renameCollection(r.collectionId!, n)) : <>{U && <U.Icon size={18} />}{r.title}</>}
        badge={r.badge} total={items.length} limit={ROW_LIMIT} expanded={isOpen} onToggleExpanded={() => toggle(r.id)}
        tools={isRenaming ? undefined : tools} accent={U?.accent}
        empty={r.kind === 'collection' ? <Mascot>This collection is empty. Use <b>Add to collection</b> on any look.</Mascot> : undefined}>
        {shown.map(w => card(w, r))}
      </LookRow>
    );
  };

  const mixes = fx.savedConfigs;
  const mixRow = mixes.length > 0 && (
    <LookRow title="My mixes" total={mixes.length} limit={ROW_LIMIT} expanded={expanded.has('mixes')} onToggleExpanded={() => toggle('mixes')}>
      {(expanded.has('mixes') ? mixes : mixes.slice(0, ROW_LIMIT)).map(c => (
        <MixCard key={c.id} mix={c} renaming={renaming?.kind === 'mix' && renaming.id === c.id ? renameForm(n => fx.renameConfig(c.id, n)) : null}
          onApply={() => fx.loadConfig(c)} onRename={() => setRenaming({ kind: 'mix', id: c.id, name: c.name })} onDelete={() => onDeleteMix(c.id)} />
      ))}
    </LookRow>
  );

  const q = search.trim();
  const results = useMemo(() => (q ? filterBySeason(searchLooks(q, wallpapers), filter, seasonOf) : []), [q, filter]);
  const seasonLooks = useMemo(() => (filter === 'all' ? [] : filterBySeason(PICTURES, filter, seasonOf)), [filter]);
  const FU = filter === 'all' ? null : SEASON_UI[filter];
  const forSeason = filter === 'all' ? '' : ` in ${SEASON_DEFS[filter].name.toLowerCase()}`;

  const chips = (
    <div className="season-filter" role="radiogroup" aria-label="Filter by season">
      {SEASON_FILTERS.map(f => {
        const U = f === 'all' ? null : SEASON_UI[f];
        const on = f === filter;
        return (
          <button key={f} role="radio" aria-checked={on} className={`season-chip${on ? ' on' : ''}`}
            style={U ? { ['--chip' as string]: U.accent } : undefined}
            onClick={() => setFilter(on && f !== 'all' ? 'all' : f)}>
            {U && <U.Icon size={15} />}
            {f === 'all' ? 'All looks' : SEASON_DEFS[f].name}
            <span className="season-chip-count">{COUNTS[f]}</span>
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="hub-page browse">
      <Hero wallpaper={current} suggestion={suggestion} looks={looks} activeLookId={activeLookId} amount={amount} running={running}
        paused={paused && running.length > 0} snowRunning={fx.state.snow.enabled} playWithSnow={fx.state.snow.snowCursorPlay !== false}
        mixName={mixName}
        onLook={id => onApply(current!.id, id)} onAmount={onAmount}
        onTogglePause={() => (paused ? fx.playback.setPaused(false) : fx.playback.setPaused(true))}
        onPlayWithSnow={on => fx.updateEffect('snow', { snowCursorPlay: on })}
        onSaveMix={onSaveMix} onDetails={id => onDetails(id)} onApply={id => onApply(id)} />

      {chips}

      {q ? (
        <section className="look-row search-results" aria-label={`Results for ${q}`}>
          <header className="look-row-head"><h2 className="look-row-title">{results.length ? `${results.length} ${results.length === 1 ? 'look' : 'looks'} for “${q}”${forSeason}` : `Nothing for “${q}”${forSeason}`}</h2></header>
          {results.length ? <div className="look-grid">{results.map(w => card(w))}</div> : (
            <Mascot size="lg">I couldn’t find “{q}”. Try “snow”, “night” or “city”.</Mascot>
          )}
        </section>
      ) : FU && filter !== 'all' ? (
        <section className="look-row season-results" aria-label={`${SEASON_DEFS[filter].name} looks`} style={{ ['--row-accent' as string]: FU.accent }}>
          <header className="look-row-head">
            <h2 className="look-row-title"><FU.Icon size={18} />{SEASON_DEFS[filter].name}<span className="look-row-count">{seasonLooks.length} looks</span></h2>
            <button className="btn-ghost btn-sm" onClick={() => setFilter('all')}>Show all looks</button>
          </header>
          <p className="season-results-tag">{SEASON_DEFS[filter].tagline}</p>
          <div className="look-grid">{seasonLooks.map(w => card(w))}</div>
        </section>
      ) : (
        <>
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
      )}
    </div>
  );
}

/** A saved mix: its picture (or the wallpaper on the desktop for mixes from older versions) and its effects. */
function MixCard({ mix, renaming, onApply, onRename, onDelete }: { mix: SavedConfig; renaming: React.ReactNode; onApply: () => void; onRename: () => void; onDelete: () => void }) {
  const wid = mixWallpaper(mix, AVAILABLE);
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
