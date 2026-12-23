/**
 * Skypaw, the mascot (RC8, design/UX_SIMPLIFY.md §4.3): appears only on the first run, in
 * empty states, errors and one seasonal nudge. One short first-person line and at most one
 * action, Duolingo style.
 */
import type { ReactNode } from 'react';
import { IconAtmos } from './Icons';

interface Props {
  children: ReactNode;
  action?: ReactNode;
  size?: 'sm' | 'lg';
  className?: string;
}

export default function Mascot({ children, action, size = 'sm', className }: Props) {
  return (
    <div className={`mascot mascot-${size}${className ? ` ${className}` : ''}`}>
      <span className="mascot-avatar" aria-hidden><IconAtmos size={size === 'lg' ? 64 : 40} /></span>
      <div className="mascot-body">
        <p className="mascot-bubble"><span className="sr-only">Skypaw says: </span>{children}</p>
        {action && <div className="mascot-action">{action}</div>}
      </div>
    </div>
  );
}
