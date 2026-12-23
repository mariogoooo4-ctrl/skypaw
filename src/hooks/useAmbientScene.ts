/**
 * Performance mode + wallpaper scene for a rendering surface (overlay or
 * desktop layer). Read from the shared localStorage keys and kept current via
 * storage events; the main window remains the only writer.
 */
import { useEffect, useState } from 'react';
import type { EffectsState } from '../data/effectsState';
import { readDesktopConfig, DESKTOP_CONFIG_KEY } from '../data/desktopState';
import { loadPerfMode, perfProfile, LS_PERF, type PerfProfile } from '../engine/performance';
import { sceneProfileFor } from '../scene/wallpaperScene';
import { activeSceneOf, loadSceneSelection, LS_SCENE } from '../scene/sceneState';
import type { SceneProfile } from '../scene/profiles';

export interface AmbientScene {
  perf: PerfProfile;
  scene: SceneProfile;
  /** Ambient capacity multiplier: performance mode × profile budget × running scene budget. */
  particleScale: number;
  /** The active ATMOS wallpaper (null: none / system backdrop). */
  wallpaperId: string | null;
}

export function useAmbientScene(effects: EffectsState): AmbientScene {
  const [perfMode, setPerfMode] = useState(loadPerfMode);
  const [sceneWallpaper, setSceneWallpaper] = useState<string | null>(() => { const c = readDesktopConfig(); return c.active ? c.wallpaperId : null; });
  const [sceneSel, setSceneSel] = useState(loadSceneSelection);
  useEffect(() => {
    const onStorage = (ev: StorageEvent) => {
      if (ev.key === LS_PERF) setPerfMode(loadPerfMode());
      else if (ev.key === DESKTOP_CONFIG_KEY) { const c = readDesktopConfig(); setSceneWallpaper(c.active ? c.wallpaperId : null); }
      else if (ev.key === LS_SCENE) setSceneSel(loadSceneSelection());
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);
  const perf = perfProfile(perfMode);
  const scene = sceneProfileFor(sceneWallpaper);
  // The running scene's budget scales ambient accents (1 unless a scene asks for less).
  const active = activeSceneOf(effects, scene, sceneSel.selected);
  const sceneScale = active.kind === 'scene' ? active.preset.budget.particleScale : 1;
  return { perf, scene, particleScale: perf.particleScale * scene.budget.particleScale * sceneScale, wallpaperId: sceneWallpaper };
}
