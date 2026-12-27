/**
 * TagsField — a picture's tags as removable chips and a box to add more (Enter, comma or the
 * Add button; several at once with commas). Used in Edit (WallpaperCreator) and on each picture
 * of Add several (BulkAddSheet, compact). Tags already used elsewhere are offered as you type.
 */
import { useId, useState } from 'react';
import { IconClose } from './Icons';
import { parseTagInput, TAG_MAX, TAGS_MAX } from '../data/wallpaperTags';

interface Props {
  tags: readonly string[];
  onChange: (tags: string[]) => void;
  /** Tags used on other pictures (offered while typing). */
  known?: readonly string[];
  /** What the tags belong to, for screen readers ("Lake at dawn"). */
  label?: string;
  compact?: boolean;
}

export default function TagsField({ tags, onChange, known = [], label, compact }: Props) {
  const id = useId();
  const [text, setText] = useState('');
  const full = tags.length >= TAGS_MAX;
  const add = () => {
    const more = parseTagInput(text);
    if (more.length) onChange([...tags, ...more.filter(t => !tags.includes(t))].slice(0, TAGS_MAX));
    setText('');
  };
  const offered = known.filter(t => !tags.includes(t)).slice(0, 40);
  return (
    <div className={`tags-field${compact ? ' compact' : ''}`}>
      {tags.length > 0 && (
        <ul className="tag-list" aria-label={label ? `Tags of ${label}` : 'Tags'}>
          {tags.map(t => (
            <li key={t} className="tag-chip">
              <span className="tag-chip-text">{t}</span>
              <button type="button" className="tag-chip-x" onClick={() => onChange(tags.filter(x => x !== t))} aria-label={`Remove the tag ${t}${label ? ` from ${label}` : ''}`}>
                <IconClose size={9} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!full && (
        <div className="tag-add">
          <input className="mix-input tag-input" value={text} maxLength={TAG_MAX * 3} list={offered.length ? `${id}-known` : undefined}
            placeholder={compact ? 'Add tag' : 'Add tags: snow, night, holiday…'} aria-label={label ? `Add a tag to ${label}` : 'Add a tag'}
            onChange={e => setText(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); e.stopPropagation(); add(); }
              else if (e.key === 'Backspace' && !text && tags.length) onChange(tags.slice(0, -1));
            }}
            onBlur={() => { if (text.trim()) add(); }} />
          {!compact && <button type="button" className="btn-secondary btn-sm" onClick={add} disabled={!text.trim()}>Add</button>}
          {offered.length > 0 && <datalist id={`${id}-known`}>{offered.map(t => <option key={t} value={t} />)}</datalist>}
        </div>
      )}
    </div>
  );
}
