/**
 * Settings › "Match the weather outside" (shown once weather is set up; on by default). The place itself
 * (Use my location / search) and the units are in the Weather row above it.
 */
import { useEffect, useState } from 'react';
import Switch from './Switch';
import { IconPin } from './Icons';
import { LS_WEATHER_CFG, WEATHER_SYNC_EVENT, parseConfig } from '../data/weather';
import { loadLocationPrefs, locationErrorText } from '../data/weatherLocation';
import { IS_MAC } from '../data/platform';
import { WEATHER_LOCATION_EVENT, setWeatherMatchOn, useWeatherMatchStatus } from '../hooks/useWeatherMatch';
import '../weatherMatch.css';

function readWhere() {
  let source: 'manual' | 'location' = 'manual';
  try { source = parseConfig(localStorage.getItem(LS_WEATHER_CFG)).config?.source ?? 'manual'; } catch { /* ignore */ }
  return { source, error: source === 'location' ? loadLocationPrefs().lastError : null };
}

export default function WeatherMatchSetting() {
  const match = useWeatherMatchStatus();
  const [where, setWhere] = useState(readWhere);
  useEffect(() => {
    const update = () => setWhere(readWhere());
    window.addEventListener(WEATHER_SYNC_EVENT, update);
    window.addEventListener(WEATHER_LOCATION_EVENT, update);
    return () => { window.removeEventListener(WEATHER_SYNC_EVENT, update); window.removeEventListener(WEATHER_LOCATION_EVENT, update); };
  }, []);
  if (!match.configured) return null;
  const label = 'Match the weather outside';
  return (
    <div className="st-row">
      <div className="st-text">
        <div className="st-title">{label}</div>
        <div className="st-hint">Snow, rain and fog on your desktop follow the forecast. A change you make stays until the weather changes.</div>
        {where.source === 'location' && (
          <div className="st-hint wxm-where"><IconPin size={12} /> Using your location (about 1 km), checked every few hours.</div>
        )}
        {/* 'ask' (macOS asks again after an update) is a calm hint, not an error: nothing is broken. */}
        {where.error === 'ask' && <div className="st-hint">{locationErrorText(where.error, IS_MAC)}</div>}
        {where.error && where.error !== 'ask' && <div className="settings-row-error" role="alert">{locationErrorText(where.error, IS_MAC)}</div>}
      </div>
      <div className="st-control">
        <Switch on={match.on} label={label} onToggle={() => setWeatherMatchOn(!match.on)} />
      </div>
    </div>
  );
}
