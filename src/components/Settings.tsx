/**
 * Settings (RC8, design/UX_SIMPLIFY.md §5 rows 81–88) — a sheet over Browse with three plain rows:
 *   Start Skypaw with Windows (the Rust setting; changed only on the user's click)
 *   Show the Skypaw button on the desktop (Floating Quick Controls)
 *   Weather: place · unit [Change]
 * and one "Fine-tune" disclosure for the few taste controls that stay (Speed, Size, Wind per running effect,
 * snow and rain preferences, full-screen windows, Quality), the clear and reset buttons, giving the desktop
 * back to Windows, and About (version, displays). Overlay diagnostics stay in dev builds only.
 */
import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { PerfMode } from '../engine/performance';
import type { MonitorInfo } from '../data/monitorState';
import { EFFECT_DEFAULTS, EFFECT_KEYS, EFFECT_LABELS, type EffectConfig, type EffectKey, type EffectsState } from '../data/effectsState';
import { amountPatch, type Amount } from '../data/amount';
import { WEATHER_ATTRIBUTION, formatTemp, symbolInfo, type Units } from '../data/weather';
import { DIAGNOSTICS_AVAILABLE, type AppSettingsSnapshot } from '../data/overlaySync';
import { TEXT } from '../data/platform';
import { EFFECT_ICON } from './seasonUi';
import Switch from './Switch';
import UpdatesSection from './UpdatesSection';
import { WeatherSetup, useWeather } from './WeatherTimeWidget';
import LockScreenSetting from './LockScreenSetting';
import WeatherMatchSetting from './WeatherMatchSetting';

interface SettingsProps {
  devDiagnostics: boolean;
  onDevDiagnosticsChange: (on: boolean) => void;
  quickControls: boolean;
  onQuickControlsChange: (on: boolean) => void;
  perfMode: PerfMode;
  onPerfModeChange: (m: PerfMode) => void;
  /** Running effects and their settings (every write goes through the store's scene rules). */
  effects: EffectsState;
  amount: Amount;
  onEffectChange: (key: EffectKey, patch: Partial<EffectConfig>) => void;
  /** Wallpaper on the desktop is Skypaw's (enables "Give the desktop back to Windows"). */
  onDesktop: boolean;
  onStopDesktop: () => void;
  /** Open with the weather place editor ready (the rail's "Add weather"), or with Fine-tune open (the player bar's ⋯). */
  focus?: 'weather' | 'finetune' | 'updates';
}

const QUALITY: Array<{ id: PerfMode; label: string; hint: string }> = [
  { id: 'efficiency', label: 'Save battery', hint: 'Smooth enough, lightest on battery and fans' },
  { id: 'balanced',   label: 'Balanced',     hint: 'Smooth and sharp (recommended)' },
  { id: 'ultra',      label: 'Best',         hint: 'As smooth as your screen allows, more detail' },
];

/** The one size field each effect has. */
const SIZE_FIELD: Partial<Record<EffectKey, keyof EffectConfig>> = {
  snow: 'snowflakeSize', rain: 'dropletSize', autumnLeaves: 'leafSize', fireflies: 'glowSize',
};
/** Effects that blow in the wind. */
const WINDY: ReadonlySet<EffectKey> = new Set(['snow', 'rain', 'sakura', 'autumnLeaves', 'pollen']);
const effectName = (k: EffectKey) => EFFECT_LABELS[k].label;   // one name per effect everywhere (Blossom Petals, Spring Pollen…)

function Row({ title, hint, children, error }: { title: React.ReactNode; hint?: React.ReactNode; children?: React.ReactNode; error?: React.ReactNode }) {
  return (
    <div className="st-row">
      <div className="st-text">
        <div className="st-title">{title}</div>
        {hint && <div className="st-hint">{hint}</div>}
        {error}
      </div>
      {children && <div className="st-control">{children}</div>}
    </div>
  );
}

/** A slider without numbers: the ends say what they mean. */
function Taste({ label, value, onChange, low, high, min = 1 }: { label: string; value: number; onChange: (v: number) => void; low: string; high: string; min?: number }) {
  const pct = ((value - min) / (100 - min)) * 100;
  return (
    <label className="ft-slider">
      <span className="ft-slider-label">{label}</span>
      <span className="ft-slider-row">
        <span className="ft-end" aria-hidden>{low}</span>
        <input type="range" min={min} max={100} value={value} onChange={e => onChange(Number(e.target.value))}
          aria-valuetext={value < 34 ? low : value > 66 ? high : 'In between'} style={{ '--fill': `${pct}%` } as React.CSSProperties} />
        <span className="ft-end" aria-hidden>{high}</span>
      </span>
    </label>
  );
}

function WeatherRow({ startEditing }: { startEditing: boolean }) {
  const weather = useWeather();
  const [editing, setEditing] = useState(startEditing);
  const info = weather.data ? symbolInfo(weather.data.symbol) : null;
  if (editing) {
    return (
      <div className="st-block">
        <WeatherSetup weather={weather} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} />
      </div>
    );
  }
  if (!weather.config) {
    return (
      <Row title="Weather" hint="Show the weather for your town next to the clock">
        <button className="btn-secondary btn-sm" onClick={() => setEditing(true)}>Add weather</button>
      </Row>
    );
  }
  const units: Units = weather.tempUnit;
  return (
    <Row title={`Weather: ${weather.config.place.name.split(',')[0]}`}
      hint={weather.data && info ? `${formatTemp(weather.data.tempC, units)} · ${info.label} · ${WEATHER_ATTRIBUTION}` : WEATHER_ATTRIBUTION}>
      <div className="seg seg-sm" role="radiogroup" aria-label="Temperature units">
        {(['metric', 'imperial'] as Units[]).map(u => (
          <button key={u} role="radio" aria-checked={units === u} className={`seg-btn${units === u ? ' on' : ''}`} onClick={() => weather.setUnits(u)}>{u === 'metric' ? '°C' : '°F'}</button>
        ))}
      </div>
      <button className="btn-secondary btn-sm" onClick={() => setEditing(true)}>Change</button>
    </Row>
  );
}

export default function Settings(p: SettingsProps) {
  // Start with Windows is owned by Rust (registry Run key); read it, change it only on the user's click.
  const [startWithWindows, setStartWithWindows] = useState<boolean | null>(null);
  // RC1: say so when the setting cannot be read or changed, instead of a switch that silently does nothing.
  const [startupError, setStartupError] = useState<string | null>(null);
  const [monitors, setMonitors] = useState<MonitorInfo[] | null>(null);
  const [cleared, setCleared] = useState(false);
  // The player bar's "Fine-tune…": open the disclosure and bring it into view, after the sheet has focused its heading.
  const fineTune = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    if (p.focus !== 'finetune') return;
    const id = requestAnimationFrame(() => {
      const d = fineTune.current;
      if (!d) return;
      d.open = true;
      d.querySelector<HTMLElement>('summary')?.focus({ preventScroll: true });
      d.scrollIntoView({ block: 'start' });
    });
    return () => cancelAnimationFrame(id);
  }, [p.focus]);
  useEffect(() => {
    invoke<AppSettingsSnapshot>('get_app_settings').then(s => setStartWithWindows(s.startWithWindows))
      .catch(() => setStartupError('This setting could not be read. Restart Skypaw to try again.'));
    invoke<MonitorInfo[]>('get_monitors').then(setMonitors).catch(() => setMonitors([]));
  }, []);
  useEffect(() => { if (!cleared) return; const t = setTimeout(() => setCleared(false), 2500); return () => clearTimeout(t); }, [cleared]);
  const toggleStartup = () => {
    const next = !startWithWindows;
    setStartupError(null);
    invoke<boolean>('set_start_with_windows', { enabled: next })
      .then(ok => { if (ok) setStartWithWindows(next); else setStartupError(TEXT.startupError); })
      .catch(() => setStartupError(TEXT.startupError));
  };

  const fx = p.effects;
  const running = EFFECT_KEYS.filter(k => fx[k].enabled);
  const set = p.onEffectChange;
  const hideBehind = fx.snow.pauseOnLargeWindow && fx.rain.pauseOnLargeWindow;
  const quality = QUALITY.find(o => o.id === p.perfMode) ?? QUALITY[1];

  const clearSettled = () => {
    set('snow', { clearSignal: fx.snow.clearSignal + 1 });
    set('autumnLeaves', { clearSignal: fx.autumnLeaves.clearSignal + 1 });
    setCleared(true);
  };
  /** Back to what the current Amount gives, and the default sizes and preferences. */
  const resetFineTuning = () => {
    for (const k of EFFECT_KEYS) {
      const d = EFFECT_DEFAULTS[k];
      const patch: Partial<EffectConfig> = { speed: d.speed, windStrength: d.windStrength, windDirection: d.windDirection, pauseOnLargeWindow: d.pauseOnLargeWindow };
      const sf = SIZE_FIELD[k];
      if (sf) (patch as Record<string, unknown>)[sf] = d[sf];
      if (k === 'snow') Object.assign(patch, { accumulation: d.accumulation, meltingEnabled: d.meltingEnabled });
      if (k === 'rain') patch.surfaceDroplets = d.surfaceDroplets;
      if (fx[k].enabled && p.amount !== 'off') Object.assign(patch, amountPatch(k, p.amount));
      set(k, patch);
    }
  };

  return (
    <div className="settings-rc8">
      <section className="st-group" aria-label="General">
        <Row title={TEXT.startupLabel} hint={TEXT.startupHint}
          error={startupError && <div className="settings-row-error" role="alert">{startupError}</div>}>
          <Switch on={!!startWithWindows} label={TEXT.startupLabel} onToggle={toggleStartup} disabled={startWithWindows === null} />
        </Row>
        <Row title="Show the Skypaw button on the desktop" hint="A small button for the amount, pause and the next look. Drag it anywhere.">
          <Switch on={p.quickControls} label="Show the Skypaw button on the desktop" onToggle={() => p.onQuickControlsChange(!p.quickControls)} />
        </Row>
        <WeatherRow startEditing={p.focus === 'weather'} />
        <WeatherMatchSetting />
        <LockScreenSetting />
      </section>
      <UpdatesSection focus={p.focus === 'updates'} />

      <details className="ft" ref={fineTune}>
        <summary>Fine-tune</summary>
        <div className="ft-body">
          {running.length === 0 ? (
            <p className="st-hint ft-none">Start a look to fine-tune its effects.</p>
          ) : running.map(k => {
            const c = fx[k];
            const I = EFFECT_ICON[k];
            const sf = SIZE_FIELD[k];
            return (
              <fieldset key={k} className="ft-effect">
                <legend><I size={15} /> {effectName(k)}</legend>
                <Taste label="Speed" value={c.speed} low="Slow" high="Fast" onChange={v => set(k, { speed: v })} />
                {sf && <Taste label="Size" value={c[sf] as number} low="Small" high="Big" onChange={v => set(k, { [sf]: v } as Partial<EffectConfig>)} />}
                {WINDY.has(k) && <Taste label="Wind" value={c.windStrength} min={0} low="Calm" high="Windy" onChange={v => set(k, { windStrength: v })} />}
                {k === 'snow' && (
                  <>
                    <Row title="Snow piles up"><Switch on={c.accumulation} label="Snow piles up" onToggle={() => set('snow', { accumulation: !c.accumulation })} /></Row>
                    <Row title="Snow melts slowly"><Switch on={c.meltingEnabled} label="Snow melts slowly" onToggle={() => set('snow', { meltingEnabled: !c.meltingEnabled })} /></Row>
                  </>
                )}
                {k === 'rain' && (
                  <Row title="Raindrops on windows"><Switch on={c.surfaceDroplets} label="Raindrops on windows" onToggle={() => set('rain', { surfaceDroplets: !c.surfaceDroplets })} /></Row>
                )}
              </fieldset>
            );
          })}

          <div className="st-group">
            <Row title="Hide effects behind full-screen windows" hint="Snow and rain rest while a big window covers the desktop">
              <Switch on={hideBehind} label="Hide effects behind full-screen windows"
                onToggle={() => { const on = !hideBehind; set('snow', { pauseOnLargeWindow: on }); set('rain', { pauseOnLargeWindow: on }); }} />
            </Row>
            <Row title="Quality" hint={quality.hint}>
              <div className="seg seg-sm" role="radiogroup" aria-label="Quality">
                {QUALITY.map(o => (
                  <button key={o.id} role="radio" aria-checked={p.perfMode === o.id} className={`seg-btn${p.perfMode === o.id ? ' on' : ''}`} onClick={() => p.onPerfModeChange(o.id)}>{o.label}</button>
                ))}
              </div>
            </Row>
          </div>

          <div className="ft-actions">
            <button className="btn-secondary btn-sm" onClick={clearSettled}>{cleared ? 'Cleared' : 'Clear settled snow and leaves'}</button>
            <button className="btn-secondary btn-sm" onClick={resetFineTuning}>Reset fine-tuning</button>
            <button className="btn-secondary btn-sm" onClick={p.onStopDesktop} disabled={!p.onDesktop}
              title={p.onDesktop ? TEXT.giveBackTitle : 'Skypaw is not on the desktop'}>{TEXT.giveBackLabel}</button>
          </div>

          <section className="ft-about" aria-labelledby="ft-about-title">
            <h3 className="ft-h" id="ft-about-title">About</h3>
            <dl className="details-facts">
              <div><dt>Version</dt><dd>Skypaw {__APP_VERSION__} {TEXT.aboutVersion}</dd></div>
              {monitors === null ? (
                <div><dt>Displays</dt><dd>Reading displays…</dd></div>
              ) : monitors.length === 0 ? (
                <div><dt>Displays</dt><dd>{TEXT.noDisplays}</dd></div>
              ) : monitors.map((m, i) => (
                <div key={m.id ?? i}><dt>Display {i + 1}</dt><dd>{m.width} × {m.height} · {Math.round(m.scaleFactor * 100)} %{m.isPrimary ? ' · Skypaw runs here' : ''}</dd></div>
              ))}
            </dl>
          </section>

          {DIAGNOSTICS_AVAILABLE && (
            <div className="st-group">
              <Row title="Overlay diagnostics" hint="Developer builds only: surface HUDs, edge guides, occlusion map">
                <Switch on={p.devDiagnostics} label="Overlay diagnostics" onToggle={() => p.onDevDiagnosticsChange(!p.devDiagnostics)} />
              </Row>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}
