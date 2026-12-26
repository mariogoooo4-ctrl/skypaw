/**
 * LookRow (RC8) — one row of look cards that scrolls sideways (‹ › buttons, wheel, keyboard
 * focus), like a streaming app's row. "See all" expands it in place into a grid; it is not
 * a new page. A row header can carry a ⋯ menu (collections: Rename, Delete).
 */
import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { IconChevronLeft, IconChevronRight } from './Icons';

interface Props {
  title: ReactNode;
  badge?: string;
  /** Total cards in the row (for "See all N"). */
  total: number;
  limit: number;
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Header extras (a ⋯ menu), right-aligned. */
  tools?: ReactNode;
  /** Shown instead of the cards when the row is empty. */
  empty?: ReactNode;
  children: ReactNode;
  accent?: string;
  className?: string;
}

export default function LookRow({ title, badge, total, limit, expanded, onToggleExpanded, tools, empty, children, accent, className }: Props) {
  const strip = useRef<HTMLDivElement>(null);
  const [edge, setEdge] = useState({ start: true, end: true });
  const headId = useId();

  useEffect(() => {
    const el = strip.current;
    if (!el || expanded) return;
    const update = () => {
      const start = el.scrollLeft <= 2, end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 2;
      setEdge(prev => (prev.start === start && prev.end === end ? prev : { start, end }));
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(el);
    el.addEventListener('scroll', update, { passive: true });
    return () => { ro.disconnect(); el.removeEventListener('scroll', update); };
  }, [expanded, total]);

  const page = (dir: 1 | -1) => {
    const el = strip.current;
    if (!el) return;
    el.scrollBy({ left: dir * Math.max(240, el.clientWidth * 0.85), behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  };

  return (
    <section className={`look-row${expanded ? ' expanded' : ''}${className ? ` ${className}` : ''}`} aria-labelledby={headId} style={accent ? { ['--row-accent' as string]: accent } : undefined}>
      <header className="look-row-head">
        <h2 className="look-row-title" id={headId}>{title}</h2>
        {badge && <span className="look-row-badge">{badge}</span>}
        <span className="look-row-tools">
          {tools}
          {total > limit && (
            <button className="btn-link look-row-all" onClick={onToggleExpanded} aria-expanded={expanded}>
              {expanded ? 'Show fewer' : <>See all {total} <IconChevronRight size={12} /></>}
            </button>
          )}
        </span>
      </header>
      {total === 0 && empty ? empty : expanded ? (
        <div className="look-grid">{children}</div>
      ) : (
        <div className="look-strip-wrap">
          <div className="look-strip" ref={strip}>{children}</div>
          {!edge.start && <button className="look-page prev" onClick={() => page(-1)} aria-label="Scroll left" tabIndex={-1}><IconChevronLeft size={18} /></button>}
          {!edge.end && <button className="look-page next" onClick={() => page(1)} aria-label="Scroll right" tabIndex={-1}><IconChevronRight size={18} /></button>}
        </div>
      )}
    </section>
  );
}
