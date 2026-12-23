/**
 * UndoToast (RC8) — one short message at the bottom of the window, with at most one action
 * ("Winter Lake is on your desktop · Undo"). Polite live region; disappears after a few
 * seconds, but not while the pointer or keyboard focus is on it. The mascot variant is used
 * for Skypaw's own lines (errors, the one-time "Skypaw got simpler" note).
 */
import { useEffect, useRef, useState } from 'react';
import { IconAtmos, IconClose } from './Icons';

export interface ToastData {
  /** Changes for every new toast (restarts the timer). */
  id: number;
  text: string;
  action?: { label: string; run: () => void };
  mascot?: boolean;
  /** ms; default 6000. */
  timeout?: number;
}

export default function UndoToast({ toast, onDismiss }: { toast: ToastData | null; onDismiss: () => void }) {
  const [hold, setHold] = useState(false);
  const dismiss = useRef(onDismiss);
  dismiss.current = onDismiss;

  useEffect(() => {
    if (!toast || hold) return;
    const t = setTimeout(() => dismiss.current(), toast.timeout ?? 6000);
    return () => clearTimeout(t);
  }, [toast, hold]);

  return (
    <div className="toast-region" role="status" aria-live="polite" aria-atomic="true">
      {toast && (
        <div key={toast.id} className={`toast${toast.mascot ? ' mascot' : ''}`}
          onMouseEnter={() => setHold(true)} onMouseLeave={() => setHold(false)}
          onFocus={() => setHold(true)} onBlur={() => setHold(false)}>
          {toast.mascot && <IconAtmos size={28} />}
          <span className="toast-text">{toast.text}</span>
          {toast.action && (
            <button className="toast-action" onClick={() => { toast.action!.run(); onDismiss(); }}>{toast.action.label}</button>
          )}
          <button className="toast-close" onClick={onDismiss} aria-label="Dismiss"><IconClose size={11} /></button>
        </div>
      )}
    </div>
  );
}
