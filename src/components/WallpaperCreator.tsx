/**
 * WallpaperCreator — add, edit or create one of the user's own wallpapers (My wallpapers).
 *
 *   Picture   a live preview shaped like this screen, with the effects playing over it:
 *             drag (or arrow keys) to move the picture, slider / wheel to zoom
 *   Sky       no photo needed: a preset sky or two colours, drawn at the screen's resolution
 *   Details   title, season, which effects suit it (the season's scene profiles, or none), the
 *             look it starts with, and the tone (brightness, warmth) baked into the saved picture
 *
 * Saving copies everything into the app's data folder (userLibraryStore.ts); the user's original
 * file is never referenced again. A sheet like Details and Settings (focus trapped, Esc closes).
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import Sheet from './Sheet';
import LiveEffect from './LiveEffect';
import { EFFECT_ICON, SEASON_UI } from './seasonUi';
import { IconImagePlus, IconPalette, IconReset } from './Icons';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { calendarSeason } from '../data/hubFacets';
import { profileById, sceneEffectKeys } from '../scene/profiles';
import { visibleLooks } from '../scene/looks';
import {
  DEFAULT_PROFILE, NEUTRAL_TONE, SEASON_NAMES, STILL_PROFILE, TONE_MAX, USER_SEASONS, ZOOM_MAX, ZOOM_MIN,
  addUserWallpaper, cleanTitle, profilesForSeason, titleFromFileName, updateUserWallpaper,
  type GradientSpec, type GradientStyle, type Tone, type UserSeason, type UserWallpaper,
} from '../data/userWallpapers';
import { SKY_PRESETS, applyTone, dragFocal, previewFrame, skyCss } from '../data/imageMath';
import { ImportError, decode, drawSky, exportPicture, exportSky, makeSource, sizeOf, type Source } from '../data/imagePipeline';
import { commitUserLibrary, ensureDir, newWallpaperId, readVariant, userLibrary, writeVariant } from '../data/userLibraryStore';
import type { FocalPoint } from '../data/wallpaperFraming';

export type CreatorStart =
  | { mode: 'photo'; file: File }
  | { mode: 'sky' }
  | { mode: 'edit'; id: string };

interface Props {
  start: CreatorStart;
  onClose: () => void;
  /** Saved: the id, and whether to put it on the desktop now. */
  onSaved: (id: string, apply: boolean, isNew: boolean) => void;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
const SCREEN_ASPECT = typeof window !== 'undefined' && window.screen?.width > 0 && window.screen?.height > 0 ? window.screen.width / window.screen.height : 16 / 9;
const STYLES: { id: GradientStyle; label: string }[] = [{ id: 'horizon', label: 'Horizon' }, { id: 'linear', label: 'Soft' }, { id: 'radial', label: 'Glow' }];
const DEFAULT_SKY: GradientSpec = { preset: SKY_PRESETS[0].id, top: SKY_PRESETS[0].top, bottom: SKY_PRESETS[0].bottom, style: SKY_PRESETS[0].style, glow: SKY_PRESETS[0].glow };
/** Longest side of the working copy the live preview draws from. */
const PREVIEW_SRC_MAX = 1600;

function smallCopy(src: Source): HTMLCanvasElement {
  const s = sizeOf(src);
  const k = Math.min(1, PREVIEW_SRC_MAX / Math.max(s.w, s.h));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(s.w * k)); c.height = Math.max(1, Math.round(s.h * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  return c;
}

export default function WallpaperCreator({ start, onClose, onSaved }: Props) {
  const titleId = useId();
  const reduce = useReducedMotion();
  const editing: UserWallpaper | null = start.mode === 'edit' ? userLibrary().items.find(w => w.id === start.id) ?? null : null;
  const kind: 'photo' | 'gradient' = start.mode === 'sky' || editing?.kind === 'gradient' ? 'gradient' : 'photo';
  const cal = calendarSeason().season;

  const [title, setTitle] = useState(() => editing?.title ?? (start.mode === 'photo' ? titleFromFileName(start.file.name) : 'My sky'));
  const [season, setSeason] = useState<UserSeason>(editing?.season ?? cal);
  const [profileId, setProfileId] = useState(editing?.profileId ?? DEFAULT_PROFILE[editing?.season ?? cal]);
  const [lookId, setLookId] = useState<string | null>(editing?.lookId ?? null);
  // Framing on the kept original (a picture without one, e.g. recovered, starts centred on its saved copy).
  const [focal, setFocal] = useState<FocalPoint>(editing?.files.source ? editing.framing.focal : { x: 0.5, y: 0.5 });
  const [zoom, setZoom] = useState(editing?.files.source ? editing.framing.zoom : 1);
  const [tone, setTone] = useState<Tone>(editing?.tone ?? NEUTRAL_TONE);
  const [pixel, setPixel] = useState(editing?.pixel ?? false);
  const [sky, setSky] = useState<GradientSpec>(editing?.gradient ?? DEFAULT_SKY);
  const [src, setSrc] = useState<Source | null>(null);
  const [small, setSmall] = useState<HTMLCanvasElement | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<null | 'save' | 'apply'>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(start.mode === 'photo' ? start.file : null);
  const stage = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const replace = useRef<HTMLInputElement>(null);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);

  // The source picture: the chosen file, or (editing) the kept original.
  useEffect(() => {
    if (kind !== 'photo') return;
    let gone = false;
    setLoadError(null);
    const blob: Promise<Blob> = file ? Promise.resolve(file)
      : editing ? readVariant(editing.files.source ?? editing.files.full!) : Promise.reject(new ImportError('No picture.'));
    blob.then(decode).then(s => {
      if (gone) return;
      setSrc(s); setSmall(smallCopy(s));
    }).catch(e => { if (!gone) setLoadError(e instanceof ImportError ? e.message : 'This picture could not be opened.'); });
    return () => { gone = true; };
  }, [file]); // eslint-disable-line react-hooks/exhaustive-deps

  const profiles = useMemo(() => profilesForSeason(season), [season]);
  useEffect(() => { if (!profiles.includes(profileId)) { setProfileId(DEFAULT_PROFILE[season] !== STILL_PROFILE && profiles.includes(DEFAULT_PROFILE[season]) ? DEFAULT_PROFILE[season] : profiles[0]); setLookId(null); } }, [profiles]); // eslint-disable-line react-hooks/exhaustive-deps
  const profile = profileById(profileId);
  const looks = profileId === STILL_PROFILE ? [] : visibleLooks(profile);
  const look = looks.find(l => l.id === lookId) ?? looks.find(l => l.id === profile.defaultScene) ?? looks[0] ?? null;
  const effects = look ? sceneEffectKeys(look) : [];

  // ── Live preview ─────────────────────────────────────────────────────────
  const [box, setBox] = useState({ w: 640, h: 360 });
  useEffect(() => {
    const el = stage.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setBox({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const dpr = typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1;
  const cw = Math.max(1, Math.round(box.w * dpr)), ch = Math.max(1, Math.round(box.h * dpr));
  const geo = useMemo(() => (src ? previewFrame(sizeOf(src), { w: cw, h: ch }, zoom, focal) : null), [src, cw, ch, zoom, focal]);

  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    c.width = cw; c.height = ch;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, cw, ch);
    if (kind === 'gradient') { drawSky(ctx, cw, ch, sky); return; }
    if (!src || !small || !geo) return;
    const k = small.width / sizeOf(src).w;
    ctx.imageSmoothingEnabled = !pixel;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(small, geo.crop.x * k, geo.crop.y * k, geo.crop.w * k, geo.crop.h * k, geo.frame.x, geo.frame.y, geo.frame.w, geo.frame.h);
    if (tone.brightness || tone.warmth) {
      const img = ctx.getImageData(0, 0, cw, ch);
      applyTone(img.data, tone);
      ctx.putImageData(img, 0, 0);
    }
  }, [kind, sky, src, small, geo, cw, ch, tone, pixel]);

  const move = (dx: number, dy: number) => {
    if (!geo) return;
    setFocal(f => dragFocal(f, dx, dy, { w: geo.frame.w / dpr, h: geo.frame.h / dpr }, zoom));
  };
  const onPointerDown = (e: React.PointerEvent) => {
    if (kind !== 'photo' || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    move(e.clientX - d.x, e.clientY - d.y);
    d.x = e.clientX; d.y = e.clientY;
  };
  const onPointerUp = (e: React.PointerEvent) => {
    if (drag.current) { try { e.currentTarget.releasePointerCapture(drag.current.id); } catch { /* ignore */ } }
    drag.current = null;
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (kind !== 'photo') return;
    const step = e.shiftKey ? 40 : 10;
    const d: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (d[e.key]) { e.preventDefault(); e.stopPropagation(); move(...d[e.key]); }
    else if (e.key === '+' || e.key === '=') { e.preventDefault(); setZoom(z => clamp(z + 0.1, ZOOM_MIN, ZOOM_MAX)); }
    else if (e.key === '-') { e.preventDefault(); setZoom(z => clamp(z - 0.1, ZOOM_MIN, ZOOM_MAX)); }
  };
  useEffect(() => {
    const el = stage.current;
    if (!el || kind !== 'photo') return;
    const onWheel = (e: WheelEvent) => { e.preventDefault(); setZoom(z => clamp(z * (e.deltaY < 0 ? 1.06 : 1 / 1.06), ZOOM_MIN, ZOOM_MAX)); };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [kind]);

  // ── Save ─────────────────────────────────────────────────────────────────
  const save = async (apply: boolean) => {
    if (saving) return;
    if (kind === 'photo' && !src) return;
    setSaving(apply ? 'apply' : 'save'); setSaveError(null);
    try {
      await ensureDir();
      const isNew = !editing;
      const id = editing?.id ?? await newWallpaperId();
      const files: UserWallpaper['files'] = { ...(editing?.files ?? {}) };
      let out;
      if (kind === 'photo') {
        let base: Source = src!;
        if (file || !files.source) {   // a new or replaced picture (or one without its original): keep a ≤ 3840 px copy
          const s = await makeSource(src!, pixel);
          files.source = await writeVariant(id, 'source', s.blob);
          base = s.canvas;
        }
        out = await exportPicture(base, { zoom, focal, tone, pixel });
      } else {
        out = await exportSky(sky);
        delete files.source;
      }
      files.full = await writeVariant(id, 'full', out.full);
      files.preview = await writeVariant(id, 'preview', out.preview);
      files.thumb = await writeVariant(id, 'thumb', out.thumb);
      const now = Date.now();
      const meta: Omit<UserWallpaper, 'id' | 'createdAt'> = {
        title: cleanTitle(title, kind === 'gradient' ? 'My sky' : 'My wallpaper'), kind, season, profileId,
        lookId: profileId !== STILL_PROFILE && lookId && looks.some(l => l.id === lookId) ? lookId : null,
        // The saved picture is already zoomed: the desktop centres it on the focal point inside it.
        focal: out.focal,
        framing: kind === 'photo' ? { focal, zoom } : { focal: { x: 0.5, y: 0.5 }, zoom: 1 },
        tone: kind === 'photo' ? tone : NEUTRAL_TONE,
        width: out.width, height: out.height, files, color: out.color, pixel: kind === 'photo' && pixel, updatedAt: now,
        ...(kind === 'gradient' ? { gradient: sky } : {}),
      };
      const lib = userLibrary();
      commitUserLibrary(editing ? updateUserWallpaper(lib, id, meta) : addUserWallpaper(lib, { id, createdAt: now, ...meta }));
      onSaved(id, apply, isNew);
    } catch (e) {
      setSaveError(e instanceof ImportError ? e.message : `Saving didn’t work (${e instanceof Error ? e.message : String(e)}). Try again?`);
      setSaving(null);
    }
  };

  const heading = editing ? `Edit “${editing.title}”` : kind === 'gradient' ? 'Create a sky' : 'Add your wallpaper';
  const U = season === 'any' ? null : SEASON_UI[season];

  return (
    <Sheet labelledBy={titleId} onClose={onClose} className="creator-sheet" focusKey="creator">
      <h2 id={titleId} className="sheet-title" tabIndex={-1}>{heading}</h2>
      <div className="cr-layout">
        <div className="cr-stage-col">
          <div ref={stage} className={`cr-stage${kind === 'photo' ? ' movable' : ''}`} style={{ aspectRatio: String(SCREEN_ASPECT) }}
            tabIndex={kind === 'photo' ? 0 : -1} role={kind === 'photo' ? 'group' : undefined}
            aria-label={kind === 'photo' ? 'Picture position. Drag, or use the arrow keys, to move it; plus and minus zoom.' : 'Preview of the sky'}
            onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp} onKeyDown={onKey}>
            <canvas ref={canvas} className="cr-canvas" aria-hidden />
            {!reduce && effects.length > 0 && (kind === 'gradient' || src) && <LiveEffect effects={effects} amount="medium" />}
            {kind === 'photo' && !src && !loadError && <span className="cr-stage-note" role="status">Opening the picture…</span>}
            {loadError && <span className="cr-stage-note error" role="alert">{loadError}</span>}
            {kind === 'photo' && src && <span className="cr-stage-hint" aria-hidden>Drag to move · scroll to zoom</span>}
          </div>
          <p className="cr-caption">Shaped like your screen{effects.length ? `, with ${look?.name ?? 'its look'} playing` : ''}.</p>

          {kind === 'photo' ? (
            <div className="cr-controls">
              <label className="cr-range">
                <span className="cr-label">Zoom</span>
                <input type="range" min={ZOOM_MIN} max={ZOOM_MAX} step={0.01} value={zoom} disabled={!src}
                  style={{ ['--fill' as string]: `${((zoom - ZOOM_MIN) / (ZOOM_MAX - ZOOM_MIN)) * 100}%` }}
                  onChange={e => setZoom(Number(e.target.value))} aria-valuetext={`${Math.round(zoom * 100)} percent`} />
                <span className="cr-value">{Math.round(zoom * 100)}%</span>
              </label>
              <div className="cr-row">
                <button type="button" className="btn-ghost btn-sm" onClick={() => { setFocal({ x: 0.5, y: 0.5 }); setZoom(1); }} disabled={!src}>
                  <IconReset size={13} /> Centre
                </button>
                <button type="button" className="btn-ghost btn-sm" onClick={() => replace.current?.click()}>
                  <IconImagePlus size={14} /> {editing ? 'Replace picture…' : 'Choose another…'}
                </button>
                <input ref={replace} type="file" hidden accept="image/*,.heic,.heif"
                  onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) { setSrc(null); setSmall(null); setFocal({ x: 0.5, y: 0.5 }); setZoom(1); setFile(f); } }} />
                <label className="cr-check"><input type="checkbox" checked={pixel} onChange={e => setPixel(e.target.checked)} /> Pixel art (keep hard edges)</label>
              </div>
            </div>
          ) : (
            <div className="cr-controls">
              <span className="cr-label" id={`${titleId}-sky`}>Start from</span>
              <div className="cr-swatches" role="radiogroup" aria-labelledby={`${titleId}-sky`}>
                {SKY_PRESETS.map(p => {
                  const on = sky.preset === p.id && sky.top === p.top && sky.bottom === p.bottom;
                  return (
                    <button key={p.id} type="button" role="radio" aria-checked={on} className={`cr-swatch${on ? ' on' : ''}`} title={p.name}
                      onClick={() => setSky({ preset: p.id, top: p.top, bottom: p.bottom, style: p.style, glow: p.glow })}
                      style={{ background: skyCss({ preset: p.id, top: p.top, bottom: p.bottom, style: p.style, glow: p.glow }) }}>
                      <span>{p.name}</span>
                    </button>
                  );
                })}
              </div>
              <div className="cr-row">
                <label className="cr-color"><input type="color" value={sky.top} onChange={e => setSky(s => ({ ...s, top: e.target.value }))} /> Sky</label>
                <label className="cr-color"><input type="color" value={sky.bottom} onChange={e => setSky(s => ({ ...s, bottom: e.target.value }))} /> Horizon</label>
                <div className="seg seg-sm" role="radiogroup" aria-label="Shape">
                  {STYLES.map(s => (
                    <button key={s.id} type="button" role="radio" aria-checked={sky.style === s.id} className={`seg-btn${sky.style === s.id ? ' on' : ''}`}
                      onClick={() => setSky(x => ({ ...x, style: s.id }))}>{s.label}</button>
                  ))}
                </div>
                <label className="cr-check"><input type="checkbox" checked={sky.glow} onChange={e => setSky(s => ({ ...s, glow: e.target.checked }))} /> Sun glow</label>
              </div>
            </div>
          )}
        </div>

        <div className="cr-form">
          <label className="cr-field">
            <span className="cr-label">Name</span>
            <input className="mix-input cr-title" value={title} maxLength={60} onChange={e => setTitle(e.target.value)} placeholder="My wallpaper" />
          </label>

          <div className="cr-field">
            <span className="cr-label" id={`${titleId}-season`}>Season</span>
            <div className="cr-seasons" role="radiogroup" aria-labelledby={`${titleId}-season`}>
              {USER_SEASONS.map(s => {
                const SU = s === 'any' ? null : SEASON_UI[s];
                return (
                  <button key={s} type="button" role="radio" aria-checked={season === s} className={`season-chip${season === s ? ' on' : ''}`}
                    style={SU ? { ['--chip' as string]: SU.accent } : undefined} onClick={() => setSeason(s)}>
                    {SU && <SU.Icon size={14} />}{SEASON_NAMES[s]}
                  </button>
                );
              })}
            </div>
            <span className="cr-hint">Decides which row it joins and which effects suit it{U ? '' : ' (any time of year)'}.</span>
          </div>

          <div className="cr-field">
            <span className="cr-label" id={`${titleId}-fx`}>Effects</span>
            <div className="cr-profiles" role="radiogroup" aria-labelledby={`${titleId}-fx`}>
              {profiles.map(pid => {
                const p = profileById(pid);
                const keys = pid === STILL_PROFILE ? [] : p.compatible;
                const on = pid === profileId;
                return (
                  <button key={pid} type="button" role="radio" aria-checked={on} className={`cr-profile${on ? ' on' : ''}`} onClick={() => { setProfileId(pid); setLookId(null); }}>
                    <span className="cr-profile-name">{pid === STILL_PROFILE ? 'No effects' : p.name}</span>
                    <span className="cr-profile-fx" aria-hidden>{keys.length ? keys.map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; }) : 'Just the picture'}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {looks.length > 1 && (
            <div className="cr-field">
              <span className="cr-label" id={`${titleId}-look`}>Starts with</span>
              <div className="chip-row" role="radiogroup" aria-labelledby={`${titleId}-look`}>
                {looks.map(l => (
                  <button key={l.id} type="button" role="radio" aria-checked={look?.id === l.id} className={`look-chip${look?.id === l.id ? ' on' : ''}`} onClick={() => setLookId(l.id)}>
                    <span className="look-chip-icons" aria-hidden>{sceneEffectKeys(l).map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}</span>
                    {l.name}
                  </button>
                ))}
              </div>
            </div>
          )}

          {kind === 'photo' && (
            <fieldset className="cr-field cr-tone">
              <legend className="cr-label">Tone</legend>
              {([['brightness', 'Brightness', 'Darker', 'Brighter'], ['warmth', 'Warmth', 'Cooler', 'Warmer']] as const).map(([k, label, lo, hi]) => (
                <label key={k} className="cr-range">
                  <span className="cr-label-sm">{label}</span>
                  <span className="cr-end">{lo}</span>
                  <input type="range" min={-TONE_MAX} max={TONE_MAX} step={1} value={tone[k]} disabled={!src}
                    style={{ ['--fill' as string]: `${((tone[k] + TONE_MAX) / (2 * TONE_MAX)) * 100}%` }}
                    onChange={e => setTone(t => ({ ...t, [k]: Number(e.target.value) }))} aria-valuetext={tone[k] === 0 ? 'unchanged' : `${tone[k] > 0 ? hi : lo} by ${Math.abs(tone[k])}`} />
                  <span className="cr-end">{hi}</span>
                </label>
              ))}
              {(tone.brightness !== 0 || tone.warmth !== 0) && (
                <button type="button" className="btn-link cr-tone-reset" onClick={() => setTone(NEUTRAL_TONE)}>Reset tone</button>
              )}
            </fieldset>
          )}

          {kind === 'gradient' && <p className="cr-hint"><IconPalette size={13} className="inline-icon cr-hint-icon" /> Drawn sharp at your screen’s full resolution.</p>}
        </div>
      </div>

      {saveError && <p className="cr-error" role="alert">{saveError}</p>}
      <footer className="cr-foot">
        <button type="button" className="btn-ghost btn-lg" onClick={onClose} disabled={!!saving}>Cancel</button>
        <span className="cr-foot-gap" />
        <button type="button" className="btn-secondary btn-lg" onClick={() => save(false)} disabled={!!saving || (kind === 'photo' && !src)}>
          {saving === 'save' ? 'Saving…' : editing ? 'Save changes' : 'Save to My wallpapers'}
        </button>
        <button type="button" className="btn-primary btn-lg" onClick={() => save(true)} disabled={!!saving || (kind === 'photo' && !src)}>
          {saving === 'apply' ? 'Saving…' : 'Save and put on desktop'}
        </button>
      </footer>
    </Sheet>
  );
}
