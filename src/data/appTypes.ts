/**
 * Types of the main window's settings store (App.tsx) that pages and
 * components receive as props. Kept in a leaf module so components can import
 * them without importing App.tsx (App.tsx re-exports them for existing imports).
 * Type-only: no runtime code.
 */
import type { EffectConfig, EffectKey, EffectsState, Preset, SavedConfig, SnowPlaySettings } from './effectsState.ts';
import type { LegacyPage, NavPage } from './navigation.ts';
import type { RecentScene } from './recentScenes.ts';
import type { SceneProfile, ScenePreset } from '../scene/profiles.ts';
import type { ActiveScene } from '../scene/sceneState.ts';
import type { SeasonKey, SeasonState } from '../scene/seasonExperience.ts';

export type Page = NavPage | LegacyPage;

export interface EffectsAPI {
  state: EffectsState;
  savedConfigs: SavedConfig[];
  updateEffect: (key: EffectKey, patch: Partial<EffectConfig>) => void;
  applyPreset: (preset: Preset) => void;
  saveConfig: (name: string) => void;
  /** Apply a saved mix (RC8: brings back its picture too, when it recorded one). */
  loadConfig: (config: SavedConfig) => void;
  renameConfig: (id: string, name: string) => void;
  deleteConfig: (id: string) => void;
  snowPlaySettings: SnowPlaySettings;
  updateSnowPlay: (patch: Partial<SnowPlaySettings>) => void;
  /** Scene profile of the wallpaper on the desktop (compatible effects, presets, budget). */
  scene: SceneProfile;
  /** The scene that is running (a scene of the profile, a custom combination, or off). */
  activeScene: ActiveScene;
  applyScenePreset: (presetId: string) => void;
  /** Turn every effect off (the scene choice is remembered). */
  turnOffScene: () => void;
  /** The ATMOS wallpaper on the desktop (whose profile applies), or null. */
  sceneWallpaperId: string | null;
  /** Put a wallpaper on the desktop and start one of ITS scenes in one step (TASK 048). */
  applyWallpaperScene: (wallpaperId: string, sceneId: string) => void;
  /** Put a wallpaper on the desktop (records it for its season; the scene follows the TASK 043 rule). */
  selectWallpaper: (wallpaperId: string) => Promise<unknown>;
  /** Stop the ATMOS desktop wallpaper (the scene profile follows at once; RC1). Rejects with the Rust error. */
  stopWallpaper: () => Promise<void>;
  /** Season-first experience (TASK 050). */
  seasons: SeasonAPI;
  /** Global effects switch and pause (same Rust state as the tray and Quick Controls). */
  playback: { enabled: boolean; paused: boolean; setPaused: (p: boolean) => void; setEnabled: (on: boolean) => void };
  /** RC8: the look a wallpaper's card starts (null for a wallpaper without scenes). */
  lookFor: (wallpaperId: string) => ScenePreset | null;
  /** Recently used scenes (newest first). */
  recentScenes: readonly RecentScene[];
}

export interface SeasonAPI {
  /** The season shown as current (the desktop wallpaper's season, else the last chosen). */
  current: SeasonKey | null;
  state: SeasonState;
  /** Select a season: its wallpaper and scene, applied in one step. */
  select: (season: SeasonKey) => void;
  /** Forget the user's wallpaper and scene choices for a season and apply its defaults. */
  resetToDefault: (season: SeasonKey) => void;
  /** Wallpaper that selecting the season would use (for card previews). */
  wallpaperFor: (season: SeasonKey) => string | null;
}
