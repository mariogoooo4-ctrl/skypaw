/**
 * Hero (RC8, design/UX_SIMPLIFY.md §4.2) — the "billboard": what is on the desktop now,
 * big, with its live effect, and the few controls that matter:
 *   Look      up to three looks of this picture (keys 1–4, no visible hint)
 *   Amount    Off · Light · Medium · Heavy
 *   Pause / Resume, Play with snow (only while snow runs), Save this mix
 * Without a Skypaw wallpaper on the desktop the mascot offers one look to start with.
 */
import { useEffect, useId, useRef, useState } from 'react';
import { previewOf, type Wallpaper } from '../data/wallpapers';
import { objectPosition } from '../data/wallpaperFraming';
import type { EffectKey } from '../data/effectsState';
import { AMOUNTS, AMOUNT_LABELS, type Amount } from '../data/amount';
import type { ScenePreset } from '../scene/profiles';
import { sceneEffectKeys } from '../scene/profiles';
import { SEASON_DEFS, seasonOfWallpaper } from '../scene/seasonExperience';
import { cleanMixName } from '../data/mixes';
import { EFFECT_ICON } from './seasonUi';
import { IconBookmarkPlus, IconHeart, IconHeartFilled, IconInfo, IconPause, IconPlay, IconSnowball } from './Icons';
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
  onLook: (id: string) => void;
  onAmount: (a: Amount) => void;
  onTogglePause: () => void;
  onPlayWithSnow: (on: boolean) => void;
  onSaveMix: (name: string) => void;
  onDetails: (id: string) => void;
  onApply: (id: string) => void;
  isFavorite?: boolean;
  onToggleFavorite?: (id: string) => void;
}

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};

export default function Hero(p: HeroProps) {
  const { wallpaper: w, looks, activeLookId, amount, running, paused } = p;
  const reduce = useReducedMotion();
  const titleId = useId();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(p.mixName);
  const [coach, setCoach] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const looksRef = useRef(looks);
  looksRef.current = looks;
  const cb = useRef(p);
  cb.current = p;

  useEffect(() => { if (saving) { nameRef.current?.focus(); nameRef.current?.select(); } }, [saving]);
  useEffect(() => { if (!coach) return; const t = setTimeout(() => setCoach(false), 5000); return () => clearTimeout(t); }, [coach]);

  // Keys 1–3 pick a look, the next number is Off (as before; no visible hint). Not while typing or with a dialog open.
  useEffect(() => {
    if (!w) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || typing(e.target) || document.querySelector('[aria-modal="true"]')) return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1) return;
      const list = looksRef.current;
      if (n <= list.length) { e.preventDefault(); cb.current.onLook(list[n - 1].id); }
      else if (n === list.length + 1) { e.preventDefault(); cb.current.onAmount('off'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [w]);

  if (!w) {
    const s = p.suggestion;
    return (
      <section className="bb bb-empty" aria-labelledby={titleId}>
        {s && <WallpaperImage src={previewOf(s)} fallback={s.gradient} className="bb-img dim" eager style={{ objectPosition: objectPosition(s.focal) }} />}
        <div className="bb-scrim" />
        <div className="bb-body">
          <h1 className="sr-only" id={titleId}>Nothing from Skypaw on your desktop yet</h1>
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
          <h1 className="bb-title" id={titleId}>{w.title}</h1>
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

        <div className="bb-fields">
          {looks.length > 0 && (
            <div className="bb-field">
              <span className="bb-label" id={`${titleId}-look`}>Look</span>
              <div className="chip-row" role="radiogroup" aria-labelledby={`${titleId}-look`}>
                {looks.map((l, i) => {
                  const on = l.id === activeLookId && amount !== 'off';
                  return (
                    <button key={l.id} role="radio" aria-checked={on} aria-keyshortcuts={String(i + 1)} className={`look-chip${on ? ' on' : ''}`} onClick={() => p.onLook(l.id)}>
                      <span className="look-chip-icons" aria-hidden>{sceneEffectKeys(l).map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}</span>
                      {l.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="bb-field">
            <span className="bb-label" id={`${titleId}-amount`}>Amount</span>
            <div className="seg amount-seg" role="radiogroup" aria-labelledby={`${titleId}-amount`}>
              {AMOUNTS.map(a => (
                <button key={a} role="radio" aria-checked={amount === a} className={`seg-btn${amount === a ? ' on' : ''}`}
                  aria-keyshortcuts={a === 'off' ? String(looks.length + 1) : undefined} onClick={() => p.onAmount(a)}>{AMOUNT_LABELS[a]}</button>
              ))}
            </div>
          </div>
        </div>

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
            <button className="btn-primary btn-lg" onClick={p.onTogglePause} disabled={amount === 'off' && !paused}>
              {paused ? <><IconPlay size={15} /> Resume</> : <><IconPause size={15} /> Pause</>}
            </button>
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
