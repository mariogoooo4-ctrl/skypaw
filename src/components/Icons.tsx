import atmosLogo64 from '../assets/brand/atmos-logo-64.png';
import atmosLogo128 from '../assets/brand/atmos-logo-128.png';

interface IconProps {
  className?: string;
  size?: number;
}

export function IconHome({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M3 9.5L10 3l7 6.5V17a1 1 0 01-1 1H4a1 1 0 01-1-1V9.5z" />
      <path d="M7.5 18V12.5h5V18" />
    </svg>
  );
}

export function IconImage({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <rect x="2" y="3" width="16" height="14" rx="2" />
      <circle cx="7" cy="8" r="1.5" />
      <path d="M2 14l4-4 3 3 3-3 6 6" />
    </svg>
  );
}

export function IconSparkle({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M10 2v2M10 16v2M2 10h2M16 10h2M4.93 4.93l1.41 1.41M13.66 13.66l1.41 1.41M4.93 15.07l1.41-1.41M13.66 6.34l1.41-1.41" />
      <circle cx="10" cy="10" r="3" />
    </svg>
  );
}

export function IconBookmark({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 2h10a1 1 0 011 1v14l-6-3.5L4 17V3a1 1 0 011-1z" />
    </svg>
  );
}

export function IconSettings({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="10" r="2.5" />
      <path d="M10 2.5A1.5 1.5 0 0111.5 4v.17a7.5 7.5 0 011.73.72l.12-.12a1.5 1.5 0 012.12 2.12l-.12.12a7.5 7.5 0 01.72 1.73H16a1.5 1.5 0 010 3h-.17a7.5 7.5 0 01-.72 1.73l.12.12a1.5 1.5 0 01-2.12 2.12l-.12-.12a7.5 7.5 0 01-1.73.72V16a1.5 1.5 0 01-3 0v-.17a7.5 7.5 0 01-1.73-.72l-.12.12a1.5 1.5 0 01-2.12-2.12l.12-.12a7.5 7.5 0 01-.72-1.73H4a1.5 1.5 0 010-3h.17a7.5 7.5 0 01.72-1.73l-.12-.12a1.5 1.5 0 012.12-2.12l.12.12A7.5 7.5 0 018.83 4.17V4A1.5 1.5 0 0110 2.5z" />
    </svg>
  );
}

export function IconSearch({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="6.5" cy="6.5" r="4.5" />
      <line x1="10.5" y1="10.5" x2="14" y2="14" />
    </svg>
  );
}

export function IconClose({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="3" y1="3" x2="13" y2="13" />
      <line x1="13" y1="3" x2="3" y2="13" />
    </svg>
  );
}

export function IconChevronRight({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="6 3 11 8 6 13" />
    </svg>
  );
}

export function IconHeart({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 13.5S2 9.5 2 5.5a3.5 3.5 0 016-2.45A3.5 3.5 0 0114 5.5c0 4-6 8-6 8z" />
    </svg>
  );
}

export function IconHeartFilled({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="currentColor" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M8 13.5S2 9.5 2 5.5a3.5 3.5 0 016-2.45A3.5 3.5 0 0114 5.5c0 4-6 8-6 8z" />
    </svg>
  );
}

export function IconPlus({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
      <line x1="8" y1="2" x2="8" y2="14" />
      <line x1="2" y1="8" x2="14" y2="8" />
    </svg>
  );
}

export function IconFolder({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <path d="M2 6a2 2 0 012-2h3.17a2 2 0 011.42.59L9.83 6H16a2 2 0 012 2v7a2 2 0 01-2 2H4a2 2 0 01-2-2V6z" />
    </svg>
  );
}

export function IconChevronLeft({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <polyline points="10 3 5 8 10 13" />
    </svg>
  );
}

export function IconSeason({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="10" r="4" />
      <path d="M10 2v2M10 16v2M2 10h2M16 10h2" />
      <path d="M5.5 5.5l1 1M13.5 13.5l1 1M5.5 14.5l1-1M13.5 6.5l1-1" />
    </svg>
  );
}

/** The ATMOS brand mark: the owner's mascot logo (src/assets/brand, from tools/brand/make_brand.py, 2026-12-22). */
export function IconAtmos({ size = 28, className }: { size?: number; className?: string }) {
  return <img className={className ? `atmos-logo ${className}` : 'atmos-logo'} src={size > 32 ? atmosLogo128 : atmosLogo64} width={size} height={size} alt="" aria-hidden draggable={false} />;
}

// ── TASK 050: season, playback and window icons (ATMOS line style, 20×20 grid) ──
const line = { fill: 'none', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };

export function IconWinter({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M10 2v16M3.07 6l13.86 8M3.07 14l13.86-8" />
      <path d="M8 3.5l2 1.5 2-1.5M8 16.5l2-1.5 2 1.5M3.4 8.6l2.3-.6-.6-2.4M16.6 11.4l-2.3.6.6 2.4M3.4 11.4l2.3.6-.6 2.4M16.6 8.6l-2.3-.6.6-2.4" />
    </svg>
  );
}

export function IconSpring({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M10 7.2c-1-2.6-.4-4.4 0-5.2.4.8 1 2.6 0 5.2zM12.7 9.1c2.7-.8 4.4.1 5.1.6-.8.4-2.6.9-5.1-.6zM11.7 12.3c1.6 2.3 1.4 4.2 1.1 5.1-.6-.6-1.7-2.2-1.1-5.1zM8.3 12.3c.6 2.9-.5 4.5-1.1 5.1-.3-.9-.5-2.8 1.1-5.1zM7.3 9.1c-2.5 1.5-4.3 1-5.1.6.7-.5 2.4-1.4 5.1-.6z" />
      <circle cx="10" cy="10" r="1.6" />
    </svg>
  );
}

export function IconSummer({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <circle cx="10" cy="10" r="3.4" />
      <path d="M10 2.2v1.9M10 15.9v1.9M2.2 10h1.9M15.9 10h1.9M4.5 4.5l1.3 1.3M14.2 14.2l1.3 1.3M4.5 15.5l1.3-1.3M14.2 5.8l1.3-1.3" />
    </svg>
  );
}

export function IconAutumn({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M4 16C3.5 9 8 3.5 16.5 3.2 16.6 11.5 11 16.3 4 16z" />
      <path d="M4 16l8.5-8.5M8.3 11.7l-.3-3M10.6 9.4l2.7.2" />
    </svg>
  );
}

export function IconPause({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M7 4.5v11M13 4.5v11" />
    </svg>
  );
}

export function IconPlay({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M6.5 4.3v11.4L15.5 10z" />
    </svg>
  );
}

export function IconOpenWindow({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <rect x="2.5" y="3.5" width="15" height="13" rx="2.5" />
      <path d="M2.5 7.5h15M5 5.5h.01M7 5.5h.01" />
    </svg>
  );
}

export function IconReset({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M4 10a6 6 0 1 0 1.8-4.3M4 3.5v3.2h3.2" />
    </svg>
  );
}

// ── TASK 051: effect and utility icons (same 20-unit grid and stroke as the set above) ──
export function IconRain({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M5.5 11.5a3.5 3.5 0 01.4-7 4.5 4.5 0 018.6 1.2 3 3 0 01-.5 5.8H5.5z" />
      <path d="M7 14l-1 2.5M10.5 14l-1 2.5M14 14l-1 2.5" />
    </svg>
  );
}

export function IconPollen({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <circle cx="6" cy="7" r="1.6" /><circle cx="13.5" cy="5.5" r="1.1" /><circle cx="12" cy="12.5" r="2" />
      <circle cx="5.5" cy="14" r="1" /><circle cx="16" cy="10" r="0.8" />
    </svg>
  );
}

export function IconFirefly({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M10 3.5l1.4 4.1 4.1 1.4-4.1 1.4L10 14.5l-1.4-4.1L4.5 9l4.1-1.4z" />
      <circle cx="15.5" cy="15" r="1" /><circle cx="4.5" cy="15.5" r="0.7" />
    </svg>
  );
}

export function IconStarfall({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M13.5 6.5l.9 1.9 2.1.3-1.5 1.5.4 2.1-1.9-1-1.9 1 .4-2.1-1.5-1.5 2.1-.3z" />
      <path d="M10 10.5L3 17.5M7.5 8L3.5 12M12 13l-3 3" />
    </svg>
  );
}

export function IconPencil({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M12.5 4.5l3 3L7 16H4v-3z" /><path d="M11 6l3 3" />
    </svg>
  );
}

export function IconTrash({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M4 6h12M8 6V4h4v2M5.5 6l.8 10h7.4l.8-10" />
    </svg>
  );
}

export function IconMonitor({ className, size = 18 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <rect x="2.5" y="3.5" width="15" height="10" rx="1.5" /><path d="M7 17h6M10 13.5V17" />
    </svg>
  );
}

// ── RC1: utility icons replacing the last emoji / glyph icons (same 20-unit grid and stroke) ──
export function IconSliders({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M3.5 6h7M14.5 6h2M3.5 14h2M9.5 14h7" /><circle cx="12.5" cy="6" r="2" /><circle cx="7.5" cy="14" r="2" />
    </svg>
  );
}

export function IconSnowball({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <circle cx="10" cy="10" r="6" /><path d="M7.2 8.2a3 3 0 012.3-1.6" />
    </svg>
  );
}

export function IconBrush({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M3.5 15.5c3-.4 4.2-1.6 5.2-3.6l6.8-7.4a1.4 1.4 0 00-2-2L6.1 9.3c-2 1-3.2 2.2-2.6 6.2z" /><path d="M8.7 11.9L6.1 9.3" />
    </svg>
  );
}

export function IconRefresh({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M16 10a6 6 0 11-1.8-4.3M16 3.5v3.2h-3.2" />
    </svg>
  );
}

export function IconCloud({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M5.5 15a3.5 3.5 0 01.4-7 4.5 4.5 0 018.6 1.2A3 3 0 0114 15H5.5z" />
    </svg>
  );
}

export function IconAlert({ className, size = 16 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <circle cx="10" cy="10" r="7" /><path d="M10 6.5v4M10 13.5h.01" />
    </svg>
  );
}

export function IconChevronDown({ className, size = 14 }: IconProps) {
  return (
    <svg className={className} width={size} height={size} viewBox="0 0 20 20" {...line}>
      <path d="M6 8l4 4 4-4" />
    </svg>
  );
}

// ── RC2: weather and hub icons (ATMOS line style, 20×20 grid; drawn for ATMOS, no third-party artwork) ──
const svg20 = (size: number, className: string | undefined, children: React.ReactNode) => (
  <svg width={size} height={size} viewBox="0 0 20 20" className={className} aria-hidden {...line}>{children}</svg>
);
const CLOUD = 'M6 15.5h8.2a3.3 3.3 0 0 0 .4-6.6A4.6 4.6 0 0 0 5.8 8.4 3.6 3.6 0 0 0 6 15.5Z';
export type WeatherIconKind = 'sun' | 'moon' | 'partly-day' | 'partly-night' | 'cloud' | 'fog' | 'rain' | 'sleet' | 'snow' | 'thunder';
export function IconWeather({ kind, size = 18, className }: { kind: WeatherIconKind; size?: number; className?: string }) {
  const sun = (cx: number, cy: number, r: number) => (
    <>
      <circle cx={cx} cy={cy} r={r} />
      {[0, 45, 90, 135, 180, 225, 270, 315].map(a => {
        const t = (a * Math.PI) / 180, r1 = r + 1.8, r2 = r + 3.2;
        return <path key={a} d={`M${cx + r1 * Math.cos(t)} ${cy + r1 * Math.sin(t)}L${cx + r2 * Math.cos(t)} ${cy + r2 * Math.sin(t)}`} />;
      })}
    </>
  );
  const moon = (s = 1, dx = 0, dy = 0) => <path transform={`translate(${dx} ${dy}) scale(${s})`} d="M14.5 12.6A6 6 0 0 1 7.4 5.5a6 6 0 1 0 7.1 7.1Z" />;
  const drops = (d: string) => <path d={d} />;
  switch (kind) {
    case 'sun': return svg20(size, className, sun(10, 10, 3.4));
    case 'moon': return svg20(size, className, moon());
    case 'partly-day': return svg20(size, className, <><path d="M7.6 4.3v-1M3.9 5.9l-.7-.7M11.3 5.9l.7-.7M3.2 9.6h-1" /><path d="M4.6 9.7a3.2 3.2 0 0 1 5.8-2.4" /><path d={CLOUD} transform="translate(1.5 1)" /></>);
    case 'partly-night': return svg20(size, className, <>{moon(0.62, 0.4, 0.6)}<path d={CLOUD} transform="translate(1.5 1)" /></>);
    case 'fog': return svg20(size, className, <><path d="M3.5 8h13M2.5 11h11M5.5 14h12M4 17h9" /></>);
    case 'rain': return svg20(size, className, <><path d={CLOUD} transform="translate(0 -3)" />{drops('M7 15.2l-1 2.3M10.4 15.2l-1 2.3M13.8 15.2l-1 2.3')}</>);
    case 'sleet': return svg20(size, className, <><path d={CLOUD} transform="translate(0 -3)" />{drops('M7 15.2l-1 2.3M13.8 15.2l-1 2.3')}<circle cx="10" cy="16.6" r=".7" /></>);
    case 'snow': return svg20(size, className, <><path d={CLOUD} transform="translate(0 -3)" /><path d="M7 15.4v2.4M5.9 16.6h2.2M13 15.4v2.4M11.9 16.6h2.2" /></>);
    case 'thunder': return svg20(size, className, <><path d={CLOUD} transform="translate(0 -3)" /><path d="M10.6 13.4 8.8 16.2h2.4l-1.6 2.6" /></>);
    default: return svg20(size, className, <path d={CLOUD} />);
  }
}
export function IconCalendar({ className, size = 18 }: IconProps) {
  return svg20(size, className, <><rect x="3" y="4.5" width="14" height="12.5" rx="2" /><path d="M3 8.5h14M7 3v3M13 3v3" /></>);
}
export function IconGauge({ className, size = 18 }: IconProps) {
  return svg20(size, className, <><path d="M3.5 14a6.5 6.5 0 1 1 13 0" /><path d="M10 14l3-4" /><circle cx="10" cy="14" r="1" /></>);
}
export function IconQuickControls({ className, size = 18 }: IconProps) {
  return svg20(size, className, <><rect x="3" y="3.5" width="14" height="13" rx="2.5" /><rect x="10" y="10" width="4.5" height="4" rx="1" /></>);
}
export function IconEye({ className, size = 18 }: IconProps) {
  return svg20(size, className, <><path d="M2.5 10s2.8-5 7.5-5 7.5 5 7.5 5-2.8 5-7.5 5-7.5-5-7.5-5Z" /><circle cx="10" cy="10" r="2.2" /></>);
}
export function IconGrid({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><rect x="3.5" y="3.5" width="5.5" height="5.5" rx="1" /><rect x="11" y="3.5" width="5.5" height="5.5" rx="1" /><rect x="3.5" y="11" width="5.5" height="5.5" rx="1" /><rect x="11" y="11" width="5.5" height="5.5" rx="1" /></>);
}
export function IconList({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><rect x="3.5" y="4" width="13" height="5" rx="1" /><rect x="3.5" y="11" width="13" height="5" rx="1" /></>);
}
export function IconCheck({ className, size = 14 }: IconProps) {
  return svg20(size, className, <path d="M4.5 10.5 8 14l7.5-8" />);
}
export function IconInfo({ className, size = 14 }: IconProps) {
  return svg20(size, className, <><circle cx="10" cy="10" r="7" /><path d="M10 9v4.5M10 6.6v.2" /></>);
}
export function IconExpand({ className, size = 14 }: IconProps) {
  return svg20(size, className, <path d="M11.5 3.5h5v5M16.5 3.5l-5.5 5.5M8.5 16.5h-5v-5M3.5 16.5 9 11" />);
}
export function IconPin({ className, size = 14 }: IconProps) {
  return svg20(size, className, <><path d="M10 17.5s-5-4.7-5-8.7a5 5 0 0 1 10 0c0 4-5 8.7-5 8.7Z" /><circle cx="10" cy="8.8" r="1.8" /></>);
}
// ── RC8: Browse ──
export function IconMore({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><circle cx="5" cy="10" r="0.9" /><circle cx="10" cy="10" r="0.9" /><circle cx="15" cy="10" r="0.9" /></>);
}
export function IconUndo({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><path d="M7 5.5 3.5 9 7 12.5" /><path d="M3.5 9h8.5a4.5 4.5 0 0 1 0 9H9" /></>);
}
export function IconBookmarkPlus({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><path d="M5.5 3.5h9v13.5L10 13.8 5.5 17Z" /><path d="M10 6.5v4.5M7.75 8.75h4.5" /></>);
}
// ── My wallpapers, Now showing ──
export function IconShuffle({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><path d="M3 6h2.6c1.6 0 2.6.7 3.5 2l2.8 4c.9 1.3 1.9 2 3.5 2H17" /><path d="M3 14h2.6c1.6 0 2.6-.7 3.5-2M11.9 8c.9-1.3 1.9-2 3.5-2H17" /><path d="M14.8 3.8 17 6l-2.2 2.2M14.8 11.8 17 14l-2.2 2.2" /></>);
}
export function IconImagePlus({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><path d="M10.5 3.5H5A1.5 1.5 0 0 0 3.5 5v10A1.5 1.5 0 0 0 5 16.5h10a1.5 1.5 0 0 0 1.5-1.5V9.5" /><path d="m3.5 13.5 3.5-3.5 3 3 2-2 4.5 4.5" /><path d="M15 2.5v5M12.5 5h5" /></>);
}
export function IconSort({ className, size = 16 }: IconProps) {
  return svg20(size, className, <><path d="M6 4v12M3.5 13.5 6 16l2.5-2.5" /><path d="M11 5h6M11 9h4.5M11 13h3" /></>);
}
// ── Season rail and player bar (Direction 2) ──
export function IconLayers({ className, size = 18 }: IconProps) {
  return svg20(size, className, <><path d="M10 3 2.5 7 10 11l7.5-4Z" /><path d="M2.5 10.5 10 14.5l7.5-4M2.5 13.5 10 17.5l7.5-4" /></>);
}
export function IconChevronUp({ className, size = 14 }: IconProps) {
  return svg20(size, className, <path d="M5.5 12 10 7.5 14.5 12" />);
}
