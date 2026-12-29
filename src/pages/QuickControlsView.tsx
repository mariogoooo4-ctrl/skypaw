/**
 * QuickControlsView — the floating Skypaw button and its small panel
 * (Tauri window "atmos-quick": small, transparent, topmost, never activated,
 * excluded from the window tracker).
 *
 * RC8 (design/UX_SIMPLIFY.md §8): five things, nothing else —
 *   1 Now: the current look with ◀ ▶ (the next look in this season),
 *     and the four season chips (RC9): one click puts on that season's look
 *   2 Amount: Off · Light · Medium · Heavy
 *   3 Pause / Resume
 *   4 Play with snow (only while the look has snow)
 *   5 Open Skypaw
 *
 * Settings are NEVER stored here. The panel reads the central store (the main
 * window's persisted state in shared localStorage + Rust app settings/events)
 * and changes it only by sending quick-action intents to the main window, or by
 * the same Rust commands the tray uses (global pause).
 * Only its own geometry (position, open/closed) is persisted, in LS_QUICK_UI.
 */
import { sceneProfileFor } from '../scene/wallpaperScene';
import { activeSceneOf, loadSceneSelection, LS_SCENE } from '../scene/sceneState';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { emitTo } from '@tauri-apps/api/event';
import '../quick.css';
import { UPDATE_ACTION_EVENT, UPDATE_STATE_EVENT, UPDATE_UI_NONE, parseUpdateUi, quickUpdateLine, type UpdateUi } from '../data/updateUi';
import { SEASON_DEFS, SEASON_KEYS, LS_SEASON, loadSeasonState, currentSeason } from '../scene/seasonExperience';
import { lookIdOf } from '../scene/looks';
import { sceneInProfile } from '../scene/profiles';
import { SEASON_UI } from '../components/seasonUi';
import { IconAtmos, IconChevronLeft, IconChevronRight, IconClose, IconHeart, IconHeartFilled, IconOpenWindow, IconPause, IconPlay, IconSnowball } from '../components/Icons';
import { LS_LIBRARY, loadLibrary } from '../data/libraryState';
import { useUserLibrary } from '../data/userLibraryStore';
import WallpaperImage from '../components/WallpaperImage';
import { wallpapers, type Wallpaper, thumbOf } from '../data/wallpapers';
import { loadState, EFFECT_KEYS, EFFECT_LABELS, type EffectsState } from '../data/effectsState';
import { AMOUNTS, AMOUNT_LABELS, amountOf } from '../data/amount';
import { readDesktopConfig, DESKTOP_CONFIG_KEY } from '../data/desktopState';
import { objectPosition } from '../data/wallpaperFraming';
import { useDisplayLayout } from '../hooks/useDisplayLayout';
import { useWeatherMatchStatus } from '../hooks/useWeatherMatch';
import {
  EFFECTS_STATE_EVENT, useTauriEvent,
  type AppSettingsSnapshot, type EffectsStatePayload,
} from '../data/overlaySync';
import {
  QUICK_ACTION_EVENT, LS_QUICK_UI, loadQuickUi, persistQuickUi, placeButton, panelBounds,
  type QuickAction, type R4,
} from '../data/quickActions';

const QUICK_OUTSIDE_PRESS_EVENT = 'atmos://quick-outside-press';
const BTN = 56;                  // window size when collapsed (CSS px); button is 48 inside
const PANEL = { w: 316, h: 352 };
const SNAP = 28, MARGIN = 12;
const LS_EFFECTS = 'atmos-effects-state';

const send = (a: QuickAction) => { emitTo('main', QUICK_ACTION_EVENT, a).catch(() => {}); };

/** Central-store snapshot, refreshed on storage events written by the main window. */
function useCentralState() {
  const [effects, setEffects] = useState<EffectsState>(loadState);
  const [wallpaperId, setWallpaperId] = useState<string | null>(() => readDesktopConfig().wallpaperId);
  const [sceneId, setSceneId] = useState<string | null>(() => { const c = readDesktopConfig(); return c.active ? c.wallpaperId : null; });
  const [sceneSel, setSceneSel] = useState(loadSceneSelection);
  const [seasonState, setSeasonState] = useState(loadSeasonState);
  const [favorites, setFavorites] = useState<readonly string[]>(() => loadLibrary().favorites);
  useUserLibrary();   // the user's own wallpapers (their title and thumbnail)
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === LS_LIBRARY) setFavorites(loadLibrary().favorites);
      else if (e.key === LS_EFFECTS) setEffects(loadState());
      else if (e.key === LS_SCENE) setSceneSel(loadSceneSelection());
      else if (e.key === LS_SEASON) setSeasonState(loadSeasonState());
      else if (e.key === DESKTOP_CONFIG_KEY) { const c = readDesktopConfig(); setWallpaperId(c.wallpaperId); setSceneId(c.active ? c.wallpaperId : null); }
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const scene = sceneProfileFor(sceneId);
  return { effects, wallpaperId, sceneId, seasonState, scene, favorites, activeScene: activeSceneOf(effects, scene, sceneSel.selected) };
}

function Thumb({ w, onClick }: { w: Wallpaper; onClick: () => void }) {
  return (
    <button className="qc-thumb big qc3-thumb" onClick={onClick} title={`${w.title}: open Skypaw`} aria-label={`${w.title}. Open Skypaw`}>
      {/* RC1: a missing or broken file shows the wallpaper's gradient instead of a broken image. */}
      <WallpaperImage src={w.imageFile ? thumbOf(w) : null} fallback={w.gradient} className="qc-thumb-media" eager
        style={{ objectPosition: objectPosition(w.focal), imageRendering: w.type === 'pixel-art' ? 'pixelated' : 'auto' }} />
    </button>
  );
}

export default function QuickControlsView() {
  const { effects, wallpaperId, sceneId, seasonState, scene, favorites, activeScene } = useCentralState();
  const weatherLine = useWeatherMatchStatus().line;   // "Weather: Light snow, -2°" while the effects match the weather
  const [ui, setUi] = useState(loadQuickUi);
  const displays = useDisplayLayout();
  const [globalOn, setGlobalOn] = useState(true);
  const [paused, setPaused] = useState(false);
  const [dpr, setDpr] = useState(window.devicePixelRatio || 1);
  const shownRef = useRef(false);
  const posRef = useRef<{ x: number; y: number } | null>(null);   // button top-left, physical px
  const drag = useRef<{ sx: number; sy: number; x0: number; y0: number; moved: boolean; id: number } | null>(null);

  useEffect(() => {
    document.documentElement.classList.add('quick-mode');
    document.body.classList.add('quick-mode');
    const onResize = () => setDpr(window.devicePixelRatio || 1);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // Global state from Rust (the same source as the tray).
  useEffect(() => {
    invoke<AppSettingsSnapshot>('get_app_settings').then(s => { setGlobalOn(s.effectsEnabled); setPaused(s.effectsPaused); }).catch(() => {});
  }, []);
  useTauriEvent<EffectsStatePayload>(EFFECTS_STATE_EVENT, p => { setGlobalOn(p.enabled); setPaused(p.paused); });
  // An update that is ready (or failed to install), from the main window via Rust (src/data/updateUi.ts).
  const [update, setUpdate] = useState<UpdateUi>(UPDATE_UI_NONE);
  useEffect(() => { invoke('get_update_state').then(v => setUpdate(parseUpdateUi(v))).catch(() => {}); }, []);
  useTauriEvent<unknown>(UPDATE_STATE_EVENT, v => setUpdate(parseUpdateUi(v)));

  const works = useMemo(() => displays.map(d => d.work as R4), [displays]);
  const btnPx = Math.round(BTN * dpr);

  const workFor = useCallback((x: number, y: number): R4 => {
    const cx = x + btnPx / 2, cy = y + btnPx / 2;
    return works.find(r => cx >= r[0] && cx < r[2] && cy >= r[1] && cy < r[3]) ?? works[0] ?? [0, 0, 1920, 1080];
  }, [works, btnPx]);

  /** Apply the window bounds for the current open state. */
  const layout = useCallback((open: boolean, pos: { x: number; y: number }) => {
    if (!works.length) return;
    if (open) {
      const p = panelBounds({ x: pos.x, y: pos.y, size: btnPx }, { w: Math.round(PANEL.w * dpr), h: Math.round(PANEL.h * dpr) }, workFor(pos.x, pos.y));
      invoke('quick_set_bounds', { x: p.x, y: p.y, w: Math.round(PANEL.w * dpr), h: Math.round(PANEL.h * dpr), show: !shownRef.current }).catch(() => {});
    } else {
      invoke('quick_set_bounds', { x: pos.x, y: pos.y, w: btnPx, h: btnPx, show: !shownRef.current }).catch(() => {});
    }
    shownRef.current = true;
  }, [works, btnPx, dpr, workFor]);

  // First placement (persisted position, validated against the current monitors) and re-layout on DPI/monitor changes.
  useEffect(() => {
    if (!works.length) return;
    const primary = displays.find(d => d.primary)?.work ?? works[0];
    const start = posRef.current ?? (ui.x !== null && ui.y !== null
      ? { x: ui.x, y: ui.y }
      : { x: primary[2] - Math.round((MARGIN + 8) * dpr) - btnPx, y: primary[3] - Math.round((MARGIN + 72) * dpr) - btnPx });
    const p = placeButton(start.x, start.y, btnPx, works, Math.round(SNAP * dpr), Math.round(MARGIN * dpr));
    posRef.current = p;
    layout(ui.open, p);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [works, btnPx]);

  const persist = (patch: Partial<typeof ui>) => {
    const next = { ...loadQuickUi(), ...ui, ...patch, enabled: loadQuickUi().enabled };
    setUi(next);
    persistQuickUi(next);
  };
  useEffect(() => {          // keep `enabled` (owned by the main window) fresh
    const on = (e: StorageEvent) => { if (e.key === LS_QUICK_UI) setUi(u => ({ ...u, enabled: loadQuickUi().enabled })); };
    window.addEventListener('storage', on);
    return () => window.removeEventListener('storage', on);
  }, []);

  const setOpen = (open: boolean) => {
    if (!posRef.current) return;
    layout(open, posRef.current);
    persist({ open });
  };
  // macOS: a press anywhere outside the open panel closes it, as a Mac popover does (the panel
  // never becomes the key window, so it gets no blur). Rust sends this event only on a Mac.
  useTauriEvent<null>(QUICK_OUTSIDE_PRESS_EVENT, () => { if (ui.open && !drag.current) setOpen(false); });

  // ── Drag the button (pointer capture; screen deltas → physical px) ────────
  const onPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || !posRef.current) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { sx: e.screenX, sy: e.screenY, x0: posRef.current.x, y0: posRef.current.y, moved: false, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.screenX - d.sx) * dpr, dy = (e.screenY - d.sy) * dpr;
    if (!d.moved && Math.hypot(dx, dy) < 5 * dpr) return;
    d.moved = true;
    const p = { x: Math.round(d.x0 + dx), y: Math.round(d.y0 + dy) };
    posRef.current = p;
    invoke('quick_set_bounds', { x: p.x, y: p.y, w: btnPx, h: btnPx, show: false }).catch(() => {});
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    try { e.currentTarget.releasePointerCapture(d.id); } catch { /* ignore */ }
    if (!d.moved) { setOpen(true); return; }
    const p = placeButton(posRef.current!.x, posRef.current!.y, btnPx, works, Math.round(SNAP * dpr), Math.round(MARGIN * dpr));
    posRef.current = p;
    layout(false, p);
    persist({ x: p.x, y: p.y, open: false });
  };

  const current = wallpaperId && sceneId ? wallpapers.find(w => w.id === wallpaperId) ?? null : null;
  const amount = amountOf(effects);
  const stopped = paused || !globalOn;
  const snowOn = effects.snow.enabled;
  const playWithSnow = effects.snow.snowCursorPlay !== false;

  if (!ui.open) {
    return (
      <div className="qc-root collapsed">
        <button className={`qc-fab${amount !== 'off' && !stopped ? '' : ' dim'}${snowOn && playWithSnow && !stopped ? ' play' : ''}`}
          aria-label="Skypaw Quick Controls" title="Skypaw: click to open, drag to move"
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}>
          <IconAtmos className="qc-fab-mark" size={30} />
        </button>
      </div>
    );
  }

  const season = currentSeason(seasonState, sceneId);
  const isFav = !!current && favorites.includes(current.id);
  const running = EFFECT_KEYS.filter(k => effects[k].enabled);
  const lookName = activeScene.kind === 'scene' ? (sceneInProfile(scene, lookIdOf(activeScene.preset.id)) ?? activeScene.preset).name
    : running.map(k => EFFECT_LABELS[k].label).join(' + ');
  const status = !current ? 'Not on the desktop' : amount === 'off' ? 'Still picture' : stopped ? 'Paused' : `${lookName} · ${AMOUNT_LABELS[amount]}`;
  const openMain = () => { invoke('open_main_page', { page: 'home' }).catch(() => {}); };
  const resume = () => {
    if (!globalOn) invoke('set_global_effects', { enabled: true }).catch(() => {});
    invoke('set_global_pause', { paused: false }).catch(() => {});
  };
  return (
    <div className="qc-root open">
      <section className="qc-panel qc2 qc3" aria-label="Skypaw Quick Controls" style={season ? { ['--season' as string]: SEASON_UI[season].accent } : undefined}>
        <header className="qc-head">
          <IconAtmos className="qc-mark" size={18} />
          <span className="qc-title">Skypaw</span>
          <span className={`qc3-status${stopped && amount !== 'off' ? ' dim' : ''}`} aria-live="polite">{status}</span>
          <button className="qc-icon" onClick={() => setOpen(false)} aria-label="Close Quick Controls" title="Close"><IconClose size={12} /></button>
        </header>

        <div className="qc3-body">
          <div className="qc3-now">
            <div className="qc3-media">
              {current ? <Thumb w={current} onClick={openMain} />
                : <button className="qc-thumb big empty qc3-thumb" onClick={openMain}>Choose a look</button>}
              <button className="qc2-step left" onClick={() => send({ type: 'nextLook', dir: -1 })} aria-label="Previous look" title="Previous look"><IconChevronLeft size={13} /></button>
              <button className="qc2-step right" onClick={() => send({ type: 'nextLook', dir: 1 })} aria-label="Next look" title="Next look"><IconChevronRight size={13} /></button>
            </div>
            <div className="qc3-meta">
              <span className="qc3-wp-row">
                <span className="qc3-wp" title={current?.title}>{current?.title ?? 'Nothing on the desktop'}</span>
                {current && (
                  <button className={`qc3-fav${isFav ? ' on' : ''}`} aria-pressed={isFav} onClick={() => send({ type: 'favorite', id: current.id, on: !isFav })}
                    aria-label={isFav ? `Remove ${current.title} from favorites` : `Add ${current.title} to favorites`} title={isFav ? 'Remove from favorites' : 'Add to favorites'}>
                    {isFav ? <IconHeartFilled size={14} /> : <IconHeart size={14} />}
                  </button>
                )}
              </span>
              <span className="qc3-hint">{weatherLine ?? (season ? `Arrows: more ${SEASON_DEFS[season].name.toLowerCase()} looks` : 'Arrows: more looks')}</span>
            </div>
          </div>

          <div className="qc3-label" id="qc3-season">Season</div>
          <div className="qc3-seasons" role="radiogroup" aria-labelledby="qc3-season">
            {SEASON_KEYS.map(s => {
              const U = SEASON_UI[s];
              return (
                <button key={s} role="radio" aria-checked={season === s} className={season === s ? 'on' : ''}
                  style={{ ['--chip' as string]: U.accent }} title={`Put on a ${SEASON_DEFS[s].name.toLowerCase()} look`}
                  onClick={() => send({ type: 'season', id: s })}>
                  <U.Icon size={12} />{SEASON_DEFS[s].name}
                </button>
              );
            })}
          </div>

          <div className="qc3-label" id="qc3-amount">Amount</div>
          <div className="qc-seg qc3-amount" role="radiogroup" aria-labelledby="qc3-amount">
            {AMOUNTS.map(a => (
              <button key={a} role="radio" aria-checked={amount === a} className={amount === a ? 'on' : ''} disabled={!current}
                onClick={() => send({ type: 'amount', amount: a })}>{AMOUNT_LABELS[a]}</button>
            ))}
          </div>

          <div className="qc3-actions">
            <button className="qc2-primary" disabled={!stopped && amount === 'off'}
              onClick={() => (stopped ? resume() : invoke('set_global_pause', { paused: true }).catch(() => {}))}
              aria-pressed={stopped} title={stopped ? 'Resume the effects' : 'Pause the effects'}>
              {stopped ? <><IconPlay size={14} /> Resume</> : <><IconPause size={14} /> Pause</>}
            </button>
            {snowOn ? (
              <button className={`qc2-secondary qc3-play${playWithSnow ? ' on' : ''}`} aria-pressed={playWithSnow}
                title="Move through settled snow to sweep it; press and hold on a drift to roll a snowball"
                onClick={() => send({ type: 'effectPatch', key: 'snow', patch: { snowCursorPlay: !playWithSnow } })}>
                <IconSnowball size={14} /> Play with snow
              </button>
            ) : <span className="qc3-slot" aria-hidden />}
          </div>

          {(() => {
            const line = quickUpdateLine(update);
            if (!line) return <button className="qc3-open" onClick={openMain}><IconOpenWindow size={14} /> Open Skypaw</button>;
            return (
              <div className="qc3-foot">
                <button className="qc3-open" onClick={openMain} aria-label="Open Skypaw" title="Open Skypaw"><IconOpenWindow size={14} /></button>
                <span className="qc3-update-line" aria-live="polite">{line.text}</span>
                {line.button && (
                  <button className="qc3-update" onClick={() => { emitTo('main', UPDATE_ACTION_EVENT, { type: 'go' }).catch(() => {}); }}>{line.button}</button>
                )}
              </div>
            );
          })()}
        </div>
      </section>
    </div>
  );
}

