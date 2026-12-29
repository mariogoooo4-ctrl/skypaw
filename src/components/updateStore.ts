/**
 * In-app updates, the Tauri side (main window only). One shared store for the banner
 * (UpdateBanner.tsx) and the Updates section of Settings (UpdatesSection.tsx):
 *
 *   check (GitHub Releases latest.json, tauri.conf.json > plugins.updater)
 *     → download in the background (signature checked by the plugin against the public key)
 *     → "ready": the banner offers Restart
 *     → install + relaunch. Windows: the plugin starts the per-user setup in passive mode and
 *       exits the app; the setup restarts Skypaw. macOS: the .app is replaced, then the Rust
 *       command restart_after_update closes the effect windows and starts the new copy
 *       (src-tauri/src/update_support.rs; plugin-process relaunch() is the fallback).
 *
 * macOS: before downloading, app_install_location says whether the app can replace itself where
 * it runs. Opened from the disk image or a translocated (read-only) copy it cannot, so nothing is
 * downloaded and the status is 'needsMove': the banner shows a one-time "move Skypaw to
 * Applications" card. An Intel build under Rosetta asks for the Apple silicon update.
 *
 * Errors of the automatic check and download stay out of the way (console + Settings). A failed
 * install (the user clicked Restart) shows a short line in the banner with Try again and Details.
 *
 * With the main window closed: closing only hides it (lib.rs on_window_event), and its page keeps
 * running, so the checks go on. A hidden page's timers are throttled, and on a Mac they also stop
 * counting while the computer sleeps, so the schedule is re-read every few minutes against the
 * wall clock instead of trusting one 6-hour timer. "Ready" and a failed install are also sent to
 * Rust (set_update_state): the tray / menu-bar menu then has "Restart to update to Skypaw X" and
 * Quick Controls a line with Restart (src/data/updateUi.ts); both send UPDATE_ACTION_EVENT here.
 * Pure logic (prefs, schedule, messages, location rules) lives in src/data/updates.ts.
 */
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import {
  CHECK_INTERVAL_MS, compareVersions, describeUpdateError, loadUpdatePrefs, moveNeeded, nextCheckDelay, progressPercent, saveUpdatePrefs,
  updaterTarget, type InstallLocation, type MoveReason, type UpdatePrefs, type UpdateStage,
} from '../data/updates';
import { IS_MAC } from '../data/platform';
import { UPDATE_ACTION_EVENT, UPDATE_UI_NONE, sameUpdateUi, updateUiOf, type UpdateUi } from '../data/updateUi';

export type UpdateStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'upToDate' }
  | { kind: 'downloading'; version: string; percent: number | null }
  | { kind: 'ready'; version: string }
  | { kind: 'installing'; version: string }
  /** macOS: an update exists but the app cannot replace itself where it runs (nothing downloaded). */
  | { kind: 'needsMove'; version: string; reason: MoveReason }
  /** `version`: set when an install failed (the banner offers Try again for it). */
  | { kind: 'error'; message: string; stage: UpdateStage; version?: string };

export interface UpdateSnapshot {
  status: UpdateStatus;
  prefs: UpdatePrefs;
  /** The version the user closed the banner for (it stays available in Settings). */
  dismissed: string | null;
}

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let snapshot: UpdateSnapshot = { status: { kind: 'idle' }, prefs: loadUpdatePrefs(), dismissed: null };
let pending: Update | null = null;
/** The pending update has been put in place; only the relaunch is left. */
let installed = false;
const listeners = new Set<() => void>();

function set(patch: Partial<UpdateSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach(l => l());
  shareUi();
}

/** The summary for the tray menu and Quick Controls (only sent when it changes). */
let sharedUi: UpdateUi = UPDATE_UI_NONE;
function shareUi() {
  if (!inTauri()) return;
  const s = snapshot.status;
  const ui = updateUiOf(s as { kind: string; version?: string }, installableVersion(s) !== null);
  if (sameUpdateUi(ui, sharedUi)) return;
  sharedUi = ui;
  invoke('set_update_state', { state: ui }).catch(e => console.warn('[updates] set_update_state failed:', e));
}

export function subscribeUpdates(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export const getUpdateSnapshot = (): UpdateSnapshot => snapshot;

const busy = () => ['checking', 'downloading', 'installing'].includes(snapshot.status.kind);
const fail = (e: unknown, stage: UpdateStage, version?: string) =>
  set({ status: { kind: 'error', stage, version, message: describeUpdateError(e, { mac: IS_MAC, stage }) } });

/** Where the app runs (macOS; read once, it does not move while running). null: unknown / not a Mac. */
let location: Promise<InstallLocation | null> | null = null;
function installLocation(): Promise<InstallLocation | null> {
  if (!IS_MAC) return Promise.resolve(null);
  location ??= invoke<InstallLocation>('app_install_location').catch(e => {
    console.warn('[updates] app_install_location failed:', e);
    return null;
  });
  return location;
}

/** Check, and download what is found. Safe to call at any time; overlapping calls are ignored. */
export async function checkForUpdates(): Promise<void> {
  if (!inTauri() || busy() || snapshot.status.kind === 'ready' || installed) return;
  set({ status: { kind: 'checking' } });
  const loc = await installLocation();
  let update: Update | null;
  try {
    update = await check({ timeout: 30_000, target: updaterTarget(loc) });
  } catch (e) {
    console.warn('[updates] check failed:', e);
    fail(e, 'check');
    return;
  } finally {
    // Reaching the server or not, the next automatic try is in 6 hours, not in a loop.
    const prefs = { ...snapshot.prefs, lastCheckAt: Date.now() };
    saveUpdatePrefs(prefs);
    set({ prefs });
  }
  if (!update || compareVersions(update.version, update.currentVersion) <= 0) {
    if (update) void update.close().catch(() => {});
    set({ status: { kind: 'upToDate' } });
    return;
  }
  const version = update.version;
  // macOS: on the disk image or a translocated copy the install could only fail, after a large
  // download. Say how to fix it instead (UpdateBanner shows the card once per version).
  const reason = moveNeeded(loc);
  if (reason) {
    void update.close().catch(() => {});
    set({ status: { kind: 'needsMove', version, reason } });
    return;
  }
  set({ status: { kind: 'downloading', version, percent: null } });
  let total: number | undefined;
  let done = 0;
  try {
    await update.download(ev => {
      if (ev.event === 'Started') total = ev.data.contentLength;
      else if (ev.event === 'Progress') {
        done += ev.data.chunkLength;
        const percent = progressPercent(done, total);
        const s = snapshot.status;
        if (s.kind === 'downloading' && s.percent !== percent) set({ status: { kind: 'downloading', version, percent } });
      }
    }, { timeout: 15 * 60_000 });
  } catch (e) {
    console.warn('[updates] download failed:', e);
    void update.close().catch(() => {});
    fail(e, 'download');
    return;
  }
  if (pending && pending !== update) void pending.close().catch(() => {});
  pending = update;
  set({ status: { kind: 'ready', version } });
}

/** The version a Restart / Try again would install, or null. */
export function installableVersion(s: UpdateStatus = snapshot.status): string | null {
  if (!pending) return null;
  if (s.kind === 'ready') return s.version;
  if (s.kind === 'error' && s.stage === 'install' && s.version) return s.version;
  return null;
}

/** Start the installed version. macOS: Rust closes the effect windows first and relaunches safely. */
async function relaunchApp(): Promise<void> {
  if (IS_MAC) {
    try { await invoke('restart_after_update'); return; } catch (e) { console.warn('[updates] restart_after_update failed, trying relaunch():', e); }
  }
  await relaunch();
}

/**
 * Install the downloaded update and start the new version. Also "Try again" after a failed
 * install: the downloaded package is kept, so it is not fetched again (and a package that was
 * already put in place is only relaunched).
 */
export async function restartToUpdate(): Promise<void> {
  const version = installableVersion();
  if (!version || !pending) return;
  set({ status: { kind: 'installing', version }, dismissed: null });
  try {
    if (!installed) {
      await pending.install();   // Windows: the app exits here and the setup restarts it.
      installed = true;
    }
    await relaunchApp();
  } catch (e) {
    console.warn('[updates] install failed:', e);
    fail(e, 'install', version);
  }
}

/**
 * The banner's "Try again" after a failed install: install the kept package again; if it is
 * gone or could not be verified, check and download afresh.
 */
export async function retryUpdate(): Promise<void> {
  const s = snapshot.status;
  const unverified = s.kind === 'error' && /verified|damaged/.test(s.message);
  if (installableVersion() && !unverified) return restartToUpdate();
  if (pending && !installed) { void pending.close().catch(() => {}); pending = null; }
  set({ status: { kind: 'idle' } });
  return checkForUpdates();
}

/** Close the one-time "move Skypaw to Applications" card for this version (saved). */
export function closeMoveCard(): void {
  const s = snapshot.status;
  if (s.kind !== 'needsMove') return;
  const prefs = { ...snapshot.prefs, moveCardClosedFor: s.version };
  saveUpdatePrefs(prefs);
  set({ prefs });
}

/** Show Skypaw in Finder (macOS), to drag it to Applications. False when it could not. */
export async function revealApp(): Promise<boolean> {
  try { return await invoke<boolean>('reveal_app_bundle'); } catch { return false; }
}

export function setAutoCheck(on: boolean): void {
  const prefs = { ...snapshot.prefs, autoCheck: on };
  saveUpdatePrefs(prefs);
  set({ prefs });
  schedule();
}

export function dismissUpdateBanner(): void {
  const s = snapshot.status;
  if (s.kind === 'ready' || s.kind === 'downloading') set({ dismissed: s.version });
  // A failed install: the reason stays in Settings › Updates; the banner goes.
  else if (s.kind === 'error' && s.version) set({ dismissed: `error:${s.version}` });
}

// ── Automatic checks ─────────────────────────────────────────────────────────

const startedAt = Date.now();
let timer: ReturnType<typeof setTimeout> | null = null;
let autoChecked = false;
let started = false;
/** Re-read the schedule at least this often (hidden-page throttling, Mac sleep; see the top). */
const RECHECK_MS = Math.min(10 * 60_000, CHECK_INTERVAL_MS);

function schedule() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!started) return;
  const delay = nextCheckDelay(snapshot.prefs, Date.now(), startedAt, autoChecked);
  if (delay === null) return;
  timer = setTimeout(async () => {
    timer = null;
    // Due by the wall clock? Otherwise only look again later.
    const due = nextCheckDelay(snapshot.prefs, Date.now(), startedAt, autoChecked);
    if (due !== null && due <= 1000) {
      autoChecked = true;
      await checkForUpdates();
    }
    schedule();
  }, Math.min(delay, RECHECK_MS));
}

/** The tray menu's / Quick Controls' button: install, or try again after a failed install. */
function onUpdateAction() {
  if (snapshot.status.kind === 'error') void retryUpdate();
  else void restartToUpdate();
}

/**
 * Start the automatic checks (once, from the main window). Not in `vite` dev builds, where an
 * installed release would replace the dev binary; "Check now" still works there.
 */
export function startAutoUpdates(): () => void {
  if (started || !inTauri() || import.meta.env.DEV) return () => {};
  started = true;
  schedule();
  let unlisten: (() => void) | null = null;
  let disposed = false;
  listen(UPDATE_ACTION_EVENT, onUpdateAction)
    .then(fn => { if (disposed) fn(); else unlisten = fn; })
    .catch(e => console.warn('[updates] cannot listen for update actions:', e));
  return () => {
    started = false;
    disposed = true;
    unlisten?.();
    if (timer) { clearTimeout(timer); timer = null; }
  };
}
