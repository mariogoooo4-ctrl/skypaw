/**
 * Match the weather outside — the main window's side (the rules are in data/weatherEffects.ts).
 *
 * useWeatherMatch(effects, profile, setEffects) is mounted once, in the settings store (App.tsx). It
 *   - reads the forecast the top bar's weather keeps in localStorage (no requests of its own),
 *   - applies the weather to the running look when it changes, through `setEffects` (the store's raw
 *     setter: every state it writes is already enforced for the wallpaper's profile), fading in steps,
 *   - lets the user's own changes win until the weather changes (decideMatch),
 *   - refreshes "Use my location" at start-up and every few hours (only with the user's consent).
 * The top bar chip and Settings change the switch with setWeatherMatchOn; Quick Controls reads the same
 * localStorage keys.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import type { EffectsState } from '../data/effectsState';
import type { SceneProfile } from '../scene/profiles';
import {
  LS_WEATHER_CFG, LS_WEATHER_DATA, WEATHER_SYNC_EVENT, parseCachedReading, parseConfig,
  type Units, type WeatherConfig, type WeatherReading,
} from '../data/weather';
import {
  LS_WEATHER_MATCH, RAMP_FRAME_MS, WEATHER_MATCH_EVENT, decideMatch, loadMatchPrefs, lookSig, matchOn, mergeLook,
  persistMatchPrefs, rampFrames, resumeMemory, weatherStatusLine, weatherTarget, type MatchPrefs,
} from '../data/weatherEffects';
import { loadLocationPrefs, locationErrorCode, persistLocationPrefs, placeFor, samePosition, shouldRelocate } from '../data/weatherLocation';
import { locatePosition, nameOf, saveLocatedPlace } from '../data/locateMe';

/** Main-window event: the location prefs changed (Settings shows the last error). */
export const WEATHER_LOCATION_EVENT = 'atmos-weather-location-changed';

function readWeather(): { config: WeatherConfig | null; reading: WeatherReading | null } {
  try {
    const { config } = parseConfig(localStorage.getItem(LS_WEATHER_CFG));
    return { config, reading: parseCachedReading(localStorage.getItem(LS_WEATHER_DATA), config) };
  } catch { return { config: null, reading: null }; }
}

/** The switch (the top bar chip's pause / resume and the Settings switch). */
export function setWeatherMatchOn(on: boolean): void {
  const p = loadMatchPrefs();
  persistMatchPrefs({ ...p, on, memory: on ? resumeMemory(p.memory) : p.memory });
  window.dispatchEvent(new Event(WEATHER_MATCH_EVENT));
}

/** For the chip, Settings and Quick Controls: is matching on, and what it is matching. */
export function useWeatherMatchStatus() {
  const read = () => {
    const { config, reading } = readWeather();
    const on = matchOn(loadMatchPrefs());
    const units: Units = config?.units ?? 'metric';
    return { on, configured: !!config, active: on && !!config && !!weatherTarget(reading), reading, units, line: weatherStatusLine(on && !!config, reading, units) };
  };
  const [s, setS] = useState(read);
  useEffect(() => {
    const update = () => setS(read());
    const onStorage = (e: StorageEvent) => { if (e.key === LS_WEATHER_MATCH || e.key === LS_WEATHER_DATA || e.key === LS_WEATHER_CFG) update(); };
    window.addEventListener(WEATHER_MATCH_EVENT, update);
    window.addEventListener(WEATHER_SYNC_EVENT, update);
    window.addEventListener('storage', onStorage);
    const id = setInterval(update, 60_000);
    return () => {
      window.removeEventListener(WEATHER_MATCH_EVENT, update);
      window.removeEventListener(WEATHER_SYNC_EVENT, update);
      window.removeEventListener('storage', onStorage);
      clearInterval(id);
    };
  }, []);
  return s;
}

const save = (p: MatchPrefs) => persistMatchPrefs(p);

interface Ramp { frames: EffectsState[]; i: number; timer: ReturnType<typeof setTimeout> | undefined; written: EffectsState | null; profileId: string }

export function useWeatherMatch(effects: EffectsState, profile: SceneProfile, setEffects: (s: EffectsState) => void): void {
  const effectsRef = useRef(effects);
  effectsRef.current = effects;
  const profileRef = useRef(profile);
  profileRef.current = profile;
  const ramp = useRef<Ramp | null>(null);

  /** Stop a fade; the look it reached counts as the weather's (so the next decision is not a "user change"). */
  const stopRamp = useCallback((claim: boolean) => {
    const r = ramp.current;
    if (!r) return;
    clearTimeout(r.timer);
    ramp.current = null;
    const p = loadMatchPrefs();
    save({ ...p, ramping: false, memory: claim ? { ...p.memory, appliedSig: lookSig(effectsRef.current), appliedKey: null } : p.memory });
  }, []);

  const startRamp = useCallback((from: EffectsState, to: EffectsState) => {
    const r: Ramp = { frames: rampFrames(from, to), i: 0, timer: undefined, written: null, profileId: profileRef.current.id };
    ramp.current = r;
    save({ ...loadMatchPrefs(), ramping: true });
    const step = () => {
      if (ramp.current !== r) return;
      // The wallpaper changed under the fade: its frames were checked for the old profile. Stop here and
      // decide again for the new one (the frames written so far count as the weather's).
      if (profileRef.current.id !== r.profileId) { stopRamp(true); evaluateRef.current(); return; }
      const frame = mergeLook(effectsRef.current, r.frames[r.i]);
      r.written = frame;
      r.i++;
      const last = r.i >= r.frames.length;
      if (last) { ramp.current = null; save({ ...loadMatchPrefs(), ramping: false }); }
      else r.timer = setTimeout(step, RAMP_FRAME_MS);
      setEffects(frame);
    };
    step();
  }, [setEffects, stopRamp]);

  const evaluate = useCallback(() => {
    if (ramp.current) return;
    const cur = effectsRef.current;
    const { config, reading } = readWeather();
    let prefs = loadMatchPrefs();
    if (prefs.ramping) {
      // Skypaw closed during a fade: the partial look is the weather's; the decision below finishes it.
      prefs = { ...prefs, ramping: false, memory: { ...prefs.memory, appliedSig: lookSig(cur), appliedKey: null } };
      save(prefs);
    }
    const d = decideMatch(prefs.memory, { effects: cur, target: weatherTarget(reading), profile: profileRef.current, on: matchOn(prefs) && !!config });
    if (d.memory !== prefs.memory) save({ ...prefs, memory: d.memory });
    if (d.apply) startRamp(cur, d.apply);
  }, [startRamp]);
  const evaluateRef = useRef(evaluate);
  evaluateRef.current = evaluate;

  // Every effects change (and wallpaper profile change): our own fade frames are skipped; anything else
  // that changes the look during a fade is the user's, and stops it.
  useEffect(() => {
    const r = ramp.current;
    if (r) {
      if (effects === r.written || (r.written && lookSig(effects) === lookSig(r.written))) return;
      stopRamp(false);
    }
    evaluate();
  }, [effects, profile.id, evaluate, stopRamp]);

  // A new reading or place, the switch, and a slow check (a reading going stale, the hour turning).
  useEffect(() => {
    const onWeather = () => evaluate();
    const onSwitch = () => { stopRamp(true); evaluate(); };
    window.addEventListener(WEATHER_SYNC_EVENT, onWeather);
    window.addEventListener(WEATHER_MATCH_EVENT, onSwitch);
    const id = setInterval(evaluate, 60_000);
    return () => {
      window.removeEventListener(WEATHER_SYNC_EVENT, onWeather);
      window.removeEventListener(WEATHER_MATCH_EVENT, onSwitch);
      clearInterval(id);
    };
  }, [evaluate, stopRamp]);

  // Stop a running fade when the store unmounts (StrictMode re-mounts in development).
  useEffect(() => () => { const r = ramp.current; if (r) clearTimeout(r.timer); ramp.current = null; }, []);

  // "Use my location": read the position again at start-up and every few hours, with consent only.
  useEffect(() => {
    let disposed = false, first = true, busy = false;
    const check = async () => {
      if (busy) return;
      const atStart = first;
      first = false;
      const prefs = loadLocationPrefs();
      if (!shouldRelocate(prefs, readWeather().config, Date.now(), atStart)) return;
      busy = true;
      persistLocationPrefs({ ...prefs, locatedAt: Date.now() });   // one attempt per period, also when it fails
      let lastError: ReturnType<typeof locationErrorCode> | null = null;
      try {
        // Never the macOS prompt from here: after an update of the ad-hoc signed app macOS may
        // ask again, and that waits for the user's own "Use my location" (the last place stays).
        const pos = await locatePosition(false);
        const cfg = readWeather().config;
        // The user picked a place by hand meanwhile: keep it.
        if (!disposed && cfg && cfg.source === 'location' && !samePosition(pos, cfg.place)) saveLocatedPlace(placeFor(pos, await nameOf(pos)), cfg.units);
      } catch (e) {
        lastError = locationErrorCode(e);
      } finally {
        busy = false;
      }
      persistLocationPrefs({ ...loadLocationPrefs(), lastError });
      window.dispatchEvent(new Event(WEATHER_LOCATION_EVENT));
    };
    void check();
    const id = setInterval(() => { void check(); }, 15 * 60_000);
    return () => { disposed = true; clearInterval(id); };
  }, []);
}
