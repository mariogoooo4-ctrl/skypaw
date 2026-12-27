/**
 * Lock screen (Settings › "Lock screen"): keep the wallpaper Skypaw shows on the desktop on the
 * system lock screen, as a still picture without the effects. Off by default.
 *
 * The main window decides what the lock screen should show and when; Rust (src-tauri/src/
 * lock_screen.rs) writes the picture to Skypaw's data folder and hands it to Windows
 * (LockScreen.SetImageFileAsync) or macOS (the desktop picture, which Sonoma and later show
 * on the lock screen). The first change keeps a copy of the user's own picture; turning the
 * option off, or giving the desktop back, puts that picture back.
 *
 * Everything here is plain logic with injected side effects, so it runs under `node --test`:
 *   • prefs: { enabled, appliedId } in localStorage ('atmos-lock-screen');
 *   • lockScreenWant: what should be on the lock screen now;
 *   • nextStep: apply / restore / wait (at most one change per LOCK_SCREEN_GAP_MS) / nothing;
 *   • createLockScreenSync: the runner the main window drives (src/hooks/useLockScreenSync.ts).
 *
 * A picture source is "image bytes + a stable id + extension" (LockScreenPicture), so bundled
 * wallpapers and the user's own files go the same way.
 */

export const LOCK_SCREEN_KEY = 'atmos-lock-screen';
/** At most one change of the system picture per this many ms. */
export const LOCK_SCREEN_GAP_MS = 2000;

export type LockPlatform = 'windows' | 'mac';

export interface LockScreenPrefs {
  enabled: boolean;
  /** Wallpaper id Skypaw last put on the lock screen (null: the user's own picture is there). */
  appliedId: string | null;
}

export const LOCK_SCREEN_DEFAULTS: LockScreenPrefs = { enabled: false, appliedId: null };

export function parseLockScreenPrefs(raw: string | null | undefined): LockScreenPrefs {
  if (!raw) return { ...LOCK_SCREEN_DEFAULTS };
  try {
    const p = JSON.parse(raw) as Partial<LockScreenPrefs> | null;
    if (!p || typeof p !== 'object') return { ...LOCK_SCREEN_DEFAULTS };
    return {
      enabled: p.enabled === true,
      appliedId: typeof p.appliedId === 'string' && p.appliedId ? p.appliedId : null,
    };
  } catch { return { ...LOCK_SCREEN_DEFAULTS }; }
}

interface StorageLike { getItem(k: string): string | null; setItem(k: string, v: string): void }
const defaultStorage = (): StorageLike | null => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function loadLockScreenPrefs(storage: StorageLike | null = defaultStorage()): LockScreenPrefs {
  try { return parseLockScreenPrefs(storage?.getItem(LOCK_SCREEN_KEY)); } catch { return { ...LOCK_SCREEN_DEFAULTS }; }
}

export function persistLockScreenPrefs(p: LockScreenPrefs, storage: StorageLike | null = defaultStorage()): void {
  try { storage?.setItem(LOCK_SCREEN_KEY, JSON.stringify(p)); } catch { /* ignore */ }
}

// ── What should be there ─────────────────────────────────────────────────────

/** A still picture of a wallpaper: its full-resolution bytes, a stable id and its extension. */
export interface LockScreenPicture { id: string; bytes: Uint8Array; ext: string }

/** Where pictures come from (bundled wallpapers, the user's own files…). */
export interface PictureSource {
  /** The wallpaper has a picture (gradient placeholders have none). */
  has(id: string): boolean;
  load(id: string): Promise<LockScreenPicture>;
}

/**
 * wallpaper: put this wallpaper's picture there; own: the user's own picture (Skypaw is not on
 * the desktop, or the option is off); keep: leave whatever is there (a wallpaper without a
 * picture is on the desktop).
 */
export type LockScreenWant = { kind: 'wallpaper'; id: string } | { kind: 'own' } | { kind: 'keep' };

export function lockScreenWant(enabled: boolean, wallpaperId: string | null, has: (id: string) => boolean): LockScreenWant {
  if (!enabled || !wallpaperId) return { kind: 'own' };
  return has(wallpaperId) ? { kind: 'wallpaper', id: wallpaperId } : { kind: 'keep' };
}

export interface SyncState {
  /** Wallpaper on the lock screen now (null: the user's own picture). */
  applied: string | null;
  /** Target of the last failed change ('wallpaper:<id>' / 'own'): not tried again until the target changes. */
  failedKey: string | null;
  /** When the last change started (ms). */
  lastRunAt: number;
}

export type Step = { do: 'apply'; id: string } | { do: 'restore' } | { do: 'wait'; ms: number } | { do: 'none' };

export const wantKey = (w: LockScreenWant): string | null => (w.kind === 'wallpaper' ? `wallpaper:${w.id}` : w.kind === 'own' ? 'own' : null);

/** The next thing to do for `want`, given what is on the lock screen now. */
export function nextStep(want: LockScreenWant, s: SyncState, now: number, gap = LOCK_SCREEN_GAP_MS): Step {
  if (want.kind === 'keep') return { do: 'none' };
  const target = want.kind === 'wallpaper' ? want.id : null;
  if (target === s.applied) return { do: 'none' };
  if (wantKey(want) === s.failedKey) return { do: 'none' };
  const since = now - s.lastRunAt;
  if (since < gap) return { do: 'wait', ms: gap - since };
  return target === null ? { do: 'restore' } : { do: 'apply', id: target };
}

// ── Words ─────────────────────────────────────────────────────────────────────

const MAX_ERROR = 140;

/** First line of the Rust error, short and human. */
export function lockScreenErrorText(e: unknown, platform: LockPlatform): string {
  const os = platform === 'mac' ? 'macOS' : 'Windows';
  const line = String((e as { message?: string })?.message ?? e ?? '').replace(/^Error:\s*/, '').split('\n').map(l => l.trim()).find(Boolean) ?? '';
  if (/^unsupported/i.test(line)) return `${os} does not let Skypaw set the lock screen here.`;
  if (/failed to fetch|load failed|networkerror/i.test(line)) return 'Skypaw could not read this wallpaper’s picture.';
  if (!line || line.length > MAX_ERROR) return `${os} did not accept the picture for the lock screen. Try again later.`;
  return line;
}

/** A note after the user's own picture came back (null: nothing to say). */
export function restoreNoteText(note: string | null | undefined, platform: LockPlatform): string | null {
  const where = platform === 'mac' ? 'System Settings › Wallpaper' : 'Settings › Personalization › Lock screen';
  if (note === 'spotlight') return `Your last Spotlight picture stays as a still picture. To get Windows Spotlight back, choose it in ${where}.`;
  if (note === 'no-original') return `Skypaw had no copy of your earlier picture. Choose one in ${where}.`;
  if (note === 'partial') return `Your own picture is back on some screens. Set the others in ${where}.`;
  return null;
}

export function lockScreenHint(platform: LockPlatform): string {
  return platform === 'mac'
    ? 'Your wallpaper becomes the Mac’s desktop picture, which macOS shows on the lock screen and while Skypaw is closed. Turn this off to get your own picture back.'
    : 'Turn this off to get your own lock screen picture back. If you use Windows Spotlight, it comes back as a still picture.';
}

/** Extension of a picture from its first bytes, else its URL, else its content type ('' when unknown). */
export function pictureExt(bytes: Uint8Array, url = '', contentType = ''): string {
  const b = bytes;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b[0] === 0x42 && b[1] === 0x4d) return 'bmp';
  const m = /\.([a-z0-9]{2,5})(?:[?#].*)?$/i.exec(url);
  if (m) { const e = m[1].toLowerCase(); return e === 'jpeg' ? 'jpg' : e; }
  const t = /image\/([a-z0-9]+)/i.exec(contentType);
  if (t) { const e = t[1].toLowerCase(); return e === 'jpeg' ? 'jpg' : e; }
  return '';
}

// ── The runner ────────────────────────────────────────────────────────────────

export interface LockScreenReport { appliedId?: string | null; restored?: boolean; note?: string | null }

export interface LockScreenStatus {
  /** null until the system was asked; false: the option is hidden. */
  supported: boolean | null;
  platform: LockPlatform;
  enabled: boolean;
  busy: boolean;
  /** Wallpaper now on the lock screen (null: the user's own picture). */
  appliedId: string | null;
  error: string | null;
  note: string | null;
}

export interface SyncDeps {
  platform: LockPlatform;
  source: PictureSource;
  /** Rust `set_lock_screen_image` (raw bytes + id). */
  apply(picture: LockScreenPicture): Promise<LockScreenReport>;
  /** Rust `restore_lock_screen`. */
  restore(): Promise<LockScreenReport>;
  prefs?: { load(): LockScreenPrefs; save(p: LockScreenPrefs): void };
  now?: () => number;
  setTimer?: (fn: () => void, ms: number) => unknown;
  clearTimer?: (t: unknown) => void;
}

export interface LockScreenSync {
  getStatus(): LockScreenStatus;
  subscribe(fn: () => void): () => void;
  setSupported(on: boolean): void;
  setEnabled(on: boolean): void;
  /** The wallpaper Skypaw shows on the desktop now (null: none). */
  setWallpaper(id: string | null): void;
  /** Settles when no change is running (a waiting one stays on its timer). */
  idle(): Promise<void>;
}

export function createLockScreenSync(d: SyncDeps): LockScreenSync {
  const prefsIo = d.prefs ?? { load: () => loadLockScreenPrefs(), save: (p: LockScreenPrefs) => persistLockScreenPrefs(p) };
  const now = d.now ?? (() => Date.now());
  const setTimer = d.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = d.clearTimer ?? (t => clearTimeout(t as ReturnType<typeof setTimeout>));
  const prefs = prefsIo.load();
  let status: LockScreenStatus = {
    supported: null, platform: d.platform, enabled: prefs.enabled, busy: false, appliedId: prefs.appliedId, error: null, note: null,
  };
  const sync: SyncState = { applied: prefs.appliedId, failedKey: null, lastRunAt: -Infinity };
  /** undefined until the main window said which wallpaper is on the desktop (no restore before that). */
  let wallpaperId: string | null | undefined = undefined;
  let timer: unknown = null;
  let running: Promise<void> | null = null;
  const listeners = new Set<() => void>();

  const set = (patch: Partial<LockScreenStatus>) => {
    status = { ...status, ...patch };
    for (const fn of listeners) fn();
  };
  const save = () => prefsIo.save({ enabled: status.enabled, appliedId: sync.applied });

  const kick = () => {
    if (timer !== null) { clearTimer(timer); timer = null; }
    if (running || status.supported !== true || wallpaperId === undefined) return;
    const want = lockScreenWant(status.enabled, wallpaperId, d.source.has);
    const step = nextStep(want, sync, now());
    if (step.do === 'none') return;
    if (step.do === 'wait') { timer = setTimer(() => { timer = null; kick(); }, step.ms); return; }
    const key = wantKey(want);
    sync.lastRunAt = now();
    set({ busy: true });
    running = (async () => {
      await Promise.resolve();   // `running` is set before anything below can finish
      try {
        if (step.do === 'apply') {
          const picture = await d.source.load(step.id);
          await d.apply(picture);
          sync.applied = step.id;
          set({ appliedId: step.id, error: null, note: null });
        } else {
          const r = await d.restore();
          sync.applied = null;
          set({ appliedId: null, error: null, note: restoreNoteText(r?.note, d.platform) });
        }
        sync.failedKey = null;
        save();
      } catch (e) {
        sync.failedKey = key;
        set({ error: lockScreenErrorText(e, d.platform) });
      } finally {
        running = null;
        set({ busy: false });
      }
      kick();   // the wallpaper or the switch may have changed meanwhile
    })();
  };

  return {
    getStatus: () => status,
    subscribe(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
    setSupported(on) { if (status.supported !== on) { set({ supported: on }); kick(); } },
    setEnabled(on) {
      if (status.enabled === on) return;
      sync.failedKey = null;   // the user's click is a fresh try
      set({ enabled: on, error: null, note: null });
      save();
      kick();
    },
    setWallpaper(id) {
      if (wallpaperId === id) return;
      wallpaperId = id;
      kick();
    },
    async idle() { while (running) await running; },
  };
}

/** localStorage: the one-time lock-screen offer was answered ('done'). */
export const LOCK_OFFER_KEY = 'skypaw-lock-screen-offer';

/** The one-time offer shows only where it can work, while the option is off and a wallpaper is on the desktop. */
export function shouldOfferLockScreen(o: { supported: boolean | null; enabled: boolean; done: boolean; ready: boolean; wallpaperId: string | null }): boolean {
  return o.supported === true && !o.enabled && !o.done && o.ready && !!o.wallpaperId;
}
