/**
 * Real weather (RC2): MET Norway Locationforecast 2.0 for the forecast and OpenStreetMap Nominatim for
 * finding a place. Both are keyless and allow commercial use with attribution (see WEATHER_ATTRIBUTION).
 * The requests are made by the Rust command `weather_request` (it sets the User-Agent the services require).
 * This module only parses, caches and formats; it has no React or Tauri imports so Node tests can load it.
 */

export type Units = 'metric' | 'imperial';
export interface WeatherPlace { name: string; lat: number; lon: number }
/** How the place was chosen: typed and picked ('manual', the default) or "Use my location" ('location'). */
export type PlaceSource = 'manual' | 'location';
export interface WeatherConfig { v: 2; place: WeatherPlace; units: Units; source?: PlaceSource }

export type WeatherIcon = 'sun' | 'moon' | 'partly-day' | 'partly-night' | 'cloud' | 'fog' | 'rain' | 'sleet' | 'snow' | 'thunder';
export interface HourReading { time: string; tempC: number; symbol: string }
export interface WeatherReading {
  tempC: number;
  symbol: string;
  windMs: number | null;
  highC: number;
  lowC: number;
  hours: HourReading[];
  /** When MET Norway last updated the model run (ISO). */
  updatedAt: string | null;
  fetchedAt: number;
  /** Do not ask the service again before this time (its Expires header), ms since epoch. */
  notBefore: number;
  /** The place this reading is for (so a reading is never shown for another place). */
  placeKey: string;
}

export const WEATHER_ATTRIBUTION = 'Weather data: MET Norway (CC BY 4.0). Places: © OpenStreetMap contributors.';
export const LS_WEATHER_CFG = 'atmos-weather-config';
export const LS_WEATHER_DATA = 'atmos-weather-data';
/** Main-window event: the weather settings or reading changed (every `useWeather` and the weather match re-read). */
export const WEATHER_SYNC_EVENT = 'atmos-weather-changed';
/** Refresh at most this often, even if the service allows more (MET Norway updates its forecast about hourly). */
export const REFRESH_MS = 30 * 60_000;

export const placeKey = (p: WeatherPlace) => `${p.lat.toFixed(4)},${p.lon.toFixed(4)}`;

/** Reads the stored configuration. The RC1 OpenWeatherMap form (`apiKey` + `location`) needs a new place:
 *  its text is returned as a suggestion for the place search. */
export function parseConfig(raw: string | null): { config: WeatherConfig | null; suggestion: string } {
  if (!raw) return { config: null, suggestion: '' };
  try {
    const j = JSON.parse(raw) as Partial<WeatherConfig> & { location?: string; units?: Units };
    if (j && j.v === 2 && j.place && Number.isFinite(j.place.lat) && Number.isFinite(j.place.lon) && typeof j.place.name === 'string') {
      const config: WeatherConfig = { v: 2, place: j.place, units: j.units === 'imperial' ? 'imperial' : 'metric' };
      if (j.source === 'location') config.source = 'location';
      return { config, suggestion: '' };
    }
    return { config: null, suggestion: typeof j?.location === 'string' ? j.location : '' };
  } catch { return { config: null, suggestion: '' }; }
}

export function parseCachedReading(raw: string | null, cfg: WeatherConfig | null): WeatherReading | null {
  if (!raw || !cfg) return null;
  try {
    const r = JSON.parse(raw) as WeatherReading;
    return r && r.placeKey === placeKey(cfg.place) && Number.isFinite(r.tempC) ? r : null;
  } catch { return null; }
}

/** Nominatim `jsonv2` search results → places (the first three parts of the display name). */
export function parseGeocode(body: string): WeatherPlace[] {
  const arr = JSON.parse(body) as Array<{ display_name?: string; lat?: string; lon?: string }>;
  if (!Array.isArray(arr)) return [];
  const seen = new Set<string>();
  const out: WeatherPlace[] = [];
  for (const r of arr) {
    const lat = Number(r.lat), lon = Number(r.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || !r.display_name) continue;
    const name = r.display_name.split(',').map(s => s.trim()).filter(Boolean).slice(0, 3).join(', ');
    if (seen.has(name)) continue;
    seen.add(name);
    out.push({ name, lat, lon });
  }
  return out;
}

interface MetSeries {
  time: string;
  data: {
    instant: { details: { air_temperature?: number; wind_speed?: number } };
    next_1_hours?: { summary?: { symbol_code?: string } };
    next_6_hours?: { summary?: { symbol_code?: string } };
  };
}

/** Locationforecast `compact` JSON → the reading shown in the hub. */
export function parseForecast(body: string, place: WeatherPlace, now = Date.now(), expires?: string | null): WeatherReading {
  const j = JSON.parse(body) as { properties?: { meta?: { updated_at?: string }; timeseries?: MetSeries[] } };
  const ts = (j.properties?.timeseries ?? []).filter(t => Number.isFinite(t.data?.instant?.details?.air_temperature));
  if (!ts.length) throw new Error('The forecast had no temperatures.');
  // The current hour: the last entry that is not in the future (forecast series start at the current hour).
  let i = 0;
  while (i + 1 < ts.length && Date.parse(ts[i + 1].time) <= now) i++;
  const cur = ts[i];
  const sym = (t: MetSeries) => t.data.next_1_hours?.summary?.symbol_code ?? t.data.next_6_hours?.summary?.symbol_code ?? 'cloudy';
  const day = ts.slice(i).filter(t => Date.parse(t.time) < now + 24 * 3600_000).map(t => t.data.instant.details.air_temperature!);
  const hours = ts.slice(i + 1).filter(t => t.data.next_1_hours).slice(0, 6)
    .map(t => ({ time: t.time, tempC: t.data.instant.details.air_temperature!, symbol: sym(t) }));
  const exp = expires ? Date.parse(expires) : NaN;
  return {
    tempC: cur.data.instant.details.air_temperature!,
    symbol: sym(cur),
    windMs: cur.data.instant.details.wind_speed ?? null,
    highC: Math.max(...day),
    lowC: Math.min(...day),
    hours,
    updatedAt: j.properties?.meta?.updated_at ?? null,
    fetchedAt: now,
    notBefore: Math.max(now + 10 * 60_000, Number.isFinite(exp) ? exp : 0),
    placeKey: placeKey(place),
  };
}

const LABELS: Record<string, string> = {
  clearsky: 'Clear', fair: 'Mostly clear', partlycloudy: 'Partly cloudy', cloudy: 'Cloudy', fog: 'Fog',
  lightrain: 'Light rain', rain: 'Rain', heavyrain: 'Heavy rain', lightrainshowers: 'Light showers', rainshowers: 'Showers', heavyrainshowers: 'Heavy showers',
  lightsleet: 'Light sleet', sleet: 'Sleet', heavysleet: 'Heavy sleet', lightsleetshowers: 'Sleet showers', sleetshowers: 'Sleet showers', heavysleetshowers: 'Sleet showers',
  lightsnow: 'Light snow', snow: 'Snow', heavysnow: 'Heavy snow', lightsnowshowers: 'Snow showers', snowshowers: 'Snow showers', heavysnowshowers: 'Heavy snow showers',
};

/** MET Norway symbol code (e.g. `partlycloudy_night`, `lightrainshowersandthunder_day`) → label and icon. */
export function symbolInfo(code: string): { label: string; icon: WeatherIcon } {
  const [base, variant] = code.split('_');
  const night = variant === 'night' || variant === 'polartwilight';
  if (base.includes('thunder')) return { label: 'Thunderstorm', icon: 'thunder' };
  const label = LABELS[base] ?? 'Cloudy';
  const icon: WeatherIcon =
    base === 'clearsky' ? (night ? 'moon' : 'sun')
    : base === 'fair' || base === 'partlycloudy' ? (night ? 'partly-night' : 'partly-day')
    : base === 'fog' ? 'fog'
    : base.includes('snow') ? 'snow'
    : base.includes('sleet') ? 'sleet'
    : base.includes('rain') ? 'rain'
    : 'cloud';
  return { label, icon };
}

export const formatTemp = (c: number, units: Units) => `${Math.round(units === 'imperial' ? c * 9 / 5 + 32 : c)}°`;
export const formatWind = (ms: number, units: Units) => (units === 'imperial' ? `${Math.round(ms * 2.237)} mph` : `${Math.round(ms * 3.6)} km/h`);
