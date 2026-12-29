/**
 * "Use my location" for the weather — the pure part (no React, no Tauri; Node tests load it).
 *
 * The position comes from the operating system's location service through the Rust command `locate_me`
 * (src-tauri/src/location.rs), only after the user chose "Use my location". It is rounded to two decimals
 * (about 1 km) in Rust and again here before it is stored or sent; precise coordinates are never kept or
 * logged. The place is named with OpenStreetMap Nominatim's reverse search ("reverse" request kind in
 * weather_http.rs, same rules and attribution as the place search), falling back to "Your location".
 *
 * Persisted ('atmos-weather-location'):
 *   consent   — 'granted' after "Use my location", 'declined' after "Not now" (null: never asked);
 *   offered   — the calm first-time offer was answered (it is not shown again);
 *   locatedAt — when the position was last asked for (again at start-up and every few hours, also after a failure);
 *   lastError — the reason the last automatic refresh failed (shown in Settings), or null.
 *               'ask' (macOS): macOS has no answer for Skypaw (again, e.g. after an update, which
 *               it treats as a new app); the refresh never shows the prompt, the last place stays.
 */
import type { WeatherConfig, WeatherPlace } from './weather.ts';

export const LS_WEATHER_LOCATION = 'atmos-weather-location';
/** Read the position again at most this often while Skypaw runs ("every few hours"). */
export const LOCATE_EVERY_MS = 3 * 3600_000;
/** At start-up, skip the refresh if the position was read this recently (quick restarts). */
export const LOCATE_START_MIN_MS = 10 * 60_000;
export const YOUR_LOCATION = 'Your location';
/** The privacy line shown wherever the location is offered (the website's privacy page says the same). */
export const LOCATION_PRIVACY = 'Your location stays on this computer. Only a rounded position (about 1 km) is sent: to MET Norway for the forecast and to OpenStreetMap to name the place.';

export type LocationErrorCode = 'denied' | 'off' | 'timeout' | 'unavailable' | 'unsupported' | 'ask';
const CODES: readonly LocationErrorCode[] = ['denied', 'off', 'timeout', 'unavailable', 'unsupported', 'ask'];

export interface LocationPrefs {
  v: 1;
  consent: 'granted' | 'declined' | null;
  offered: boolean;
  locatedAt: number | null;
  lastError: LocationErrorCode | null;
}

export const EMPTY_LOCATION_PREFS: LocationPrefs = { v: 1, consent: null, offered: false, locatedAt: null, lastError: null };

/** Two decimals: about 1.1 km. No negative zero. */
export function roundCoord(x: number): number {
  const r = Math.round(x * 100) / 100;
  return r === 0 ? 0 : r;
}

/** A position → the rounded position Skypaw keeps, or null when it is not a real position. */
export function roundPosition(p: { lat: unknown; lon: unknown } | null | undefined): { lat: number; lon: number } | null {
  if (!p) return null;
  const lat = Number(p.lat), lon = Number(p.lon);
  if (typeof p.lat !== 'number' || typeof p.lon !== 'number' || !Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
  return { lat: roundCoord(lat), lon: roundCoord(lon) };
}

/** Same rounded position (so a refresh that did not move does not reset the forecast). */
export const samePosition = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) =>
  roundCoord(a.lat) === roundCoord(b.lat) && roundCoord(a.lon) === roundCoord(b.lon);

/**
 * Nominatim `reverse` (jsonv2) → a short place name: "Town, Country" from the address, else the first two
 * parts of the display name. Null when the service found nothing (the caller says "Your location").
 */
export function parseReverseGeocode(body: string): string | null {
  let j: { error?: unknown; name?: unknown; display_name?: unknown; address?: Record<string, unknown> } | null;
  try { j = JSON.parse(body); } catch { return null; }
  if (!j || typeof j !== 'object' || j.error) return null;
  const a = j.address && typeof j.address === 'object' ? j.address : {};
  const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);
  const local = str(a.city) ?? str(a.town) ?? str(a.village) ?? str(a.municipality) ?? str(a.hamlet) ?? str(a.suburb)
    ?? str(j.name) ?? str(a.county) ?? str(a.state);
  const country = str(a.country);
  if (local) return country && country !== local ? `${local}, ${country}` : local;
  const display = str(j.display_name);
  if (!display) return null;
  return display.split(',').map(s => s.trim()).filter(Boolean).slice(0, 2).join(', ') || null;
}

/** The place for a rounded position and its reverse-geocoded name. */
export function placeFor(pos: { lat: number; lon: number }, name: string | null): WeatherPlace {
  return { name: name ?? YOUR_LOCATION, lat: roundCoord(pos.lat), lon: roundCoord(pos.lon) };
}

/** An error from `locate_me` → one of the known reasons ('unavailable' for anything else). */
export function locationErrorCode(e: unknown): LocationErrorCode {
  const msg = String((e as { message?: unknown })?.message ?? e ?? '').trim().toLowerCase();
  return (CODES as readonly string[]).includes(msg) ? (msg as LocationErrorCode) : 'unavailable';
}

/** One plain sentence for a reason, with where to fix it on this system. */
export function locationErrorText(code: LocationErrorCode, mac: boolean): string {
  switch (code) {
    case 'off':
      return mac ? 'Location Services are off in System Settings › Privacy & Security. You can search for your town instead.'
        : 'Location is off in Windows Settings (Privacy & security › Location). You can search for your town instead.';
    case 'denied':
      return mac ? 'Skypaw isn’t allowed to use your location. Turn it on in System Settings › Privacy & Security › Location Services, or search for your town.'
        : 'Location is off for desktop apps in Windows Settings (Privacy & security › Location). You can search for your town instead.';
    case 'timeout': return 'Your location didn’t come in time. Try again, or search for your town.';
    case 'unsupported': return 'This computer can’t tell its location. Search for your town instead.';
    case 'ask': return 'macOS asks again for your location after an update. To allow it, choose Weather › Change › Use my location. Until then the last place is used.';
    default: return 'Your location isn’t available right now. Try again, or search for your town.';
  }
}

// ── Persistence ──────────────────────────────────────────────────────────────

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

/** Tolerant parse: anything unknown falls back to "never asked". */
export function parseLocationPrefs(raw: string | null | undefined): LocationPrefs {
  if (!raw) return EMPTY_LOCATION_PREFS;
  try {
    const p = JSON.parse(raw) as Partial<LocationPrefs> | null;
    if (!p || typeof p !== 'object') return EMPTY_LOCATION_PREFS;
    return {
      v: 1,
      consent: p.consent === 'granted' || p.consent === 'declined' ? p.consent : null,
      offered: p.offered === true,
      locatedAt: typeof p.locatedAt === 'number' && Number.isFinite(p.locatedAt) ? p.locatedAt : null,
      lastError: (CODES as readonly unknown[]).includes(p.lastError) ? p.lastError as LocationErrorCode : null,
    };
  } catch { return EMPTY_LOCATION_PREFS; }
}

export function loadLocationPrefs(s: KV | null = store()): LocationPrefs {
  try { return parseLocationPrefs(s?.getItem(LS_WEATHER_LOCATION)); } catch { return EMPTY_LOCATION_PREFS; }
}

export function persistLocationPrefs(p: LocationPrefs, s: KV | null = store()): void {
  try { s?.setItem(LS_WEATHER_LOCATION, JSON.stringify(p)); } catch { /* ignore */ }
}

/** "Use my location" worked: consent given, the offer answered, the time of the reading. */
export const grantedAt = (p: LocationPrefs, now: number): LocationPrefs => ({ ...p, consent: 'granted', offered: true, locatedAt: now, lastError: null });
/** "Not now" (or the user searched instead): the calm offer is not shown again. */
export const declined = (p: LocationPrefs): LocationPrefs => ({ ...p, consent: p.consent === 'granted' ? 'granted' : 'declined', offered: true });

/**
 * Read the position again now? Only for a place that came from "Use my location", with consent:
 * at start-up (unless it was read in the last few minutes) and then every few hours.
 * A place picked by hand is kept until the user chooses "Use my location" again.
 */
export function shouldRelocate(p: LocationPrefs, cfg: WeatherConfig | null, now: number, atStart: boolean): boolean {
  if (!cfg || cfg.source !== 'location' || p.consent !== 'granted') return false;
  if (p.locatedAt === null) return true;
  return now - p.locatedAt >= (atStart ? LOCATE_START_MIN_MS : LOCATE_EVERY_MS);
}
