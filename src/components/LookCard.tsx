/**
 * LookCard (RC8, design/UX_SIMPLIFY.md §4.1) — a wallpaper with its look, as one big picture.
 *
 *   click            puts it on the desktop with its look at once (the window shows an Undo toast)
 *   hover / focus    after 600 ms the picture plays its effect (none with reduced motion);
 *                    ⓘ (details) and ⋯ appear
 *   ♥                always visible: outlined, or filled red for a favourite
 *   ⋯ / right-click  Details, favourite, Add to collection, Remove from this collection, and for
 *                    the user's own pictures Edit, Move earlier / later, Delete
 *   ← / →            move to the neighbouring card; F toggles the favourite (Browse's keys)
 *   drag             reorders My wallpapers and collections (when the sort is Recommended)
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

/** Drag data type for reordering cards (never mistaken for files dropped from outside). */
export const CARD_DRAG_TYPE = 'application/x-skypaw-card';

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
  /** Extra menu entries (Add to collection…, Remove from this collection, Edit, Move, Delete). */
  menu?: MenuEntry[];
  /** Drag to reorder: the row's group and this card's place in it. */
  reorder?: { group: string; index: number; onDrop: (id: string, toIndex: number) => void };
}

const HOVER_DELAY = 600;
let dragging: { group: string; id: string } | null = null;

function LookCard({ wallpaper: w, effects, onApply, onDetails, isFavorite, onToggleFavorite, current = false, applying = false, menu = [], reorder }: LookCardProps) {
  const reduce = useReducedMotion();
  const [preview, setPreview] = useState(false);
  const [dropSide, setDropSide] = useState<'before' | 'after' | null>(null);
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

  const sameGroup = () => !!reorder && dragging?.group === reorder.group;
  const drag = reorder ? {
    draggable: true,
    onDragStart: (e: React.DragEvent) => {
      dragging = { group: reorder.group, id: w.id };
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData(CARD_DRAG_TYPE, w.id);
      stop();
    },
    onDragEnd: () => { dragging = null; setDropSide(null); },
    onDragOver: (e: React.DragEvent) => {
      if (!sameGroup() || dragging?.id === w.id) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const r = e.currentTarget.getBoundingClientRect();
      setDropSide(e.clientX < r.left + r.width / 2 ? 'before' : 'after');
    },
    onDragLeave: () => setDropSide(null),
    onDrop: (e: React.DragEvent) => {
      if (!sameGroup() || !dragging) return;
      e.preventDefault();
      const from = dragging;
      dragging = null;
      const side = dropSide;
      setDropSide(null);
      if (from.id !== w.id) reorder.onDrop(from.id, reorder.index + (side === 'after' ? 1 : 0));
    },
  } : {};

  return (
    <div className={`look-card${current ? ' current' : ''}${applying ? ' applying' : ''}${dropSide ? ` drop-${dropSide}` : ''}`}
      onMouseEnter={start} onMouseLeave={stop} onFocus={start} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) stop(); }}
      onContextMenu={e => { e.preventDefault(); menuRef.current?.open(); }} data-card-id={w.id} {...drag}>
      <div className="look-media">
        <WallpaperImage src={thumbOf(w)} fallback={w.gradient} className="look-img" pixel={w.type === 'pixel-art'} />
        {preview && !reduce && effects.length > 0 && (
          <span className="look-fx-preview" aria-hidden>
            {effects.slice(0, 2).map(k => <EffectParticles key={k} type={k} count={effects.length > 1 ? 12 : 22} />)}
          </span>
        )}
        {current && <span className="look-now"><IconCheck size={12} /> On now</span>}
        {!current && w.user && <span className="look-mine">Mine</span>}
        {applying && <span className="look-spinner" role="status">Putting it on…</span>}
        {effects.length > 0 && (
          <span className="look-fx" aria-hidden>
            {effects.map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}
          </span>
        )}
      </div>
      <button className="look-open" onClick={() => onApply(w.id)} data-wallpaper-id={w.id}
        aria-label={`${w.title}${names ? `, ${names}` : ''}${current ? ', on your desktop now' : ''}${isFavorite ? ', favorite' : ''}. Put on desktop`}>
        <span className="look-title">{w.title}</span>
      </button>
      <span className="look-tools">
        <button className="look-tool" onClick={() => onDetails(w.id)} aria-label={`Details of ${w.title}`} title="Details">
          <IconInfo size={15} />
        </button>
        <PopMenu ref={menuRef} label={`More for ${w.title}`} entries={entries} className="look-more">
          <IconMore size={16} />
        </PopMenu>
        <button className={`look-tool look-heart${isFavorite ? ' fav' : ''}`} onClick={() => onToggleFavorite(w.id)} aria-pressed={isFavorite}
          aria-label={isFavorite ? `Remove ${w.title} from favorites` : `Add ${w.title} to favorites`} title={isFavorite ? 'Remove from favorites (F)' : 'Add to favorites (F)'}>
          {isFavorite ? <IconHeartFilled size={15} /> : <IconHeart size={15} />}
        </button>
      </span>
    </div>
  );
}

export default memo(LookCard);
