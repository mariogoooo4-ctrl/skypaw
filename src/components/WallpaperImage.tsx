/**
 * WallpaperImage (RC1) — a wallpaper picture that never shows a broken-image
 * icon. If the file is missing or fails to decode, the wallpaper's own gradient
 * is shown in its place (the same fallback the gallery card and the detail use),
 * so a damaged or removed asset degrades quietly instead of leaving a hole.
 * The failure is remembered per source, so a new `src` is tried again.
 */
import { useState, type CSSProperties } from 'react';

interface Props {
  src: string | null | undefined;
  /** CSS background used when there is no picture (the wallpaper's gradient). */
  fallback: string;
  className: string;
  alt?: string;
  pixel?: boolean;
  eager?: boolean;
  style?: CSSProperties;
}

export default function WallpaperImage({ src, fallback, className, alt = '', pixel, eager, style }: Props) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!src || failed === src) {
    return (
      <div className={`${className} img-fallback`} style={{ ...style, background: fallback }}
        role={alt ? 'img' : undefined} aria-label={alt || undefined} />
    );
  }
  return (
    <img className={pixel ? `${className} pixel` : className} src={src} alt={alt}
      loading={eager ? 'eager' : 'lazy'} decoding="async" draggable={false} style={style}
      onError={() => setFailed(src)} />
  );
}
