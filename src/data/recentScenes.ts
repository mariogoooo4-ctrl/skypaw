/**
 * Recently used scenes (TASK 050, Home). A scene is remembered together with
 * the wallpaper it ran on, so "use again" restores both. Newest first, no
 * duplicates, at most RECENT_MAX entries. Pure functions plus tolerant storage.
 */
export const LS_RECENT_SCENES = 'atmos-recent-scenes';
export const RECENT_MAX = 6;

export interface RecentScene { wallpaperId: string; sceneId: string; at: number }

export function pushRecentScene(list: readonly RecentScene[], wallpaperId: string, sceneId: string, at: number): RecentScene[] {
  if (list[0] && list[0].wallpaperId === wallpaperId && list[0].sceneId === sceneId) return list as RecentScene[];
  const rest = list.filter(r => !(r.wallpaperId === wallpaperId && r.sceneId === sceneId));
  return [{ wallpaperId, sceneId, at }, ...rest].slice(0, RECENT_MAX);
}

export function parseRecentScenes(raw: string | null | undefined): RecentScene[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw) as unknown;
    if (!Array.isArray(p)) return [];
    return p.filter((r): r is RecentScene => !!r && typeof r === 'object'
      && typeof (r as RecentScene).wallpaperId === 'string' && typeof (r as RecentScene).sceneId === 'string'
      && typeof (r as RecentScene).at === 'number').slice(0, RECENT_MAX);
  } catch { return []; }
}

export function loadRecentScenes(): RecentScene[] {
  try { return parseRecentScenes(localStorage.getItem(LS_RECENT_SCENES)); } catch { return []; }
}

export function persistRecentScenes(list: readonly RecentScene[]): void {
  try { localStorage.setItem(LS_RECENT_SCENES, JSON.stringify(list)); } catch { /* ignore */ }
}
