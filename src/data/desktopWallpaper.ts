import { invoke } from '@tauri-apps/api/core';
import { writeDesktopConfig, readDesktopConfig } from './desktopState';
import { loadState } from './effectsState';
import { desktopLayerWanted } from '../ambient/layers';

export interface DesktopStatus { active: boolean; wallpaperId?: string; unavailable?: boolean }

/**
 * The desktop layer (atmos-desktop, parented behind the desktop icons) shows
 *   • the chosen ATMOS wallpaper while the wallpaper engine is active, and
 *   • atmospheric Rain and Blossom Petals behind icons and windows whenever
 *     one of them is on.
 * With such an effect on and no ATMOS wallpaper it runs as a "system backdrop": it shows
 * the user's own Windows wallpaper (read-only) under the rain, so the desktop
 * looks unchanged. No Windows setting is changed.
 *
 * Layer start/stop calls are serialised so two callers can never create the
 * window twice.
 */
let chain: Promise<unknown> = Promise.resolve();
function serial<T>(job: () => Promise<T>): Promise<T> {
  const run = chain.then(job, job);
  chain = run.catch(() => {});
  return run;
}

const status = () => invoke<DesktopStatus>('get_desktop_status').catch(() => ({ active: false, unavailable: true } as DesktopStatus));
const effectsWantLayer = () => { try { return desktopLayerWanted(loadState()); } catch { return false; } };

/**
 * Make `id` the actual desktop background.
 *  • Layer already running → only the shared config changes; the layer swaps the
 *    image on the storage event (no window recreation, no flash).
 *  • Not running → start the desktop layer with this wallpaper.
 */
export function setDesktopWallpaper(id: string): Promise<DesktopStatus> {
  return serial(async () => {
    const prev = readDesktopConfig();
    writeDesktopConfig({ ...prev, wallpaperId: id, active: true });
    const s = await status();
    if (s.unavailable) return s;
    if (s.active) {
      await invoke('set_desktop_wallpaper_id', { wallpaperId: id }).catch(() => {});
      return { active: true, wallpaperId: id };
    }
    await invoke('apply_to_desktop', { wallpaperId: id });
    return { active: true, wallpaperId: id };
  });
}

/**
 * Stop the ATMOS wallpaper (the Windows wallpaper shows again) and remember that.
 * While Rain is on the layer stays as a system backdrop, so rain keeps falling
 * behind the icons.
 */
export function stopDesktopWallpaper(): Promise<void> {
  return serial(async () => {
    writeDesktopConfig({ ...readDesktopConfig(), active: false });
    if (effectsWantLayer()) {
      await invoke('set_desktop_wallpaper_id', { wallpaperId: '' }).catch(() => {});
      return;
    }
    await invoke('stop_desktop');
  });
}

/** On launch: bring back the desktop layer if it was running when ATMOS closed. */
export function restoreDesktopWallpaper(): Promise<void> {
  return serial(async () => {
    const cfg = readDesktopConfig();
    if (!cfg.active || !cfg.wallpaperId) return;
    const s = await status();
    if (!s.active && !s.unavailable) await invoke('apply_to_desktop', { wallpaperId: cfg.wallpaperId }).catch(() => {});
  });
}

/**
 * Keep the desktop layer alive and in step with what needs it:
 *   • the ATMOS wallpaper engine is active (config.active), and/or
 *   • Rain or Blossom Petals are on (drawn there, behind icons and windows).
 * Starts the layer (as a system backdrop when only Rain needs it), re-creates
 * it if Explorer destroyed it (get_desktop_status checks the window), and stops
 * it when Rain turns off and the layer only existed for the rain.
 * Returns true if the layer had to be (re)started.
 */
export function ensureDesktopLayer(effectsOn: boolean): Promise<boolean> {
  return serial(async () => {
    const s = await status();
    if (s.unavailable) return false;
    const cfg = readDesktopConfig();
    const atmosWallpaper = cfg.active && cfg.wallpaperId ? cfg.wallpaperId : null;
    if ((atmosWallpaper || effectsOn) && !s.active) {
      await invoke('apply_to_desktop', { wallpaperId: atmosWallpaper ?? '' });
      return true;
    }
    if (!atmosWallpaper && !effectsOn && s.active && !cfg.active) await invoke('stop_desktop').catch(() => {});
    return false;
  });
}
