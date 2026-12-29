/**
 * UpdateBanner — the one sign of an update outside Settings, a small card in the bottom-right corner:
 *
 *  - ready:      "Skypaw X.Y.Z is ready" with Restart and a close button (closed = for that version);
 *  - a failed install (after Restart): "Skypaw X.Y.Z wasn't installed", Try again and Details
 *    (Settings › Updates, where the reason is); closing it leaves the reason in Settings;
 *  - macOS, an app that cannot replace itself where it runs (disk image, translocated copy): a
 *    one-time "Move Skypaw to Applications" card with Show in Finder (once per version).
 *
 * It never shows for checks, downloads or their errors (those live in Settings › Updates).
 * Mounting it also starts the automatic checks (updateStore.ts). While `held` (the first-start welcome
 * is open, a modal dialog with a dim backdrop) it shows no card: the card would sit under the
 * backdrop and outside the dialog for screen readers. It appears once the welcome is done.
 */
import { useEffect, useSyncExternalStore, type ReactNode } from 'react';
import { IconAtmos, IconClose } from './Icons';
import { MOVE_CARD_TEXT, MOVE_CARD_TITLE, showMoveCard } from '../data/updates';
import {
  closeMoveCard, dismissUpdateBanner, getUpdateSnapshot, installableVersion, restartToUpdate, retryUpdate, revealApp, startAutoUpdates,
  subscribeUpdates,
} from './updateStore';
import './updates.css';

export default function UpdateBanner({ onOpenUpdates, held = false }: { onOpenUpdates?: () => void; held?: boolean }) {
  const { status, dismissed, prefs } = useSyncExternalStore(subscribeUpdates, getUpdateSnapshot);
  useEffect(() => startAutoUpdates(), []);

  let card: ReactNode = null;
  if (held) card = null;
  else if ((status.kind === 'ready' && dismissed !== status.version) || status.kind === 'installing') {
    card = (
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
    );
  } else if (status.kind === 'error' && status.version && installableVersion(status) && dismissed !== `error:${status.version}`) {
    card = (
      <div className="update-banner update-banner-failed">
        <IconAtmos size={26} />
        <span className="update-banner-text">
          <strong>Skypaw {status.version} wasn’t installed</strong>
          <span>
            You still have {__APP_VERSION__}.{' '}
            {onOpenUpdates && <button type="button" className="update-banner-link" onClick={onOpenUpdates}>Details</button>}
          </span>
        </span>
        <button className="btn-primary btn-sm" onClick={() => void retryUpdate()}>Try again</button>
        <button className="toast-close" onClick={dismissUpdateBanner} aria-label="Close" title="Close">
          <IconClose size={11} />
        </button>
      </div>
    );
  } else if (status.kind === 'needsMove' && showMoveCard(prefs, status.version)) {
    card = (
      <div className="update-banner update-banner-move">
        <IconAtmos size={26} />
        <span className="update-banner-text">
          <strong>{MOVE_CARD_TITLE}</strong>
          <span>{MOVE_CARD_TEXT}</span>
          <span className="update-banner-actions">
            <button className="btn-primary btn-sm" onClick={() => void revealApp()}>Show in Finder</button>
          </span>
        </span>
        <button className="toast-close" onClick={closeMoveCard} aria-label="Close" title="Close">
          <IconClose size={11} />
        </button>
      </div>
    );
  }
  return (
    <div className="update-banner-region" role="status" aria-live="polite">
      {card}
    </div>
  );
}
