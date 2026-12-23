/**
 * LookCard (RC8, design/UX_SIMPLIFY.md §4.1) — a wallpaper with its look, as one big picture.
 *
 *   click            puts it on the desktop with its look (the window shows an Undo toast)
 *   hover / focus    after 600 ms the picture plays its effect (none with reduced motion);
 *                    ♥ and ⓘ (details) appear
 *   ⋯ / right-click  Details, favourite, Add to collection, Remove from this collection
 *
 * The picture button covers the card; ♥, ⓘ and ⋯ are separate buttons above it (no
 * nested controls). The wallpaper on the desktop has an accent ring and an "On now" badge.
 */
import { memo, useEffect, useRef, useState } from 'react';
import { thumbOf, type Wallpaper } from '../data/wallpapers';
import type { EffectKey } from '../data/effectsState';
import { EFFECT_LABELS } from '../data/effectsState';
import { EFFECT_ICON } from './seasonUi';
import { IconHeart, IconHeartFilled, IconInfo, IconCheck, IconMore } from './Icons';
import EffectParticles from './EffectParticles';
import PopMenu, { type MenuEntry, type PopMenuHandle } from './PopMenu';
import WallpaperImage from './WallpaperImage';
import { useReducedMotion } from '../hooks/useReducedMotion';

export interface LookCardProps {
  wallpaper: Wallpaper;
  /** Effects of the look the card starts (icons in the corner, hover preview). */
  effects: readonly EffectKey[];
  onApply: (id: string) => void;
  onDetails: (id: string) => void;
  isFavorite: boolean;
  onToggleFavorite: (id: string) => void;
  current?: boolean;
  applying?: boolean;
  /** Extra menu entries (Add to collection…, Remove from this collection). */
  menu?: MenuEntry[];
}

const HOVER_DELAY = 600;

function LookCard({ wallpaper: w, effects, onApply, onDetails, isFavorite, onToggleFavorite, current = false, applying = false, menu = [] }: LookCardProps) {
  const reduce = useReducedMotion();
  const [preview, setPreview] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const menuRef = useRef<PopMenuHandle>(null);
  const start = () => { if (timer.current) clearTimeout(timer.current); timer.current = setTimeout(() => setPreview(true), HOVER_DELAY); };
  const stop = () => { if (timer.current) clearTimeout(timer.current); timer.current = null; setPreview(false); };
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const names = effects.map(k => EFFECT_LABELS[k].label).join(' and ');
  const entries: MenuEntry[] = [
    { label: 'Details', onSelect: () => onDetails(w.id) },
    { label: isFavorite ? 'Remove from favorites' : 'Add to favorites', onSelect: () => onToggleFavorite(w.id) },
    ...menu,
  ];

  return (
    <div className={`look-card${current ? ' current' : ''}${applying ? ' applying' : ''}`}
      onMouseEnter={start} onMouseLeave={stop} onFocus={start} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) stop(); }}
      onContextMenu={e => { e.preventDefault(); menuRef.current?.open(); }}>
      <div className="look-media">
        <WallpaperImage src={thumbOf(w)} fallback={w.gradient} className="look-img" pixel={w.type === 'pixel-art'} />
        {preview && !reduce && effects.length > 0 && (
          <span className="look-fx-preview" aria-hidden>
            {effects.slice(0, 2).map(k => <EffectParticles key={k} type={k} count={effects.length > 1 ? 12 : 22} />)}
          </span>
        )}
        {current && <span className="look-now"><IconCheck size={12} /> On now</span>}
        {applying && <span className="look-spinner" role="status">Putting it on…</span>}
        {effects.length > 0 && (
          <span className="look-fx" aria-hidden>
            {effects.map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}
          </span>
        )}
      </div>
      <button className="look-open" onClick={() => onApply(w.id)} data-wallpaper-id={w.id}
        aria-label={`${w.title}${names ? `, ${names}` : ''}${current ? ', on your desktop now' : ''}. Put on desktop`}>
        <span className="look-title">{w.title}</span>
      </button>
      <span className="look-tools">
        <button className={`look-tool${isFavorite ? ' fav' : ''}`} onClick={() => onToggleFavorite(w.id)} aria-pressed={isFavorite}
          aria-label={isFavorite ? `Remove ${w.title} from favorites` : `Add ${w.title} to favorites`} title={isFavorite ? 'Remove from favorites' : 'Add to favorites'}>
          {isFavorite ? <IconHeartFilled size={14} /> : <IconHeart size={14} />}
        </button>
        <button className="look-tool" onClick={() => onDetails(w.id)} aria-label={`Details of ${w.title}`} title="Details">
          <IconInfo size={15} />
        </button>
        <PopMenu ref={menuRef} label={`More for ${w.title}`} entries={entries} className="look-more">
          <IconMore size={16} />
        </PopMenu>
      </span>
    </div>
  );
}

export default memo(LookCard);
