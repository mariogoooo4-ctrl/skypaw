/**
 * PopMenu (RC8) — the small "⋯" menu of a card or a row: a menu button with a list of
 * actions. Arrow keys move between items, Esc closes it and returns focus to the button,
 * a click outside or Tab closes it. Can also be opened from a right-click (openAt).
 */
import { useEffect, useId, useImperativeHandle, useRef, useState, forwardRef, type ReactNode } from 'react';

export type MenuEntry =
  | { kind?: 'item'; label: string; onSelect: () => void; icon?: ReactNode; danger?: boolean; disabled?: boolean }
  | { kind: 'label'; label: string }
  | { kind: 'separator' };

export interface PopMenuHandle { open: () => void }

interface Props {
  label: string;
  entries: MenuEntry[];
  /** Content of the trigger button. */
  children: ReactNode;
  className?: string;
  align?: 'left' | 'right';
}

const PopMenu = forwardRef<PopMenuHandle, Props>(function PopMenu({ label, entries, children, className, align = 'right' }, ref) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menuId = useId();

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }), []);

  useEffect(() => {
    if (!open) return;
    const first = root.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])');
    first?.focus();
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [open]);

  const onMenuKey = (e: React.KeyboardEvent) => {
    const items = [...(root.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])];
    const i = items.indexOf(document.activeElement as HTMLElement);
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setOpen(false); button.current?.focus(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); items[(i - 1 + items.length) % items.length]?.focus(); }
    else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
    else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
    else if (e.key === 'Tab') setOpen(false);
  };

  return (
    <div className={`pop${className ? ` ${className}` : ''}`} ref={root}>
      <button ref={button} className="pop-trigger" aria-haspopup="menu" aria-expanded={open} aria-controls={open ? menuId : undefined}
        aria-label={label} title={label} onClick={e => { e.stopPropagation(); setOpen(o => !o); }}>
        {children}
      </button>
      {open && (
        <div className={`pop-menu ${align}`} role="menu" id={menuId} aria-label={label} onKeyDown={onMenuKey}>
          {entries.map((en, i) => en.kind === 'separator' ? <div key={i} className="pop-sep" role="separator" />
            : en.kind === 'label' ? <div key={i} className="pop-label" role="presentation">{en.label}</div>
            : (
              <button key={i} role="menuitem" className={`pop-item${en.danger ? ' danger' : ''}`} disabled={en.disabled}
                onClick={e => { e.stopPropagation(); setOpen(false); button.current?.focus(); en.onSelect(); }}>
                {en.icon}{en.label}
              </button>
            ))}
        </div>
      )}
    </div>
  );
});

export default PopMenu;
