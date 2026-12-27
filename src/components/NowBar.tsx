/**
 * NowBar — "Now showing", pinned to the bottom of the main window on every view (Browse, search,
 * a season, Favorites; it stays below the Details and Settings sheets). One click switches:
 *   ◀ previous · Shuffle · next ▶   in what Browse shows (a season chip, Favorites), otherwise in
 *                                   the current wallpaper's season, exactly like Quick Controls
 *   ♥                               favourite the wallpaper on the desktop
 * Keys (Browse): ← / → previous / next, F favourite, Enter on a card puts it on.
 */
import { previewOf, thumbOf, type Wallpaper } from '../data/wallpapers';
import { objectPosition } from '../data/wallpaperFraming';
import { IconChevronLeft, IconChevronRight, IconHeart, IconHeartFilled, IconShuffle } from './Icons';
import WallpaperImage from './WallpaperImage';

interface Props {
  wallpaper: Wallpaper | null;
  /** Look and amount, or the state ("Paused", "Still picture"). */
  status: string;
  /** What ◀ ▶ step through ("Winter", "Your favorites", "Winter looks"). */
  scope: string;
  canStep: boolean;
  isFavorite: boolean;
  onStep: (dir: 1 | -1) => void;
  onShuffle: () => void;
  onToggleFavorite: () => void;
  onDetails: () => void;
}

export default function NowBar({ wallpaper: w, status, scope, canStep, isFavorite, onStep, onShuffle, onToggleFavorite, onDetails }: Props) {
  return (
    <section className="nowbar" aria-label="Now showing">
      <div className="nowbar-inner">
        <button className="nowbar-pic" onClick={onDetails} disabled={!w} aria-label={w ? `Details of ${w.title}` : 'Nothing on the desktop'} title={w ? 'Details' : undefined}>
          {w ? <WallpaperImage src={thumbOf(w) ?? previewOf(w)} fallback={w.gradient} className="nowbar-img" pixel={w.type === 'pixel-art'} style={{ objectPosition: objectPosition(w.focal) }} />
            : <span className="nowbar-img nowbar-blank" />}
        </button>
        <div className="nowbar-text">
          <span className="nowbar-over">Now showing</span>
          <span className="nowbar-title" title={w?.title}>{w?.title ?? 'Nothing from Skypaw yet'}</span>
          <span className="nowbar-status">{w ? status : 'Pick any look to start'}</span>
        </div>
        <div className="nowbar-controls" role="group" aria-label={`Switch wallpaper: ${scope}`}>
          <button className="nowbar-btn" onClick={() => onStep(-1)} disabled={!canStep} aria-label={`Previous wallpaper (${scope})`} title="Previous (←)" aria-keyshortcuts="ArrowLeft">
            <IconChevronLeft size={18} />
          </button>
          <button className="nowbar-btn nowbar-shuffle" onClick={onShuffle} disabled={!canStep} aria-label={`Shuffle (${scope})`} title="Shuffle">
            <IconShuffle size={17} /><span className="nowbar-btn-label">Shuffle</span>
          </button>
          <button className="nowbar-btn" onClick={() => onStep(1)} disabled={!canStep} aria-label={`Next wallpaper (${scope})`} title="Next (→)" aria-keyshortcuts="ArrowRight">
            <IconChevronRight size={18} />
          </button>
        </div>
        <span className="nowbar-scope" aria-hidden>{scope}</span>
        <button className={`nowbar-fav${isFavorite ? ' on' : ''}`} onClick={onToggleFavorite} disabled={!w} aria-pressed={isFavorite}
          aria-label={w ? (isFavorite ? `Remove ${w.title} from favorites` : `Add ${w.title} to favorites`) : 'Favorite'} title={isFavorite ? 'Remove from favorites (F)' : 'Add to favorites (F)'} aria-keyshortcuts="F">
          {isFavorite ? <IconHeartFilled size={18} /> : <IconHeart size={18} />}
        </button>
      </div>
    </section>
  );
}
