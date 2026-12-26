/**
 * In-app updates, the Tauri side (main window only). One shared store for the banner
 * (UpdateBanner.tsx) and the Updates section of Settings (UpdatesSection.tsx):
 *
 *   check (GitHub Releases latest.json, tauri.conf.json > plugins.updater)
 *     → download in the background (signature checked by the plugin against the public key)
 *     → "ready": the banner offers Restart
 *     → install + relaunch. Windows: the plugin starts the per-user setup in passive mode and
 *       exits the app; the setup restarts Skypaw. macOS: the .app is replaced, then relaunched.
 *
 * Errors never interrupt: they go to the console and to the status line in Settings only.
 * Pure logic (prefs, schedule, messages) lives in src/data/updates.ts.
 */
import { check, type Update } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';
import {
  CHECK_INTERVAL_MS, compareVersions, describeUpdateError, loadUpdatePrefs, nextCheckDelay, progressPercent, saveUpdatePrefs,
  type UpdatePrefs,
} from '../data/updates';

export type UpdateStatus =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'upToDate' }
  | { kind: 'downloading'; version: string; percent: number | null }
  | { kind: 'ready'; version: string }
  | { kind: 'installing'; version: string }
  | { kind: 'error'; message: string };

export interface UpdateSnapshot {
  status: UpdateStatus;
  prefs: UpdatePrefs;
  /** The version the user closed the banner for (it stays available in Settings). */
  dismissed: string | null;
}

const inTauri = () => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

let snapshot: UpdateSnapshot = { status: { kind: 'idle' }, prefs: loadUpdatePrefs(), dismissed: null };
let pending: Update | null = null;
const listeners = new Set<() => void>();

function set(patch: Partial<UpdateSnapshot>) {
  snapshot = { ...snapshot, ...patch };
  listeners.forEach(l => l());
}

export function subscribeUpdates(l: () => void): () => void {
  listeners.add(l);
  return () => { listeners.delete(l); };
}
export const getUpdateSnapshot = (): UpdateSnapshot => snapshot;

const busy = () => ['checking', 'downloading', 'installing'].includes(snapshot.status.kind);

/** Check, and download what is found. Safe to call at any time; overlapping calls are ignored. */
export async function checkForUpdates(): Promise<void> {
  if (!inTauri() || busy() || snapshot.status.kind === 'ready') return;
  set({ status: { kind: 'checking' } });
  let update: Update | null;
  try {
    update = await check({ timeout: 30_000 });
  } catch (e) {
    console.warn('[updates] check failed:', e);
    set({ status: { kind: 'error', message: describeUpdateError(e) } });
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
    set({ status: { kind: 'error', message: describeUpdateError(e) } });
    return;
  }
  if (pending && pending !== update) void pending.close().catch(() => {});
  pending = update;
  set({ status: { kind: 'ready', version } });
}

/** Install the downloaded update and start the new version. */
export async function restartToUpdate(): Promise<void> {
  const s = snapshot.status;
  if (s.kind !== 'ready' || !pending) return;
  set({ status: { kind: 'installing', version: s.version } });
  try {
    await pending.install();   // Windows: the app exits here and the setup restarts it.
    await relaunch();
  } catch (e) {
    console.warn('[updates] install failed:', e);
    set({ status: { kind: 'error', message: describeUpdateError(e) } });
  }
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
}

// ── Automatic checks ─────────────────────────────────────────────────────────

const startedAt = Date.now();
let timer: ReturnType<typeof setTimeout> | null = null;
let autoChecked = false;
let started = false;

function schedule() {
  if (timer) { clearTimeout(timer); timer = null; }
  if (!started) return;
  const delay = nextCheckDelay(snapshot.prefs, Date.now(), startedAt, autoChecked);
  if (delay === null) return;
  // setTimeout holds at most ~24.8 days; the interval is far below that.
  timer = setTimeout(async () => {
    timer = null;
    autoChecked = true;
    await checkForUpdates();
    schedule();
  }, Math.min(delay, CHECK_INTERVAL_MS));
}

/**
 * Start the automatic checks (once, from the main window). Not in `vite` dev builds, where an
 * installed release would replace the dev binary; "Check now" still works there.
 */
export function startAutoUpdates(): () => void {
  if (started || !inTauri() || import.meta.env.DEV) return () => {};
  started = true;
  schedule();
  return () => {
    started = false;
    if (timer) { clearTimeout(timer); timer = null; }
  };
}
