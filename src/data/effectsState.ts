export interface EffectConfig {
  enabled: boolean;
  mode: string;
  intensity: number;      // 1–100  (count / density / frequency)
  speed: number;          // 1–100  (movement speed)
  windStrength: number;   // 0–100  (Snow / Rain / Sakura)
  windDirection: number;  // -100–100 (Snow / Rain / Sakura: left ← 0 → right)
  glowIntensity: number;  // 0–100  (Fireflies)
  glowSize: number;       // 0–100  (Fireflies)
  trailLength: number;    // 0–100  (Starfall)
  brightness: number;     // 0–100  (Starfall)
  // Snow-specific
  accumulation: boolean;   // Snow: drift builds up at the bottom
  meltingEnabled: boolean; // Snow: drift gradually melts
  snowflakeSize: number;   // Snow: 1–100 flake size multiplier
  snowDepth: number;       // Snow: 1–100 max drift height on window tops/floor
  icicleFrequency: number; // Snow: 0–100 icicle density (0 = none)
  clearSignal: number;     // Snow / Autumn: increment to trigger a Clear action
  pauseOnLargeWindow: boolean; // Snow: hide/freeze snow while a large foreground window is active
  snowCursorPlay: boolean;  // Snow: "Play with snow" — the cursor sweeps drifts, press on a drift rolls a snowball
  // Autumn-specific
  leafSize: number;        // Autumn: 1–100 leaf size multiplier
  decay: boolean;          // Autumn: settled leaves fade over time
  gustEnabled: boolean;    // Autumn: random wind gusts
  // Rain-specific
  dropletSize: number;     // Rain: 1–100 window droplet size
  trailDensity: number;    // Rain: 1–100 trail density on windows
  mergeFrequency: number;  // Rain: 1–100 droplet merge rate
  splashIntensity: number; // Rain: 1–100 ground splash size
  surfaceDroplets: boolean;// Rain: window droplets ON/OFF
  windowTrails: boolean;   // Rain: window trail streaks ON/OFF
  rainCursor: boolean;     // Rain: cursor disturbs drops
  evaporation: boolean;    // Rain: droplets evaporate over time
}

export interface EffectsState {
  snow:         EffectConfig;
  rain:         EffectConfig;
  sakura:       EffectConfig;
  fireflies:    EffectConfig;
  starfall:     EffectConfig;
  autumnLeaves: EffectConfig;
  /** Spring Pollen (ambient engine). */
  pollen:       EffectConfig;
}

export type EffectKey = keyof EffectsState;

/** Every effect, in display order (the single list other modules use). */
export const EFFECT_KEYS: readonly EffectKey[] = ['snow', 'rain', 'sakura', 'pollen', 'fireflies', 'starfall', 'autumnLeaves'];

export const EFFECT_LABELS: Record<EffectKey, { label: string; emoji: string; icon: string }> = {
  snow:         { label: 'Snow',            emoji: '❄️', icon: '❄' },
  rain:         { label: 'Rain',            emoji: '🌧', icon: '☂' },
  sakura:       { label: 'Blossom Petals',  emoji: '🌸', icon: '✿' },
  pollen:       { label: 'Spring Pollen',   emoji: '🌼', icon: '⁂' },
  fireflies:    { label: 'Fireflies',       emoji: '✨', icon: '✦' },
  starfall:     { label: 'Starfall',        emoji: '🌠', icon: '☄' },
  autumnLeaves: { label: 'Autumn Leaves',   emoji: '🍂', icon: '❦' },
};

// ─── Mode definitions ────────────────────────────────────────────────────────

export type SnowMode      = 'gentle' | 'normal' | 'heavy' | 'blizzard';
export type RainMode      = 'gentle' | 'evening' | 'heavy' | 'midnight' | 'windy';
export type SakuraMode    = 'gentle' | 'normal' | 'heavy';
export type FireflyMode   = 'gentle' | 'normal' | 'magical';
export type StarfallMode  = 'gentle' | 'normal' | 'intense';
export type PollenMode    = 'gentle' | 'normal' | 'dense';

export const SNOW_MODES: Record<SnowMode, Partial<EffectConfig>> = {
  gentle:   { mode: 'gentle',   intensity: 20, speed: 20, windStrength: 10, windDirection: 10 },
  normal:   { mode: 'normal',   intensity: 48, speed: 38, windStrength: 30, windDirection: 12 },
  heavy:    { mode: 'heavy',    intensity: 75, speed: 65, windStrength: 55, windDirection: 25 },
  blizzard: { mode: 'blizzard', intensity: 92, speed: 88, windStrength: 85, windDirection: 60 },
};

export const RAIN_MODES: Record<RainMode, Partial<EffectConfig>> = {
  gentle:   { mode: 'gentle',   intensity: 25, speed: 35, windStrength: 10, windDirection:  5, splashIntensity: 30, surfaceDroplets: true,  evaporation: true  },
  evening:  { mode: 'evening',  intensity: 55, speed: 58, windStrength: 35, windDirection: 20, splashIntensity: 55, surfaceDroplets: true,  evaporation: true  },
  heavy:    { mode: 'heavy',    intensity: 82, speed: 82, windStrength: 60, windDirection: 32, splashIntensity: 85, surfaceDroplets: true,  evaporation: false },
  midnight: { mode: 'midnight', intensity: 65, speed: 55, windStrength: 25, windDirection: 10, splashIntensity: 50, surfaceDroplets: true,  evaporation: true  },
  windy:    { mode: 'windy',    intensity: 72, speed: 75, windStrength: 90, windDirection: 65, splashIntensity: 65, surfaceDroplets: false, evaporation: false },
};

export const SAKURA_MODES: Record<SakuraMode, Partial<EffectConfig>> = {
  gentle: { mode: 'gentle', intensity: 25, speed: 25, windStrength: 10, windDirection:  5 },
  normal: { mode: 'normal', intensity: 50, speed: 40, windStrength: 20, windDirection:  8 },
  heavy:  { mode: 'heavy',  intensity: 80, speed: 65, windStrength: 45, windDirection: 25 },
};

export const FIREFLY_MODES: Record<FireflyMode, Partial<EffectConfig>> = {
  gentle:  { mode: 'gentle',  intensity: 25, speed: 25, glowIntensity: 45, glowSize: 40 },
  normal:  { mode: 'normal',  intensity: 55, speed: 45, glowIntensity: 65, glowSize: 60 },
  magical: { mode: 'magical', intensity: 80, speed: 70, glowIntensity: 92, glowSize: 85 },
};

export const STARFALL_MODES: Record<StarfallMode, Partial<EffectConfig>> = {
  gentle: { mode: 'gentle', intensity: 25, speed: 35, trailLength: 45, brightness: 60 },
  normal: { mode: 'normal', intensity: 50, speed: 55, trailLength: 65, brightness: 80 },
  intense:{ mode: 'intense', intensity: 80, speed: 80, trailLength: 90, brightness: 100 },
};

export const POLLEN_MODES: Record<PollenMode, Partial<EffectConfig>> = {
  gentle: { mode: 'gentle', intensity: 25, speed: 25, windStrength: 10, windDirection:  5, brightness: 60 },
  normal: { mode: 'normal', intensity: 45, speed: 35, windStrength: 15, windDirection:  6, brightness: 70 },
  dense:  { mode: 'dense',  intensity: 80, speed: 45, windStrength: 25, windDirection: 10, brightness: 80 },
};

export type AutumnLeavesMode = 'gentle' | 'breezy' | 'gusty' | 'storm';

export const AUTUMN_MODES: Record<AutumnLeavesMode, Partial<EffectConfig>> = {
  gentle: { mode: 'gentle', intensity: 25, speed: 25, windStrength: 15, windDirection:  5, leafSize: 50, decay: true,  gustEnabled: false },
  breezy: { mode: 'breezy', intensity: 50, speed: 40, windStrength: 30, windDirection: 10, leafSize: 55, decay: true,  gustEnabled: true  },
  gusty:  { mode: 'gusty',  intensity: 70, speed: 60, windStrength: 55, windDirection: 20, leafSize: 60, decay: false, gustEnabled: true  },
  storm:  { mode: 'storm',  intensity: 90, speed: 80, windStrength: 85, windDirection: 50, leafSize: 65, decay: false, gustEnabled: true  },
};

// ─── Defaults ────────────────────────────────────────────────────────────────

const BASE: Omit<EffectConfig, 'enabled' | 'mode' | 'intensity' | 'speed' | 'windStrength' | 'windDirection'> = {
  glowIntensity: 50, glowSize: 50, trailLength: 65, brightness: 80,
  accumulation: false, meltingEnabled: false, snowflakeSize: 50,
  snowDepth: 50, icicleFrequency: 40,
  clearSignal: 0,
  pauseOnLargeWindow: true,
  // On by default, also for saved states from before it existed (normalizeConfig fills it in).
  snowCursorPlay: true,
  leafSize: 50, decay: true, gustEnabled: true,
  dropletSize: 50, trailDensity: 50, mergeFrequency: 50, splashIntensity: 55,
  surfaceDroplets: true, windowTrails: true, rainCursor: true, evaporation: true,
};

export const EFFECT_DEFAULTS: EffectsState = {
  snow:         { ...BASE, enabled: false, mode: 'normal', intensity: 48, speed: 38, windStrength: 30, windDirection: 12, accumulation: true,  meltingEnabled: false, snowflakeSize: 50 },
  rain:         { ...BASE, enabled: false, mode: 'evening', intensity: 55, speed: 58, windStrength: 35, windDirection: 20 },
  sakura:       { ...BASE, enabled: false, mode: 'normal', intensity: 50, speed: 40, windStrength: 20, windDirection:  8 },
  fireflies:    { ...BASE, enabled: false, mode: 'normal', intensity: 55, speed: 45, windStrength:  0, windDirection:  0, glowIntensity: 65, glowSize: 60 },
  starfall:     { ...BASE, enabled: false, mode: 'normal', intensity: 50, speed: 55, windStrength:  0, windDirection:  0, trailLength: 65, brightness: 80 },
  autumnLeaves: { ...BASE, enabled: false, mode: 'breezy', intensity: 50, speed: 40, windStrength: 25, windDirection: 10, leafSize: 55, decay: true, gustEnabled: true },
  pollen:       { ...BASE, enabled: false, mode: 'normal', intensity: 45, speed: 35, windStrength: 15, windDirection:  6, brightness: 70 },
};

/**
 * Effects that existed in earlier versions and were removed from the product.
 * Saved states, saved configurations and the Rust snapshot may still carry
 * them; normalizeEffects drops them (it only keeps EFFECT_KEYS), so an old
 * "embers" entry can never be enabled, rendered or written back.
 *   embers — Campfire Embers, removed in TASK 050.
 */
export const REMOVED_EFFECT_KEYS: readonly string[] = ['embers'];

/**
 * One effect's stored config over its defaults. A known field whose stored value
 * has the wrong type (corrupt or hand-edited storage: "enabled": "yes",
 * "intensity": null…) falls back to the default, so a renderer never receives
 * it; valid values and unknown extra fields are kept unchanged.
 */
function normalizeConfig(k: EffectKey, v: unknown): EffectConfig {
  const d = EFFECT_DEFAULTS[k] as unknown as Record<string, unknown>;
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { ...EFFECT_DEFAULTS[k] };
  const out: Record<string, unknown> = { ...d, ...(v as Record<string, unknown>) };
  for (const f of Object.keys(d)) {
    const x = out[f];
    if (typeof x !== typeof d[f] || (typeof x === 'number' && !Number.isFinite(x))) out[f] = d[f];
  }
  return out as unknown as EffectConfig;
}

/** Fill in missing effects/fields (older saved states have fewer effects) and drop removed ones. */
export function normalizeEffects(p: Partial<Record<EffectKey, Partial<EffectConfig>>> | null | undefined): EffectsState {
  const out = {} as EffectsState;
  const src = p && typeof p === 'object' ? p : null;
  for (const k of EFFECT_KEYS) out[k] = normalizeConfig(k, src ? src[k] : undefined);
  return out;
}

// ─── Presets ─────────────────────────────────────────────────────────────────

export interface Preset {
  id: string;
  name: string;
  effects: Partial<Record<EffectKey, Partial<EffectConfig>>>;
}

export const PRESETS: Preset[] = [
  {
    id: 'winter-night',
    name: 'Winter Night',
    effects: {
      snow:     { enabled: true, mode: 'normal', intensity: 60, speed: 40, windStrength: 30, windDirection: 10 },
      starfall: { enabled: true, mode: 'normal', intensity: 45, speed: 55, trailLength: 65, brightness: 80 },
    },
  },
  {
    id: 'cherry-blossom',
    name: 'Cherry Blossom',
    effects: {
      sakura:    { enabled: true, mode: 'normal', intensity: 55, speed: 38, windStrength: 20, windDirection: 8 },
      fireflies: { enabled: true, mode: 'gentle', intensity: 40, speed: 35, glowIntensity: 45, glowSize: 40 },
    },
  },
  {
    id: 'rainy-evening',
    name: 'Rainy Evening',
    effects: {
      rain: { enabled: true, mode: 'normal', intensity: 65, speed: 58, windStrength: 35, windDirection: 20 },
    },
  },
  {
    id: 'magical-forest',
    name: 'Magical Forest',
    effects: {
      fireflies: { enabled: true, mode: 'magical', intensity: 70, speed: 45, glowIntensity: 90, glowSize: 80 },
      starfall:  { enabled: true, mode: 'gentle',  intensity: 35, speed: 50, trailLength: 45, brightness: 60 },
    },
  },
  {
    id: 'quiet-night',
    name: 'Quiet Night',
    effects: {
      starfall: { enabled: true, mode: 'gentle', intensity: 25, speed: 45, trailLength: 45, brightness: 60 },
    },
  },
];

// ─── Saved configurations ────────────────────────────────────────────────────

export interface SavedConfig {
  id: string;
  name: string;
  state: EffectsState;
  createdAt: number;
}

// ─── Snow Play Settings ───────────────────────────────────────────────────────

export type SnowPlayPreset = 'casual' | 'fight' | 'gentle';

export type SnowPlayTool = 'snowball' | 'shovel';

export interface SnowPlaySettings {
  enabled:           boolean;
  /** Interaction tool: gather/throw snowballs, or clear snow with a brush. */
  tool:              SnowPlayTool;
  /** Clear-snow brush size 1–100. */
  brushSize:         number;
  gatherSensitivity: number;   // 1–100
  maxBallSize:       number;   // 1–100 (maps ~10–35 px radius)
  throwStrength:     number;   // 1–100
  throwSpeed:        number;   // 1–100
  impactIntensity:   number;   // 1–100
  trailEnabled:      boolean;
  cursorIntensity:   number;   // 1–100
  preset:            SnowPlayPreset;
}

export const SNOWPLAY_PRESETS: Record<SnowPlayPreset, Omit<SnowPlaySettings, 'enabled' | 'preset' | 'tool' | 'brushSize'>> = {
  casual: { gatherSensitivity: 50, maxBallSize: 55, throwStrength: 55, throwSpeed: 55, impactIntensity: 60, trailEnabled: true,  cursorIntensity: 50 },
  fight:  { gatherSensitivity: 75, maxBallSize: 80, throwStrength: 85, throwSpeed: 80, impactIntensity: 90, trailEnabled: true,  cursorIntensity: 70 },
  gentle: { gatherSensitivity: 30, maxBallSize: 35, throwStrength: 30, throwSpeed: 35, impactIntensity: 35, trailEnabled: false, cursorIntensity: 25 },
};

export const SNOWPLAY_DEFAULTS: SnowPlaySettings = {
  enabled: false,
  tool:    'snowball',
  brushSize: 45,
  preset:  'casual',
  ...SNOWPLAY_PRESETS.casual,
};

const LS_SNOWPLAY = 'atmos-snowplay-settings';

/**
 * Snow Play preferences persist, but the mode itself always starts OFF:
 * while it is on, the full-screen overlay captures every click, so resuming
 * it at launch would lock the desktop until the user finds the Exit button.
 */
export function loadSnowPlaySettings(): SnowPlaySettings {
  try {
    const raw = localStorage.getItem(LS_SNOWPLAY);
    if (raw) return { ...SNOWPLAY_DEFAULTS, ...JSON.parse(raw), enabled: false };
  } catch { /* ignore */ }
  return { ...SNOWPLAY_DEFAULTS };
}

export function persistSnowPlaySettings(s: SnowPlaySettings): void {
  try { localStorage.setItem(LS_SNOWPLAY, JSON.stringify(s)); } catch { /* ignore */ }
}

// ─── Persistence ─────────────────────────────────────────────────────────────

const LS_STATE = 'atmos-effects-state';
const LS_SAVED = 'atmos-saved-configs';

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v));
}

export function loadState(): EffectsState {
  try {
    const raw = localStorage.getItem(LS_STATE);
    if (raw) return normalizeEffects(JSON.parse(raw) as Partial<EffectsState>);
  } catch { /* ignore */ }
  return deepClone(EFFECT_DEFAULTS);
}

export function persistState(state: EffectsState): void {
  try { localStorage.setItem(LS_STATE, JSON.stringify(state)); } catch { /* ignore */ }
}

/**
 * Tolerant parse of the saved configurations. Anything that is not a list, and
 * entries without an id or an effects object, are dropped (the Effects page
 * renders `savedConfigs.map`, so a stored `null` or `{}` used to break it).
 * Valid entries are returned unchanged; their effects are normalised when applied.
 */
export function parseSavedConfigs(raw: string | null | undefined): SavedConfig[] {
  if (!raw) return [];
  try {
    const p = JSON.parse(raw) as unknown;
    if (!Array.isArray(p)) return [];
    const out: SavedConfig[] = [];
    const seen = new Set<string>();
    for (const c of p as Record<string, unknown>[]) {
      if (!c || typeof c !== 'object' || typeof c.id !== 'string' || seen.has(c.id)) continue;
      if (!c.state || typeof c.state !== 'object' || Array.isArray(c.state)) continue;
      seen.add(c.id);
      out.push({
        ...c,
        id: c.id,
        name: typeof c.name === 'string' ? c.name : 'Untitled',
        state: c.state as EffectsState,
        createdAt: typeof c.createdAt === 'number' ? c.createdAt : 0,
      });
    }
    return out;
  } catch { return []; }
}

export function loadSavedConfigs(): SavedConfig[] {
  try { return parseSavedConfigs(localStorage.getItem(LS_SAVED)); } catch { return []; }
}

export function persistSavedConfigs(configs: SavedConfig[]): void {
  try { localStorage.setItem(LS_SAVED, JSON.stringify(configs)); } catch { /* ignore */ }
}

/** Build a full EffectsState from a preset (effects not in the preset are disabled). */
export function stateFromPreset(preset: Preset): EffectsState {
  const base = normalizeEffects(deepClone(EFFECT_DEFAULTS));
  for (const [k, v] of Object.entries(preset.effects)) {
    const key = k as EffectKey;
    base[key] = { ...EFFECT_DEFAULTS[key], ...v };
  }
  return base;
}
