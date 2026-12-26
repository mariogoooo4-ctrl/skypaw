/**
 * Season-first experience (TASK 050).
 *
 * Choosing a season is an action: it resolves a wallpaper of that season (the
 * user's own choice for the season if there is one), resolves a scene the
 * wallpaper supports (the user's last scene for that wallpaper's profile, or
 * the season's signature scene, or the profile default), and returns the full
 * effects state for it — validated by the Scene Engine, so anything that does
 * not belong to the season is switched off. Pure functions; the settings store
 * in App.tsx applies the plan and persists it. Quick Controls and the other
 * windows read the persisted copy.
 *
 * Persisted ('atmos-season-state'):
 *   active    — the season the user is in (null: none chosen yet);
 *   wallpaper — the user's preferred wallpaper per season (the last wallpaper of
 *               that season they put on the desktop).
 * The preferred scene per wallpaper profile is the Scene Engine's own
 * per-profile memory (SceneSelection.byProfile), so it is not duplicated here.
 */
import type { EffectsState } from '../data/effectsState.ts';
import { applyScenePreset } from './enforce.ts';
import { SCENE_PROFILES, profileForWallpaper, sceneInProfile, type SceneProfile, type ScenePreset } from './profiles.ts';
import { selectScene, type SceneSelection } from './sceneState.ts';
import { runtimeWallpaperSeason } from './wallpaperProfiles.ts';

export const SEASON_KEYS = ['winter', 'spring', 'summer', 'autumn'] as const;
export type SeasonKey = typeof SEASON_KEYS[number];

export interface SeasonDef {
  id: SeasonKey;
  name: string;
  /** One line for cards. */
  tagline: string;
  /** Default wallpapers, best first (built-in ones first, so a public build always has one). */
  wallpapers: readonly string[];
  /** The season's signature scenes, best first; the first one the wallpaper's profile offers is used. */
  scenes: readonly string[];
}

export const SEASON_DEFS: Readonly<Record<SeasonKey, SeasonDef>> = {
  winter: {
    id: 'winter', name: 'Winter', tagline: 'Snow over quiet villages, northern lights over the frost.',
    wallpapers: ['blue-hour-bells', 'aurora-over-the-inlet', 'last-light-on-the-fjord', 'snow-on-seventh', 'winter-lake', 'snowy-cabin', 'christmas-shop', 'winter-village', 'snowy-street', 'christmas-aurora'],
    scenes: ['winter-night', 'winter-quiet'],
  },
  spring: {
    id: 'spring', name: 'Spring', tagline: 'Blossom petals on the breeze, pollen in the light.',
    wallpapers: ['apricot-valley', 'blossom-blues', 'cherry-blossom-lake', 'cliffside-falls', 'spring-garden-cottage', 'morning-mist'],
    scenes: ['spring-pollen', 'spring-petals', 'morning-pollen'],
  },
  summer: {
    id: 'summer', name: 'Summer', tagline: 'Warm nights, fireflies in the trees, falling stars.',
    wallpapers: ['august-fireflies', 'the-lavender-train', 'sail-to-the-sun', 'midnight-forest', 'summer-campfire', 'golden-sunset', 'rio-sunset'],
    scenes: ['summer-sky', 'summer-fireflies', 'evening-glow', 'sunset-haze'],
  },
  autumn: {
    id: 'autumn', name: 'Autumn', tagline: 'Rain on the glass and leaves on the wind.',
    wallpapers: ['november-inlet', 'autumn-interlude', 'october-viaduct', 'autumn-rainy-lantern-path', 'autumn-rain-cottage', 'autumn-misty-lake', 'autumn-tuscany-farmhouse'],
    scenes: ['rainy-autumn-mix', 'rainy-autumn-rain', 'autumn-leaves'],
  },
};

export const isSeasonKey = (x: unknown): x is SeasonKey => typeof x === 'string' && (SEASON_KEYS as readonly string[]).includes(x);

// ── Persistence ──────────────────────────────────────────────────────────────

export const LS_SEASON = 'atmos-season-state';

export interface SeasonState {
  v: 1;
  active: SeasonKey | null;
  wallpaper: Readonly<Partial<Record<SeasonKey, string>>>;
}

export const EMPTY_SEASON_STATE: SeasonState = { v: 1, active: null, wallpaper: {} };

/** Tolerant parse: unknown seasons and non-string wallpaper ids are dropped. */
export function parseSeasonState(raw: string | null | undefined): SeasonState {
  if (!raw) return EMPTY_SEASON_STATE;
  try {
    const p = JSON.parse(raw) as Partial<SeasonState> | null;
    if (!p || typeof p !== 'object') return EMPTY_SEASON_STATE;
    const wallpaper: Partial<Record<SeasonKey, string>> = {};
    if (p.wallpaper && typeof p.wallpaper === 'object') {
      for (const [k, v] of Object.entries(p.wallpaper)) if (isSeasonKey(k) && typeof v === 'string' && v) wallpaper[k] = v;
    }
    return { v: 1, active: isSeasonKey(p.active) ? p.active : null, wallpaper };
  } catch { return EMPTY_SEASON_STATE; }
}

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function loadSeasonState(s: KV | null = store()): SeasonState {
  try { return parseSeasonState(s?.getItem(LS_SEASON)); } catch { return EMPTY_SEASON_STATE; }
}

export function persistSeasonState(st: SeasonState, s: KV | null = store()): void {
  try { s?.setItem(LS_SEASON, JSON.stringify(st)); } catch { /* ignore */ }
}

// ── Resolution ───────────────────────────────────────────────────────────────

/** Season of a wallpaper (from its scene profile); null for non-seasonal wallpapers (city rain, coast). */
export function seasonOfWallpaper(wallpaperId: string | null | undefined): SeasonKey | null {
  if (!wallpaperId) return null;
  // The user's own wallpapers keep the season they chose (even with no effects).
  const own = runtimeWallpaperSeason(wallpaperId);
  if (own !== undefined) return own;
  const s = profileForWallpaper(wallpaperId).season;
  return isSeasonKey(s) ? s : null;
}

/**
 * The season shown as current: the season of the wallpaper on the desktop if it
 * has one, otherwise the season the user last chose.
 */
export function currentSeason(state: SeasonState, wallpaperId: string | null): SeasonKey | null {
  return seasonOfWallpaper(wallpaperId) ?? state.active;
}

/**
 * Wallpaper for a season: the user's preferred one for that season if it still
 * exists and still belongs to the season, otherwise the first default that is
 * available, otherwise any available wallpaper of that season.
 */
export function resolveSeasonWallpaper(season: SeasonKey, state: SeasonState, available: readonly string[]): string | null {
  const ok = (id: string | undefined): id is string => !!id && available.includes(id) && seasonOfWallpaper(id) === season;
  const pref = state.wallpaper[season];
  if (ok(pref)) return pref;
  for (const id of SEASON_DEFS[season].wallpapers) if (ok(id)) return id;
  return available.find(id => seasonOfWallpaper(id) === season) ?? null;
}

/** Scene for a season on a wallpaper: the user's last scene for that profile, else the season's signature, else the profile default. */
export function resolveSeasonScene(season: SeasonKey, profile: SceneProfile, sel: SceneSelection): ScenePreset | null {
  const remembered = sceneInProfile(profile, sel.byProfile[profile.id]);
  if (remembered) return remembered;
  for (const id of SEASON_DEFS[season].scenes) { const p = sceneInProfile(profile, id); if (p) return p; }
  return sceneInProfile(profile, profile.defaultScene) ?? profile.presets[0] ?? null;
}

export interface SeasonPlan {
  season: SeasonKey;
  wallpaperId: string;
  profile: SceneProfile;
  scene: ScenePreset | null;
  /** The complete effects state: exactly the scene's effects (everything else off), validated for the profile. */
  effects: EffectsState;
  selection: SceneSelection;
  state: SeasonState;
}

/** Everything that selecting a season changes, or null if no wallpaper of the season is available. */
export function planSeason(season: SeasonKey, ctx: { state: SeasonState; selection: SceneSelection; effects: EffectsState; available: readonly string[] }): SeasonPlan | null {
  const wallpaperId = resolveSeasonWallpaper(season, ctx.state, ctx.available);
  if (!wallpaperId) return null;
  const profile = profileForWallpaper(wallpaperId);
  const scene = resolveSeasonScene(season, profile, ctx.selection);
  const effects = scene ? applyScenePreset(ctx.effects, scene, profile) : ctx.effects;
  const selection = scene ? selectScene(ctx.selection, profile, scene.id) : ctx.selection;
  const state: SeasonState = ctx.state.active === season ? ctx.state : { ...ctx.state, active: season };
  return { season, wallpaperId, profile, scene, effects, selection, state };
}

/**
 * Wallpapers a season may choose from in this library: the user's own choice for
 * the season always counts (they put it on the desktop themselves, picture or
 * not); otherwise wallpapers with a picture are preferred (some built-ins are
 * gradient placeholders until their image is added), falling back to any
 * wallpaper of the season.
 */
function seasonCandidates(season: SeasonKey, state: SeasonState, library: readonly { id: string; imageFile: string | null }[]): string[][] {
  const all = library.map(w => w.id);
  const pref = state.wallpaper[season];
  if (pref && all.includes(pref) && seasonOfWallpaper(pref) === season) return [all];
  return [library.filter(w => !!w.imageFile).map(w => w.id), all];
}

/** Library-aware selection (see seasonCandidates). */
export function planSeasonInLibrary(season: SeasonKey, ctx: { state: SeasonState; selection: SceneSelection; effects: EffectsState },
  library: readonly { id: string; imageFile: string | null }[]): SeasonPlan | null {
  for (const available of seasonCandidates(season, ctx.state, library)) {
    const p = planSeason(season, { ...ctx, available });
    if (p) return p;
  }
  return null;
}

/** Wallpaper a season would use in this library (same preference as planSeasonInLibrary). */
export function seasonWallpaperInLibrary(season: SeasonKey, state: SeasonState, library: readonly { id: string; imageFile: string | null }[]): string | null {
  for (const available of seasonCandidates(season, state, library)) {
    const id = resolveSeasonWallpaper(season, state, available);
    if (id) return id;
  }
  return null;
}

/**
 * The user put a wallpaper on the desktop: if it belongs to a season, that
 * season becomes current and the wallpaper its preferred one. Same object when
 * nothing changes.
 */
export function recordWallpaper(state: SeasonState, wallpaperId: string): SeasonState {
  const s = seasonOfWallpaper(wallpaperId);
  if (!s) return state;
  if (state.active === s && state.wallpaper[s] === wallpaperId) return state;
  return { v: 1, active: s, wallpaper: { ...state.wallpaper, [s]: wallpaperId } };
}

/** Forget the user's choices for a season (its wallpaper and the scenes of its profiles): the next selection uses the defaults. */
export function resetSeason(season: SeasonKey, state: SeasonState, sel: SceneSelection): { state: SeasonState; selection: SceneSelection } {
  const wallpaper = { ...state.wallpaper };
  delete wallpaper[season];
  const byProfile: Record<string, string> = {};
  const ofSeason = new Set(SCENE_PROFILES.filter(p => p.season === season).map(p => p.id));
  for (const [pid, sid] of Object.entries(sel.byProfile)) if (!ofSeason.has(pid)) byProfile[pid] = sid;
  return { state: { ...state, wallpaper }, selection: { ...sel, byProfile } };
}
