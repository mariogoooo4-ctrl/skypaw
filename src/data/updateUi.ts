/**
 * The update state other places show besides the main window's banner: the tray / menu-bar menu
 * (Rust, update_support.rs) and the Quick Controls panel. Users often keep Skypaw in the tray or
 * menu bar with the main window closed (hidden, its page keeps running), so "ready" and a failed
 * install must be reachable from there.
 *
 * The main window (src/components/updateStore.ts) owns the updater and sends a small summary to
 * Rust (`set_update_state`), which keeps it, updates the menu item and broadcasts
 * UPDATE_STATE_EVENT; Quick Controls reads it with `get_update_state` and listens. Their buttons
 * send UPDATE_ACTION_EVENT to the main window, which installs (or tries again). Pure, no Tauri.
 */
export const UPDATE_STATE_EVENT = 'atmos://update-state';
export const UPDATE_ACTION_EVENT = 'atmos://update-action';

export type UpdateUiKind = 'none' | 'ready' | 'installing' | 'failed';
export interface UpdateUi { kind: UpdateUiKind; version: string | null }
export const UPDATE_UI_NONE: UpdateUi = { kind: 'none', version: null };

/** The summary of the store's status (structural, so this module does not import the store). */
export function updateUiOf(s: { kind: string; version?: string }, installable: boolean): UpdateUi {
  if (s.kind === 'ready' && s.version) return { kind: 'ready', version: s.version };
  if (s.kind === 'installing' && s.version) return { kind: 'installing', version: s.version };
  if (s.kind === 'error' && s.version && installable) return { kind: 'failed', version: s.version };
  return UPDATE_UI_NONE;
}

export const sameUpdateUi = (a: UpdateUi, b: UpdateUi) => a.kind === b.kind && a.version === b.version;

/** Tolerant read of what Rust or an event delivers. */
export function parseUpdateUi(v: unknown): UpdateUi {
  const o = v as { kind?: unknown; version?: unknown } | null;
  const kind = o && typeof o === 'object' && ['ready', 'installing', 'failed'].includes(o.kind as string) ? o.kind as UpdateUiKind : 'none';
  const version = o && typeof o.version === 'string' && o.version ? o.version.slice(0, 40) : null;
  return kind === 'none' || !version ? UPDATE_UI_NONE : { kind, version };
}

/** Quick Controls: the small line and its button (null: nothing to show). */
export function quickUpdateLine(u: UpdateUi): { text: string; button: string | null } | null {
  switch (u.kind) {
    case 'ready': return { text: `Skypaw ${u.version} is ready`, button: 'Restart' };
    case 'installing': return { text: 'Restarting…', button: null };
    case 'failed': return { text: 'The update didn’t install', button: 'Try again' };
    default: return null;
  }
}
