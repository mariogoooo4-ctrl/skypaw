/**
 * PopMenu (RC8) — the small "⋯" menu of a card or a row: a menu button with a list of
 * actions. Arrow keys move between items, Esc closes it and returns focus to the button,
 * a click outside or Tab closes it. Can also be opened from a right-click (openAt).
 */
import { useEffect, useId, useImperativeHandle, useLayoutEffect, useRef, useState, forwardRef, type CSSProperties, type ReactNode } from 'react';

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
  // Placed against the window (fixed), so a card's menu is never clipped by its scrolling row;
  // it opens upwards when there is more room above, and scrolls when it is taller than the room.
  const [place, setPlace] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!open || !button.current) { setPlace(null); return; }
    const r = button.current.getBoundingClientRect();
    const vw = window.innerWidth, vh = window.innerHeight, gap = 6, edge = 8;
    // Stay above a bar fixed at the bottom of the window (the player bar in the main window).
    const floor = Math.min(vh, document.querySelector('.player-bar')?.getBoundingClientRect().top ?? vh);
    const below = floor - r.bottom - gap - edge, above = r.top - gap - edge;
    // The menu is in the page, hidden, until placed: its natural height decides the side.
    const h = root.current?.querySelector<HTMLElement>('.pop-menu')?.scrollHeight ?? 260;
    const up = h > below && above > below;
    setPlace({
      position: 'fixed', maxHeight: Math.max(120, up ? above : below), overflowY: 'auto',
      ...(up ? { bottom: vh - r.top + gap, top: 'auto' } : { top: r.bottom + gap }),
      ...(align === 'right' ? { right: Math.max(edge, vw - r.right), left: 'auto' } : { left: Math.max(edge, r.left), right: 'auto' }),
    });
  }, [open, align]);

  useImperativeHandle(ref, () => ({ open: () => setOpen(true) }), []);

  const placed = !!place;
  useEffect(() => {
    if (open && placed) root.current?.querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')?.focus({ preventScroll: true });
  }, [open, placed]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => { if (root.current && !root.current.contains(e.target as Node)) setOpen(false); };
    // A fixed menu would stay behind when the page or a row scrolls: close it instead.
    const onScroll = (e: Event) => { if (!(e.target instanceof Node && root.current?.contains(e.target))) setOpen(false); };
    const onResize = () => setOpen(false);
    window.addEventListener('mousedown', onDown);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('resize', onResize);
    };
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
        <div className={`pop-menu ${align}`} role="menu" id={menuId} aria-label={label} onKeyDown={onMenuKey} style={place ?? { visibility: 'hidden' }}>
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
