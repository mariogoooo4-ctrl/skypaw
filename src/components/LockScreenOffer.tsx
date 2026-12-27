/**
 * A one-time, calm offer of Settings › Lock screen (off by default, so users did not find it):
 * "Show this wallpaper on your lock screen too?" Yes turns the option on; Not now never asks again.
 * Shown only where the system supports it, while it is off, after the app has been open a moment.
 */
import { useEffect, useState } from 'react';
import { useLockScreenStatus } from '../hooks/useLockScreenSync';
import { LOCK_OFFER_KEY, shouldOfferLockScreen } from '../data/lockScreen';

const DELAY_MS = 20_000;

function readDone(): boolean {
  try { return localStorage.getItem(LOCK_OFFER_KEY) === 'done'; } catch { return true; }
}
function markDone() {
  try { localStorage.setItem(LOCK_OFFER_KEY, 'done'); } catch { /* private mode: ask again next time */ }
}

export default function LockScreenOffer({ wallpaperId }: { wallpaperId: string | null }) {
  const s = useLockScreenStatus();
  const [done, setDone] = useState(readDone);
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = setTimeout(() => setReady(true), DELAY_MS); return () => clearTimeout(t); }, []);
  if (!shouldOfferLockScreen({ supported: s.supported, enabled: s.enabled, done, ready, wallpaperId })) return null;
  const close = (on: boolean) => { markDone(); setDone(true); if (on) s.setEnabled(true); };
  return (
    <div className="update-banner-region lock-offer-region" role="region" aria-label="Lock screen">
      <div className="update-banner" role="status">
        <div className="update-banner-text">
          <strong>Show this wallpaper on your lock screen too?</strong>
          <span>A still picture, without effects. Change it any time in Settings.</span>
        </div>
        <button type="button" className="btn-primary" onClick={() => close(true)}>Yes</button>
        <button type="button" className="btn-secondary" onClick={() => close(false)}>Not now</button>
      </div>
    </div>
  );
}
