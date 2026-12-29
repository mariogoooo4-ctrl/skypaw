import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { invoke } from '@tauri-apps/api/core';
import './App.css';
import './hub.css';
import { wallpapers, thumbOf } from './data/wallpapers';
import { loadLibrary, persistLibrary, type LibraryAPI } from './data/libraryState';
import * as lib from './data/libraryState';
import {
  EffectsState, EffectConfig, EffectKey,
  Preset, SavedConfig,
  loadState, persistState,
  loadSavedConfigs, persistSavedConfigs,
  stateFromPreset, normalizeEffects, EFFECT_KEYS,
  SnowPlaySettings,
  loadSnowPlaySettings, persistSnowPlaySettings,
} from './data/effectsState';
import SeasonRail from './components/SeasonRail';
import Browse from './components/Browse';
import DetailsSheet from './components/DetailsSheet';
import Settings from './components/Settings';
import Sheet from './components/Sheet';
import UndoToast, { type ToastData } from './components/UndoToast';
import UpdateBanner from './components/UpdateBanner';
import LockScreenOffer from './components/LockScreenOffer';
import Onboarding from './components/Onboarding';
import { firstRunOf, markOnboarded, markWelcomeStarted } from './data/onboarding';
import PageBoundary from './components/PageBoundary';
import {
  SNOW_PLAY_EVENT, SnowPlayModePayload, useTauriEvent,
  loadDiagnosticsPref, persistDiagnosticsPref,
  EFFECTS_STATE_EVENT, type EffectsStatePayload, type AppSettingsSnapshot,
} from './data/overlaySync';
import {
  QUICK_ACTION_EVENT, NAVIGATE_EVENT, isQuickAction, reduceEffects, reduceSnowPlay,
  loadQuickUi, persistQuickUi, type QuickAction, type QuickUiPrefs,
} from './data/quickActions';
import { setDesktopWallpaper, stopDesktopWallpaper, restoreDesktopWallpaper, ensureDesktopLayer } from './data/desktopWallpaper';
import { desktopLayerWanted, overlayWanted } from './ambient/layers';
import { readDesktopConfig } from './data/desktopState';
import { sceneProfileFor } from './scene/wallpaperScene';
import { sceneInProfile, type SceneProfile } from './scene/profiles';
import { isHiddenLook, lookForWallpaper, lookIdOf, migrateSelection, visibleLooks } from './scene/looks';
import { amountOf, applyAmount, loadAmount, persistAmount, type Amount, type AmountLevel } from './data/amount';
import { addMix, defaultMixName, mixWallpaper } from './data/mixes';
import { stepWallpaper } from './data/wallpaperStep';
import { shortError, verifyDesktop } from './data/applyVerify';
import { enforceScene, applyScenePreset as applyScenePresetTo } from './scene/enforce';
import {
  loadSceneSelection, persistSceneSelection, selectScene, syncSelection, activeSceneOf,
  resolveWallpaperSwitch, type SceneSelection,
} from './scene/sceneState';
import { loadPerfMode, persistPerfMode, type PerfMode } from './engine/performance';
import {
  loadSeasonState, persistSeasonState, planSeasonInLibrary, recordWallpaper, resetSeason, currentSeason,
  seasonWallpaperInLibrary, seasonOfWallpaper, type SeasonKey, type SeasonState,
} from './scene/seasonExperience';
import { toNavPage } from './data/navigation';
import type { EffectsAPI } from './data/appTypes';
import { createPendingGate } from './data/pendingGate';
import { IS_MAC, TEXT } from './data/platform';
import './library.css';
import WallpaperCreator, { type CreatorStart } from './components/WallpaperCreator';
import { useUserLibrary, commitUserLibrary, reconcileUserLibrary, purgeTrash, userLibrary as currentUserLibrary, TRASH_GRACE_MS } from './data/userLibraryStore';
import { moveUserWallpaper, restoreUserWallpaper, trashUserWallpaper } from './data/userWallpapers';
import { acceptTypes, looksLikeImage } from './data/imagePipeline';
import BulkAddSheet, { type BulkResult } from './components/BulkAddSheet';
import { restoreMany, trashMany } from './data/userBulk';
import { CARD_DRAG_TYPE } from './components/LookCard';
import { loadRecentScenes, persistRecentScenes, pushRecentScene, type RecentScene } from './data/recentScenes';
import { useLockScreenSync } from './hooks/useLockScreenSync';
import { useWeatherMatch } from './hooks/useWeatherMatch';
import { nextRegion, type ShellView } from './data/shellView';
import { seasonCounts } from './data/seasonFilter';
import { calendarSeason } from './data/hubFacets';
import './shell.css';

// Store types live in data/appTypes.ts (no App.tsx ↔ component import cycle); re-exported for existing imports.
export type { Page, EffectsAPI, SeasonAPI } from './data/appTypes';

/** Wallpaper whose scene profile applies: the ATMOS wallpaper on the desktop, if any. */
function sceneWallpaperId(): string | null {
  const c = readDesktopConfig();
  return c.active ? c.wallpaperId : null;
}

/** Every wallpaper id of the library now (the user's own pictures come and go). */
const availableIds = (): ReadonlySet<string> => new Set(wallpapers.map(w => w.id));
const titleOf = (id: string | null | undefined) => wallpapers.find(w => w.id === id)?.title ?? 'This picture';

/** A sheet over Browse (RC8): Settings, or a wallpaper's details. */
type SheetState = null | { kind: 'settings'; focus?: 'weather' | 'finetune' | 'updates' } | { kind: 'details'; id: string; newCollection?: boolean } | { kind: 'creator'; start: CreatorStart } | { kind: 'bulk'; files: File[]; skipped: number };

/** What Undo brings back after a look was applied (RC8). */
interface UndoSnapshot { wallpaperId: string | null; effects: EffectsState; selection: SceneSelection; season: SeasonState }

function App() {
  // RC8: Settings and Details are sheets over Browse. Direction 2 (season rail + player bar, the owner's
  // choice in 2026-12): the rail opens a view (All looks, a season, Favorites, My wallpapers, My mixes);
  // its search replaces the view.
  const [sheet, setSheet] = useState<SheetState>(null);
  const [search, setSearch] = useState('');
  const [view, setView] = useState<ShellView>('all');
  const [toast, setToast] = useState<ToastData | null>(null);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const showToast = useCallback((t: Omit<ToastData, 'id'>) => setToast({ ...t, id: Date.now() + Math.random() }), []);
  // RC8 first run: read before any store writes its key (a fresh install has none of them).
  const [firstRun] = useState(firstRunOf);
  const [welcome, setWelcome] = useState(firstRun === 'welcome');
  useEffect(() => {
    if (firstRun === 'welcome') { markWelcomeStarted(); return; }
    if (firstRun !== 'upgrade') return;
    markOnboarded();
    showToast({ text: 'Skypaw got simpler! Fine-tuning now lives in Settings › Fine-tune.', mascot: true, timeout: 12_000,
      action: { label: 'Show me', run: () => setSheet({ kind: 'settings' }) } });
  }, [firstRun, showToast]);
  const finishWelcome = useCallback(() => { markOnboarded(); setWelcome(false); }, []);
  // The wallpaper on the desktop is the one featured on launch.
  const [featuredId, setFeaturedId] = useState<string>(() => readDesktopConfig().wallpaperId ?? 'cherry-blossom-lake');
  const appRef = useRef<HTMLDivElement>(null);
  const mainRef = useRef<HTMLElement>(null);

  // ── My wallpapers (src/data/userLibraryStore.ts): this window is the only writer ──
  const userLib = useUserLibrary();
  useEffect(() => { reconcileUserLibrary().catch(() => {}); }, []);

  // ── Library state ──────────────────────────────────────────────────────────
  // Built-in collections are offered only when their wallpapers exist in this build (RC2).
  const [libState, setLibState] = useState(() => loadLibrary(undefined, new Set(wallpapers.map(w => w.id))));
  useEffect(() => { persistLibrary(libState); }, [libState]);

  // ── Effects state (lifted from AnimatedWallpaperPreview) ──────────────────
  // ── Scene profile (wallpaper-based) ──────────────────────────────────────
  const [sceneWallpaper, setSceneWallpaper] = useState<string | null>(sceneWallpaperId);
  // Wallpaper changes still queued: the 5 s desktop-config poll must not read the
  // config before they wrote it (it would flip the profile back; see pendingGate.ts).
  const [wallpaperGate] = useState(createPendingGate);
  const scene = sceneProfileFor(sceneWallpaper);
  useLockScreenSync(sceneWallpaper);   // Settings › Lock screen: the desktop's wallpaper, still, on the lock screen
  const sceneRef = useRef(scene);
  sceneRef.current = scene;

  // The ONE settings store. Every write (pages, Quick Controls, presets,
  // seasons, saved configs) passes through enforceScene: only effects that are
  // compatible with the wallpaper's scene, in an allowed combination and within
  // its budget, can be enabled.
  const [effectsState, setRawEffects] = useState<EffectsState>(() => enforceScene(loadState(), null, sceneProfileFor(sceneWallpaperId())));
  const setEffectsState = useCallback((u: EffectsState | ((prev: EffectsState) => EffectsState)) => {
    setRawEffects(prev => {
      const next = typeof u === 'function' ? u(prev) : u;
      if (next === prev) return prev;
      return enforceScene(normalizeEffects(next), prev, sceneRef.current);
    });
  }, []);
  const effectsRef = useRef(effectsState);
  effectsRef.current = effectsState;
  useWeatherMatch(effectsState, scene, setRawEffects);   // Settings › Match the weather outside (data/weatherEffects.ts)
  // RC8: the tray's "Play with snow" check mark follows the snow effect's cursor play.
  const playWithSnow = effectsState.snow.snowCursorPlay !== false;
  useEffect(() => { invoke('set_tray_snow_play', { checked: playWithSnow }).catch(() => {}); }, [playWithSnow]);

  // ── Scene selection (Scene Engine) ─────────────────────────────────────────
  // Which scene is running is derived from the effects; the user's choice is
  // remembered (needed when two scenes use the same effects, and per profile
  // for returning to a wallpaper). Persisted for the other windows/restarts.
  // RC8: a stored Blizzard / Downpour choice is the Snow / Night Rain look (shown at Heavy while it runs).
  const [sceneSel, setSceneSel] = useState<SceneSelection>(() => migrateSelection(loadSceneSelection()).selection);
  const sceneSelRef = useRef(sceneSel);
  sceneSelRef.current = sceneSel;
  useEffect(() => { setSceneSel(prev => syncSelection(prev, effectsState, scene)); }, [effectsState, scene]);
  useEffect(() => { persistSceneSelection(sceneSel); }, [sceneSel]);
  const activeScene = activeSceneOf(effectsState, scene, sceneSel.selected);

  // Wallpaper changed → resolve what is running against the new profile:
  // kept if allowed there, otherwise replaced by that profile's last-used or
  // default scene (or trimmed, for the open profile). Nothing starts when
  // nothing was running.
  const prevProfileRef = useRef(scene);
  useEffect(() => {
    const from = prevProfileRef.current;
    prevProfileRef.current = scene;
    if (from.id === scene.id) return;
    const r = resolveWallpaperSwitch(effectsRef.current, sceneSelRef.current, from, scene);
    if (r.effects !== effectsRef.current) setRawEffects(r.effects);
    if (r.selection !== sceneSelRef.current) setSceneSel(r.selection);
  }, [scene]);

  // ── Season-first experience (TASK 050) ──────────────────────────────────────
  const [seasonState, setSeasonState] = useState<SeasonState>(() => {
    const s = loadSeasonState();
    const w = sceneWallpaperId();
    return w ? recordWallpaper(s, w) : s;
  });
  useEffect(() => { persistSeasonState(seasonState); }, [seasonState]);
  const seasonStateRef = useRef(seasonState);
  seasonStateRef.current = seasonState;
  const [recentScenes, setRecentScenes] = useState<RecentScene[]>(loadRecentScenes);
  useEffect(() => { persistRecentScenes(recentScenes); }, [recentScenes]);
  // Remember the running scene with its wallpaper (Home: recently used scenes).
  useEffect(() => {
    if (activeScene.kind !== 'scene' || !sceneWallpaper) return;
    const id = activeScene.preset.id;
    setRecentScenes(prev => pushRecentScene(prev, sceneWallpaper, id, Date.now()));
  }, [activeScene.kind === 'scene' ? activeScene.preset.id : null, sceneWallpaper]); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Amount (RC8): the level chosen last carries over to the next look ('atmos-amount'). ──
  const [amountPref, setAmountPref] = useState<AmountLevel | null>(loadAmount);
  const amountRef = useRef(amountPref);
  amountRef.current = amountPref;
  const amount: Amount = amountOf(effectsState);

  // Global on / pause (owned by Rust; the tray and Quick Controls change it too).
  const [playback, setPlayback] = useState({ enabled: true, paused: false });
  const playbackRef = useRef(playback);
  playbackRef.current = playback;
  // A tray / Quick Controls change that arrives before the start-up snapshot is newer
  // than that snapshot: once an event has been seen, the snapshot is ignored.
  const playbackEventSeen = useRef(false);
  useTauriEvent<EffectsStatePayload>(EFFECTS_STATE_EVENT, p => {
    playbackEventSeen.current = true;
    setPlayback(prev => (prev.enabled === p.enabled && prev.paused === p.paused ? prev : { enabled: p.enabled, paused: p.paused }));
  });
  useEffect(() => {
    invoke<AppSettingsSnapshot>('get_app_settings').then(s => {
      if (playbackEventSeen.current) return;
      setPlayback({ enabled: s.effectsEnabled, paused: s.effectsPaused });
      // RC8: "effects disabled" is no longer offered; an old disabled state becomes Paused (one state, one Resume).
      if (!s.effectsEnabled) {
        invoke('set_global_pause', { paused: true }).catch(() => {});
        invoke('set_global_effects', { enabled: true }).catch(() => {});
      }
    }).catch(() => {});
  }, []);
  /** Pause / resume. Resuming also turns a disabled state back on, so there is one "stop" idea. */
  const setPaused = useCallback((paused: boolean) => {
    if (!paused && !playbackRef.current.enabled) invoke('set_global_effects', { enabled: true }).catch(() => {});
    invoke('set_global_pause', { paused }).catch(() => {});
  }, []);
  const setEnabled = useCallback((enabled: boolean) => { invoke('set_global_effects', { enabled }).catch(() => {}); }, []);

  // ── Performance mode (read by the overlay and desktop layer via storage events) ──
  const [perfMode, setPerfModeState] = useState<PerfMode>(loadPerfMode);
  const setPerfMode = useCallback((m: PerfMode) => { setPerfModeState(m); persistPerfMode(m); }, []);
  const [savedConfigs, setSavedConfigs] = useState<SavedConfig[]>(loadSavedConfigs);
  const [snowPlayState, setSnowPlayState] = useState<SnowPlaySettings>(loadSnowPlaySettings);
  useEffect(() => { persistState(effectsState); }, [effectsState]);
  useEffect(() => { persistSavedConfigs(savedConfigs); }, [savedConfigs]);
  useEffect(() => { persistSnowPlaySettings(snowPlayState); }, [snowPlayState]);

  const [devDiagnostics, setDevDiagnostics] = useState<boolean>(loadDiagnosticsPref);
  useEffect(() => { persistDiagnosticsPref(devDiagnostics); }, [devDiagnostics]);

  // Push the complete overlay configuration to Rust on every change. Rust keeps
  // the latest copy (replayed to a restarted overlay) and forwards it as a
  // typed atmos://overlay-config event. The overlay never writes back, so no loop.
  useEffect(() => {
    invoke('sync_overlay_config', {
      effects: effectsState,
      snowPlay: snowPlayState,
      diagnostics: devDiagnostics,
    }).catch(() => {});
  }, [effectsState, snowPlayState, devDiagnostics]);

  // Snow Play Mode also changes the overlay's Win32 click-through style, which
  // only Rust can do. Rust is the source of truth for the mode itself.
  useEffect(() => {
    invoke('toggle_snow_play_mode', { enable: snowPlayState.enabled }).catch(() => {});
  }, [snowPlayState.enabled]);

  // Reflect mode changes made from the tray or the overlay's Exit button.
  // Equal values are ignored, so the echo of our own toggle ends here.
  useTauriEvent<SnowPlayModePayload>(SNOW_PLAY_EVENT, ({ enabled }) => {
    setSnowPlayState(prev => (prev.enabled === enabled ? prev : { ...prev, enabled }));
  });

  useEffect(() => {
    const handler = () => { appRef.current?.classList.toggle('atmos-hidden', document.hidden); };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }, []);

  // Bring back the desktop wallpaper layer if it was running when ATMOS closed.
  useEffect(() => { restoreDesktopWallpaper().catch(() => {}); }, []);

  // Atmospheric rain is drawn on the desktop layer (behind icons and windows):
  // make sure the layer runs while Rain is on (as a system backdrop if no ATMOS
  // wallpaper is active) and is removed again when it only existed for Rain.
  // Explorer can destroy the layer (it is a child of its WorkerW window); a
  // light 5 s check re-creates it, with a back-off if re-creation keeps failing.
  // Blossom Petals are drawn there too (TASK 044).
  const layerEffectsOn = desktopLayerWanted(effectsState);
  useEffect(() => {
    let failures = 0, nextTry = 0, disposed = false;
    const check = () => {
      if (disposed || Date.now() < nextTry) return;
      ensureDesktopLayer(layerEffectsOn)
        .then(() => { failures = 0; })
        .catch(() => { failures++; nextTry = Date.now() + Math.min(300_000, 5_000 * 2 ** failures); });
    };
    check();
    const id = setInterval(() => { check(); if (wallpaperGate.idle()) setSceneWallpaper(sceneWallpaperId()); }, 5000);
    return () => { disposed = true; clearInterval(id); };
  }, [layerEffectsOn, wallpaperGate]);

  // ── Floating Quick Controls ────────────────────────────────────────────────
  const [quickUi, setQuickUi] = useState<QuickUiPrefs>(loadQuickUi);
  useEffect(() => {
    // Merge: the Quick Controls window owns position/open state in the same key.
    const cur = loadQuickUi();
    if (cur.enabled !== quickUi.enabled) persistQuickUi({ ...cur, enabled: quickUi.enabled });
    invoke(quickUi.enabled ? 'show_quick_controls' : 'hide_quick_controls').catch(() => {});
  }, [quickUi.enabled]);

  // Intents from Quick Controls / the overlay toolbar. This window is the only
  // writer of settings; reducers return the same object for no-ops (no loops).
  const selectDesktopWallpaper = useCallback((id: string) => {
    setFeaturedId(id);
    setSeasonState(prev => recordWallpaper(prev, id));
    setLibState(prev => lib.addRecentlyViewed(prev, id));
    wallpaperGate.begin();
    // RC1: the returned promise rejects with the Rust error so the wallpaper detail can show it.
    // It already has a handler here, so callers that ignore it cause no unhandled rejection.
    const done = setDesktopWallpaper(id);
    done.catch(() => {}).finally(() => { if (wallpaperGate.end()) setSceneWallpaper(sceneWallpaperId()); });
    setSceneWallpaper(id);
    return done;
  }, [wallpaperGate]);
  // RC1: stopping goes through the store too, so the scene profile follows at once (not on the next 5 s poll).
  const stopWallpaper = useCallback(async () => {
    wallpaperGate.begin();
    try { await stopDesktopWallpaper(); }
    finally { if (wallpaperGate.end()) setSceneWallpaper(sceneWallpaperId()); }
  }, [wallpaperGate]);
  useTauriEvent<unknown>(QUICK_ACTION_EVENT, raw => {
    if (!isQuickAction(raw)) return;
    const a: QuickAction = raw;
    if (a.type === 'wallpaper') { selectDesktopWallpaper(a.id); return; }
    if (a.type === 'snowPlay') { setSnowPlayState(prev => reduceSnowPlay(prev, a)); return; }
    if (a.type === 'scenePreset') {
      // An older Quick Controls may still ask for Blizzard / Downpour: that is the base look at Heavy.
      applyScenePreset(lookIdOf(a.id));
      if (isHiddenLook(a.id)) setAmount('heavy');
      return;
    }
    if (a.type === 'sceneOff') { turnOffScene(); return; }
    if (a.type === 'season') { selectSeason(a.id); return; }
    if (a.type === 'amount') { setAmount(a.amount); return; }
    if (a.type === 'nextLook') { nextLook(a.dir); return; }
    if (a.type === 'favorite') { setLibState(prev => (prev.favorites.includes(a.id) === a.on ? prev : lib.toggleFavorite(prev, a.id))); return; }
    setEffectsState(prev => reduceEffects(prev, a));
  });
  // Old page names (seasons, wallpapers, effects, collection) open Browse; 'settings' opens the Settings sheet.
  useTauriEvent<string>(NAVIGATE_EVENT, page => {
    const p = toNavPage(page);
    if (!p) return;
    setSearch('');
    setSheet(p === 'settings' ? { kind: 'settings' } : null);
  });

  // ── Overlay window lifecycle ───────────────────────────────────────────────
  // The overlay (a full-screen window with its own WebView2 renderer) runs only
  // while an effect that needs it is on: Snow, Rain, Autumn Leaves, or Snow Play.
  // Petals, Pollen, Fireflies and Starfall alone are drawn on the desktop layer (TASK 050).
  const needsOverlay = overlayWanted(effectsState) || snowPlayState.enabled;
  const overlayOpenRef = useRef(false);
  useEffect(() => {
    if (needsOverlay && !overlayOpenRef.current) {
      overlayOpenRef.current = true;
      invoke('start_weather_overlay').catch(() => { overlayOpenRef.current = false; });
    } else if (!needsOverlay && overlayOpenRef.current) {
      overlayOpenRef.current = false;
      invoke('stop_weather_overlay').catch(() => {});
    }
  }, [needsOverlay]);

  // ── Library callbacks ──────────────────────────────────────────────────────
  const toggleFavorite = useCallback((id: string) => setLibState(prev => lib.toggleFavorite(prev, id)), []);
  const addRecentlyViewed = useCallback((id: string) => setLibState(prev => lib.addRecentlyViewed(prev, id)), []);
  const createCollection = useCallback((name: string) => setLibState(prev => lib.createCollection(prev, name, Date.now())), []);
  const deleteCollection = useCallback((id: string) => setLibState(prev => lib.deleteCollection(prev, id)), []);
  const renameCollection = useCallback((id: string, name: string) => setLibState(prev => lib.renameCollection(prev, id, name)), []);
  const addToCollection = useCallback((collectionId: string, wallpaperId: string) => setLibState(prev => lib.addToCollection(prev, collectionId, wallpaperId)), []);
  const removeFromCollection = useCallback((collectionId: string, wallpaperId: string) => setLibState(prev => lib.removeFromCollection(prev, collectionId, wallpaperId)), []);
  const moveInCollection = useCallback((collectionId: string, wallpaperId: string, to: number) => setLibState(prev => lib.moveInCollection(prev, collectionId, wallpaperId, to)), []);

  const library: LibraryAPI = {
    ...libState,
    toggleFavorite, addRecentlyViewed, createCollection,
    deleteCollection, renameCollection, addToCollection, removeFromCollection, moveInCollection,
  };

  // ── Effects callbacks ──────────────────────────────────────────────────────
  const updateEffect = useCallback((key: EffectKey, patch: Partial<EffectConfig>) => {
    setEffectsState(prev => ({ ...prev, [key]: { ...prev[key], ...patch } }));
  }, []);

  const applyPreset = useCallback((preset: Preset) => {
    setEffectsState(stateFromPreset(preset));
  }, []);

  const saveConfig = useCallback((name: string) => {
    setSavedConfigs(prev => [
      { id: Date.now().toString(), name, state: JSON.parse(JSON.stringify(effectsState)), createdAt: Date.now() },
      ...prev,
    ]);
  }, [effectsState]);

  /** RC8: the carried-over Amount level on top of a look (same object when nothing changes). */
  const withLevel = (s: EffectsState, profile: SceneProfile, level: AmountLevel | null): EffectsState => {
    if (!level) return s;
    const a = applyAmount(s, level);
    return a === s ? s : enforceScene(a, s, profile);
  };

  // Only a scene of the current wallpaper's profile can be applied.
  const applyScenePreset = useCallback((presetId: string) => {
    const profile = sceneRef.current;
    const preset = profile.presets.find(p => p.id === presetId);
    if (!preset) return;
    setSceneSel(prev => selectScene(prev, profile, preset.id));
    setRawEffects(prev => withLevel(applyScenePresetTo(prev, preset, profile), profile, amountRef.current));
  }, []);

  // Wallpaper + scene in one step (wallpaper detail): the scene is applied against the
  // target wallpaper's profile, so the wallpaper-switch resolution then keeps it.
  const applyWallpaperScene = useCallback((wallpaperId: string, sceneId: string) => {
    const target = sceneProfileFor(wallpaperId);
    const preset = target.presets.find(p => p.id === sceneId);
    if (!preset) return;
    if (wallpaperId !== sceneWallpaperId()) selectDesktopWallpaper(wallpaperId);
    setSceneSel(prev => selectScene(prev, target, preset.id));
    setRawEffects(prev => applyScenePresetTo(prev, preset, target));
  }, [selectDesktopWallpaper]);

  // Season selection: wallpaper + scene in one step. The scene is applied against the
  // target wallpaper's profile (like applyWallpaperScene), so the wallpaper-switch
  // resolution keeps it; everything that does not belong to the season stops.
  const selectSeason = useCallback((season: SeasonKey) => {
    const plan = planSeasonInLibrary(season, { state: seasonStateRef.current, selection: sceneSelRef.current, effects: effectsRef.current }, wallpapers);
    if (!plan) return;
    if (plan.wallpaperId !== sceneWallpaperId()) selectDesktopWallpaper(plan.wallpaperId);
    setSeasonState(recordWallpaper(plan.state, plan.wallpaperId));
    setSceneSel(plan.selection);
    setRawEffects(plan.effects);
  }, [selectDesktopWallpaper]);
  const resetSeasonToDefault = useCallback((season: SeasonKey) => {
    const r = resetSeason(season, seasonStateRef.current, sceneSelRef.current);
    seasonStateRef.current = r.state; sceneSelRef.current = r.selection;
    setSeasonState(r.state); setSceneSel(r.selection);
    selectSeason(season);
  }, [selectSeason]);
  const seasonWallpaperFor = useCallback((season: SeasonKey) => seasonWallpaperInLibrary(season, seasonState, wallpapers), [seasonState]);

  const turnOffScene = useCallback(() => {
    setRawEffects(prev => {
      if (!EFFECT_KEYS.some(k => prev[k].enabled)) return prev;
      const out = { ...prev };
      for (const k of EFFECT_KEYS) if (out[k].enabled) out[k] = { ...out[k], enabled: false };
      return out;
    });
  }, []);

  const renameConfig = useCallback((id: string, name: string) => {
    setSavedConfigs(prev => prev.map(c => c.id === id ? { ...c, name } : c));
  }, []);

  const deleteConfig = useCallback((id: string) => {
    setSavedConfigs(prev => prev.filter(c => c.id !== id));
  }, []);

  const updateSnowPlay = useCallback((patch: Partial<SnowPlaySettings>) => {
    setSnowPlayState(prev => ({ ...prev, ...patch }));
  }, []);

  // ── RC8: looks, Amount, Undo, mixes ──────────────────────────────────────────
  /** The look a wallpaper's card starts (the user's last look for its profile, else its season's, else the default). */
  const lookFor = useCallback((wallpaperId: string) => lookForWallpaper(wallpaperId, sceneProfileFor(wallpaperId), sceneSel), [sceneSel]);

  const snapshot = (): UndoSnapshot => ({
    wallpaperId: sceneWallpaperId(), effects: effectsRef.current, selection: sceneSelRef.current, season: seasonStateRef.current,
  });
  const restore = useCallback((snap: UndoSnapshot) => {
    const now = sceneWallpaperId();
    if (snap.wallpaperId && snap.wallpaperId !== now) selectDesktopWallpaper(snap.wallpaperId).catch(() => {});
    else if (!snap.wallpaperId && now) stopWallpaper().catch(() => {});
    sceneSelRef.current = snap.selection;
    setSceneSel(snap.selection);
    setRawEffects(snap.effects);
    setSeasonState(snap.season);
  }, [selectDesktopWallpaper, stopWallpaper]);

  /**
   * Put a wallpaper on the desktop with one of its looks (its remembered look when none is
   * given) and the carried-over Amount. Returns null when nothing would change.
   */
  const applyLook = useCallback((wallpaperId: string, lookId?: string): Promise<unknown> | null => {
    const target = sceneProfileFor(wallpaperId);
    // The user's own wallpapers start with the effects chosen in the creator, at their own amounts; "No effects" stops the effects.
    const own = currentUserLibrary().items.find(w => w.id === wallpaperId);
    const ownLook = !lookId && own?.effects.length ? sceneInProfile(target, target.defaultScene) : null;
    const preset = lookId ? sceneInProfile(target, lookIdOf(lookId)) : ownLook ?? lookForWallpaper(wallpaperId, target, sceneSelRef.current);
    const onDesktop = sceneWallpaperId() === wallpaperId;
    const running = activeSceneOf(effectsRef.current, target, sceneSelRef.current.selected);
    if (onDesktop && (!preset || (running.kind === 'scene' && running.preset.id === preset.id))) return null;
    const done = onDesktop ? Promise.resolve() : selectDesktopWallpaper(wallpaperId);
    if (own && !own.effects.length && !lookId) turnOffScene();
    if (preset) {
      setSceneSel(prev => selectScene(prev, target, preset.id));
      setRawEffects(prev => withLevel(applyScenePresetTo(prev, preset, target), target, ownLook ? null : amountRef.current));
    }
    return done;
  }, [selectDesktopWallpaper, turnOffScene]);

  /** A card / Apply click: the look goes on the desktop at once, with an Undo toast (or Skypaw's error line). */
  const handleApply = useCallback((wallpaperId: string, lookId?: string) => {
    const before = snapshot();
    const changesWallpaper = before.wallpaperId !== wallpaperId;
    const p = applyLook(wallpaperId, lookId);
    if (!p) return;
    if (!changesWallpaper) return;   // a look of the picture already on the desktop: the hero shows it at once
    setApplyingId(wallpaperId);
    const failed = (why: string) => showToast({
      text: TEXT.applyFailed(why), mascot: true, timeout: 12_000,
      action: { label: 'Try again', run: () => handleApplyRef.current(wallpaperId, lookId) },
    });
    // RC1 rule kept: the layer state is read back before saying it worked (a newer apply ends the check).
    p.then(() => verifyDesktop(wallpaperId, () => sceneWallpaperId() !== wallpaperId))
      .then(r => {
        if (r === 'superseded') return;
        if (r === 'failed') failed('the wallpaper did not appear on the desktop');
        else showToast({ text: `${titleOf(wallpaperId)} is on your desktop`, action: { label: 'Undo', run: () => restore(before) } });
      })
      .catch(e => failed(shortError(e)))
      .finally(() => setApplyingId(cur => (cur === wallpaperId ? null : cur)));
  }, [applyLook, restore, showToast]);
  const handleApplyRef = useRef(handleApply);
  handleApplyRef.current = handleApply;

  /** Amount: Off turns the look off; a level is remembered and applied (starting the look when nothing runs). */
  const setAmount = useCallback((a: Amount) => {
    if (a === 'off') { turnOffScene(); return; }
    amountRef.current = a;
    setAmountPref(a);
    persistAmount(a);
    const profile = sceneRef.current;
    if (!EFFECT_KEYS.some(k => effectsRef.current[k].enabled)) {
      const wid = sceneWallpaperId();
      const preset = wid ? lookForWallpaper(wid, profile, sceneSelRef.current) : null;
      if (!preset) return;
      setSceneSel(prev => selectScene(prev, profile, preset.id));
      setRawEffects(prev => withLevel(applyScenePresetTo(prev, preset, profile), profile, a));
      return;
    }
    setRawEffects(prev => withLevel(prev, profile, a));
  }, [turnOffScene]);

  /** Next / previous look in the current season (Quick Controls ◀ ▶, tray "Next look"). */
  const nextLook = useCallback((dir: 1 | -1) => {
    const id = stepWallpaper(wallpapers.map(w => ({ id: w.id, hasPicture: !!thumbOf(w) })), sceneWallpaperId() ?? featuredId, dir, seasonOfWallpaper);
    if (id) handleApplyRef.current(id);
  }, [featuredId]);

  /** Save this mix: the picture and its effects, first in My mixes. */
  const saveMix = useCallback((name: string) => {
    setSavedConfigs(prev => addMix(prev, name, effectsRef.current, sceneWallpaperId(), Date.now()));
    showToast({ text: `Saved “${name}” in My mixes` });
  }, [showToast]);

  /** Apply a mix: its picture (if it recorded one) and its effects, validated for that picture. */
  const applyMix = useCallback((config: SavedConfig) => {
    const before = snapshot();
    const wid = mixWallpaper(config, availableIds()) ?? sceneWallpaperId();
    const target = sceneProfileFor(wid);
    if (wid && wid !== sceneWallpaperId()) selectDesktopWallpaper(wid).catch(() => {});
    setRawEffects(prev => {
      const next = enforceScene(normalizeEffects(config.state), prev, target);
      return next;
    });
    showToast({ text: `${config.name} is on your desktop`, action: { label: 'Undo', run: () => restore(before) } });
  }, [selectDesktopWallpaper, restore, showToast]);

  const deleteMixWithUndo = useCallback((id: string) => {
    const list = savedConfigs;
    const i = list.findIndex(c => c.id === id);
    if (i < 0) return;
    const removed = list[i];
    setSavedConfigs(prev => prev.filter(c => c.id !== id));
    showToast({ text: `Deleted “${removed.name}”`, action: { label: 'Undo', run: () => setSavedConfigs(prev => prev.some(c => c.id === id) ? prev : [...prev.slice(0, i), removed, ...prev.slice(i)]) } });
  }, [savedConfigs, showToast]);

  const deleteCollectionWithUndo = useCallback((id: string) => {
    const i = libState.collections.findIndex(c => c.id === id);
    if (i < 0) return;
    const removed = libState.collections[i];
    setLibState(prev => lib.deleteCollection(prev, id));
    showToast({ text: `Deleted the collection “${removed.name}”`, action: { label: 'Undo', run: () => setLibState(prev => prev.collections.some(c => c.id === id) ? prev : { ...prev, collections: [...prev.collections.slice(0, i), removed, ...prev.collections.slice(i)] }) } });
  }, [libState.collections, showToast]);

  const newCollectionWith = useCallback((name: string, wallpaperId: string) => {
    setLibState(prev => {
      const next = lib.createCollection(prev, name, Date.now());
      return lib.addToCollection(next, next.collections[0].id, wallpaperId);
    });
    showToast({ text: `Added ${titleOf(wallpaperId)} to “${name}”` });
  }, [showToast]);

  // ── My wallpapers: add (picker, drop), edit, delete with Undo, reorder ──
  const libRef = useRef(libState);
  libRef.current = libState;
  const fileInput = useRef<HTMLInputElement>(null);
  const [dropping, setDropping] = useState(false);
  const dragDepth = useRef(0);
  const openPicker = useCallback(() => fileInput.current?.click(), []);
  const importFiles = useCallback(async (files: File[]) => {
    const pics = files.filter(looksLikeImage);
    if (!pics.length) {
      if (files.length) showToast({ text: 'Those files aren’t pictures I can use. Try a JPEG, PNG or WebP.', mascot: true });
      return;
    }
    if (pics.length === 1) { setSheet({ kind: 'creator', start: { mode: 'photo', file: pics[0] } }); return; }
    // Several: review them first (suggested season, effects and tags; BulkAddSheet.tsx).
    setSheet({ kind: 'bulk', files: pics, skipped: files.length - pics.length });
  }, [showToast]);
  const onBulkDone = useCallback((r: BulkResult) => {
    setSheet(null);
    const first = r.added[0];
    const n = r.added.length;
    const more = [r.stopped && r.notAdded ? `stopped, ${r.notAdded} not added` : '', r.failed ? `${r.failed} couldn’t be opened` : ''].filter(Boolean).join('; ');
    if (!n) { showToast({ text: more ? `Nothing added (${more}).` : 'Nothing added.', mascot: true }); return; }
    showToast({ text: `Added ${n} ${n === 1 ? 'wallpaper' : 'wallpapers'} to My wallpapers${more ? ` (${more})` : ''}`, action: { label: 'Put the first on', run: () => handleApplyRef.current(first) } });
  }, [showToast]);
  const editUserWallpaper = useCallback((id: string) => setSheet({ kind: 'creator', start: { mode: 'edit', id } }), []);
  const moveUser = useCallback((id: string, to: number) => commitUserLibrary(moveUserWallpaper(currentUserLibrary(), id, to)), []);
  const deleteUserWallpaper = useCallback((id: string) => {
    if (id === sceneWallpaperId()) { showToast({ text: 'That picture is on your desktop. Put another look on first, then delete it.', mascot: true }); return; }
    const r = trashUserWallpaper(currentUserLibrary(), id, Date.now());
    if (!r.removed) return;
    const removed = r.removed, index = r.index, before = libRef.current;
    commitUserLibrary(r.lib);
    setLibState(prev => lib.forgetWallpaper(prev, id));
    setSheet(cur => (cur?.kind === 'details' && cur.id === id ? null : cur));
    // The files go once Undo is no longer offered (also at the next start if Skypaw closes first).
    setTimeout(() => { purgeTrash().catch(() => {}); }, TRASH_GRACE_MS + 1000);
    showToast({
      text: `Deleted “${removed.title}”`, action: { label: 'Undo', run: () => {
        if (!currentUserLibrary().trash.some(t => t.id === id)) { showToast({ text: 'Too late to undo: the picture is gone.', mascot: true }); return; }
        commitUserLibrary(restoreUserWallpaper(currentUserLibrary(), removed, index));
        setLibState(prev => lib.rememberWallpaper(prev, id, before));
      } },
    });
  }, [showToast]);
  /** Delete several with one Undo (My wallpapers › Select). The wallpaper on the desktop is skipped, and the toast says so. */
  const deleteUserWallpapers = useCallback((ids: string[]) => {
    const onDesktop = sceneWallpaperId();
    const r = trashMany(currentUserLibrary(), ids, Date.now(), onDesktop);
    const kept = r.skipped.includes(onDesktop ?? '') ? currentUserLibrary().items.find(w => w.id === onDesktop)?.title : undefined;
    if (!r.removed.length) {
      if (kept) showToast({ text: `“${kept}” is on your desktop, so I kept it. Put another look on first, then delete it.`, mascot: true });
      return;
    }
    const removed = r.removed, gone = removed.map(x => x.wallpaper.id), before = libRef.current;
    commitUserLibrary(r.lib);
    setLibState(prev => gone.reduce((s, id) => lib.forgetWallpaper(s, id), prev));
    setSheet(cur => (cur?.kind === 'details' && gone.includes(cur.id) ? null : cur));
    setTimeout(() => { purgeTrash().catch(() => {}); }, TRASH_GRACE_MS + 1000);
    const n = removed.length;
    showToast({
      text: `Deleted ${n === 1 ? `“${removed[0].wallpaper.title}”` : `${n} wallpapers`}${kept ? `; kept “${kept}”: it’s on your desktop` : ''}`,
      timeout: kept ? 10_000 : undefined,
      action: { label: 'Undo', run: () => {
        const back = restoreMany(currentUserLibrary(), removed);
        if (!back.restored) { showToast({ text: 'Too late to undo: the pictures are gone.', mascot: true }); return; }
        commitUserLibrary(back.lib);
        setLibState(prev => gone.reduce((s, id) => lib.rememberWallpaper(s, id, before), prev));
      } },
    });
  }, [showToast]);
  const onCreatorSaved = useCallback((id: string, apply: boolean, isNew: boolean) => {
    setSheet(null);
    if (apply) { handleApplyRef.current(id); return; }
    const w = currentUserLibrary().items.find(x => x.id === id);
    if (isNew && w) showToast({ text: `Added “${w.title}” to My wallpapers`, action: { label: 'Put on desktop', run: () => handleApplyRef.current(id) } });
    else if (w) showToast({ text: `Saved “${w.title}”` });
  }, [showToast]);
  const isFileDrag = (e: React.DragEvent) => [...e.dataTransfer.types].includes('Files') && ![...e.dataTransfer.types].includes(CARD_DRAG_TYPE);
  const dropHandlers = {
    onDragEnter: (e: React.DragEvent) => { if (!isFileDrag(e)) return; e.preventDefault(); dragDepth.current++; setDropping(true); },
    onDragOver: (e: React.DragEvent) => { if (!isFileDrag(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; },
    onDragLeave: (e: React.DragEvent) => { if (!isFileDrag(e)) return; dragDepth.current = Math.max(0, dragDepth.current - 1); if (!dragDepth.current) setDropping(false); },
    onDrop: (e: React.DragEvent) => {
      if (!isFileDrag(e)) return;
      e.preventDefault(); dragDepth.current = 0; setDropping(false);
      importFiles([...e.dataTransfer.files]);
    },
  };

  const effectsAPI: EffectsAPI = {
    state: effectsState, savedConfigs,
    updateEffect, applyPreset, saveConfig, loadConfig: applyMix, renameConfig, deleteConfig,
    lookFor,
    snowPlaySettings: snowPlayState,
    updateSnowPlay,
    scene, activeScene, applyScenePreset, turnOffScene,
    sceneWallpaperId: sceneWallpaper, applyWallpaperScene, selectWallpaper: selectDesktopWallpaper, stopWallpaper,
    seasons: {
      current: currentSeason(seasonState, sceneWallpaper), state: seasonState,
      select: selectSeason, resetToDefault: resetSeasonToDefault, wallpaperFor: seasonWallpaperFor,
    },
    playback: { ...playback, setPaused, setEnabled },
    recentScenes,
  };

  // ── Window ─────────────────────────────────────────────────────────────────
  const onSearch = (q: string) => {
    if (q.trim() && !search.trim()) mainRef.current?.scrollTo({ top: 0 });
    setSearch(q);
  };
  /** A rail item (or Ctrl/⌘ 0–5): that view, from its top; a search gives way to it. */
  const openView = useCallback((v: ShellView) => {
    setSearch('');
    setView(v);
    mainRef.current?.scrollTo({ top: 0 });
  }, []);
  // The rail's counts: pictures per season, favourites, the user's own pictures and mixes.
  const railCounts = useMemo(() => {
    const pics = wallpapers.filter(w => !!thumbOf(w));
    const ids = new Set(wallpapers.map(w => w.id));
    const c = seasonCounts(pics, id => seasonOfWallpaper(id));
    return { ...c, favorites: libState.favorites.filter(id => ids.has(id)).length, mine: userLib.items.length, mixes: savedConfigs.length };
  }, [userLib, libState.favorites, savedConfigs.length]);

  // F6 / Shift+F6 move between the three regions (the Windows convention): rail, content, player bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'F6' || e.ctrlKey || e.altKey || e.metaKey || document.querySelector('[aria-modal="true"]')) return;
      const regions = [document.querySelector<HTMLElement>('.srail'), mainRef.current, document.querySelector<HTMLElement>('.player-bar')]
        .filter((r): r is HTMLElement => !!r);
      const at = regions.findIndex(r => r.contains(document.activeElement));
      const to = regions[nextRegion(at, regions.length, e.shiftKey)];
      if (!to) return;
      e.preventDefault();
      const target = to === mainRef.current ? to
        : to.querySelector<HTMLElement>('[aria-current="page"]') ?? to.querySelector<HTMLElement>('button:not([disabled]), input, select, [tabindex]:not([tabindex="-1"])');
      target?.focus({ preventScroll: to !== mainRef.current });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  const current = wallpapers.find(w => w.id === sceneWallpaper) ?? null;
  const activeLook = activeScene.kind === 'scene' ? activeScene.preset : null;
  const mixName = defaultMixName(current?.title ?? null, activeLook?.name ?? null, savedConfigs);
  const details = sheet?.kind === 'details' ? wallpapers.find(w => w.id === sheet.id) ?? null : null;
  const detailsOnDesktop = !!details && details.id === sceneWallpaper;

  return (
    <div className="app app-rc8 app-shell" ref={appRef} {...dropHandlers}>
      <SeasonRail view={view} onView={openView} counts={railCounts} calendar={calendarSeason().season}
        query={search} onQueryChange={onSearch} onAddPicture={openPicker}
        onOpenSettings={focus => setSheet({ kind: 'settings', focus })} settingsOpen={sheet?.kind === 'settings'} />
      <main className="app-main" ref={mainRef} tabIndex={-1} aria-labelledby="view-title">
        <PageBoundary page="browse">
          <Browse search={search} view={view} onClearSearch={() => setSearch('')} onFineTune={() => setSheet({ kind: 'settings', focus: 'finetune' })} library={library} userLibrary={userLib} effectsAPI={effectsAPI} amount={amount} applyingId={applyingId} mixName={mixName}
            onApply={handleApply} onDetails={(id, o) => setSheet({ kind: 'details', id, newCollection: o?.newCollection })}
            onDeleteCollection={deleteCollectionWithUndo} onDeleteMix={deleteMixWithUndo} onAmount={setAmount} onSaveMix={saveMix}
            onAddPicture={openPicker} onEditUser={editUserWallpaper} onDeleteUser={deleteUserWallpaper} onMoveUser={moveUser}
            onDeleteUsers={deleteUserWallpapers} onNotify={showToast} onOpenView={setView} />
        </PageBoundary>
      </main>
      {details && (
        <DetailsSheet key={details.id + (sheet?.kind === 'details' && sheet.newCollection ? ':new' : '')} wallpaper={details}
          looks={visibleLooks(sceneProfileFor(details.id))} activeLookId={detailsOnDesktop && activeLook ? lookIdOf(activeLook.id) : null}
          onDesktop={detailsOnDesktop} applying={applyingId === details.id} library={library}
          onApply={handleApply} onNewCollection={newCollectionWith} onOpen={id => setSheet({ kind: 'details', id })} onClose={() => setSheet(null)}
          startNewCollection={sheet?.kind === 'details' && !!sheet.newCollection}
          onEdit={details.user ? () => editUserWallpaper(details.id) : undefined} onDelete={details.user ? () => deleteUserWallpaper(details.id) : undefined} />
      )}
      {sheet?.kind === 'creator' && (
        <WallpaperCreator key={sheet.start.mode === 'edit' ? sheet.start.id : `photo:${sheet.start.file.name}:${sheet.start.file.size}`}
          start={sheet.start} onClose={() => setSheet(null)} onSaved={onCreatorSaved} />
      )}
      {sheet?.kind === 'bulk' && (
        <BulkAddSheet files={sheet.files} skipped={sheet.skipped} onClose={() => setSheet(null)} onDone={onBulkDone} />
      )}
      {sheet?.kind === 'settings' && (
        <Sheet labelledBy="settings-title" onClose={() => setSheet(null)} className="settings-sheet" focusKey={sheet.focus ?? 'settings'}>
          <h2 id="settings-title" className="sheet-title" tabIndex={-1}>Settings</h2>
          <Settings devDiagnostics={devDiagnostics} onDevDiagnosticsChange={setDevDiagnostics}
            quickControls={quickUi.enabled} onQuickControlsChange={on => setQuickUi(p => ({ ...p, enabled: on }))}
            perfMode={perfMode} onPerfModeChange={setPerfMode}
            effects={effectsState} amount={amount} onEffectChange={updateEffect}
            onDesktop={!!sceneWallpaper} onStopDesktop={() => { const before = snapshot(); stopWallpaper().then(() => showToast({ text: TEXT.giveBackDone, action: { label: 'Undo', run: () => restore(before) } })).catch(() => showToast({ text: TEXT.giveBackFailed, mascot: true })); }}
            focus={sheet.focus} />
        </Sheet>
      )}
      {welcome && <Onboarding amount={amount} onPick={id => { applyLook(id); }} onAmount={setAmount} onDone={finishWelcome} />}
      <input ref={fileInput} type="file" hidden multiple accept={acceptTypes(IS_MAC)} aria-hidden tabIndex={-1}
        onChange={e => { const fs = [...(e.target.files ?? [])]; e.target.value = ''; importFiles(fs); }} />
      {dropping && (
        <div className="drop-layer" aria-hidden>
          <div className="drop-card"><span className="drop-title">Drop to add to My wallpapers</span><span className="drop-sub">JPEG, PNG, WebP, BMP{IS_MAC ? ', HEIC' : ''}. The pictures are copied into Skypaw.</span></div>
        </div>
      )}
      <UndoToast toast={toast} onDismiss={() => setToast(null)} />
      <UpdateBanner held={welcome} onOpenUpdates={() => setSheet({ kind: 'settings', focus: 'updates' })} />
      <LockScreenOffer wallpaperId={sceneWallpaper} />
    </div>
  );
}

export default App;
