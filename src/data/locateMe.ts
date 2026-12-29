/**
 * "Use my location" — the calls (Tauri). The rules live in weatherLocation.ts.
 *
 * locatePlace(): the OS position (Rust `locate_me`, rounded to about 1 km there and again here) named with
 * Nominatim reverse ("reverse" kind of `weather_request`); "Your location" when no name comes back.
 * Rejects with an Error whose message is one of the LocationErrorCode values.
 */
import { invoke } from '@tauri-apps/api/core';
import { LS_WEATHER_CFG, LS_WEATHER_DATA, WEATHER_SYNC_EVENT, type Units, type WeatherConfig, type WeatherPlace } from './weather';
import { locationErrorCode, parseReverseGeocode, placeFor, roundPosition } from './weatherLocation';

interface WeatherHttp { status: number; body: string; expires: string | null }

/**
 * The rounded position from the OS (never stored or logged unrounded). `prompt: false` (the
 * automatic refresh) never shows the macOS permission prompt; it fails with 'ask' instead.
 */
export async function locatePosition(prompt = true): Promise<{ lat: number; lon: number }> {
  let raw: unknown;
  try { raw = await invoke('locate_me', { prompt }); } catch (e) { throw new Error(locationErrorCode(e)); }
  const pos = roundPosition(raw as { lat: unknown; lon: unknown });
  if (!pos) throw new Error('unavailable');
  return pos;
}

/** A name for a rounded position, or null (no connection, nothing found). */
export async function nameOf(pos: { lat: number; lon: number }): Promise<string | null> {
  try {
    const r = await invoke<WeatherHttp>('weather_request', { kind: 'reverse', lat: pos.lat, lon: pos.lon });
    return r.status === 200 ? parseReverseGeocode(r.body) : null;
  } catch { return null; }
}

export async function locatePlace(): Promise<WeatherPlace> {
  const pos = await locatePosition();
  return placeFor(pos, await nameOf(pos));
}

/**
 * Store a place from "Use my location" (the automatic refresh; the setup panel uses `useWeather().saveConfig`).
 * The old reading is dropped so the forecast for the new place is fetched at once.
 */
export function saveLocatedPlace(place: WeatherPlace, units: Units): void {
  const cfg: WeatherConfig = { v: 2, place, units, source: 'location' };
  try {
    localStorage.setItem(LS_WEATHER_CFG, JSON.stringify(cfg));
    localStorage.removeItem(LS_WEATHER_DATA);
  } catch { /* ignore */ }
  window.dispatchEvent(new Event(WEATHER_SYNC_EVENT));
}
