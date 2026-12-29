/**
 * In-app updates (tauri-plugin-updater): the pure parts, kept apart from the Tauri calls in
 * src/components/updateStore.ts so they run under `node --test`.
 *
 *  - the saved preference ("Check for updates automatically", on by default) and the time of
 *    the last automatic check, in localStorage like the other stores (tolerant parse);
 *  - when an automatic check is due (about 10 s after start, then every 6 hours);
 *  - version comparison (the plugin decides; this only guards the banner);
 *  - short human messages for the errors the plugin reports (Settings; a failed install also
 *    shows a short line in the banner);
 *  - macOS: whether the app can replace itself where it runs (`moveNeeded`, from the Rust
 *    command app_install_location) and whether the "move to Applications" card was closed.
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
  /** macOS: the version whose "move Skypaw to Applications" card was closed (shown once per version). */
  moveCardClosedFor?: string;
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
    const prefs: UpdatePrefs = { autoCheck: typeof p.autoCheck === 'boolean' ? p.autoCheck : true, lastCheckAt: last };
    if (typeof p.moveCardClosedFor === 'string' && p.moveCardClosedFor) prefs.moveCardClosedFor = p.moveCardClosedFor.slice(0, 40);
    return prefs;
  } catch {
    return { ...UPDATE_PREFS_DEFAULT };
  }
}

export function loadUpdatePrefs(s: KV | null = store()): UpdatePrefs {
  try { return parseUpdatePrefs(s?.getItem(LS_UPDATES) ?? null); } catch { return { ...UPDATE_PREFS_DEFAULT }; }
}

export function saveUpdatePrefs(prefs: UpdatePrefs, s: KV | null = store()): void {
  try {
    s?.setItem(LS_UPDATES, JSON.stringify({ v: 1, autoCheck: prefs.autoCheck, lastCheckAt: prefs.lastCheckAt, moveCardClosedFor: prefs.moveCardClosedFor }));
  } catch { /* ignore */ }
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

/** Where an update failed: checking, downloading, or installing (after Restart). */
export type UpdateStage = 'check' | 'download' | 'install';

/**
 * One short, plain line for Settings (and, after a failed install, the reason behind the banner's
 * "Details"). The raw error goes to the console only. `mac` picks the macOS wording where the fix
 * differs; `stage` the fallback when the error is not recognised.
 *
 * The texts the plugin reports (tauri-plugin-updater 2.14, src/error.rs and the io::Error it
 * passes through): "Read-only file system (os error 30)" (a disk image or a translocated app),
 * "temp directory is not on the same mount point as the app", "Permission denied (os error 13)",
 * "Operation not permitted (os error 1)", "Failed to move the new app into place" (the
 * administrator prompt was refused or failed), "failed to install the update and to restore the
 * previous app, which was left at …", "No space left on device (os error 28)", minisign errors,
 * "The update was signed for version …", reqwest network and timeout errors.
 */
export function describeUpdateError(err: unknown, opts: { mac?: boolean; stage?: UpdateStage } = {}): string {
  const text = (err instanceof Error ? err.message : typeof err === 'string' ? err : (() => { try { return JSON.stringify(err); } catch { return String(err); } })()) ?? '';
  const t = text.toLowerCase();
  const mac = !!opts.mac;
  if (/restore the previous app|previous version\)/.test(t)) {
    return 'The update failed and the old app was set aside. Install Skypaw again from the website.';
  }
  if (/no space left|os error 28\b|os error 112\b|disk (is )?full|not enough (disk )?space/.test(t)) {
    return 'There isn’t enough free disk space for the update. Free up some space and try again.';
  }
  if (/read-only file system|os error 30\b|same mount point|apptranslocation/.test(t)) {
    return mac ? 'Skypaw can’t update itself where it is. Move it to Applications, open it from there and try again.'
      : 'Skypaw can’t update itself where it is installed. Install the new version from the website.';
  }
  if (/signature|minisign|pubkey|public key|signed for version|signed version/.test(t)) return 'The update could not be verified, so it was not installed.';
  if (/not found in the archive|invalid updater (binary )?format/.test(t)) return 'The downloaded update is damaged. Try again later.';
  if (/platforms?\W.*(not found|were found)|fallback platforms/.test(t)) return 'No update is published for this computer yet.';
  if (/\b404\b|not found|could not fetch a valid release json/.test(t)) return 'No update is published yet. Try again later.';
  if (/timed? ?out|timeout|deadline/.test(t)) return 'The update server took too long to answer. Check your connection and try again.';
  if (/dns|resolve|connect|network|offline|unreachable|socket|tls|certificate|request failed|error sending request|body|decod/.test(t)) {
    return 'Could not reach the update server. Check your connection and try again.';
  }
  if (mac && /user cancel+ed|\(-128\)/.test(t)) return 'The update needs an administrator’s password here. Try again to enter it.';
  if (mac && /permission denied|os error 13\b|not permitted|os error 1\b|failed to move the new app|not authori[sz]ed/.test(t)) {
    return 'macOS didn’t let Skypaw replace itself. Check System Settings › Privacy & Security › App Management, then try again.';
  }
  if (/permission|access is denied|denied|read-only|authentication failed|cancelled|not permitted|failed to move the new app/.test(t)) {
    return 'The update could not be installed here. Install the new version from the website.';
  }
  switch (opts.stage) {
    case 'download': return 'The download stopped. Try again later.';
    case 'install': return 'The update could not be installed. Try again, or get it from the website.';
    default: return 'Could not check for updates. Try again later.';
  }
}

// ── macOS: where the app runs ────────────────────────────────────────────────

/** What the Rust command app_install_location reports (src-tauri/src/update_support.rs). */
export interface InstallLocation {
  supported: boolean;
  bundlePath: string | null;
  readOnly: boolean;
  translocated: boolean;
  diskImage: boolean;
  inApplications: boolean;
  writable: boolean;
  rosetta: boolean;
}

/** Why the app cannot replace itself where it runs, or null when it can (or this is not a Mac). */
export type MoveReason = 'diskImage' | 'translocated' | 'readOnly';

export function moveNeeded(loc: Partial<InstallLocation> | null | undefined): MoveReason | null {
  if (!loc || loc.supported !== true) return null;
  if (loc.translocated === true) return 'translocated';
  if (loc.diskImage === true) return 'diskImage';
  if (loc.readOnly === true) return 'readOnly';
  return null;
}

/** The card's text (one-time, per version; Settings › Updates keeps a short form). */
export const MOVE_CARD_TITLE = 'Move Skypaw to Applications';
export const MOVE_CARD_TEXT = 'To update itself, Skypaw needs to be in your Applications folder. Quit Skypaw, drag it from the disk image (or Downloads) into Applications, and open it from there.';
export const moveStatusLine = (version: string) => `Skypaw ${version} is available. Move Skypaw to your Applications folder to update.`;

/** Show the "move to Applications" card for this version? Once: until it is closed. */
export const showMoveCard = (prefs: UpdatePrefs, version: string): boolean => prefs.moveCardClosedFor !== version;

/**
 * The updater's platform key for this Mac: an Intel build running under Rosetta asks for the Apple
 * silicon build (it then runs natively); everything else lets the plugin decide (undefined).
 */
export const updaterTarget = (loc: Partial<InstallLocation> | null | undefined): string | undefined =>
  loc?.supported === true && loc.rosetta === true ? 'darwin-aarch64' : undefined;
