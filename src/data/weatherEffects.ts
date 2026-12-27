/**
 * Match the weather outside — the pure rules (no React, no Tauri; Node tests load this module).
 *
 * 1. weatherTarget(reading): the MET Norway symbol of the current hour, the temperature, the wind and
 *    day / night → what the sky is doing, in effect terms:
 *
 *      MET Norway symbol                       effect
 *      ─────────────────────────────────────   ─────────────────────────────────────────────────
 *      lightsnow, lightsnowshowers             Snow, Light
 *      snow, snowshowers                       Snow, Medium
 *      heavysnow, heavysnowshowers             Snow, Heavy
 *      …snow…andthunder                        Snow, Heavy
 *      sleet (any strength, showers, thunder)  Snow, Light (sleet)
 *      lightrain, lightrainshowers             Rain, Light
 *      rain, rainshowers                       Rain, Medium
 *      heavyrain, heavyrainshowers             Rain, Heavy
 *      …rain…andthunder                        Rain, Heavy
 *      fog                                     no snow or rain; Starfall off; the rest at Light
 *      clearsky / fair, at night               no snow or rain; a gentle Starfall where the wallpaper
 *                                              offers Starfall looks (open wallpapers: none)
 *      clearsky / fair / partlycloudy / cloudy no snow or rain; the wallpaper's own look stays
 *      wind ≥ 6 m/s / ≥ 11 m/s                 a breeze / a stronger drift for snow, rain, petals,
 *                                              leaves and pollen (never weaker than the look's own)
 *
 *    Snow or rain at Medium or Heavy also turns Starfall off (no stars behind the clouds).
 *
 * 2. applyWeather(look, target, profile): the user's look with the weather on top, always inside what
 *    the wallpaper's scene profile allows (enforce.ts). An effect the profile forbids is never added:
 *    sleet or wet snow (above +0.5 °C) becomes Light rain on a rain-only wallpaper, rain at or below
 *    +1 °C becomes Light snow on a snow-only wallpaper, and otherwise the user's look is kept unchanged.
 *
 * 3. decideMatch(memory, input): when to apply it.
 *      - The weather is applied when matching is on and the weather (its target key) changes.
 *      - A change the user makes (a look, Amount, Fine-tune, a wallpaper switch that changed the effects)
 *        wins: it becomes the user's look, and the weather is not applied again until the weather changes.
 *      - Turning matching off (or removing the weather) puts the user's look back if the weather's
 *        version is still running.
 *
 * 4. rampFrames(from, to): the weather never changes the effects in one jump. Effects that stop fade out
 *    first, then the new ones fade in from almost nothing (each frame is a subset of the old or the new
 *    set, so every frame is an allowed combination).
 */
import { AMOUNT_MODES, amountPatch, type AmountLevel } from './amount.ts';
import { EFFECT_KEYS, STARFALL_MODES, normalizeEffects, type EffectConfig, type EffectKey, type EffectsState } from './effectsState.ts';
import { formatTemp, symbolInfo, type Units, type WeatherReading } from './weather.ts';
import { activeEffects, enforceScene, isAllowedCombination } from '../scene/enforce.ts';
import { sceneEffectKeys, type SceneProfile } from '../scene/profiles.ts';

// ── 1. The weather in effect terms ────────────────────────────────────────────

export type Precip = 'none' | 'snow' | 'rain';
export type WindLevel = 'calm' | 'breezy' | 'windy';

export interface WeatherTarget {
  /** Changes only when the effects would change: the "weather change" the user's override lasts until. */
  key: string;
  precip: Precip;
  level: AmountLevel;
  sleet: boolean;
  thunder: boolean;
  fog: boolean;
  /** A clear (or mostly clear) night: room for a calm starry look. */
  starry: boolean;
  wind: WindLevel;
  tempC: number;
  /** "Light snow", "Fog"… (the forecast's own words). */
  label: string;
}

/** A reading older than this is not acted on (Skypaw was offline): the effects stay as they are. */
export const STALE_MS = 6 * 3600_000;
export const BREEZY_MS = 6;
export const WINDY_MS = 11;

const levelOf = (base: string): AmountLevel => (base.startsWith('light') ? 'light' : base.startsWith('heavy') ? 'heavy' : 'medium');

export function windLevel(ms: number | null | undefined): WindLevel {
  if (typeof ms !== 'number' || !Number.isFinite(ms)) return 'calm';
  return ms >= WINDY_MS ? 'windy' : ms >= BREEZY_MS ? 'breezy' : 'calm';
}

/** A MET Norway reading → the weather target (null without a usable, fresh reading). */
export function weatherTarget(r: Pick<WeatherReading, 'symbol' | 'tempC' | 'windMs'> & { fetchedAt?: number } | null | undefined, now = Date.now()): WeatherTarget | null {
  if (!r || typeof r.symbol !== 'string' || !Number.isFinite(r.tempC)) return null;
  if (typeof r.fetchedAt === 'number' && now - r.fetchedAt > STALE_MS) return null;
  const [base = '', variant = ''] = r.symbol.split('_');
  const thunder = base.includes('thunder');
  const sleet = base.includes('sleet');
  let precip: Precip = 'none';
  let level: AmountLevel = 'medium';
  if (base.includes('snow')) { precip = 'snow'; level = thunder ? 'heavy' : levelOf(base); }
  else if (sleet) { precip = 'snow'; level = 'light'; }
  else if (base.includes('rain')) { precip = 'rain'; level = thunder ? 'heavy' : levelOf(base); }
  const fog = base === 'fog';
  const starry = precip === 'none' && variant === 'night' && (base === 'clearsky' || base === 'fair');
  const wind = windLevel(r.windMs);
  const tempC = r.tempC;
  // The temperature matters only where it can change the look (the fallbacks in pickPrecip).
  const temp = precip === 'rain' && tempC <= 1 ? ':cold' : precip === 'snow' && (sleet || tempC > 0.5) ? ':wet' : '';
  const key = precip === 'none'
    ? `none${fog ? ':fog' : ''}${starry ? ':stars' : ''}:${wind}`
    : `${precip}:${level}${sleet ? ':sleet' : ''}${temp}:${wind}`;
  return { key, precip, level, sleet, thunder, fog, starry, wind, tempC, label: symbolInfo(r.symbol).label };
}

// ── 2. The weather on top of the user's look ──────────────────────────────────

/** The fields that make a look (the same ones the scene engine and Amount set). */
export const LOOK_FIELDS: readonly (keyof EffectConfig)[] = [
  'intensity', 'speed', 'windStrength', 'windDirection', 'glowIntensity', 'glowSize', 'trailLength', 'brightness', 'splashIntensity',
];
const WINDY_EFFECTS: ReadonlySet<EffectKey> = new Set<EffectKey>(['snow', 'rain', 'sakura', 'autumnLeaves', 'pollen']);
const PRECIP: readonly EffectKey[] = ['snow', 'rain'];

const off = (s: EffectsState, k: EffectKey) => { if (s[k].enabled) s[k] = { ...s[k], enabled: false }; };

/** Which precipitation effect the wallpaper can show for this weather (null: none it allows). */
export function pickPrecip(t: WeatherTarget, profile: SceneProfile): { key: 'snow' | 'rain'; level: AmountLevel } | null {
  if (t.precip === 'none') return null;
  const can = (k: EffectKey) => profile.compatible.includes(k);
  if (t.precip === 'snow') {
    if (can('snow')) return { key: 'snow', level: t.level };
    if ((t.sleet || t.tempC > 0.5) && can('rain')) return { key: 'rain', level: 'light' };
    return null;
  }
  if (can('rain')) return { key: 'rain', level: t.level };
  if (t.tempC <= 1 && can('snow')) return { key: 'snow', level: 'light' };
  return null;
}

/** Does the wallpaper's profile offer Starfall in one of its looks (so stars suit it)? */
const starsSuit = (profile: SceneProfile) => profile.presets.some(p => sceneEffectKeys(p).includes('starfall'));

function applyWind(s: EffectsState, wind: WindLevel): void {
  if (wind === 'calm') return;
  const strength = wind === 'windy' ? 65 : 45, dir = wind === 'windy' ? 35 : 20;
  for (const k of EFFECT_KEYS) {
    if (!s[k].enabled || !WINDY_EFFECTS.has(k)) continue;
    const c = s[k];
    const sign = c.windDirection < 0 ? -1 : 1;
    const ws = Math.max(c.windStrength, strength), wd = sign * Math.max(Math.abs(c.windDirection), dir);
    if (ws !== c.windStrength || wd !== c.windDirection) s[k] = { ...c, windStrength: ws, windDirection: wd };
  }
}

/**
 * The user's look (`look`) with the weather on top, enforced for the wallpaper's profile. Returns an
 * effects state whose non-look fields (drifts, cursor play, droplets…) are the look's own.
 */
export function applyWeather(look: EffectsState, t: WeatherTarget, profile: SceneProfile): EffectsState {
  const base = enforceScene(normalizeEffects(look), null, profile);
  const s: EffectsState = { ...base };
  if (t.precip === 'none') {
    for (const k of PRECIP) off(s, k);
    if (t.fog) {
      off(s, 'starfall');
      for (const k of activeEffects(s)) s[k] = { ...s[k], ...amountPatch(k, 'light') };
    } else if (t.starry && !s.starfall.enabled && starsSuit(profile) && isAllowedCombination([...activeEffects(s), 'starfall'], profile)) {
      s.starfall = { ...s.starfall, ...STARFALL_MODES.gentle, intensity: 25, enabled: true };
    }
    applyWind(s, t.wind);
    return enforceScene(s, base, profile);
  }
  const want = pickPrecip(t, profile);
  if (!want) return base;
  off(s, want.key === 'snow' ? 'rain' : 'snow');
  if (want.level !== 'light') off(s, 'starfall');
  const before: EffectsState = { ...s, [want.key]: { ...s[want.key], enabled: false } };
  s[want.key] = { ...s[want.key], ...amountPatch(want.key, want.level), enabled: true };
  applyWind(s, t.wind);
  const out = enforceScene(s, before, profile);
  return out[want.key].enabled ? out : base;
}

/** What the weather does on this wallpaper, for the status line: 'Snow' / 'Rain' / null (nothing added). */
export function weatherEffectOf(t: WeatherTarget, profile: SceneProfile): 'snow' | 'rain' | null {
  return pickPrecip(t, profile)?.key ?? null;
}

// ── 3. When to apply it ───────────────────────────────────────────────────────

/** A look's fingerprint: the running effects and their look fields (changes elsewhere are not a "look"). */
export function lookSig(s: EffectsState): string {
  return EFFECT_KEYS.filter(k => s[k]?.enabled)
    .map(k => `${k}:${s[k].mode}:${LOOK_FIELDS.map(f => Math.round(Number(s[k][f]) || 0)).join(',')}`)
    .join('|');
}

/** The look fields (and on / mode) of `look`, every other field of `cur`. */
export function mergeLook(cur: EffectsState, look: EffectsState): EffectsState {
  const out = { ...cur };
  for (const k of EFFECT_KEYS) {
    const l = look[k] as unknown as Record<string, unknown>;
    const patch: Record<string, unknown> = { enabled: l.enabled, mode: l.mode };
    for (const f of LOOK_FIELDS) patch[f] = l[f];
    // Fields a mode table sets as part of the look (rain splashes / evaporation, autumn gusts / decay).
    for (const f of ['evaporation', 'decay', 'gustEnabled'] as const) patch[f] = l[f];
    out[k] = { ...cur[k], ...patch } as EffectConfig;
  }
  return out;
}

export interface MatchMemory {
  /** The user's own look (what was running before the weather changed it). */
  baseline: EffectsState | null;
  /** The target key and look the weather last put on (null: the user's look is running). */
  appliedKey: string | null;
  appliedSig: string | null;
  /** The profile the weather was applied for (a wallpaper switch re-applies it). */
  profileId: string | null;
  /** The user changed the weather's look while the weather was this: wait for another weather. */
  overrideKey: string | null;
}

export const EMPTY_MEMORY: MatchMemory = { baseline: null, appliedKey: null, appliedSig: null, profileId: null, overrideKey: null };

export interface MatchInput {
  effects: EffectsState;
  target: WeatherTarget | null;
  profile: SceneProfile;
  /** Matching is switched on and a place is set. */
  on: boolean;
}

export interface MatchDecision {
  memory: MatchMemory;
  /** The effects to fade to (null: leave them). */
  apply: EffectsState | null;
  /** Why (for tests and the status line). */
  reason: 'off' | 'restore' | 'no-weather' | 'user-wins' | 'same' | 'applied';
}

/** Pure decision; same memory object when nothing changes. */
export function decideMatch(m: MatchMemory, i: MatchInput): MatchDecision {
  let mem = m;
  const cur = lookSig(i.effects);
  const weatherOwns = mem.appliedSig !== null && cur === mem.appliedSig;
  if (!weatherOwns) {
    // The user's look is running: it is the baseline. If the weather's look was running before, the user
    // changed it: that choice wins while the weather stays the same.
    const overrideKey = mem.appliedSig !== null ? (i.target?.key ?? mem.appliedKey) : mem.overrideKey;
    if (mem.baseline === null || lookSig(mem.baseline) !== cur || mem.appliedSig !== null || overrideKey !== mem.overrideKey) {
      mem = { baseline: i.effects, appliedKey: null, appliedSig: null, profileId: null, overrideKey };
    }
  }
  if (!i.on) {
    if (weatherOwns && mem.baseline) {
      const back = mergeLook(i.effects, enforceScene(normalizeEffects(mem.baseline), null, i.profile));
      return { memory: { ...EMPTY_MEMORY, baseline: back }, apply: lookSig(back) === cur ? null : back, reason: 'restore' };
    }
    return { memory: mem, apply: null, reason: 'off' };
  }
  const t = i.target;
  if (!t) return { memory: mem, apply: null, reason: 'no-weather' };
  if (mem.overrideKey !== null) {
    if (t.key === mem.overrideKey) return { memory: mem, apply: null, reason: 'user-wins' };
    mem = { ...mem, overrideKey: null };   // the weather changed: the weather leads again
  }
  if (weatherOwns && t.key === mem.appliedKey && i.profile.id === mem.profileId) return { memory: mem, apply: null, reason: 'same' };
  // The user's look; after a wallpaper switch that kept the weather's effects, a look the new wallpaper
  // cannot show at all is replaced by what runs now (so the switch never ends with nothing on).
  let look = mem.baseline ?? i.effects;
  if (mem.profileId !== null && mem.profileId !== i.profile.id && activeEffects(look).length > 0
    && activeEffects(enforceScene(normalizeEffects(look), null, i.profile)).length === 0) look = i.effects;
  const next = mergeLook(i.effects, applyWeather(look, t, i.profile));
  const sig = lookSig(next);
  const memory: MatchMemory = { ...mem, baseline: look, appliedKey: t.key, appliedSig: sig, profileId: i.profile.id, overrideKey: null };
  return { memory, apply: sig === cur ? null : next, reason: sig === cur ? 'same' : 'applied' };
}

/** Matching switched back on (the chip's resume or the Settings switch): the weather leads again at once. */
export const resumeMemory = (m: MatchMemory): MatchMemory => (m.overrideKey === null ? m : { ...m, overrideKey: null });

// ── 4. No jumps: fade out, then fade in ───────────────────────────────────────

const lerp = (a: number, b: number, t: number) => Math.round(a + (b - a) * t);

/**
 * Frames from `from` to `to` (the last frame is `to` itself). Effects that stop fade out over `outSteps`
 * frames while the running ones move to their new values; then new effects fade in over `inSteps` frames.
 * Intensity never drops below 1 while an effect is on (1 = almost nothing, the renderers' minimum).
 */
export function rampFrames(from: EffectsState, to: EffectsState, outSteps = 6, inSteps = 8): EffectsState[] {
  const removed = EFFECT_KEYS.filter(k => from[k].enabled && !to[k].enabled);
  const added = EFFECT_KEYS.filter(k => !from[k].enabled && to[k].enabled);
  const kept = EFFECT_KEYS.filter(k => from[k].enabled && to[k].enabled);
  const keptChanges = kept.some(k => LOOK_FIELDS.some(f => from[k][f] !== to[k][f]) || from[k].mode !== to[k].mode);
  const frames: EffectsState[] = [];
  const numeric = (a: EffectConfig, b: EffectConfig, t: number): Partial<EffectConfig> => {
    const out: Record<string, number> = {};
    for (const f of LOOK_FIELDS) out[f] = lerp(Number(a[f]), Number(b[f]), t);
    return out as Partial<EffectConfig>;
  };
  if (removed.length || keptChanges) {
    for (let i = 1; i <= outSteps; i++) {
      const t = i / outSteps;
      const f: EffectsState = { ...to };
      for (const k of added) f[k] = { ...to[k], enabled: false };
      for (const k of kept) f[k] = { ...to[k], ...numeric(from[k], to[k], t) };
      for (const k of removed) f[k] = i === outSteps ? to[k] : { ...from[k], intensity: Math.max(1, lerp(from[k].intensity, 1, t)) };
      frames.push(f);
    }
  }
  if (added.length) {
    for (let i = 1; i <= inSteps; i++) {
      if (i === inSteps) { frames.push(to); break; }
      const t = i / inSteps;
      const f: EffectsState = { ...to };
      for (const k of added) f[k] = { ...to[k], intensity: Math.max(1, Math.round(to[k].intensity * t)) };
      frames.push(f);
    }
  }
  if (!frames.length || frames[frames.length - 1] !== to) frames.push(to);
  return frames;
}

/** Time between two frames: a whole change takes about half a minute. */
export const RAMP_FRAME_MS = 2500;

// ── Persistence ('atmos-weather-match') and the status line ──────────────────

export const LS_WEATHER_MATCH = 'atmos-weather-match';
/** Main-window event: the switch changed (the top bar chip, Settings). */
export const WEATHER_MATCH_EVENT = 'atmos-weather-match-changed';

export interface MatchPrefs {
  v: 1;
  /** null = never set: on, once weather is set up (the default). */
  on: boolean | null;
  memory: MatchMemory;
  /** A fade was under way (Skypaw closed mid-way): finish it at the next start. */
  ramping: boolean;
}

export const EMPTY_MATCH_PREFS: MatchPrefs = { v: 1, on: null, memory: EMPTY_MEMORY, ramping: false };

/** Matching is on: the user's switch, or the default (on) when it was never set. */
export const matchOn = (p: Pick<MatchPrefs, 'on'>): boolean => p.on !== false;

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);
const strOrNull = (v: unknown) => (typeof v === 'string' ? v : null);

/** Tolerant parse; a stored baseline is normalised (unknown or removed effects dropped). */
export function parseMatchPrefs(raw: string | null | undefined): MatchPrefs {
  if (!raw) return EMPTY_MATCH_PREFS;
  try {
    const p = JSON.parse(raw) as Partial<MatchPrefs> | null;
    if (!p || typeof p !== 'object') return EMPTY_MATCH_PREFS;
    const m = (p.memory && typeof p.memory === 'object' ? p.memory : {}) as Partial<MatchMemory>;
    const baseline = m.baseline && typeof m.baseline === 'object' && !Array.isArray(m.baseline) ? normalizeEffects(m.baseline) : null;
    return {
      v: 1,
      on: typeof p.on === 'boolean' ? p.on : null,
      memory: { baseline, appliedKey: strOrNull(m.appliedKey), appliedSig: strOrNull(m.appliedSig), profileId: strOrNull(m.profileId), overrideKey: strOrNull(m.overrideKey) },
      ramping: p.ramping === true,
    };
  } catch { return EMPTY_MATCH_PREFS; }
}

export function loadMatchPrefs(s: KV | null = store()): MatchPrefs {
  try { return parseMatchPrefs(s?.getItem(LS_WEATHER_MATCH)); } catch { return EMPTY_MATCH_PREFS; }
}

export function persistMatchPrefs(p: MatchPrefs, s: KV | null = store()): void {
  try { s?.setItem(LS_WEATHER_MATCH, JSON.stringify(p)); } catch { /* ignore */ }
}

/** "Weather: Light snow, -2°" (null when matching is off or there is no reading to show). */
export function weatherStatusLine(on: boolean, reading: Pick<WeatherReading, 'symbol' | 'tempC'> | null, units: Units): string | null {
  if (!on || !reading || !Number.isFinite(reading.tempC)) return null;
  return `Weather: ${symbolInfo(reading.symbol).label}, ${formatTemp(reading.tempC, units)}`;
}

/** The modes each Amount level writes (re-exported so the UI and tests name the same table). */
export { AMOUNT_MODES };
