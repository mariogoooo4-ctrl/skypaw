/**
 * My wallpapers: the filter chips and the selection bar (MyWallpapers.tsx).
 *
 *   MyFilters     Season (Winter … Any), Effect (Snow … No effects) and Tag chips, each with the
 *                 number of pictures it would show; combinable (myWallpapersFilter.ts); Clear filters
 *   SelectionBar  "N selected", Select all (filtered), Delete, Set season, Set effects, Add tag,
 *                 Remove tag, Cancel — a toolbar; Esc (in MyWallpapers) leaves Select mode
 */
import { useId, useState } from 'react';
import PopMenu from './PopMenu';
import { EFFECT_ICON, SEASON_UI } from './seasonUi';
import { IconChevronDown, IconClose, IconTrash } from './Icons';
import {
  EFFECT_FILTERS, EFFECT_FILTER_NAMES, SEASON_FILTERS, SEASON_FILTER_NAMES, isFiltered, toggleFilter,
  type FilterCounts, type MyFilter,
} from '../data/myWallpapersFilter';
import { SEASON_NAMES, USER_SEASONS, type UserSeason } from '../data/userWallpapers';

const TAGS_SHOWN = 10;

export function MyFilters({ filter, counts, onChange }: { filter: MyFilter; counts: FilterCounts; onChange: (f: MyFilter) => void }) {
  const [moreTags, setMoreTags] = useState(false);
  const id = useId();
  const tags = counts.tags.filter(t => t.count > 0 || filter.tags.includes(t.tag));
  const shownTags = moreTags ? tags : tags.filter((t, i) => i < TAGS_SHOWN || filter.tags.includes(t.tag));
  const chip = (on: boolean, label: string, count: number, onClick: () => void, icon?: React.ReactNode, accent?: string) => (
    <button type="button" className={`season-chip mw-chip${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}
      disabled={!on && count === 0} style={accent ? { ['--chip' as string]: accent } : undefined}>
      {icon}{label}<span className="season-chip-count" aria-label={`${count} ${count === 1 ? 'picture' : 'pictures'}`}>{count}</span>
    </button>
  );
  return (
    <div className="mw-filters">
      <div className="mw-filter-group" role="group" aria-labelledby={`${id}-s`}>
        <span className="mw-filter-label" id={`${id}-s`}>Season</span>
        {SEASON_FILTERS.map(s => {
          const U = s === 'any' ? null : SEASON_UI[s];
          return <span key={s}>{chip(filter.seasons.includes(s), SEASON_FILTER_NAMES[s], counts.seasons[s], () => onChange(toggleFilter(filter, 'seasons', s)), U ? <U.Icon size={14} /> : undefined, U?.accent)}</span>;
        })}
      </div>
      <div className="mw-filter-group" role="group" aria-labelledby={`${id}-e`}>
        <span className="mw-filter-label" id={`${id}-e`}>Effect</span>
        {EFFECT_FILTERS.map(e => {
          const I = e === 'none' ? null : EFFECT_ICON[e];
          return <span key={e}>{chip(filter.effects.includes(e), EFFECT_FILTER_NAMES[e], counts.effects[e], () => onChange(toggleFilter(filter, 'effects', e)), I ? <I size={14} /> : undefined)}</span>;
        })}
      </div>
      {tags.length > 0 && (
        <div className="mw-filter-group" role="group" aria-labelledby={`${id}-t`}>
          <span className="mw-filter-label" id={`${id}-t`}>Tag</span>
          {shownTags.map(t => <span key={t.tag}>{chip(filter.tags.includes(t.tag), t.tag, t.count, () => onChange(toggleFilter(filter, 'tags', t.tag)))}</span>)}
          {tags.length > TAGS_SHOWN && (
            <button type="button" className="btn-link" aria-expanded={moreTags} onClick={() => setMoreTags(v => !v)}>
              {moreTags ? 'Fewer tags' : `All tags (${tags.length})`}
            </button>
          )}
        </div>
      )}
      {isFiltered(filter) && (
        <button type="button" className="btn-ghost btn-sm mw-clear" onClick={() => onChange({ seasons: [], effects: [], tags: [] })}>
          <IconClose size={10} /> Clear filters
        </button>
      )}
    </div>
  );
}

export interface SelectionBarProps {
  count: number;
  shown: number;
  allShownSelected: boolean;
  filtered: boolean;
  /** The wallpaper on the desktop is among the selected (Delete skips it). */
  includesCurrent: string | null;
  /** Tags on the selected pictures (Remove tag). */
  selectedTags: readonly string[];
  knownTags: readonly string[];
  onSelectAll: () => void;
  onDelete: () => void;
  onSeason: (s: UserSeason) => void;
  onEffects: () => void;
  onAddTag: (tag: string) => void;
  onRemoveTag: (tag: string) => void;
  onCancel: () => void;
}

export function SelectionBar(p: SelectionBarProps) {
  const id = useId();
  const [tag, setTag] = useState('');
  const none = p.count === 0;
  const delCount = p.count - (p.includesCurrent ? 1 : 0);
  return (
    <div className="mw-selbar" role="toolbar" aria-label="Selected wallpapers">
      <span className="mw-selcount" aria-live="polite">{none ? 'Select wallpapers' : `${p.count} selected`}</span>
      <label className="mw-check-all">
        <input type="checkbox" checked={p.allShownSelected} disabled={!p.shown} onChange={p.onSelectAll}
          ref={el => { if (el) el.indeterminate = !p.allShownSelected && p.count > 0; }} />
        {p.filtered ? `Select all filtered (${p.shown})` : `Select all (${p.shown})`}
      </label>
      <span className="mw-bar-gap" />
      <button type="button" className="btn-secondary btn-sm mw-danger" disabled={delCount <= 0} onClick={p.onDelete}
        title={p.includesCurrent ? `“${p.includesCurrent}” is on your desktop: it stays` : undefined}>
        <IconTrash size={13} /> {delCount > 0 ? `Delete ${delCount}` : 'Delete'}
      </button>
      <PopMenu label="Set the season of the selected" align="left" className="mw-pop"
        entries={USER_SEASONS.map(s => ({ label: SEASON_NAMES[s], onSelect: () => p.onSeason(s), disabled: none }))}>
        <span className={`mw-bar-btn${none ? ' off' : ''}`}>Set season <IconChevronDown size={12} /></span>
      </PopMenu>
      <button type="button" className="btn-secondary btn-sm" disabled={none} onClick={p.onEffects}>Set effects…</button>
      <form className="mw-tag-form" onSubmit={e => { e.preventDefault(); if (tag.trim() && !none) { p.onAddTag(tag); setTag(''); } }}>
        <input className="mix-input mw-tag-input" value={tag} onChange={e => setTag(e.target.value)} placeholder="Tag" disabled={none}
          aria-label="Tag to add to the selected wallpapers" list={`${id}-tags`} />
        <datalist id={`${id}-tags`}>{p.knownTags.map(t => <option key={t} value={t} />)}</datalist>
        <button type="submit" className="btn-secondary btn-sm" disabled={none || !tag.trim()}>Add tag</button>
      </form>
      {p.selectedTags.length > 0 && (
        <PopMenu label="Remove a tag from the selected" align="left" className="mw-pop"
          entries={p.selectedTags.map(t => ({ label: `Remove “${t}”`, onSelect: () => p.onRemoveTag(t) }))}>
          <span className="mw-bar-btn">Remove tag <IconChevronDown size={12} /></span>
        </PopMenu>
      )}
      <button type="button" className="btn-ghost btn-sm" onClick={p.onCancel} title="Leave Select (Esc)">Cancel</button>
    </div>
  );
}
