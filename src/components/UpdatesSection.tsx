/**
 * Settings > Updates: the running version, what the updater is doing, "Check now" (or
 * "Restart" once an update is ready) and the "Check for updates automatically" switch
 * (on by default, saved in localStorage). Errors show here only, as one short line.
 */
import { useSyncExternalStore } from 'react';
import Switch from './Switch';
import { checkForUpdates, getUpdateSnapshot, restartToUpdate, setAutoCheck, subscribeUpdates, type UpdateStatus } from './updateStore';
import './updates.css';

const AUTO_LABEL = 'Check for updates automatically';

function statusLine(s: UpdateStatus): string {
  switch (s.kind) {
    case 'idle': return `You have Skypaw ${__APP_VERSION__}`;
    case 'checking': return 'Checking for updates…';
    case 'upToDate': return `Skypaw ${__APP_VERSION__} is up to date`;
    case 'downloading': return `Downloading Skypaw ${s.version}…${s.percent === null ? '' : ` ${s.percent} %`}`;
    case 'ready': return `Skypaw ${s.version} is ready. Restart to update.`;
    case 'installing': return 'Restarting…';
    case 'error': return `You have Skypaw ${__APP_VERSION__}`;
  }
}

export default function UpdatesSection() {
  const { status, prefs } = useSyncExternalStore(subscribeUpdates, getUpdateSnapshot);
  const busy = status.kind === 'checking' || status.kind === 'downloading' || status.kind === 'installing';
  return (
    <section className="st-group updates-section" aria-label="Updates">
      <div className="st-row">
        <div className="st-text">
          <div className="st-title">Updates</div>
          <div className="st-hint" aria-live="polite">{statusLine(status)}</div>
          {status.kind === 'error' && <div className="settings-row-error" role="alert">{status.message}</div>}
          {status.kind === 'downloading' && status.percent !== null && (
            <div className="updates-progress" role="progressbar" aria-label="Download" aria-valuemin={0} aria-valuemax={100} aria-valuenow={status.percent}>
              <div style={{ width: `${status.percent}%` }} />
            </div>
          )}
        </div>
        <div className="st-control">
          {status.kind === 'ready' || status.kind === 'installing' ? (
            <button className="btn-primary btn-sm" onClick={() => void restartToUpdate()} disabled={status.kind === 'installing'}>Restart</button>
          ) : (
            <button className="btn-secondary btn-sm" onClick={() => void checkForUpdates()} disabled={busy}>
              {status.kind === 'checking' ? 'Checking…' : 'Check now'}
            </button>
          )}
        </div>
      </div>
      <div className="st-row">
        <div className="st-text">
          <div className="st-title">{AUTO_LABEL}</div>
          <div className="st-hint">New versions download quietly and install when you restart</div>
        </div>
        <div className="st-control">
          <Switch on={prefs.autoCheck} label={AUTO_LABEL} onToggle={() => setAutoCheck(!prefs.autoCheck)} />
        </div>
      </div>
    </section>
  );
}
