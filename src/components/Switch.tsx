/**
 * Switch (RC1) — the one on/off control of the main window (v2.1 `.toggle`):
 * role="switch" with aria-checked, an accessible name, Space/Enter to toggle,
 * and a visible focus ring from the shared :focus-visible rule.
 */
interface Props {
  on: boolean;
  label: string;
  onToggle: () => void;
  disabled?: boolean;
  title?: string;
  className?: string;
}

export default function Switch({ on, label, onToggle, disabled, title, className }: Props) {
  return (
    <div
      className={`toggle${on ? ' on' : ''}${disabled ? ' disabled' : ''}${className ? ` ${className}` : ''}`}
      role="switch" tabIndex={disabled ? -1 : 0} aria-checked={on} aria-label={label} aria-disabled={disabled || undefined}
      title={title}
      onClick={e => { e.stopPropagation(); if (!disabled) onToggle(); }}
      onKeyDown={e => {
        if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); if (!disabled) onToggle(); }
      }}
    >
      <div className="toggle-knob" />
    </div>
  );
}
