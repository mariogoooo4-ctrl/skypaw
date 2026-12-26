/**
 * UpdateBanner — the one sign of an update outside Settings: once a new version has been
 * downloaded and verified, a small card in the bottom-right corner says
 * "Skypaw X.Y.Z is ready" with Restart and a close button. It never shows for checks,
 * downloads or errors (those live in Settings > Updates) and stays closed for that version
 * once dismissed. Mounting it also starts the automatic checks (updateStore.ts).
 */
import { useEffect, useSyncExternalStore } from 'react';
import { IconAtmos, IconClose } from './Icons';
import { dismissUpdateBanner, getUpdateSnapshot, restartToUpdate, startAutoUpdates, subscribeUpdates } from './updateStore';
import './updates.css';

export default function UpdateBanner() {
  const { status, dismissed } = useSyncExternalStore(subscribeUpdates, getUpdateSnapshot);
  useEffect(() => startAutoUpdates(), []);

  const show = (status.kind === 'ready' && dismissed !== status.version) || status.kind === 'installing';
  return (
    <div className="update-banner-region" role="status" aria-live="polite">
      {show && (
        <div className="update-banner">
          <IconAtmos size={26} />
          <span className="update-banner-text">
            <strong>Skypaw {status.version} is ready</strong>
            <span>{status.kind === 'installing' ? 'Restarting…' : 'Restart to update'}</span>
          </span>
          <button className="btn-primary btn-sm" onClick={() => void restartToUpdate()} disabled={status.kind === 'installing'}>Restart</button>
          <button className="toast-close" onClick={dismissUpdateBanner} aria-label="Later" title="Later" disabled={status.kind === 'installing'}>
            <IconClose size={11} />
          </button>
        </div>
      )}
    </div>
  );
}
