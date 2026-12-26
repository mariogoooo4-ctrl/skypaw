/**
 * DetailsSheet (RC8, design/UX_SIMPLIFY.md §4) — opened with ⓘ on a card. Big preview, Apply,
 * the picture's looks, ♥, Add to collection, More like this, and "About this picture" behind
 * one disclosure (resolution, style, licence, collections). Built from the RC2 inspector
 * without its stepper, tags and Live Preview button.
 */
import { useId, useState } from 'react';
import { previewOf, thumbOf, wallpapers, type Wallpaper } from '../data/wallpapers';
import { BUILT_IN_LICENCES } from '../data/wallpaperLicences';
import { STYLE_LABEL, metaLine, styleOf } from '../data/hubFacets';
import type { LibraryAPI } from '../data/libraryState';
import type { ScenePreset } from '../scene/profiles';
import { sceneEffectKeys } from '../scene/profiles';
import { seasonOfWallpaper } from '../scene/seasonExperience';
import { cleanMixName } from '../data/mixes';
import { EFFECT_ICON } from './seasonUi';
import { IconAlert, IconCheck, IconHeart, IconHeartFilled, IconPencil, IconPlus, IconTrash } from './Icons';
import PopMenu, { type MenuEntry } from './PopMenu';
import Sheet from './Sheet';
import WallpaperImage from './WallpaperImage';

interface Props {
  wallpaper: Wallpaper;
  looks: readonly ScenePreset[];
  /** The look running for this wallpaper (null when it is not on the desktop or nothing runs). */
  activeLookId: string | null;
  onDesktop: boolean;
  applying: boolean;
  library: LibraryAPI;
  onApply: (id: string, lookId?: string) => void;
  onNewCollection: (name: string, wallpaperId: string) => void;
  onOpen: (id: string) => void;
  onClose: () => void;
  /** Open with the "New collection" field ready. */
  startNewCollection?: boolean;
  /** The user's own pictures: edit in the creator, delete (with Undo). */
  onEdit?: () => void;
  onDelete?: () => void;
}

const LICENCE_TEXT: Record<string, string> = {
  original: 'Original Skypaw artwork', 'owner-supplied': 'Supplied by the Skypaw owner', verified: 'Licence verified',
  unknown: 'Unknown source (development builds only)', 'unverified-third-party': 'Licence unverified (local only)', 'ai-generated-unconfirmed': 'AI-generated, rights unconfirmed (local only)',
};

export default function DetailsSheet({ wallpaper: w, looks, activeLookId, onDesktop, applying, library, onApply, onNewCollection, onOpen, onClose, startNewCollection = false, onEdit, onDelete }: Props) {
  const titleId = useId();
  const [newName, setNewName] = useState<string | null>(startNewCollection ? '' : null);
  const isFav = library.favorites.includes(w.id);
  const season = seasonOfWallpaper(w.id);
  const style = styleOf(w);
  const licence = BUILT_IN_LICENCES[w.id];
  const licenceText = w.user ? 'Your own picture, stored only on this computer' : licence ? LICENCE_TEXT[licence.status] : w.source ? `${w.source.origin}${w.source.license !== 'verified' ? ' · licence unverified' : ''}${w.source.localOnly ? ' · local only' : ''}` : null;
  const inCollections = library.collections.filter(c => c.wallpaperIds.includes(w.id));
  const like = (() => {
    const same = wallpapers.filter(x => x.id !== w.id && seasonOfWallpaper(x.id) === season && !!thumbOf(x));
    const sameStyle = same.filter(x => styleOf(x) === style);
    const pool = sameStyle.length >= 3 ? sameStyle : same;
    return pool.slice(0, pool.length >= 6 ? 6 : 3);   // whole rows of three
  })();

  const addEntries: MenuEntry[] = [
    ...library.collections.map(c => c.wallpaperIds.includes(w.id)
      ? { label: `Remove from ${c.name}`, onSelect: () => library.removeFromCollection(c.id, w.id) }
      : { label: `Add to ${c.name}`, onSelect: () => library.addToCollection(c.id, w.id) }),
    ...(library.collections.length ? [{ kind: 'separator' as const }] : []),
    { label: 'New collection…', onSelect: () => setNewName('') },
  ];
  const applied = onDesktop && (activeLookId !== null || looks.length === 0);

  return (
    <Sheet labelledBy={titleId} onClose={onClose} className="details-sheet" focusKey={w.id}>
      <div className="details-media">
        <WallpaperImage key={w.id} src={previewOf(w)} fallback={w.gradient} className="details-img" pixel={w.type === 'pixel-art'} eager alt={w.title} />
        {!w.imageFile && <span className="details-img-note"><IconAlert size={13} /> Preview unavailable</span>}
      </div>
      <h2 className="details-title" id={titleId} tabIndex={-1}>{w.title}</h2>
      <p className="details-meta">{metaLine(w)}</p>
      <p className="details-desc">{w.description}</p>

      <div className="details-actions">
        <button className="btn-primary btn-lg details-apply" onClick={() => onApply(w.id)} disabled={applying}>
          {applying ? 'Putting it on…' : applied ? <><IconCheck size={14} /> On your desktop</> : 'Put on desktop'}
        </button>
        <button className={`icon-round details-fav${isFav ? ' on' : ''}`} onClick={() => library.toggleFavorite(w.id)} aria-pressed={isFav}
          aria-label={isFav ? 'Remove from favorites' : 'Add to favorites'} title={isFav ? 'Remove from favorites' : 'Add to favorites'}>
          {isFav ? <IconHeartFilled size={16} /> : <IconHeart size={16} />}
        </button>
        <PopMenu label="Add to collection" entries={addEntries} className="details-add" align="right">
          <IconPlus size={14} /> Add to collection
        </PopMenu>
      </div>

      {(onEdit || onDelete) && (
        <div className="details-own">
          {onEdit && <button className="btn-secondary" onClick={onEdit}><IconPencil size={14} /> Edit picture, effects and name</button>}
          {onDelete && <button className="btn-ghost details-delete" onClick={onDelete} disabled={onDesktop} title={onDesktop ? 'Put another look on first' : undefined}><IconTrash size={14} /> Delete</button>}
        </div>
      )}

      {newName !== null && (
        <form className="details-newcol" onSubmit={e => { e.preventDefault(); const n = cleanMixName(newName, ''); if (n) { onNewCollection(n, w.id); setNewName(null); } }}>
          <label className="details-label" htmlFor={`${titleId}-col`}>New collection with {w.title}</label>
          <div className="details-newcol-row">
            <input id={`${titleId}-col`} className="mix-input" autoFocus value={newName} maxLength={60} placeholder="e.g. Cozy evenings" onChange={e => setNewName(e.target.value)}
              onKeyDown={e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setNewName(null); } }} />
            <button type="submit" className="btn-primary" disabled={!newName.trim()}>Create</button>
            <button type="button" className="btn-ghost" onClick={() => setNewName(null)}>Cancel</button>
          </div>
        </form>
      )}

      {looks.length > 0 && (
        <section className="details-section" aria-labelledby={`${titleId}-looks`}>
          <h3 className="details-h" id={`${titleId}-looks`}>Looks</h3>
          <div className="chip-row" role="radiogroup" aria-labelledby={`${titleId}-looks`}>
            {looks.map(l => {
              const on = onDesktop && l.id === activeLookId;
              return (
                <button key={l.id} role="radio" aria-checked={on} className={`look-chip${on ? ' on' : ''}`} onClick={() => onApply(w.id, l.id)}
                  title={onDesktop ? `Start ${l.name}` : `Put ${w.title} on the desktop with ${l.name}`}>
                  <span className="look-chip-icons" aria-hidden>{sceneEffectKeys(l).map(k => { const I = EFFECT_ICON[k]; return <I key={k} size={14} />; })}</span>
                  {l.name}
                </button>
              );
            })}
          </div>
          {!onDesktop && <p className="details-hint">Choosing a look also puts this picture on your desktop.</p>}
        </section>
      )}

      {like.length > 0 && (
        <section className="details-section" aria-labelledby={`${titleId}-like`}>
          <h3 className="details-h" id={`${titleId}-like`}>More like this</h3>
          <div className="details-like">
            {like.map(x => (
              <button key={x.id} className="details-like-item" onClick={() => onOpen(x.id)} aria-label={`Show ${x.title}`} title={x.title}>
                <WallpaperImage src={thumbOf(x)} fallback={x.gradient} className="details-like-img" pixel={x.type === 'pixel-art'} />
              </button>
            ))}
          </div>
        </section>
      )}

      <details className="details-about">
        <summary>About this picture</summary>
        <dl className="details-facts">
          <div><dt>Resolution</dt><dd>{w.resolution.replace(/\s*[x×]\s*/, ' × ')}</dd></div>
          <div><dt>Style</dt><dd>{STYLE_LABEL[style]}</dd></div>
          {licenceText && <div><dt>Licence</dt><dd>{licenceText}</dd></div>}
          <div><dt>In collections</dt><dd>{inCollections.length ? inCollections.map(c => c.name).join(', ') : 'None'}</dd></div>
        </dl>
      </details>
    </Sheet>
  );
}
