import { EffectKey, EffectConfig } from './effectsState';

export type SeasonId = 'winter' | 'spring' | 'summer' | 'autumn';

export interface SeasonPreset {
  id: string;
  label: string;
  /** effects to enable; keys not listed are disabled */
  effects: Partial<Record<EffectKey, Partial<EffectConfig> & { enabled: boolean }>>;
}

export interface Season {
  id: SeasonId;
  name: string;
  emoji: string;
  description: string;
  accentColor: string;
  bgGrad: string;
  artGrad: string;
  suggestedWallpaperIds: string[];
  presets: SeasonPreset[];
}

export interface AutoSeasonSettings {
  enabled: boolean;
  hemisphere: 'northern' | 'southern';
}

export interface CustomScene {
  id: string;
  name: string;
  createdAt: number;
  effects: Partial<Record<EffectKey, Partial<EffectConfig>>>;
}

export const SEASONS: Season[] = [
  {
    id: 'winter',
    name: 'Winter',
    emoji: '❄',
    description: 'Soft snow drifting across the desktop, icicles forming on windows, cold starlit nights.',
    accentColor: '#7ec8f8',
    bgGrad: 'linear-gradient(145deg,#040c1a 0%,#07152a 50%,#0a1f38 100%)',
    artGrad: 'linear-gradient(145deg,#061020 0%,#0d2040 40%,#152d58 70%,#0a1830 100%)',
    suggestedWallpaperIds: ['snowy-cabin', 'christmas-shop', 'budapest-christmas-1', 'winter-lake'],
    presets: [
      {
        id: 'quiet-winter',
        label: 'Quiet Winter',
        effects: {
          snow:     { enabled: true,  mode: 'gentle',   intensity: 22, speed: 25, windStrength: 8,  windDirection: 5, accumulation: false },
          starfall: { enabled: true,  mode: 'gentle',   intensity: 30, speed: 40, trailLength: 50, brightness: 65 },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'snowfall',
        label: 'Snowfall',
        effects: {
          snow:     { enabled: true,  mode: 'normal',   intensity: 48, speed: 38, windStrength: 28, windDirection: 10, accumulation: true, snowDepth: 50 },
          starfall: { enabled: false },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'blizzard',
        label: 'Blizzard',
        effects: {
          snow:     { enabled: true,  mode: 'blizzard', intensity: 90, speed: 85, windStrength: 80, windDirection: 55, accumulation: true, snowDepth: 80 },
          starfall: { enabled: false },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'snow-play',
        label: 'Snow Play',
        effects: {
          snow:     { enabled: true,  mode: 'normal',   intensity: 55, speed: 42, windStrength: 25, windDirection: 10, accumulation: true, snowDepth: 65 },
          starfall: { enabled: true,  mode: 'gentle',   intensity: 25, speed: 40, trailLength: 45, brightness: 55 },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
    ],
  },
  {
    id: 'spring',
    name: 'Spring',
    emoji: '🌸',
    description: 'Cherry blossoms drifting on warm breezes, fireflies emerging at dusk, life returning to the world.',
    accentColor: '#f4b8d0',
    bgGrad: 'linear-gradient(145deg,#120a18 0%,#1e1028 50%,#180c22 100%)',
    artGrad: 'linear-gradient(145deg,#1a0820 0%,#2d1038 40%,#3a1848 70%,#1a0828 100%)',
    suggestedWallpaperIds: ['cherry-blossom-lake', 'morning-mist'],
    presets: [
      {
        id: 'gentle-blossom',
        label: 'Gentle Blossom',
        effects: {
          sakura:   { enabled: true,  mode: 'gentle', intensity: 28, speed: 28, windStrength: 10, windDirection: 5 },
          snow:     { enabled: false },
          rain:     { enabled: false },
          fireflies:{ enabled: false },
          starfall: { enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'sakura-breeze',
        label: 'Sakura Breeze',
        effects: {
          sakura:   { enabled: true,  mode: 'normal',  intensity: 50, speed: 40, windStrength: 20, windDirection: 8 },
          fireflies:{ enabled: true,  mode: 'gentle',  intensity: 30, speed: 35, glowIntensity: 45, glowSize: 40 },
          snow:     { enabled: false },
          rain:     { enabled: false },
          starfall: { enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'blossom-storm',
        label: 'Blossom Storm',
        effects: {
          sakura:   { enabled: true,  mode: 'heavy',  intensity: 80, speed: 68, windStrength: 50, windDirection: 25 },
          snow:     { enabled: false },
          rain:     { enabled: false },
          fireflies:{ enabled: false },
          starfall: { enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
    ],
  },
  {
    id: 'summer',
    name: 'Summer',
    emoji: '✨',
    description: 'Fireflies dancing in warm evenings, shooting stars overhead, the occasional summer rainstorm.',
    accentColor: '#f0c060',
    bgGrad: 'linear-gradient(145deg,#0e0a04 0%,#1a1008 50%,#1e1404 100%)',
    artGrad: 'linear-gradient(145deg,#120c04 0%,#2a1808 40%,#3a2210 70%,#1a1004 100%)',
    suggestedWallpaperIds: ['golden-sunset', 'midnight-forest', 'morning-mist'],
    presets: [
      {
        id: 'summer-evening',
        label: 'Summer Evening',
        effects: {
          fireflies:{ enabled: true,  mode: 'normal',  intensity: 55, speed: 45, glowIntensity: 65, glowSize: 60 },
          starfall: { enabled: true,  mode: 'gentle',  intensity: 25, speed: 50, trailLength: 55, brightness: 70 },
          snow:     { enabled: false },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'firefly-garden',
        label: 'Firefly Garden',
        effects: {
          fireflies:{ enabled: true,  mode: 'magical', intensity: 72, speed: 50, glowIntensity: 88, glowSize: 80 },
          snow:     { enabled: false },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          starfall: { enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
      {
        id: 'warm-rain',
        label: 'Warm Rain',
        effects: {
          rain:     { enabled: true,  mode: 'gentle',  intensity: 30, speed: 42, windStrength: 12, windDirection: 8 },
          fireflies:{ enabled: true,  mode: 'gentle',  intensity: 28, speed: 35, glowIntensity: 40, glowSize: 38 },
          snow:     { enabled: false },
          sakura:   { enabled: false },
          starfall: { enabled: false },
          autumnLeaves: { enabled: false },
        },
      },
    ],
  },
  {
    id: 'autumn',
    name: 'Autumn',
    emoji: '🍂',
    description: 'Leaves tumbling in the breeze, accumulating on windows, starfall through crisp night air.',
    accentColor: '#e07830',
    bgGrad: 'linear-gradient(145deg,#0e0804 0%,#1a0e06 50%,#200c04 100%)',
    artGrad: 'linear-gradient(145deg,#180a04 0%,#301408 40%,#3a1a0a 70%,#1a0c04 100%)',
    suggestedWallpaperIds: ['autumn-tuscany-farmhouse', 'autumn-rainy-lantern-path', 'autumn-misty-lake', 'golden-sunset'],
    presets: [
      {
        id: 'golden-autumn',
        label: 'Golden Autumn',
        effects: {
          autumnLeaves: { enabled: true,  mode: 'breezy', intensity: 50, speed: 40, windStrength: 28, windDirection: 10, leafSize: 55, decay: true, gustEnabled: true },
          snow:     { enabled: false },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
          starfall: { enabled: false },
        },
      },
      {
        id: 'gentle-leaves',
        label: 'Gentle Leaves',
        effects: {
          autumnLeaves: { enabled: true,  mode: 'gentle', intensity: 28, speed: 28, windStrength: 15, windDirection: 5, leafSize: 50, decay: true, gustEnabled: false },
          starfall:     { enabled: true,  mode: 'gentle', intensity: 20, speed: 40, trailLength: 45, brightness: 55 },
          snow:     { enabled: false },
          rain:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
        },
      },
      {
        id: 'autumn-storm',
        label: 'Autumn Storm',
        effects: {
          autumnLeaves: { enabled: true,  mode: 'storm',  intensity: 88, speed: 78, windStrength: 80, windDirection: 48, leafSize: 60, decay: false, gustEnabled: true },
          rain:         { enabled: true,  mode: 'gentle', intensity: 32, speed: 45, windStrength: 60, windDirection: 45 },
          snow:     { enabled: false },
          sakura:   { enabled: false },
          fireflies:{ enabled: false },
          starfall: { enabled: false },
        },
      },
    ],
  },
];

// ── Auto-season helpers ───────────────────────────────────────────────────────

export function getCurrentSeason(hemisphere: 'northern' | 'southern'): SeasonId {
  const month = new Date().getMonth(); // 0-11
  const northSeason = (m: number): SeasonId => {
    if (m >= 2 && m <= 4) return 'spring';
    if (m >= 5 && m <= 7) return 'summer';
    if (m >= 8 && m <= 10) return 'autumn';
    return 'winter';
  };
  const s = northSeason(month);
  if (hemisphere === 'southern') {
    const flip: Record<SeasonId, SeasonId> = { winter:'summer', summer:'winter', spring:'autumn', autumn:'spring' };
    return flip[s];
  }
  return s;
}

// ── Persistence ───────────────────────────────────────────────────────────────

const LS_ACTIVE  = 'atmos-active-season';
const LS_AUTO    = 'atmos-auto-season';
const LS_SCENES  = 'atmos-custom-scenes';

export function loadActiveSeason(): SeasonId | null {
  try { return (localStorage.getItem(LS_ACTIVE) as SeasonId) || null; } catch { return null; }
}
export function persistActiveSeason(id: SeasonId | null) {
  try { if (id) localStorage.setItem(LS_ACTIVE, id); else localStorage.removeItem(LS_ACTIVE); } catch { /* */ }
}

export const AUTO_DEFAULTS: AutoSeasonSettings = { enabled: false, hemisphere: 'northern' };
export function loadAutoSeason(): AutoSeasonSettings {
  try {
    const r = localStorage.getItem(LS_AUTO);
    if (r) return { ...AUTO_DEFAULTS, ...JSON.parse(r) };
  } catch { /* */ }
  return { ...AUTO_DEFAULTS };
}
export function persistAutoSeason(s: AutoSeasonSettings) {
  try { localStorage.setItem(LS_AUTO, JSON.stringify(s)); } catch { /* */ }
}

export function loadCustomScenes(): CustomScene[] {
  try {
    const r = localStorage.getItem(LS_SCENES);
    if (r) return JSON.parse(r) as CustomScene[];
  } catch { /* */ }
  return [];
}
export function persistCustomScenes(scenes: CustomScene[]) {
  try { localStorage.setItem(LS_SCENES, JSON.stringify(scenes)); } catch { /* */ }
}

/** Build a full EffectsState from a SeasonPreset (non-listed effects get disabled defaults). */
export function stateFromSeasonPreset(preset: SeasonPreset): Partial<Record<EffectKey, Partial<EffectConfig>>> {
  return preset.effects as Partial<Record<EffectKey, Partial<EffectConfig>>>;
}

/** Snapshot of current effects state to save as a custom scene. */
export function snapshotEffects(state: Record<string, unknown>): Partial<Record<EffectKey, Partial<EffectConfig>>> {
  const keys: EffectKey[] = ['snow', 'rain', 'sakura', 'fireflies', 'starfall', 'autumnLeaves'];
  const snap: Partial<Record<EffectKey, Partial<EffectConfig>>> = {};
  for (const k of keys) {
    snap[k] = { ...(state[k] as Partial<EffectConfig>) };
  }
  return snap;
}
