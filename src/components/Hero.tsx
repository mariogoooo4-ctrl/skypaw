/**
 * Hero (RC8, design/UX_SIMPLIFY.md §4.2; Direction 2) — the banner of All looks: what is on the
 * desktop now, with its live effect. Since Direction 2 (season rail + player bar) it is a short
 * banner that scrolls away: Look, Amount and Pause live in the player bar, so they never leave the
 * screen; the hero keeps Play with snow (only while snow runs), Save this mix and Details.
 * Without a Skypaw wallpaper on the desktop the mascot offers one look to start with.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { previewOf, type Wallpaper } from '../data/wallpapers';
import { objectPosition } from '../data/wallpaperFraming';
import type { EffectKey } from '../data/effectsState';
import { AMOUNT_LABELS, type Amount } from '../data/amount';
import type { ScenePreset } from '../scene/profiles';
import { SEASON_DEFS, seasonOfWallpaper } from '../scene/seasonExperience';
import { cleanMixName } from '../data/mixes';
import { IconBookmarkPlus, IconHeart, IconHeartFilled, IconInfo, IconSnowball } from './Icons';
import WallpaperImage from './WallpaperImage';
import LiveEffect from './LiveEffect';
import Mascot from './Mascot';
import { useReducedMotion } from '../hooks/useReducedMotion';

export interface HeroProps {
  /** The Skypaw wallpaper on the desktop (null: none). */
  wallpaper: Wallpaper | null;
  /** A look to offer when nothing is on the desktop. */
  suggestion: Wallpaper | null;
  looks: readonly ScenePreset[];
  activeLookId: string | null;
  amount: Amount;
  running: readonly EffectKey[];
  paused: boolean;
  snowRunning: boolean;
  playWithSnow: boolean;
  mixName: string;
  onPlayWithSnow: (on: boolean) => void;
  onSaveMix: (name: string) => void;
  onDetails: (id: string) => void;
  onApply: (id: string) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (id: string) => void;
}

export default function Hero(p: HeroProps) {
  const { wallpaper: w, looks, activeLookId, amount, running, paused } = p;
  const reduce = useReducedMotion();
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(p.mixName);
  const [coach, setCoach] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  useEffect(() => { if (saving) { nameRef.current?.focus(); nameRef.current?.select(); } }, [saving]);
  useEffect(() => { if (!coach) return; const t = setTimeout(() => setCoach(false), 5000); return () => clearTimeout(t); }, [coach]);

  if (!w) {
    const s = p.suggestion;
    return (
      <section className="bb bb-empty" aria-labelledby={titleId}>
        {s && <WallpaperImage src={previewOf(s)} fallback={s.gradient} className="bb-img dim" eager style={{ objectPosition: objectPosition(s.focal) }} />}
        <div className="bb-scrim" />
        <div className="bb-body">
          <h2 className="sr-only" id={titleId}>Nothing from Skypaw on your desktop yet</h2>
          <Mascot size="lg" action={s && (
            <button className="btn-primary btn-lg" onClick={() => p.onApply(s.id)}>Put {s.title} on my desktop</button>
          )}>
            Pick a look below, and I’ll put it on your desktop.
          </Mascot>
        </div>
      </section>
    );
  }

  const season = seasonOfWallpaper(w.id);
  const active = looks.find(l => l.id === activeLookId) ?? null;
  const status = amount === 'off' ? 'Still picture' : paused ? 'Paused' : AMOUNT_LABELS[amount];
  const showFx = !paused && !reduce && running.length > 0;

  return (
    <section className="bb" aria-labelledby={titleId}>
      <WallpaperImage key={w.id} src={previewOf(w)} fallback={w.gradient} className="bb-img" pixel={w.type === 'pixel-art'} eager
        style={{ objectPosition: objectPosition(w.focal) }} />
      {showFx && <LiveEffect effects={running} amount={amount} />}
      <div className="bb-scrim" />
      <div className="bb-body">
        <span className="bb-over">On your desktop</span>
        <div className="bb-title-row">
          <h2 className="bb-title" id={titleId}>{w.title}</h2>
          <button className="icon-round bb-info" onClick={() => p.onDetails(w.id)} aria-label={`Details of ${w.title}`} title="Details"><IconInfo size={15} /></button>
          {p.onToggleFavorite && (
            <button className={`icon-round bb-info bb-fav${p.isFavorite ? ' on' : ''}`} onClick={() => p.onToggleFavorite!(w.id)} aria-pressed={!!p.isFavorite}
              aria-label={p.isFavorite ? `Remove ${w.title} from favorites` : `Add ${w.title} to favorites`} title={p.isFavorite ? 'Remove from favorites (F)' : 'Add to favorites (F)'}>
              {p.isFavorite ? <IconHeartFilled size={15} /> : <IconHeart size={15} />}
            </button>
          )}
        </div>
        <p className="bb-meta">
          {[season ? SEASON_DEFS[season].name : null, active?.name ?? (amount === 'off' ? null : 'Your own mix'), status].filter(Boolean).join(' · ')}
        </p>

        {saving ? (
          <form className="bb-actions mix-form" onSubmit={e => { e.preventDefault(); p.onSaveMix(cleanMixName(name, p.mixName)); setSaving(false); }}>
            <label className="sr-only" htmlFor={`${titleId}-mix`}>Name of the mix</label>
            <input id={`${titleId}-mix`} ref={nameRef} className="mix-input" value={name} maxLength={60} onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setSaving(false); } }} />
            <button type="submit" className="btn-primary btn-lg">Save</button>
            <button type="button" className="btn-ghost btn-lg" onClick={() => setSaving(false)}>Cancel</button>
          </form>
        ) : (
          <div className="bb-actions">
            {p.snowRunning && (
              <button className={`btn-secondary btn-lg play-btn${p.playWithSnow ? ' on' : ''}`} aria-pressed={p.playWithSnow}
                onClick={() => { const on = !p.playWithSnow; p.onPlayWithSnow(on); setCoach(on); }}
                title="Move through settled snow to sweep it. Press and hold on a drift to roll a snowball, then let go.">
                <IconSnowball size={15} /> Play with snow
              </button>
            )}
            <button className="btn-ghost btn-lg" onClick={() => { setName(p.mixName); setSaving(true); }} disabled={running.length === 0}
              title={running.length === 0 ? 'Choose a look or an amount first' : 'Keep this picture and its effects in My mixes'}>
              <IconBookmarkPlus size={16} /> Save this mix
            </button>
            <button className="btn-ghost btn-lg" onClick={() => p.onDetails(w.id)}>
              <IconInfo size={16} /> Details
            </button>
          </div>
        )}
        {paused && !saving && <p className="bb-note">Shh… the effects are napping. Resume when you’re ready.</p>}
        {coach && !paused && !saving && (
          <p className="bb-note coach" role="status">Move through the snow to sweep it · Hold on a drift to roll a snowball, then let go</p>
        )}
      </div>
    </section>
  );
}
