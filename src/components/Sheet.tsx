/**
 * Sheet (RC8) — a panel that slides over Browse from the right (Details, Settings).
 * A modal dialog: the page behind is inert to the keyboard (Tab stays inside), Esc or
 * the scrim closes it, focus moves to the sheet's heading on open and returns to the
 * control that opened it on close.
 */
import { useEffect, useRef, type ReactNode } from 'react';
import { IconClose } from './Icons';

interface Props {
  /** Id of the heading inside that names the dialog. */
  labelledBy: string;
  onClose: () => void;
  children: ReactNode;
  className?: string;
  /** Changing it moves focus to the heading again (another wallpaper in the same sheet). */
  focusKey?: string;
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

export default function Sheet({ labelledBy, onClose, children, className, focusKey }: Props) {
  const panel = useRef<HTMLElement>(null);
  const opener = useRef<Element | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    opener.current = document.activeElement;
    return () => { (opener.current as HTMLElement | null)?.focus?.({ preventScroll: true }); };
  }, []);

  useEffect(() => {
    const h = panel.current?.querySelector<HTMLElement>(`#${CSS.escape(labelledBy)}`);
    (h ?? panel.current)?.focus({ preventScroll: true });
    panel.current?.querySelector('.sheet-scroll')?.scrollTo({ top: 0 });
  }, [focusKey, labelledBy]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') { e.preventDefault(); close.current(); return; }
      if (e.key !== 'Tab' || !panel.current) return;
      const items = [...panel.current.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(el => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) return;
      const first = items[0], last = items[items.length - 1];
      const inside = panel.current.contains(document.activeElement);
      if (e.shiftKey && (document.activeElement === first || !inside)) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && (document.activeElement === last || !inside)) { e.preventDefault(); first.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  return (
    <div className="sheet-layer">
      <div className="sheet-scrim" onClick={onClose} aria-hidden />
      <aside ref={panel} className={`sheet hub-page${className ? ` ${className}` : ''}`} role="dialog" aria-modal="true" aria-labelledby={labelledBy} tabIndex={-1}>
        <button className="icon-round sheet-close" onClick={onClose} aria-label="Close" title="Close (Esc)"><IconClose size={13} /></button>
        <div className="sheet-scroll">{children}</div>
      </aside>
    </div>
  );
}
