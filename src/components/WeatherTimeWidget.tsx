/**
 * WeatherTimeWidget (RC2) — the hub's clock and real weather.
 *
 * Weather comes from MET Norway (forecast) for a place found with OpenStreetMap Nominatim; no API key.
 * The requests go through the Rust command `weather_request` (src-tauri/src/weather_http.rs), which sets the
 * User-Agent the services require and only talks to those two hosts. Readings are cached in localStorage and
 * refreshed no more often than the service allows (its Expires header, at least 10 min, at most every 30 min).
 * No fake data is ever displayed: without a place the widget offers "Add weather".
 *
 * `useWeather` is shared by the top-bar pill and the Settings card; instances stay in step through a window event.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import {
  LS_WEATHER_CFG, LS_WEATHER_DATA, REFRESH_MS, WEATHER_ATTRIBUTION, WEATHER_SYNC_EVENT,
  formatTemp, formatWind, parseCachedReading, parseConfig, parseForecast, parseGeocode, symbolInfo,
  type PlaceSource, type Units, type WeatherConfig, type WeatherPlace, type WeatherReading,
} from '../data/weather';
import { IconAlert, IconClose, IconCloud, IconPause, IconPin, IconPlay, IconSearch, IconWeather } from './Icons';
import { LOCATION_PRIVACY, declined, grantedAt, loadLocationPrefs, locationErrorCode, locationErrorText, persistLocationPrefs } from '../data/weatherLocation';
import { locatePlace } from '../data/locateMe';
import { setWeatherMatchOn, useWeatherMatchStatus } from '../hooks/useWeatherMatch';
import { IS_MAC } from '../data/platform';
import '../weatherMatch.css';

interface WeatherHttp { status: number; body: string; expires: string | null }
const SYNC = WEATHER_SYNC_EVENT;

function friendlyWeatherError(msg: string): string {
  const m = msg.toLowerCase();
  if (m.includes('403')) return 'The weather service refused the request. Try again later.';
  if (m.includes('429')) return 'The weather service is busy. Skypaw will try again later.';
  if (m.includes('connect') || m.includes('send') || m.includes('response') || m.includes('resolved') || m.includes('network')) return 'No connection to the weather service.';
  return msg;
}

async function request(kind: 'forecast' | 'geocode', args: { query?: string; lat?: number; lon?: number }): Promise<WeatherHttp> {
  const r = await invoke<WeatherHttp>('weather_request', { kind, ...args });
  if (r.status !== 200) throw new Error(`HTTP ${r.status}`);
  return r;
}

export async function searchPlaces(query: string): Promise<WeatherPlace[]> {
  return parseGeocode((await request('geocode', { query })).body);
}

const unitOf = (config: WeatherConfig | null): Units => config?.units ?? 'metric';

interface WeatherState {
  config: WeatherConfig | null;
  data: WeatherReading | null;
  loading: boolean;
  error: string | null;
  tempUnit: Units;
  suggestion: string;
}

function readState(): WeatherState {
  const { config, suggestion } = parseConfig(localStorage.getItem(LS_WEATHER_CFG));
  return { config, data: parseCachedReading(localStorage.getItem(LS_WEATHER_DATA), config), loading: false, error: null, tempUnit: unitOf(config), suggestion };
}

export function useWeather() {
  const [state, setState] = useState<WeatherState>(readState);
  const busy = useRef(false);

  const doFetch = useCallback(async (force = false) => {
    const cfg = state.config;
    if (!cfg || busy.current) return;
    const cached = parseCachedReading(localStorage.getItem(LS_WEATHER_DATA), cfg);
    if (!force && cached && Date.now() < Math.max(cached.notBefore, cached.fetchedAt + REFRESH_MS)) {
      setState(prev => ({ ...prev, data: cached }));
      return;
    }
    busy.current = true;
    setState(prev => ({ ...prev, loading: true, error: null }));
    try {
      const r = await request('forecast', { lat: cfg.place.lat, lon: cfg.place.lon });
      const data = parseForecast(r.body, cfg.place, Date.now(), r.expires);
      localStorage.setItem(LS_WEATHER_DATA, JSON.stringify(data));
      setState(prev => ({ ...prev, data, loading: false }));
      window.dispatchEvent(new Event(SYNC));
    } catch (e) {
      setState(prev => ({ ...prev, loading: false, error: (e as Error).message ?? String(e) }));
    } finally {
      busy.current = false;
    }
  }, [state.config]);

  // Fetch on start and when the place changes; check again every 10 minutes (the cache decides whether to ask).
  useEffect(() => {
    if (!state.config) return;
    void doFetch();
    const id = setInterval(() => { void doFetch(); }, 10 * 60_000);
    return () => clearInterval(id);
  }, [state.config, doFetch]);

  useEffect(() => {
    const onSync = () => setState(prev => { const next = readState(); return { ...next, loading: prev.loading, error: next.config === prev.config ? prev.error : null }; });
    window.addEventListener(SYNC, onSync);
    return () => window.removeEventListener(SYNC, onSync);
  }, []);

  const saveConfig = (place: WeatherPlace, units: Units, source: PlaceSource = 'manual') => {
    const cfg: WeatherConfig = source === 'location' ? { v: 2, place, units, source } : { v: 2, place, units };
    localStorage.setItem(LS_WEATHER_CFG, JSON.stringify(cfg));
    // Drop the old reading: the effect above fetches for the new place at once.
    localStorage.removeItem(LS_WEATHER_DATA);
    setState(prev => ({ ...prev, config: cfg, data: null, error: null, tempUnit: unitOf(cfg), suggestion: '' }));
    window.dispatchEvent(new Event(SYNC));
  };
  const setUnits = (units: Units) => { if (state.config) saveConfigKeepData({ ...state.config, units }); };
  const saveConfigKeepData = (cfg: WeatherConfig) => {
    localStorage.setItem(LS_WEATHER_CFG, JSON.stringify(cfg));
    setState(prev => ({ ...prev, config: cfg, tempUnit: unitOf(cfg) }));
    window.dispatchEvent(new Event(SYNC));
  };
  const clearConfig = () => {
    localStorage.removeItem(LS_WEATHER_CFG);
    localStorage.removeItem(LS_WEATHER_DATA);
    setState({ config: null, data: null, loading: false, error: null, tempUnit: 'metric', suggestion: '' });
    window.dispatchEvent(new Event(SYNC));
  };
  return { ...state, refresh: () => doFetch(true), saveConfig, setUnits, clearConfig };
}

export type WeatherAPI = ReturnType<typeof useWeather>;

/** Place search + units. Used in the pill's panel and in Settings. */
export function WeatherSetup({ weather, onDone, onCancel }: { weather: WeatherAPI; onDone?: () => void; onCancel?: () => void }) {
  const [query, setQuery] = useState(weather.config?.place.name ?? weather.suggestion);
  const [units, setUnits] = useState<Units>(weather.config?.units ?? 'metric');
  const [results, setResults] = useState<WeatherPlace[] | null>(null);
  const [picked, setPicked] = useState<number>(0);
  const [searching, setSearching] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  // The calm first-time offer: shown once, until it is answered (either way).
  const [offer, setOffer] = useState(() => !weather.config && !loadLocationPrefs().offered);
  const name = useId();

  /** "Use my location": the OS position (about 1 km) named with OpenStreetMap; consent is remembered. */
  const locateMe = async () => {
    if (locating) return;
    setLocating(true); setError(null); setResults(null);
    try {
      const place = await locatePlace();
      persistLocationPrefs(grantedAt(loadLocationPrefs(), Date.now()));
      setOffer(false);
      weather.saveConfig(place, units, 'location');
      onDone?.();
    } catch (e) {
      setError(locationErrorText(locationErrorCode(e), IS_MAC));
    } finally { setLocating(false); }
  };
  const notNow = () => { persistLocationPrefs(declined(loadLocationPrefs())); setOffer(false); };

  const search = async () => {
    if (!query.trim() || searching) return;
    setSearching(true); setError(null); setResults(null);
    try {
      const r = await searchPlaces(query.trim());
      setResults(r); setPicked(0);
      if (!r.length) setError('No place found. Try a city name, e.g. Oslo or Sofia.');
    } catch (e) {
      setError(friendlyWeatherError((e as Error).message ?? String(e)));
    } finally { setSearching(false); }
  };
  const save = () => {
    const p = results?.[picked];
    if (!p) return;
    if (offer) notNow();
    weather.saveConfig(p, units, 'manual');
    onDone?.();
  };

  return (
    <div className="wtw-config-panel" role="group" aria-label="Weather settings">
      <div className="wtw-config-title">Weather for your place</div>
      {offer ? (
        <div className="wxm-offer" role="group" aria-label="Use your location">
          <p className="wxm-offer-text"><IconPin size={14} /> Use your location? Skypaw can follow the weather where you are, so the snow and rain on your desktop match the sky outside.</p>
          <p className="wxm-offer-note">{LOCATION_PRIVACY}</p>
          <div className="wxm-offer-actions">
            <button type="button" className="btn-primary btn-sm" onClick={() => void locateMe()} disabled={locating}>{locating ? 'Finding you…' : 'Use my location'}</button>
            <button type="button" className="btn-secondary btn-sm" onClick={notNow}>Not now</button>
          </div>
        </div>
      ) : (
        <p className="wtw-config-hint">Use your location, or search for your town. Skypaw shows the forecast from MET Norway; no account or key needed.</p>
      )}
      <form className="wtw-search" onSubmit={e => { e.preventDefault(); void search(); }}>
        <label className="field-search wtw-search-field">
          <IconSearch size={15} />
          <input type="text" placeholder="City, e.g. Oslo" value={query} onChange={e => setQuery(e.target.value)} aria-label="Place" autoComplete="off" />
        </label>
        <button type="submit" className="btn-secondary btn-sm" disabled={!query.trim() || searching}>{searching ? 'Searching…' : 'Search'}</button>
      </form>
      {!offer && (
        <div className="wxm-locate-row">
          <button type="button" className="btn-secondary btn-sm wxm-locate" onClick={() => void locateMe()} disabled={locating}>
            <IconPin size={14} /> {locating ? 'Finding you…' : 'Use my location'}
          </button>
          <span className="wxm-locate-note">{LOCATION_PRIVACY}</span>
        </div>
      )}
      {results && results.length > 0 && (
        <div className="wtw-results" role="radiogroup" aria-label="Places found">
          {results.map((p, i) => (
            <label key={`${p.lat},${p.lon}`} className={`wtw-result${i === picked ? ' on' : ''}`}>
              <input type="radio" name={name} checked={i === picked} onChange={() => setPicked(i)} />
              <span>{p.name}</span>
            </label>
          ))}
        </div>
      )}
      <div className="wtw-config-row">
        <span className="wtw-config-label">Units</span>
        <div className="seg seg-sm" role="radiogroup" aria-label="Temperature units">
          {(['metric', 'imperial'] as Units[]).map(u => (
            <button key={u} type="button" role="radio" aria-checked={units === u} className={`seg-btn${units === u ? ' on' : ''}`} onClick={() => setUnits(u)}>{u === 'metric' ? '°C' : '°F'}</button>
          ))}
        </div>
      </div>
      {error && <p className="wtw-config-error" role="alert"><IconAlert size={13} /> {error}</p>}
      <div className="wtw-config-actions">
        <button className="btn-primary btn-sm" onClick={save} disabled={!results?.[picked]}>Save</button>
        {onCancel && <button className="btn-secondary btn-sm" onClick={onCancel}>Cancel</button>}
        {weather.config && <button className="btn-danger btn-sm wtw-remove" onClick={() => { weather.clearConfig(); onDone?.(); }}>Remove weather</button>}
      </div>
      <p className="wtw-attrib">{WEATHER_ATTRIBUTION}</p>
    </div>
  );
}

function formatTime(d: Date) { return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }
function formatDate(d: Date) { return d.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' }); }
const hourOf = (iso: string) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

/**
 * Clock + weather pill (RC8: display only; in the season rail's foot since Direction 2). The pill opens the forecast; the place and the units
 * live in Settings ("Add weather" and an error open it there), and refreshing is automatic.
 */
export default function WeatherTimeWidget({ onSetUp }: { onSetUp?: () => void } = {}) {
  const weather = useWeather();
  const { config, data, loading, error, tempUnit } = weather;
  const match = useWeatherMatchStatus();
  const [now, setNow] = useState(new Date());
  const [open, setOpen] = useState<null | 'info' | 'setup'>(null);
  const setUp = () => { if (onSetUp) { setOpen(null); onSetUp(); } else setOpen('setup'); };
  const root = useRef<HTMLDivElement>(null);
  const panelId = useId();

  // Live clock: re-render once per minute, aligned to the minute boundary (TASK 050).
  useEffect(() => {
    let id: ReturnType<typeof setTimeout>;
    const tick = () => { const d = new Date(); setNow(d); id = setTimeout(tick, 60_000 - (d.getSeconds() * 1000 + d.getMilliseconds()) + 20); };
    id = setTimeout(tick, 60_000 - (new Date().getSeconds() * 1000 + new Date().getMilliseconds()) + 20);
    return () => clearTimeout(id);
  }, []);

  // Close on Esc or a click outside; Esc returns focus to the pill.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); root.current?.querySelector<HTMLButtonElement>('.wx-pill')?.focus(); } };
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(null); };
    window.addEventListener('keydown', onKey, true);
    window.addEventListener('mousedown', onDown);
    return () => { window.removeEventListener('keydown', onKey, true); window.removeEventListener('mousedown', onDown); };
  }, [open]);

  const errorText = error ? friendlyWeatherError(error) : null;
  const info = data ? symbolInfo(data.symbol) : null;

  // The season rail's foot (Direction 2): one compact pill with the weather and the clock, then the one-tap
  // "Matching weather" chip. The date and time stay readable to screen readers outside the live region.
  const clock = <span className="wx-time" aria-hidden>{formatTime(now)}</span>;
  return (
    <div className="wtw-container wtw-rail" ref={root}>
      <div className="wtw-time-block sr-only">{formatDate(now)}, {formatTime(now)}</div>

      <div className="wtw-weather-block" aria-live="polite">
        {!config ? (
          <button className="wtw-configure-btn wx-pill" onClick={setUp} aria-label="Add weather" title={`${formatDate(now)} · ${formatTime(now)}`}>
            <IconCloud size={15} /> <span className="wx-word">Add weather</span>
          </button>
        ) : loading && !data ? (
          <span className="wtw-loading wx-pill" title="Loading weather…"><IconCloud size={15} /><span className="wx-word">Loading weather…</span></span>
        ) : errorText && !data ? (
          <button className="wtw-error wx-pill" onClick={setUp} title={`${errorText} Open weather settings.`} aria-label="Weather unavailable. Open weather settings">
            <IconAlert size={14} /> <span className="wx-word">Weather unavailable</span>
          </button>
        ) : data && info ? (
          <button className="wx-pill wx-pill-data" onClick={() => setOpen(open ? null : 'info')} aria-expanded={open === 'info'} aria-controls={panelId}
            title={`${info.label} in ${config.place.name.split(',')[0]} · ${formatDate(now)}`}
            aria-label={`${formatTemp(data.tempC, tempUnit)}, ${info.label} in ${config.place.name}. Show the forecast`}>
            <IconWeather kind={info.icon} size={17} />
            <span className="wx-temp">{formatTemp(data.tempC, tempUnit)}</span>
            {clock}
          </button>
        ) : null}
        {config && data && (
          // Match the weather outside: one tap pauses it, one tap resumes it (the same switch as in Settings).
          <button className={`wxm-chip${match.on ? ' on' : ''}`} onClick={() => setWeatherMatchOn(!match.on)}
            aria-label={match.on ? 'Matching weather. Pause matching' : 'Weather matching paused. Match the weather again'}
            title={match.on ? 'The snow and rain follow the weather outside. Click to pause.' : 'Paused. Click to let the snow and rain follow the weather outside again.'}>
            {match.on ? <><span className="wxm-dot" aria-hidden /><IconPause size={11} /></>
              : <IconPlay size={11} />}
          </button>
        )}
      </div>

      {open && (
        <div className="wx-panel" id={panelId} role="dialog" aria-label={open === 'setup' ? 'Weather settings' : `Weather in ${config?.place.name ?? ''}`}>
          {open === 'setup' || !config || !data || !info ? (
            <WeatherSetup weather={weather} onDone={() => setOpen(data ? 'info' : null)} onCancel={() => setOpen(null)} />
          ) : (
            <>
              <div className="wx-head">
                <div className="wx-place-full">{config.place.name}</div>
                <button className="wtw-icon-btn" onClick={() => setOpen(null)} aria-label="Close weather"><IconClose size={12} /></button>
              </div>
              <div className="wx-now">
                <IconWeather kind={info.icon} size={44} />
                <div>
                  <div className="wx-now-temp">{formatTemp(data.tempC, tempUnit)}</div>
                  <div className="wx-now-cond">{info.label}</div>
                </div>
                <dl className="wx-facts">
                  <div><dt>High</dt><dd>{formatTemp(data.highC, tempUnit)}</dd></div>
                  <div><dt>Low</dt><dd>{formatTemp(data.lowC, tempUnit)}</dd></div>
                  {data.windMs != null && <div><dt>Wind</dt><dd>{formatWind(data.windMs, tempUnit)}</dd></div>}
                </dl>
              </div>
              {data.hours.length > 0 && (
                <ol className="wx-hours" aria-label="Next hours">
                  {data.hours.map(h => {
                    const hi = symbolInfo(h.symbol);
                    return (
                      <li key={h.time} aria-label={`${hourOf(h.time)}: ${formatTemp(h.tempC, tempUnit)}, ${hi.label}`}>
                        <span className="wx-h-time">{hourOf(h.time)}</span>
                        <IconWeather kind={hi.icon} size={20} />
                        <span className="wx-h-temp">{formatTemp(h.tempC, tempUnit)}</span>
                      </li>
                    );
                  })}
                </ol>
              )}
              <div className="wx-match-row">
                <span className="wx-match-text">{match.on ? <><span className="wxm-dot" aria-hidden /> Matching the weather outside</> : 'Weather matching is paused'}</span>
                <button className="btn-secondary btn-sm" onClick={() => setWeatherMatchOn(!match.on)}>{match.on ? 'Pause' : 'Match again'}</button>
              </div>
              {errorText && <p className="wtw-config-error" role="alert"><IconAlert size={13} /> Not updated: {errorText}</p>}
              <div className="wx-foot">
                <span className="wx-updated">Updated {hourOf(new Date(data.fetchedAt).toISOString())}</span>
                <button className="btn-link wx-change" onClick={setUp}>Change place or units</button>
              </div>
              <p className="wtw-attrib">{WEATHER_ATTRIBUTION}</p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
