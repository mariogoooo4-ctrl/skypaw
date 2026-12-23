/**
 * Onboarding (RC8, design/UX_SIMPLIFY.md §9) — three short steps, each skippable, value first:
 *   1 "Hi! Pick a look for your desktop." Four season cards (the calendar season first); one click
 *     puts that look on the desktop for real.
 *   2 "Want it calmer or stronger?" The live Amount control.
 *   3 "I'll wait in the tray." Start Skypaw with Windows, shown ticked; it changes only when Done is
 *     clicked, through set_start_with_windows. On a Mac: "I'll wait in the menu bar." and
 *     "Open Skypaw at login", shown unticked (src/data/platform.ts).
 */
import { useEffect, useId, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { wallpapers, thumbOf, type Wallpaper } from '../data/wallpapers';
import { AMOUNTS, AMOUNT_LABELS, type Amount } from '../data/amount';
import { SEASON_DEFS, seasonOfWallpaper, type SeasonKey } from '../scene/seasonExperience';
import { seasonOrder } from '../data/browseRows';
import { calendarSeason } from '../data/hubFacets';
import type { AppSettingsSnapshot } from '../data/overlaySync';
import { SEASON_UI } from './seasonUi';
import { TEXT } from '../data/platform';
import { IconAtmos, IconCheck } from './Icons';
import WallpaperImage from './WallpaperImage';

interface Props {
  amount: Amount;
  onPick: (wallpaperId: string) => void;
  onAmount: (a: Amount) => void;
  onDone: () => void;
}

/** The first picture of each season (pictures before gradient placeholders). */
function seasonPicks(): Array<{ season: SeasonKey; wallpaper: Wallpaper }> {
  return seasonOrder(calendarSeason().season).flatMap(season => {
    const list = wallpapers.filter(w => seasonOfWallpaper(w.id) === season);
    const w = list.find(x => !!thumbOf(x)) ?? list[0];
    return w ? [{ season, wallpaper: w }] : [];
  });
}

export default function Onboarding({ amount, onPick, onAmount, onDone }: Props) {
  const [step, setStep] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const [startup, setStartup] = useState(TEXT.startupDefaultOn);
  const [startupNow, setStartupNow] = useState<boolean | null>(null);
  const titleId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const [picks] = useState(seasonPicks);

  useEffect(() => { invoke<AppSettingsSnapshot>('get_app_settings').then(s => setStartupNow(s.startWithWindows)).catch(() => {}); }, []);
  useEffect(() => { heading.current?.focus(); }, [step]);
  // Esc skips the rest (nothing else changes).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); onDone(); } };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onDone]);

  const finish = () => {
    // The user's own click on Done is the consent; nothing changes if the box matches the current setting.
    if (startupNow !== null && startup !== startupNow) invoke('set_start_with_windows', { enabled: startup }).catch(() => {});
    onDone();
  };

  const say = [
    'Hi! I’m Skypaw. Pick a look for your desktop.',
    picked ? 'Nice! Want it calmer or stronger?' : 'Want the effects calmer or stronger?',
    TEXT.trayWait,
  ][step];

  return (
    <div className="ob-layer" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="ob">
        <div className="ob-dots" aria-label={`Step ${step + 1} of 3`}>{[0, 1, 2].map(i => <i key={i} className={i <= step ? 'on' : ''} />)}</div>
        <div className="ob-cat">
          <IconAtmos size={56} />
          <h2 className="ob-bubble" id={titleId} ref={heading} tabIndex={-1}>{say}</h2>
        </div>

        {step === 0 && (
          <>
            <div className="ob-cards" role="group" aria-label="Seasons">
              {picks.map(({ season, wallpaper: w }, i) => {
                const U = SEASON_UI[season];
                const on = picked === w.id;
                return (
                  <button key={season} className={`ob-card${i === 0 ? ' now' : ''}${on ? ' on' : ''}`} aria-pressed={on}
                    onClick={() => { setPicked(w.id); onPick(w.id); }} style={{ ['--row-accent' as string]: U.accent }}>
                    <WallpaperImage src={thumbOf(w)} fallback={w.gradient} className="ob-img" pixel={w.type === 'pixel-art'} eager />
                    <span className="ob-card-label"><U.Icon size={16} /> {SEASON_DEFS[season].name}{i === 0 && <em>In season</em>}</span>
                    {on && <span className="ob-card-check"><IconCheck size={14} /> On your desktop</span>}
                  </button>
                );
              })}
            </div>
            <p className="ob-hint">One click puts it on your desktop right away.</p>
            <div className="ob-foot">
              <button className="btn-ghost btn-lg" onClick={onDone}>I’ll look around</button>
              <button className="btn-primary btn-lg" onClick={() => setStep(1)} disabled={!picked}>Next</button>
            </div>
          </>
        )}

        {step === 1 && (
          <>
            <div className="seg amount-seg ob-amount" role="radiogroup" aria-label="Amount">
              {AMOUNTS.map(a => (
                <button key={a} role="radio" aria-checked={amount === a} className={`seg-btn${amount === a ? ' on' : ''}`} onClick={() => onAmount(a)}>{AMOUNT_LABELS[a]}</button>
              ))}
            </div>
            <p className="ob-hint">Watch your desktop: it changes as you click. You can change this any time from the Skypaw button.</p>
            <div className="ob-foot">
              <button className="btn-ghost btn-lg" onClick={() => setStep(2)}>Skip</button>
              <button className="btn-primary btn-lg" onClick={() => setStep(2)}>Looks good</button>
            </div>
          </>
        )}

        {step === 2 && (
          <>
            <div className={TEXT.trayBar === 'menubar' ? 'ob-taskbar ob-menubar' : 'ob-taskbar'} aria-hidden><span className="ob-tray"><IconAtmos size={18} /></span></div>
            <p className="ob-hint">{TEXT.trayHint}</p>
            <label className="ob-check">
              <input type="checkbox" checked={startup} onChange={e => setStartup(e.target.checked)} />
              <span>{TEXT.startupLabel}</span>
            </label>
            <div className="ob-foot">
              <span />
              <button className="btn-primary btn-lg" onClick={finish}>Done</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
