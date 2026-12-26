/**
 * Settings › Lock screen: show the wallpaper Skypaw has on the desktop on the system lock
 * screen, as a still picture without the effects (src/data/lockScreen.ts). Off by default;
 * hidden where the system has no picture Skypaw can set. Errors and notes stay in the row.
 */
import { wallpapers } from '../data/wallpapers';
import { lockScreenHint } from '../data/lockScreen';
import { useLockScreenStatus } from '../hooks/useLockScreenSync';
import Switch from './Switch';

const LABEL = 'Lock screen';
const TITLE = 'Show the current wallpaper on the lock screen (still, without effects)';

export default function LockScreenSetting() {
  const s = useLockScreenStatus();
  if (s.supported !== true) return null;
  const title = s.appliedId ? wallpapers.find(w => w.id === s.appliedId)?.title : null;
  const status = s.busy ? 'Updating the lock screen…' : s.enabled && title ? `On the lock screen: ${title}` : null;
  return (
    <div className="st-row">
      <div className="st-text">
        <div className="st-title">{LABEL}</div>
        <div className="st-hint">{TITLE}. {lockScreenHint(s.platform)}</div>
        {status && <div className="st-hint" aria-live="polite">{status}</div>}
        {s.note && <div className="st-hint" role="status">{s.note}</div>}
        {s.error && <div className="settings-row-error" role="alert">{s.error}</div>}
      </div>
      <div className="st-control">
        <Switch on={s.enabled} label={TITLE} onToggle={() => s.setEnabled(!s.enabled)} />
      </div>
    </div>
  );
}
