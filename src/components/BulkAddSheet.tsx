/**
 * BulkAddSheet — Add several wallpapers at once (several pictures chosen or dropped together).
 *
 *   Looking    every picture is read in turn (two at a time, so 50 pictures keep the window
 *              responsive): a small preview and a suggested season, tags and effects (autoTag.ts),
 *              shown honestly as "Suggested: Winter" for the user to confirm or change
 *   Review     filter the list by season or effect (chips with counts) to work on one group;
 *              select pictures (checkboxes; Shift for a range; Select all shown) and set their
 *              season, effects or a tag at once; or change one picture: name, season, effects,
 *              tags, or leave it out
 *   Add        "Add N wallpapers" copies them in one after another, with progress; Stop keeps
 *              the ones already added
 *
 * A sheet like the creator (focus trapped, Esc closes; while adding, Esc stops after the current one).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import '../mywallpapers.css';
import Sheet from './Sheet';
import PopMenu from './PopMenu';
import TagsField from './TagsField';
import WallpaperImage from './WallpaperImage';
import { EffectsPicker } from './WallpaperCreator';
import { EFFECT_ICON, SEASON_UI } from './seasonUi';
import { IconChevronDown, IconClose, IconRefresh, IconSparkle } from './Icons';
import { calendarSeason } from '../data/hubFacets';
import { ImportError } from '../data/imagePipeline';
import { importPictureFile, readPicture } from '../data/userImport';
import { userLibrary } from '../data/userLibraryStore';
import { SEASON_NAMES, USER_SEASONS, type UserSeason } from '../data/userWallpapers';
import { guessLabel } from '../data/autoTag';
import {
  BULK_MAX, addTag, applySuggestion, bulkEffectCounts, bulkSeasonCounts, filterBulk, metaOf, newBulkItems, removeItems, runQueue, savable,
  setEffects, setSeason, setStatus, setTitle, withError, withGuess, type BulkItem,
} from '../data/bulkAdd';
import { EFFECT_FILTERS, EFFECT_FILTER_NAMES, SEASON_FILTER_NAMES, type EffectFilter } from '../data/myWallpapersFilter';
import { EMPTY_SELECTION, allShownSelected, clickSelect, pruneSelection, selectAllShown, selectedInOrder, type Selection } from '../data/selection';
import { picksName, samePicks, seasonEffects, type EffectPick } from '../scene/userEffects';
import { addTags } from '../data/wallpaperTags';

export interface BulkResult { added: string[]; stopped: boolean; failed: number; notAdded: number }

interface Props {
  files: File[];
  /** Files that were not pictures (said in the sheet). */
  skipped: number;
  onClose: () => void;
  onDone: (r: BulkResult) => void;
}

const READ_AT_ONCE = 2;
const pause = () => new Promise<void>(r => setTimeout(r, 0));

type FxTarget = { keys: string[]; label: string };

export default function BulkAddSheet({ files, skipped, onClose, onDone }: Props) {
  const titleId = useId();
  const cal = calendarSeason().season;
  const fileOf = useRef(new Map<string, File>());
  const [items, setItems] = useState<BulkItem[]>(() => {
    const list = newBulkItems(files, cal);
    list.forEach((it, i) => fileOf.current.set(it.key, files[i]));
    return list;
  });
  const [read, setRead] = useState(0);
  const total = useRef(items.length).current;
  const [sel, setSel] = useState<Selection>(EMPTY_SELECTION);
  const [seasonsShown, setSeasonsShown] = useState<UserSeason[]>([]);
  const [effectsShown, setEffectsShown] = useState<EffectFilter[]>([]);
  const [fx, setFx] = useState<null | (FxTarget & { season: UserSeason; picks: EffectPick[]; showAll: boolean })>(null);
  const [tagText, setTagText] = useState('');
  const [saving, setSaving] = useState<null | { done: number; total: number }>(null);
  const [leaving, setLeaving] = useState(false);
  const stop = useRef(false);
  const gone = useRef(false);
  const urls = useRef<string[]>([]);

  // ── Read every picture (preview + suggestion), two at a time ──
  useEffect(() => {
    gone.current = false;
    const list = [...fileOf.current.entries()];
    runQueue(list, async ([key, file]) => {
      try {
        const r = await readPicture(file);
        if (gone.current) { URL.revokeObjectURL(r.thumb); return; }
        if (r.thumb) urls.current.push(r.thumb);
        setItems(s => withGuess(s, key, r.thumb || null, r.guess));
      } catch (e) {
        if (!gone.current) setItems(s => withError(s, key, e instanceof ImportError ? e.message : 'This picture could not be opened.'));
      } finally {
        if (!gone.current) setRead(n => n + 1);
        await pause();
      }
    }, READ_AT_ONCE, () => gone.current);
    return () => { gone.current = true; for (const u of urls.current) URL.revokeObjectURL(u); urls.current = []; };
  }, []);

  const reading = read < total;
  const shown = useMemo(() => filterBulk(items, seasonsShown, effectsShown), [items, seasonsShown, effectsShown]);
  const shownKeys = useMemo(() => shown.map(i => i.key), [shown]);
  useEffect(() => setSel(s => pruneSelection(s, items.map(i => i.key))), [items]);
  const selected = selectedInOrder(sel, items.map(i => i.key));
  const seasonCounts = bulkSeasonCounts(items);
  const effectCounts = bulkEffectCounts(items);
  const ready = savable(items);
  const knownTags = useMemo(() => [...new Set([...userLibrary().items.flatMap(w => w.tags), ...items.flatMap(i => i.tags)])].sort(), [items]);
  const byKey = useMemo(() => new Map(items.map(i => [i.key, i])), [items]);

  const openFx = (t: FxTarget) => {
    const its = t.keys.map(k => byKey.get(k)).filter((i): i is BulkItem => !!i);
    if (!its.length) return;
    const season = its.every(i => i.season === its[0].season) ? its[0].season : 'any';
    const picks = its.every(i => samePicks(i.effects, its[0].effects)) ? its[0].effects : [];
    setFx({ ...t, season, picks, showAll: season === 'any' || picks.some(p => !seasonEffects(season).includes(p.key)) });
  };
  const target = (): FxTarget => ({ keys: selected, label: `${selected.length} selected` });

  // ── Save ──
  const save = async () => {
    if (saving || reading) return;
    const list = savable(items);
    if (!list.length) return;
    stop.current = false;
    setSaving({ done: 0, total: list.length });
    const added: string[] = [];
    let failed = 0;
    for (let n = 0; n < list.length; n++) {
      if (stop.current) break;
      const it = list[n];
      setItems(s => setStatus(s, it.key, 'saving'));
      try {
        added.push(await importPictureFile(fileOf.current.get(it.key)!, { ...metaOf(it), at: added.length }));
        setItems(s => setStatus(s, it.key, 'saved'));
      } catch (e) {
        failed++;
        setItems(s => withError(s, it.key, e instanceof ImportError ? e.message : 'This picture could not be added.'));
      }
      setSaving({ done: n + 1, total: list.length });
      await pause();
    }
    onDone({ added, stopped: stop.current, failed, notAdded: list.length - added.length });
  };

  const requestClose = () => {
    if (saving) { stop.current = true; return; }
    if (!leaving && items.some(i => i.status === 'ready')) { setLeaving(true); return; }
    onClose();
  };

  const pick = (key: string, shift: boolean) => setSel(s => clickSelect(s, shownKeys, key, { shift }));
  const allOn = allShownSelected(sel, shownKeys);
  const busy = !!saving;
  const n = ready.length;
  const toggleIn = <T,>(list: T[], v: T) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);

  return (
    <Sheet labelledBy={titleId} onClose={requestClose} className="bulk-sheet creator-sheet" focusKey="bulk">
      <h2 id={titleId} className="sheet-title" tabIndex={-1}>Add {total} wallpapers</h2>
      <p className="bk-intro">
        I looked at each picture and suggested a season, effects and a few tags. They’re only suggestions: check them, change what you like, then add them.
      </p>
      {(skipped > 0 || files.length > BULK_MAX) && (
        <p className="bk-note">
          {skipped > 0 && `${skipped} ${skipped === 1 ? 'file isn’t a picture' : 'files aren’t pictures'} I can use, so I left ${skipped === 1 ? 'it' : 'them'} out. `}
          {files.length > BULK_MAX && `Only the first ${BULK_MAX} are here; add the rest afterwards.`}
        </p>
      )}
      {reading && (
        <div className="bk-progress" role="status">
          <span>Looking at the pictures… {read} of {total}</span>
          <progress max={total} value={read} aria-label="Pictures looked at" />
        </div>
      )}

      {/* Show: filter the list by season and effect */}
      <div className="bk-filters" role="group" aria-label="Show pictures by season and effect">
        <span className="bk-filters-label">Show</span>
        {USER_SEASONS.filter(s => seasonCounts[s] > 0 || seasonsShown.includes(s)).map(s => {
          const U = s === 'any' ? null : SEASON_UI[s];
          const on = seasonsShown.includes(s);
          return (
            <button key={s} type="button" className={`season-chip mw-chip${on ? ' on' : ''}`} aria-pressed={on}
              style={U ? { ['--chip' as string]: U.accent } : undefined} onClick={() => setSeasonsShown(l => toggleIn(l, s))}>
              {U && <U.Icon size={14} />}{SEASON_FILTER_NAMES[s]}<span className="season-chip-count">{seasonCounts[s]}</span>
            </button>
          );
        })}
        <span className="mw-chip-sep" aria-hidden />
        {EFFECT_FILTERS.filter(e => (effectCounts[e] ?? 0) > 0 || effectsShown.includes(e)).map(e => {
          const I = e === 'none' ? null : EFFECT_ICON[e];
          const on = effectsShown.includes(e);
          return (
            <button key={e} type="button" className={`season-chip mw-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={() => setEffectsShown(l => toggleIn(l, e))}>
              {I && <I size={14} />}{EFFECT_FILTER_NAMES[e]}<span className="season-chip-count">{effectCounts[e] ?? 0}</span>
            </button>
          );
        })}
        {(seasonsShown.length > 0 || effectsShown.length > 0) && (
          <button type="button" className="btn-link" onClick={() => { setSeasonsShown([]); setEffectsShown([]); }}>Show all</button>
        )}
      </div>

      {/* Change many: select, then set */}
      <div className="bk-bar" role="toolbar" aria-label="Change the selected pictures">
        <label className="mw-check-all">
          <input type="checkbox" checked={allOn} disabled={!shownKeys.length || busy}
            ref={el => { if (el) el.indeterminate = !allOn && shownKeys.some(k => sel.ids.includes(k)); }}
            onChange={() => setSel(s => selectAllShown(s, shownKeys))} />
          {seasonsShown.length || effectsShown.length ? `Select all shown (${shown.length})` : `Select all (${shown.length})`}
        </label>
        <span className="bk-count" aria-live="polite">{selected.length ? `${selected.length} selected` : 'Select pictures to change them together'}</span>
        <span className="mw-bar-gap" />
        <PopMenu label="Set the season of the selected" align="left" className="mw-pop" entries={USER_SEASONS.map(s => ({
          label: SEASON_NAMES[s], onSelect: () => setItems(x => setSeason(x, selected, s)),
        }))}>
          <span className={`mw-bar-btn${selected.length && !busy ? '' : ' off'}`}>Season <IconChevronDown size={12} /></span>
        </PopMenu>
        <button type="button" className="btn-secondary btn-sm" disabled={!selected.length || busy} onClick={() => openFx(target())}>Effects…</button>
        <form className="mw-tag-form" onSubmit={e => { e.preventDefault(); if (tagText.trim() && selected.length) { setItems(x => addTag(x, selected, tagText)); setTagText(''); } }}>
          <input className="mix-input mw-tag-input" value={tagText} onChange={e => setTagText(e.target.value)} placeholder="Tag" aria-label="Tag to add to the selected pictures"
            disabled={!selected.length || busy} list={`${titleId}-tags`} />
          <datalist id={`${titleId}-tags`}>{knownTags.map(t => <option key={t} value={t} />)}</datalist>
          <button type="submit" className="btn-secondary btn-sm" disabled={!selected.length || !tagText.trim() || busy}>Add tag</button>
        </form>
        <button type="button" className="btn-ghost btn-sm" disabled={!selected.length || busy} onClick={() => setItems(x => applySuggestion(x, selected))} title="Back to the suggested season, effects and tags">
          <IconRefresh size={13} /> Suggested
        </button>
        <button type="button" className="btn-ghost btn-sm mw-danger" disabled={!selected.length || busy} onClick={() => { setItems(x => removeItems(x, selected)); setSel(EMPTY_SELECTION); }}>
          Leave out
        </button>
      </div>

      {fx && (
        <section className="bk-fx-panel" aria-label={`Effects for ${fx.label}`}>
          <h3 className="bk-fx-title">Effects for {fx.label}</h3>
          <EffectsPicker idBase={`${titleId}-fx`} season={fx.season} picks={fx.picks} onChange={p => setFx(f => (f ? { ...f, picks: p } : f))}
            showAll={fx.showAll} onShowAll={on => setFx(f => (f ? { ...f, showAll: on } : f))} />
          <div className="bk-fx-actions">
            <button type="button" className="btn-primary btn-sm" onClick={() => { setItems(x => setEffects(x, fx.keys, fx.picks)); setFx(null); }}>
              Use {picksName(fx.picks)}{fx.keys.length > 1 ? ` on ${fx.keys.length}` : ''}
            </button>
            <button type="button" className="btn-ghost btn-sm" onClick={() => setFx(null)}>Cancel</button>
          </div>
        </section>
      )}

      {shown.length === 0 ? (
        <p className="bk-empty">{items.length ? 'No picture matches. Show all to see them again.' : 'No pictures left. Close this to choose others.'}</p>
      ) : (
        <ul className="bk-grid" aria-label="Pictures to add">
          {shown.map((it, idx) => (
            <BulkCard key={it.key} item={it} index={idx} selected={sel.ids.includes(it.key)} busy={busy} knownTags={knownTags}
              onPick={shift => pick(it.key, shift)}
              onTitle={t => setItems(x => setTitle(x, it.key, t))}
              onSeason={s => setItems(x => setSeason(x, [it.key], s))}
              onEffects={() => openFx({ keys: [it.key], label: `“${it.title}”` })}
              onTags={tags => setItems(x => x.map(i => (i.key === it.key ? { ...i, tags: addTags([], tags), touched: { ...i.touched, tags: true } } : i)))}
              onRemove={() => setItems(x => removeItems(x, [it.key]))} />
          ))}
        </ul>
      )}

      {leaving && (
        <div className="bk-leave" role="alert">
          <span>Leave without adding these pictures?</span>
          <button type="button" className="btn-secondary btn-sm" onClick={onClose}>Leave</button>
          <button type="button" className="btn-primary btn-sm" onClick={() => setLeaving(false)}>Keep reviewing</button>
        </div>
      )}
      <footer className="cr-foot">
        <button type="button" className="btn-ghost btn-lg" onClick={requestClose}>{saving ? 'Stop' : 'Cancel'}</button>
        <span className="cr-foot-gap" />
        {saving && (
          <span className="bk-saving" role="status">
            Adding {Math.min(saving.done + 1, saving.total)} of {saving.total}…
            <progress max={saving.total} value={saving.done} aria-label="Pictures added" />
          </span>
        )}
        <button type="button" className="btn-primary btn-lg" onClick={save} disabled={busy || reading || n === 0}>
          {reading ? 'Looking at the pictures…' : saving ? 'Adding…' : `Add ${n} ${n === 1 ? 'wallpaper' : 'wallpapers'}`}
        </button>
      </footer>
    </Sheet>
  );
}

interface CardProps {
  item: BulkItem;
  index: number;
  selected: boolean;
  busy: boolean;
  knownTags: readonly string[];
  onPick: (shift: boolean) => void;
  onTitle: (t: string) => void;
  onSeason: (s: UserSeason) => void;
  onEffects: () => void;
  onTags: (tags: string[]) => void;
  onRemove: () => void;
}

function BulkCard({ item: it, index, selected, busy, knownTags, onPick, onTitle, onSeason, onEffects, onTags, onRemove }: CardProps) {
  const U = it.season === 'any' ? null : SEASON_UI[it.season];
  const name = it.title || `Picture ${index + 1}`;
  const locked = busy || it.status === 'saving' || it.status === 'saved';
  return (
    <li className={`bk-item${selected ? ' selected' : ''}${it.status === 'error' ? ' error' : ''}${it.status === 'saved' ? ' saved' : ''}`}
      style={U ? { ['--chip' as string]: U.accent } : undefined}>
      <div className="bk-media">
        {it.thumb ? <WallpaperImage src={it.thumb} fallback="var(--hb-card2)" className="bk-img" eager />
          : <span className="bk-img bk-wait">{it.status === 'error' ? 'Can’t open' : 'Looking…'}</span>}
        <label className="mw-check" title="Select (Shift: a range)">
          <input type="checkbox" checked={selected} disabled={locked || it.status === 'error'} aria-label={`Select ${name}`}
            onClick={e => onPick(e.shiftKey)} onChange={() => { /* onClick: it knows Shift */ }}
            onKeyDown={e => { if (e.key === ' ' && e.shiftKey) { e.preventDefault(); onPick(true); } }} />
        </label>
        {!locked && (
          <button type="button" className="bk-remove" onClick={onRemove} aria-label={`Leave out ${name}`} title="Leave out"><IconClose size={11} /></button>
        )}
        {it.status === 'saved' && <span className="bk-state">Added</span>}
        {it.status === 'saving' && <span className="bk-state">Adding…</span>}
      </div>
      {it.status === 'error' ? (
        <p className="bk-error" role="alert">{it.fileName}: {it.error}</p>
      ) : (
        <div className="bk-fields">
          <input className="mix-input bk-title" value={it.title} maxLength={60} onChange={e => onTitle(e.target.value)} disabled={locked} aria-label={`Name of picture ${index + 1}`} />
          {it.guess && (
            <span className={`bk-guess ${it.guess.level}`} title={it.guess.reasons.join(' · ')}>
              <IconSparkle size={12} /> {guessLabel(it.guess)}
              {it.season !== it.guess.season && <span className="bk-guess-changed"> · you chose {SEASON_NAMES[it.season]}</span>}
            </span>
          )}
          <div className="bk-row">
            <label className="bk-season">
              <span className="sr-only">Season of {name}</span>
              {U && <U.Icon size={14} />}
              <select value={it.season} disabled={locked || it.status === 'reading'} onChange={e => onSeason(e.target.value as UserSeason)}>
                {USER_SEASONS.map(s => <option key={s} value={s}>{SEASON_NAMES[s]}</option>)}
              </select>
            </label>
            <button type="button" className="bk-fx" onClick={onEffects} disabled={locked || it.status === 'reading'} aria-label={`Effects of ${name}: ${picksName(it.effects)}. Change`}>
              <span className="bk-fx-icons" aria-hidden>{it.effects.map(p => { const I = EFFECT_ICON[p.key]; return <I key={p.key} size={13} />; })}</span>
              <span className="bk-fx-name">{picksName(it.effects)}</span>
            </button>
          </div>
          {!locked && <TagsField tags={it.tags} onChange={onTags} known={knownTags} label={name} compact />}
          {locked && it.tags.length > 0 && <span className="bk-tags-static">{it.tags.join(', ')}</span>}
        </div>
      )}
    </li>
  );
}
