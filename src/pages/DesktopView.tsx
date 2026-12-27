import { useState, useEffect } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { wallpapers } from '../data/wallpapers';
import DesktopRain from '../components/DesktopRain';
import DesktopAmbient from '../components/DesktopAmbient';
import { readDesktopConfig, DesktopConfig, DESKTOP_CONFIG_KEY } from '../data/desktopState';
import { coverFrame, objectPosition, type FocalPoint } from '../data/wallpaperFraming';
import { useDisplayLayout } from '../hooks/useDisplayLayout';
import { spanFraming } from '../data/displayLayout';
import { useFramePolicy, usePerfProfile } from '../hooks/useFramePolicy';
import { useUserLibrary } from '../data/userLibraryStore';

/** Viewport in device pixels; follows window resizes and DPI (scaling) changes. */
function useDeviceViewport(): { w: number; h: number; dpr: number } {
  const read = () => {
    const dpr = window.devicePixelRatio || 1;
    return { w: window.innerWidth * dpr, h: window.innerHeight * dpr, dpr };
  };
  const [vp, setVp] = useState(read);
  useEffect(() => {
    let mq: MediaQueryList | null = null;
    const update = () => {
      setVp(read());
      mq?.removeEventListener('change', update);
      mq = window.matchMedia(`(resolution: ${window.devicePixelRatio || 1}dppx)`);
      mq.addEventListener('change', update);
    };
    update();
    window.addEventListener('resize', update);
    return () => { window.removeEventListener('resize', update); mq?.removeEventListener('change', update); };
  }, []);
  return vp;
}

/**
 * The wallpaper image, placed with coverFrame(): fills the whole monitor, keeps
 * the source proportions, crops the excess around the focal point and snaps to
 * whole device pixels so no seam can appear at a screen edge.
 */
function CoverImage({ src, focal, pixelated, opacity = 1, onReady }: { src: string; focal?: FocalPoint; pixelated: boolean; opacity?: number; onReady?: () => void }) {
  const vp = useDeviceViewport();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => { setNatural(null); }, [src]);
  const f = natural ? coverFrame(natural, vp, focal) : null;
  return (
    <img
      src={src}
      alt=""
      data-atmos-wallpaper=""
      onError={() => onReady?.()}
      onLoad={e => {
        const el = e.currentTarget;
        setNatural({ w: el.naturalWidth, h: el.naturalHeight });
        // Decoded before it is shown: the crossfade never starts on a half-decoded 4K image.
        (el.decode ? el.decode() : Promise.resolve()).catch(() => {}).then(() => onReady?.());
      }}
      style={f ? {
        opacity, transition: 'opacity 450ms ease',
        position: 'absolute',
        left: f.x / vp.dpr, top: f.y / vp.dpr, width: f.w / vp.dpr, height: f.h / vp.dpr,
        maxWidth: 'none',
        imageRendering: pixelated ? 'pixelated' : 'auto',
      } : {
        // Until the natural size is known: CSS cover (same result, unsnapped).
        opacity, transition: 'opacity 450ms ease',
        position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'cover',
        objectPosition: objectPosition(focal),
        imageRendering: pixelated ? 'pixelated' : 'auto',
      }}
    />
  );
}

/**
 * Wallpaper switch without a black frame (TASK 048): the current image stays
 * until the next one is loaded and decoded, then the next one fades in on top
 * and the previous one is removed (its memory released).
 */
function CrossfadeWallpaper({ src, focal, pixelated }: { src: string; focal?: FocalPoint; pixelated: boolean }) {
  const [shown, setShown] = useState<{ src: string; focal?: FocalPoint; pixelated: boolean }>({ src, focal, pixelated });
  // Readiness is tracked per image URL, so a fast (cached) load can never be lost or mixed up.
  const [readySrc, setReadySrc] = useState<string | null>(null);
  const incoming = src !== shown.src;
  const ready = readySrc === src;
  // Never wait forever: a slow or failing image is switched to after 4 s.
  useEffect(() => {
    if (!incoming) return;
    const id = setTimeout(() => setReadySrc(src), 4000);
    return () => clearTimeout(id);
  }, [incoming, src]);
  useEffect(() => {
    if (!incoming || !ready) return;
    const id = setTimeout(() => setShown({ src, focal, pixelated }), 480);
    return () => clearTimeout(id);
  }, [incoming, ready, src, focal, pixelated]);
  useEffect(() => { if (!incoming) setShown(s => (s.focal === focal && s.pixelated === pixelated ? s : { src, focal, pixelated })); }, [incoming, src, focal, pixelated]);
  return (
    <>
      <CoverImage key={shown.src} src={shown.src} focal={shown.focal} pixelated={shown.pixelated} />
      {incoming && <CoverImage key={src} src={src} focal={focal} pixelated={pixelated} opacity={ready ? 1 : 0} onReady={() => setReadySrc(src)} />}
    </>
  );
}

interface SystemWallpaper { dataUrl: string | null; style: string; color: string; key: string; unchanged: boolean }

/**
 * data: URL → blob: URL. The image bytes then live once, in a Blob, instead of
 * as a multi-megabyte base64 string held by React state, the inline style and
 * the parsed CSS value. Falls back to the data: URL if the conversion fails.
 */
async function toObjectUrl(dataUrl: string): Promise<string> {
  try { return URL.createObjectURL(await (await fetch(dataUrl)).blob()); } catch { return dataUrl; }
}

/**
 * The user's own Windows wallpaper (read-only copy), shown when the layer runs
 * only for Rain. Re-read every 30 s; the image is resent only when it changed.
 */
function SystemBackdrop() {
  const [wp, setWp] = useState<SystemWallpaper | null>(null);
  const displays = useDisplayLayout();
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    let disposed = false;
    let key: string | null = null;
    let objectUrl: string | null = null;
    const release = () => { if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; } };
    const load = () => invoke<SystemWallpaper>('get_system_wallpaper', { known: key })
      .then(async r => {
        if (disposed || r.unchanged) return;
        const url = r.dataUrl ? await toObjectUrl(r.dataUrl) : null;
        if (disposed) { if (url?.startsWith('blob:')) URL.revokeObjectURL(url); return; }
        key = r.key;
        const prev = objectUrl;
        objectUrl = url?.startsWith('blob:') ? url : null;
        setNatural(null);
        setWp({ ...r, dataUrl: url });
        // The previous image stays referenced by the current frame until React re-renders.
        if (prev) setTimeout(() => URL.revokeObjectURL(prev), 1000);
      })
      .catch(() => {});
    load();
    const id = setInterval(load, 30000);
    return () => { disposed = true; clearInterval(id); release(); };
  }, []);
  useEffect(() => {
    if (!wp?.dataUrl) return;
    const img = new Image();
    img.onload = () => setNatural({ w: img.naturalWidth, h: img.naturalHeight });
    img.src = wp.dataUrl;
  }, [wp?.dataUrl]);
  if (!wp) return <div style={{ position: 'absolute', inset: 0, background: '#000' }} />;
  const dpr = window.devicePixelRatio || 1;
  const px = natural ? `${natural.w / dpr}px ${natural.h / dpr}px` : 'auto';
  const fit: Record<string, { size: string; repeat: string; pos: string }> = {
    fill: { size: 'cover', repeat: 'no-repeat', pos: 'center' },
    span: { size: 'cover', repeat: 'no-repeat', pos: 'center' },
    fit: { size: 'contain', repeat: 'no-repeat', pos: 'center' },
    stretch: { size: '100% 100%', repeat: 'no-repeat', pos: 'center' },
    center: { size: px, repeat: 'no-repeat', pos: 'center' },
    tile: { size: px, repeat: 'repeat', pos: 'left top' },
  };
  let f = fit[wp.style] ?? fit.fill;
  // 'span' is ONE image across all monitors: the layer (primary monitor) shows its slice (TASK 053).
  const span = wp.style === 'span' && natural ? spanFraming(displays, natural, dpr) : null;
  if (span) f = { size: span.size, repeat: 'no-repeat', pos: span.pos };
  return (
    <div data-atmos-system-wallpaper="" style={{
      position: 'absolute', inset: 0, backgroundColor: wp.color,
      backgroundImage: wp.dataUrl ? `url("${wp.dataUrl}")` : undefined,
      backgroundSize: f.size, backgroundRepeat: f.repeat, backgroundPosition: f.pos,
    }} />
  );
}

export default function DesktopView() {
  const [config, setConfig] = useState<DesktopConfig>(readDesktopConfig);
  // One frame policy for the whole desktop layer (Rain + ambient effects):
  // performance mode, battery reduction, pause while the screen is off or locked.
  useFramePolicy(usePerfProfile());
  // The user's own wallpapers: re-render when they change (an edit replaces the picture in place).
  useUserLibrary();

  // Listen for config updates pushed from the main ATMOS window
  useEffect(() => {
    const handleStorage = (e: StorageEvent) => {
      if (e.key === DESKTOP_CONFIG_KEY) {
        setConfig(readDesktopConfig());
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const wallpaper = config.wallpaperId
    ? wallpapers.find(w => w.id === config.wallpaperId) ?? null
    : null;

  return (
    <div style={{
      position: 'fixed',
      inset: 0,
      width: '100vw',
      height: '100vh',
      overflow: 'hidden',
      background: '#000',
    }}>
      {/* Wallpaper layer: cover framing computed for this monitor in device pixels.
          Running only for Rain (no ATMOS wallpaper active): the Windows wallpaper. */}
      {!config.active ? (
        <SystemBackdrop />
      ) : wallpaper?.imageFile ? (
        <CrossfadeWallpaper src={wallpaper.imageFile} focal={wallpaper.focal} pixelated={wallpaper.type === 'pixel-art'} />
      ) : wallpaper?.gradient ? (
        <div style={{
          position: 'absolute',
          inset: 0,
          background: wallpaper.gradient,
        }} />
      ) : (
        <div style={{
          position: 'absolute',
          inset: 0,
          background: 'linear-gradient(135deg, #0a0a1a 0%, #1a1a2e 50%, #0d0d1f 100%)',
        }} />
      )}

      {/* Atmospheric rain and blossom petals live here, BEHIND the desktop
          icons and every application window (this window is parented into
          WorkerW). All other effects, and the water that lands on window frames
          and the taskbar, are drawn by the atmos-overlay window. */}
      <DesktopRain />
      <DesktopAmbient />
    </div>
  );
}
