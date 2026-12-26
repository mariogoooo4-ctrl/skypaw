/**
 * In-app updates (tauri-plugin-updater): the pure parts, kept apart from the Tauri calls in
 * src/components/updateStore.ts so they run under `node --test`.
 *
 *  - the saved preference ("Check for updates automatically", on by default) and the time of
 *    the last automatic check, in localStorage like the other stores (tolerant parse);
 *  - when an automatic check is due (about 10 s after start, then every 6 hours);
 *  - version comparison (the plugin decides; this only guards the banner);
 *  - short human messages for the errors the plugin reports (shown in Settings only).
 */
export const LS_UPDATES = 'skypaw-updates';

/** First automatic check after start: late enough not to compete with the first paint. */
export const FIRST_CHECK_DELAY_MS = 10_000;
/** Then every 6 hours while the app runs (it lives in the tray for days). */
export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

export interface UpdatePrefs {
  autoCheck: boolean;
  /** ms since epoch of the last automatic check that reached the server, 0 = never. */
  lastCheckAt: number;
}

export const UPDATE_PREFS_DEFAULT: UpdatePrefs = { autoCheck: true, lastCheckAt: 0 };

interface KV { getItem(k: string): string | null; setItem(k: string, v: string): void }
const store = (): KV | null => (typeof localStorage === 'undefined' ? null : localStorage);

export function parseUpdatePrefs(raw: string | null): UpdatePrefs {
  if (!raw) return { ...UPDATE_PREFS_DEFAULT };
  try {
    const p = JSON.parse(raw) as Partial<Record<keyof UpdatePrefs, unknown>> | null;
    if (!p || typeof p !== 'object') return { ...UPDATE_PREFS_DEFAULT };
    const last = typeof p.lastCheckAt === 'number' && Number.isFinite(p.lastCheckAt) && p.lastCheckAt > 0 ? p.lastCheckAt : 0;
    return { autoCheck: typeof p.autoCheck === 'boolean' ? p.autoCheck : true, lastCheckAt: last };
  } catch {
    return { ...UPDATE_PREFS_DEFAULT };
  }
}

export function loadUpdatePrefs(s: KV | null = store()): UpdatePrefs {
  try { return parseUpdatePrefs(s?.getItem(LS_UPDATES) ?? null); } catch { return { ...UPDATE_PREFS_DEFAULT }; }
}

export function saveUpdatePrefs(prefs: UpdatePrefs, s: KV | null = store()): void {
  try { s?.setItem(LS_UPDATES, JSON.stringify({ v: 1, autoCheck: prefs.autoCheck, lastCheckAt: prefs.lastCheckAt })); } catch { /* ignore */ }
}

/**
 * ms from `now` until the next automatic check, or null when none is planned (switched off).
 * The first check of a session waits FIRST_CHECK_DELAY_MS after start; after that the 6-hour
 * interval counts from the last check, so restarting the app often does not check more often
 * than every 6 hours, and a clock that jumped backwards (lastCheckAt in the future) is ignored.
 */
export function nextCheckDelay(prefs: UpdatePrefs, now: number, startedAt: number, checkedThisSession: boolean): number | null {
  if (!prefs.autoCheck) return null;
  const sinceStart = now - startedAt;
  const startWait = checkedThisSession ? 0 : Math.max(0, FIRST_CHECK_DELAY_MS - sinceStart);
  const last = prefs.lastCheckAt > 0 && prefs.lastCheckAt <= now ? prefs.lastCheckAt : 0;
  const intervalWait = last ? Math.max(0, last + CHECK_INTERVAL_MS - now) : 0;
  return Math.max(startWait, intervalWait);
}

/** Numeric x.y.z comparison (a leading "v" and a pre-release / build suffix are ignored). */
export function compareVersions(a: string, b: string): number {
  const parts = (v: string) => v.trim().replace(/^v/i, '').split(/[-+]/)[0].split('.').map(n => Number.parseInt(n, 10) || 0);
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Download progress in whole percent, or null while the size is unknown. */
export function progressPercent(downloaded: number, total: number | undefined): number | null {
  if (!total || total <= 0 || !Number.isFinite(total)) return null;
  return Math.max(0, Math.min(100, Math.floor((downloaded / total) * 100)));
}

/** One short line for Settings. The raw error goes to the console only. */
export function describeUpdateError(err: unknown): string {
  const text = (err instanceof Error ? err.message : typeof err === 'string' ? err : (() => { try { return JSON.stringify(err); } catch { return String(err); } })()) ?? '';
  const t = text.toLowerCase();
  if (/signature|minisign|pubkey|public key/.test(t)) return 'The update could not be verified, so it was not installed.';
  if (/platforms?\W.*(not found|were found)|fallback platforms/.test(t)) return 'No update is published for this computer yet.';
  if (/\b404\b|not found|could not fetch a valid release json/.test(t)) return 'No update is published yet. Try again later.';
  if (/dns|resolve|connect|network|offline|timed? ?out|unreachable|socket|tls|certificate|request failed|error sending request/.test(t)) {
    return 'Could not reach the update server. Check your connection.';
  }
  if (/permission|access is denied|denied|read-only|authentication failed|cancelled|restore the previous app/.test(t)) return 'The update could not be installed here. Install the new version from the website.';
  return 'Could not check for updates. Try again later.';
}
