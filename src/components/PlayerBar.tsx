/**
 * PlayerBar (Direction 2 · season rail + player bar) — fixed at the bottom of the main window on
 * every view, like a music player. It replaces the Now showing bar and takes the effects out of the
 * hero, so they never scroll away:
 *
 *   Now showing   the picture (opens Details), its title, "Next and Shuffle: Summer looks"
 *   Look          up to three looks of the picture (keys 1–3; the next number is Off). When the
 *                 chips do not fit (the window is narrow, or a picture has three long looks) they
 *                 become one menu button that opens upwards.
 *   Amount        Off · Light · Medium · Heavy ([ and ] step down / up)
 *   Pause / Resume (P)
 *   ⋯             Play with snow (while snow runs), Save this mix…, Fine-tune…
 *   ◀ Shuffle ▶   step through the open view (← / →)
 *   ♥             favourite the wallpaper on the desktop (F)
 *
 * The keys work anywhere in the window except while typing or with a sheet open.
 */
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { previewOf, thumbOf, type Wallpaper } from '../data/wallpapers';
import { objectPosition } from '../data/wallpaperFraming';
import { AMOUNTS, AMOUNT_LABELS, type Amount } from '../data/amount';
import { sceneEffectKeys, type ScenePreset } from '../scene/profiles';
import { cleanMixName } from '../data/mixes';
import { AMOUNT_SHORT, scopeLine, stepAmount } from '../data/shellView';
import { EFFECT_ICON } from './seasonUi';
import {
  IconBookmarkPlus, IconCheck, IconChevronLeft, IconChevronRight, IconChevronUp, IconHeart, IconHeartFilled,
  IconMore, IconPause, IconPlay, IconShuffle, IconSliders, IconSnowball,
} from './Icons';
import PopMenu, { type MenuEntry } from './PopMenu';
import WallpaperImage from './WallpaperImage';

export interface PlayerBarProps {
  wallpaper: Wallpaper | null;
  /** What ◀ ▶ step through ("Summer looks", "Your favorites"). */
  scope: string;
  canStep: boolean;
  isFavorite: boolean;
  looks: readonly ScenePreset[];
  activeLookId: string | null;
  amount: Amount;
  /** The effects run but are paused. */
  paused: boolean;
  snowRunning: boolean;
  playWithSnow: boolean;
  /** Something runs, so there is a mix to save. */
  canSaveMix: boolean;
  mixName: string;
  onStep: (dir: 1 | -1) => void;
  onShuffle: () => void;
  onToggleFavorite: () => void;
  onDetails: () => void;
  onLook: (id: string) => void;
  onAmount: (a: Amount) => void;
  onTogglePause: () => void;
  onPlayWithSnow: (on: boolean) => void;
  onSaveMix: (name: string) => void;
  onFineTune: () => void;
}

const typing = (t: EventTarget | null) => {
  const el = t as HTMLElement | null;
  return !!el && (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable);
};
/** Room the title keeps before the look chips give way to the menu. */
const TEXT_MIN = 150;

export default function PlayerBar(p: PlayerBarProps) {
  const { wallpaper: w, looks, activeLookId, amount, paused } = p;
  const id = useId();
  const bar = useRef<HTMLElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const moreBtn = useRef<HTMLDivElement>(null);
  const [compact, setCompact] = useState(false);
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState(p.mixName);
  const [coach, setCoach] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const cb = useRef(p);
  cb.current = p;

  useEffect(() => { if (saving) { nameRef.current?.focus(); nameRef.current?.select(); } }, [saving]);
  useEffect(() => { if (!coach) return; const t = setTimeout(() => setCoach(false), 5000); return () => clearTimeout(t); }, [coach]);

  // Keys: 1–3 a look and the next number Off (moved here from the hero), P pause, [ ] amount.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || typing(e.target) || document.querySelector('[aria-modal="true"]')) return;
      const c = cb.current;
      if (!c.wallpaper) return;
      if (e.code === 'KeyP' || e.key === 'p' || e.key === 'P') {
        if (c.amount === 'off' && !c.paused) return;
        e.preventDefault(); c.onTogglePause(); return;
      }
      if (e.code === 'BracketLeft' || e.code === 'BracketRight' || e.key === '[' || e.key === ']') {
        const next = stepAmount(c.amount, e.code === 'BracketRight' || e.key === ']' ? 1 : -1);
        e.preventDefault();
        if (next) c.onAmount(next);
        return;
      }
      if (e.shiftKey) return;
      const n = Number(e.key);
      if (!Number.isInteger(n) || n < 1) return;
      if (n <= c.looks.length) { e.preventDefault(); c.onLook(c.looks[n - 1].id); }
      else if (n === c.looks.length + 1) { e.preventDefault(); c.onAmount('off'); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // The look chips stay while they fit next to the title; otherwise one menu button takes their place.
  useLayoutEffect(() => {
    const el = bar.current, probe = measure.current;
    if (!el || !probe) return;
    const check = () => {
      const fx = el.querySelector<HTMLElement>('.player-fx'), look = el.querySelector<HTMLElement>('.player-look');
      const text = el.querySelector<HTMLElement>('.player-text');
      if (!fx || !text) return;
      const cs = getComputedStyle(el), gap = parseFloat(cs.columnGap) || 0;
      const kids = [...el.children].filter((k): k is HTMLElement => k instanceof HTMLElement && k !== probe && !k.classList.contains('player-pop') && k.offsetParent !== null);
      const others = kids.filter(k => k !== text && k !== fx).reduce((s, k) => s + k.offsetWidth, 0);
      const need = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight) + gap * (kids.length - 1) + others
        + TEXT_MIN + (fx.offsetWidth - (look?.offsetWidth ?? 0)) + probe.offsetWidth;
      const next = need > el.clientWidth;
      setCompact(prev => (prev === next ? prev : next));
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [looks, activeLookId, amount, paused, !!w]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = looks.find(l => l.id === activeLookId && amount !== 'off') ?? null;
  const icons = (l: ScenePreset) => <span className="look-chip-icons" aria-hidden>{sceneEffectKeys(l).map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}</span>;
  const chips = (probe: boolean) => (
    <div className="chip-row player-chips" role={probe ? undefined : 'radiogroup'} aria-labelledby={probe ? undefined : `${id}-look`}>
      {looks.map((l, i) => {
        const on = l.id === activeLookId && amount !== 'off';
        return (
          <button key={l.id} type="button" role={probe ? undefined : 'radio'} aria-checked={probe ? undefined : on} tabIndex={probe ? -1 : undefined}
            aria-keyshortcuts={probe ? undefined : String(i + 1)} className={`look-chip${on ? ' on' : ''}`} onClick={probe ? undefined : () => p.onLook(l.id)}>
            {icons(l)}{l.name}
          </button>
        );
      })}
    </div>
  );
  const lookMenu: MenuEntry[] = looks.map((l, i) => ({
    label: `${l.name}  (${i + 1})`, icon: l.id === active?.id ? <IconCheck size={14} /> : <span className="player-menu-blank" aria-hidden />, onSelect: () => p.onLook(l.id),
  }));
  const more: MenuEntry[] = [
    ...(p.snowRunning ? [{
      label: p.playWithSnow ? 'Stop playing with snow' : 'Play with snow', icon: <IconSnowball size={14} />,
      onSelect: () => { const on = !p.playWithSnow; p.onPlayWithSnow(on); setCoach(on); },
    }] : []),
    { label: 'Save this mix…', icon: <IconBookmarkPlus size={14} />, disabled: !p.canSaveMix, onSelect: () => { setName(p.mixName); setSaving(true); } },
    { label: 'Fine-tune…', icon: <IconSliders size={14} />, onSelect: p.onFineTune },
  ];
  const closeSave = () => { setSaving(false); moreBtn.current?.querySelector<HTMLButtonElement>('.pop-trigger')?.focus(); };
  const pauseLabel = paused ? 'Resume effects (P)' : 'Pause effects (P)';

  return (
    <section ref={bar} className={`player-bar${compact ? ' compact' : ''}`} aria-label="Now showing" data-region="player">
      <button type="button" className="nowbar-pic player-pic" onClick={p.onDetails} disabled={!w} aria-label={w ? `Details of ${w.title}` : 'Nothing on the desktop'} title={w ? 'Details' : undefined}>
        {w ? <WallpaperImage src={thumbOf(w) ?? previewOf(w)} fallback={w.gradient} className="nowbar-img" pixel={w.type === 'pixel-art'} style={{ objectPosition: objectPosition(w.focal) }} />
          : <span className="nowbar-img nowbar-blank" />}
      </button>
      <div className="player-text">
        <span className="nowbar-over">Now showing</span>
        <span className="nowbar-title" title={w?.title}>{w?.title ?? 'Nothing from Skypaw yet'}</span>
        <span className="nowbar-status" title={w ? scopeLine(p.scope) : undefined}>{w ? scopeLine(p.scope) : 'Pick any look to start'}</span>
      </div>

      <div className="player-fx" role="group" aria-label="Effects">
        <span className="sr-only" id={`${id}-look`}>Look</span>
        {w && looks.length > 0 && (
          <div className="player-look">
            {compact ? (
              <PopMenu label={`Look: ${active?.name ?? 'none'}. Choose a look`} entries={lookMenu} align="left" className="player-look-menu">
                {active ? icons(active) : null}<span className="player-look-name">{active?.name ?? 'Look'}</span><IconChevronUp size={14} />
              </PopMenu>
            ) : chips(false)}
          </div>
        )}
        <span className="sr-only" id={`${id}-amount`}>Amount</span>
        <div className="seg amount-seg player-amount" role="radiogroup" aria-labelledby={`${id}-amount`} aria-keyshortcuts="[ ]">
          {AMOUNTS.map(a => (
            <button key={a} type="button" role="radio" aria-checked={amount === a} aria-label={AMOUNT_LABELS[a]} disabled={!w}
              className={`seg-btn${amount === a ? ' on' : ''}`} onClick={() => p.onAmount(a)}>
              <span className="amt-long" aria-hidden>{AMOUNT_LABELS[a]}</span><span className="amt-short" aria-hidden>{AMOUNT_SHORT[a]}</span>
            </button>
          ))}
        </div>
        <button type="button" className="btn-primary player-pause" onClick={p.onTogglePause} disabled={!w || (amount === 'off' && !paused)}
          aria-label={paused ? 'Resume effects' : 'Pause effects'} aria-keyshortcuts="P" title={pauseLabel}>
          {paused ? <IconPlay size={14} /> : <IconPause size={14} />}<span className="player-pause-label" aria-hidden>{paused ? 'Resume' : 'Pause'}</span>
        </button>
        <div ref={moreBtn} className="player-more">
          <PopMenu label="More: Play with snow, Save this mix, Fine-tune" entries={more} className="player-more-menu">
            <IconMore size={18} />
          </PopMenu>
        </div>
      </div>

      <div className="nowbar-controls" role="group" aria-label={`Switch wallpaper: ${p.scope}`}>
        <button type="button" className="nowbar-btn" onClick={() => p.onStep(-1)} disabled={!p.canStep} aria-label={`Previous wallpaper (${p.scope})`} title="Previous (←)" aria-keyshortcuts="ArrowLeft">
          <IconChevronLeft size={18} />
        </button>
        <button type="button" className="nowbar-btn" onClick={p.onShuffle} disabled={!p.canStep} aria-label={`Shuffle (${p.scope})`} title="Shuffle">
          <IconShuffle size={17} />
        </button>
        <button type="button" className="nowbar-btn" onClick={() => p.onStep(1)} disabled={!p.canStep} aria-label={`Next wallpaper (${p.scope})`} title="Next (→)" aria-keyshortcuts="ArrowRight">
          <IconChevronRight size={18} />
        </button>
      </div>
      <button type="button" className={`nowbar-fav${p.isFavorite ? ' on' : ''}`} onClick={p.onToggleFavorite} disabled={!w} aria-pressed={p.isFavorite}
        aria-label={w ? (p.isFavorite ? `Remove ${w.title} from favorites` : `Add ${w.title} to favorites`) : 'Favorite'} title={p.isFavorite ? 'Remove from favorites (F)' : 'Add to favorites (F)'} aria-keyshortcuts="F">
        {p.isFavorite ? <IconHeartFilled size={18} /> : <IconHeart size={18} />}
      </button>

      {/* The chips at their natural width, never seen: decides chips or menu without a flicker. */}
      <div ref={measure} className="player-measure" aria-hidden inert>{w && looks.length > 0 ? chips(true) : null}</div>

      {saving && (
        <form className="player-pop" role="dialog" aria-label="Save this mix"
          onSubmit={e => { e.preventDefault(); p.onSaveMix(cleanMixName(name, p.mixName)); closeSave(); }}>
          <label className="player-pop-label" htmlFor={`${id}-mix`}>Save this mix in My mixes</label>
          <div className="player-pop-row">
            <input id={`${id}-mix`} ref={nameRef} className="mix-input" value={name} maxLength={60} onChange={e => setName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSave(); } }} />
            <button type="submit" className="btn-primary btn-sm">Save</button>
            <button type="button" className="btn-ghost btn-sm" onClick={closeSave}>Cancel</button>
          </div>
        </form>
      )}
      {coach && !saving && (
        <p className="player-pop player-coach" role="status">Move through the snow to sweep it · Hold on a drift to roll a snowball, then let go</p>
      )}
    </section>
  );
}
