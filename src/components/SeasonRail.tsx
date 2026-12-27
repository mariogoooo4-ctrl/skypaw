/**
 * SeasonRail (Direction 2 · season rail + player bar) — the main window's left rail, fixed, never
 * scrolling with the content. It replaces the RC8 top bar: the owner chose a sidebar again in 2026-12.
 *
 *   Skypaw · Search looks (Ctrl/⌘ K; the results replace the view)
 *   SEASONS   All looks · Winter (Now: the calendar season) · Spring · Summer · Autumn, with counts
 *   YOURS     Favorites · My wallpapers · My mixes, with counts
 *   Add wallpaper · the weather and the clock (forecast, Matching weather) · Settings
 *
 * Each item opens a view (aria-current="page"). Keys: Ctrl/⌘ 0 All looks, 1–4 the seasons,
 * 5 Favorites; ↑ / ↓ move between the items. At 1100 px and less it is a 76 px icon rail with
 * short labels; the names and counts stay in the accessible names and the tooltips, and the
 * search opens as a small field beside the rail.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { IconAtmos, IconClose, IconGrid, IconHeartFilled, IconImagePlus, IconLayers, IconSearch, IconSettings } from './Icons';
import WeatherTimeWidget from './WeatherTimeWidget';
import { SEASON_UI } from './seasonUi';
import { SEASON_DEFS, SEASON_KEYS, type SeasonKey } from '../scene/seasonExperience';
import { countWords, viewForDigit, viewName as nameOf, type ShellView } from '../data/shellView';
import { IS_MAC } from '../data/platform';

interface Props {
  view: ShellView;
  onView: (v: ShellView) => void;
  /** How many looks (pictures, mixes) each place holds. */
  counts: Readonly<Record<ShellView, number>>;
  /** The season of the calendar (marked "Now"). */
  calendar: SeasonKey;
  query: string;
  onQueryChange: (q: string) => void;
  onAddPicture: () => void;
  onOpenSettings: (focus?: 'weather') => void;
  settingsOpen?: boolean;
}

const MOD = IS_MAC ? '⌘' : 'Ctrl+';
const NARROW = '(max-width: 1100px)';

export default function SeasonRail({ view, onView, counts, calendar, query, onQueryChange, onAddPicture, onOpenSettings, settingsOpen = false }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const searchBtn = useRef<HTMLButtonElement>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [announce, setAnnounce] = useState('');
  const cb = useRef({ onView });
  cb.current = { onView };

  // Focus after the field is shown (in the icon rail it opens beside the rail first).
  const [focusReq, setFocusReq] = useState(0);
  const focusSearch = () => { setSearchOpen(true); setFocusReq(n => n + 1); };
  useEffect(() => { if (focusReq) { input.current?.focus(); input.current?.select(); } }, [focusReq]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      if (e.key.toLowerCase() === 'k' || e.code === 'KeyK') { e.preventDefault(); focusSearch(); return; }
      const v = viewForDigit(e.code, e.key);
      if (!v || document.querySelector('[aria-modal="true"]')) return;
      e.preventDefault();
      cb.current.onView(v);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // A polite line after a switch: "Summer, 14 looks".
  const first = useRef(true);
  useEffect(() => {
    if (first.current) { first.current = false; return; }
    setAnnounce(`${nameOf(view)}, ${countWords(view, counts[view])}`);
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const item = (v: ShellView, icon: ReactNode, short: string, digit: number | null, accent?: string, now = false) => {
    const on = v === view, n = counts[v], name = nameOf(v);
    const keys = digit === null ? '' : ` (${MOD}${digit})`;
    return (
      <button key={v} type="button" className={`srail-item${on ? ' on' : ''}`} aria-current={on ? 'page' : undefined}
        style={accent ? { ['--c' as string]: accent } : undefined} onClick={() => onView(v)}
        aria-label={`${name}${now ? ', in season now' : ''}, ${countWords(v, n)}`} title={`${name} · ${countWords(v, n)}${keys}`}
        aria-keyshortcuts={digit === null ? undefined : `${IS_MAC ? 'Meta' : 'Control'}+${digit}`}>
        <span className="srail-ic" aria-hidden>{icon}</span>
        <span className="srail-label" aria-hidden><span className="srail-long">{name}</span><span className="srail-short">{short}</span></span>
        {now && <span className="srail-now" aria-hidden>Now</span>}
        <span className="srail-n" aria-hidden>{n}</span>
      </button>
    );
  };

  // ↑ / ↓ between the items (Tab still walks through them too).
  const onNavKey = (e: React.KeyboardEvent) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const items = [...e.currentTarget.querySelectorAll<HTMLElement>('.srail-item')];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (i < 0) return;
    e.preventDefault();
    items[(i + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
  };

  const closeSearch = (refocus: boolean) => { setSearchOpen(false); if (refocus) searchBtn.current?.focus(); };

  return (
    <nav className={`srail${searchOpen ? ' search-open' : ''}`} aria-label="Library">
      <div className="srail-brand">
        <IconAtmos size={30} />
        <span className="srail-name">Skypaw</span>
      </div>

      <button ref={searchBtn} type="button" className={`srail-item srail-search-btn${query ? ' has-query' : ''}`} onClick={focusSearch}
        aria-label={query ? `Search: ${query}` : 'Search looks'} aria-expanded={searchOpen} title={`Search (${IS_MAC ? '⌘K' : 'Ctrl K'})`}>
        <span className="srail-ic" aria-hidden><IconSearch size={18} /></span>
        <span className="srail-label" aria-hidden><span className="srail-short">Search</span></span>
      </button>
      <div className="srail-search field-search" role="search"
        onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node) && matchMedia(NARROW).matches) closeSearch(false); }}>
        <IconSearch size={15} />
        <input ref={input} type="search" placeholder="Search looks…" value={query}
          onChange={e => onQueryChange(e.target.value)} aria-label="Search looks" aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
          onKeyDown={e => {
            if (e.key !== 'Escape') return;
            if (query) { e.preventDefault(); e.stopPropagation(); onQueryChange(''); }
            else if (matchMedia(NARROW).matches) { e.preventDefault(); closeSearch(true); }
          }} />
        {query
          ? <button type="button" className="field-clear" onClick={() => { onQueryChange(''); input.current?.focus(); }} aria-label="Clear search"><IconClose size={11} /></button>
          : <kbd className="kbd">{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>}
      </div>

      <div className="srail-scroll" onKeyDown={onNavKey}>
        <div className="srail-group" role="group" aria-labelledby="srail-seasons">
          <div className="srail-heading" id="srail-seasons">Seasons</div>
          {item('all', <IconGrid size={18} />, 'All', 0, '#7da0ff')}
          {SEASON_KEYS.map((s, i) => { const U = SEASON_UI[s]; return item(s, <U.Icon size={18} />, SEASON_DEFS[s].name, i + 1, U.accent, s === calendar); })}
        </div>
        <div className="srail-sep" aria-hidden />
        <div className="srail-group" role="group" aria-labelledby="srail-yours">
          <div className="srail-heading" id="srail-yours">Yours</div>
          {item('favorites', <IconHeartFilled size={17} className="row-heart" />, 'Favorites', 5, '#ff5c7a')}
          {item('mine', <IconImagePlus size={18} />, 'Mine', null)}
          {item('mixes', <IconLayers size={18} />, 'Mixes', null)}
        </div>
      </div>

      <div className="srail-foot">
        <button type="button" className="btn-primary srail-add" onClick={onAddPicture} aria-label="Add wallpaper"
          title="Add your own picture (or drop image files on the window)">
          <IconImagePlus size={16} /><span className="srail-add-label" aria-hidden>Add wallpaper</span>
        </button>
        <div className="srail-foot-row">
          <WeatherTimeWidget onSetUp={() => onOpenSettings('weather')} />
          <button type="button" className="icon-round srail-gear" onClick={() => onOpenSettings()} aria-label="Settings" aria-expanded={settingsOpen} title="Settings">
            <IconSettings size={17} />
          </button>
        </div>
      </div>
      <span className="sr-only" role="status" aria-live="polite">{announce}</span>
    </nav>
  );
}
