/**
 * TopBar (RC8) — the window's only chrome: the Skypaw cat and name, one search for looks
 * (Ctrl+K; results replace the rows), the clock with the weather, and ⚙ for Settings.
 */
import { useEffect, useRef } from 'react';
import { IconAtmos, IconClose, IconSearch, IconSettings } from './Icons';
import WeatherTimeWidget from './WeatherTimeWidget';
import { IS_MAC } from '../data/platform';

interface TopBarProps {
  query: string;
  onQueryChange: (q: string) => void;
  onOpenSettings: (focus?: 'weather') => void;
  settingsOpen?: boolean;
}

export default function TopBar({ query, onQueryChange, onOpenSettings, settingsOpen = false }: TopBarProps) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.focus(); input.current?.select(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <header className="topbar">
      <div className="topbar-brand" aria-label="Skypaw">
        <IconAtmos size={30} />
        <span className="topbar-name" aria-hidden>Skypaw</span>
      </div>
      <div className="topbar-search field-search" role="search">
        <IconSearch size={15} />
        <input ref={input} type="search" placeholder="Search looks: snow, night, city…" value={query}
          onChange={e => onQueryChange(e.target.value)} aria-label="Search looks" aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
          onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); e.stopPropagation(); onQueryChange(''); } }} />
        {query
          ? <button className="field-clear" onClick={() => { onQueryChange(''); input.current?.focus(); }} aria-label="Clear search"><IconClose size={11} /></button>
          : <kbd className="kbd">{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>}
      </div>
      <div className="topbar-right">
        <WeatherTimeWidget onSetUp={() => onOpenSettings('weather')} />
        <button className="icon-round topbar-gear" onClick={() => onOpenSettings()} aria-label="Settings" aria-expanded={settingsOpen} title="Settings">
          <IconSettings size={17} />
        </button>
      </div>
    </header>
  );
}
