/**
 * Settings › Lock screen (src/data/lockScreen.ts): prefs, what should be on the lock screen,
 * the 2 s gap, and the runner with fake Rust calls (nothing here touches the real lock screen).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  LOCK_SCREEN_GAP_MS, LOCK_SCREEN_KEY, createLockScreenSync, lockScreenErrorText, lockScreenHint, lockScreenWant,
  loadLockScreenPrefs, nextStep, parseLockScreenPrefs, persistLockScreenPrefs, pictureExt, restoreNoteText,
  type LockScreenPicture, type LockScreenPrefs, type SyncState,
} from './lockScreen.ts';

test('lock screen prefs: off by default, tolerant parsing, round trip', () => {
  assert.deepEqual(parseLockScreenPrefs(null), { enabled: false, appliedId: null });
  assert.deepEqual(parseLockScreenPrefs('{bad'), { enabled: false, appliedId: null });
  assert.deepEqual(parseLockScreenPrefs('null'), { enabled: false, appliedId: null });
  assert.deepEqual(parseLockScreenPrefs('{"enabled":"yes","appliedId":7}'), { enabled: false, appliedId: null });
  assert.deepEqual(parseLockScreenPrefs('{"enabled":true,"appliedId":"winter-lake"}'), { enabled: true, appliedId: 'winter-lake' });
  const mem = new Map<string, string>();
  const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => { mem.set(k, v); } };
  persistLockScreenPrefs({ enabled: true, appliedId: 'a' }, storage);
  assert.ok(mem.has(LOCK_SCREEN_KEY));
  assert.deepEqual(loadLockScreenPrefs(storage), { enabled: true, appliedId: 'a' });
  assert.deepEqual(loadLockScreenPrefs(null), { enabled: false, appliedId: null });
});

test('lock screen want: own picture when off or no Skypaw wallpaper, keep for gradient placeholders', () => {
  const has = (id: string) => id !== 'gradient';
  assert.deepEqual(lockScreenWant(false, 'winter-lake', has), { kind: 'own' });
  assert.deepEqual(lockScreenWant(true, null, has), { kind: 'own' });
  assert.deepEqual(lockScreenWant(true, 'winter-lake', has), { kind: 'wallpaper', id: 'winter-lake' });
  assert.deepEqual(lockScreenWant(true, 'gradient', has), { kind: 'keep' });
});

test('lock screen step: only real changes, at most one per gap, failed targets wait for a new target', () => {
  const s = (p: Partial<SyncState> = {}): SyncState => ({ applied: null, failedKey: null, lastRunAt: -Infinity, ...p });
  const a = { kind: 'wallpaper', id: 'a' } as const;
  assert.deepEqual(nextStep(a, s(), 0), { do: 'apply', id: 'a' });
  assert.deepEqual(nextStep(a, s({ applied: 'a' }), 0), { do: 'none' }, 'same id: nothing to send');
  assert.deepEqual(nextStep({ kind: 'own' }, s(), 0), { do: 'none' }, 'never changed: nothing to restore');
  assert.deepEqual(nextStep({ kind: 'own' }, s({ applied: 'a' }), 0), { do: 'restore' });
  assert.deepEqual(nextStep({ kind: 'keep' }, s({ applied: 'b' }), 0), { do: 'none' });
  assert.deepEqual(nextStep(a, s({ applied: 'b', lastRunAt: 1000 }), 1500), { do: 'wait', ms: LOCK_SCREEN_GAP_MS - 500 });
  assert.deepEqual(nextStep(a, s({ applied: 'b', lastRunAt: 1000 }), 1000 + LOCK_SCREEN_GAP_MS), { do: 'apply', id: 'a' });
  assert.deepEqual(nextStep(a, s({ failedKey: 'wallpaper:a' }), 0), { do: 'none' });
  assert.deepEqual(nextStep({ kind: 'wallpaper', id: 'b' }, s({ failedKey: 'wallpaper:a' }), 0), { do: 'apply', id: 'b' });
});

test('lock screen words: short errors, notes per system, hints say what turning off does', () => {
  assert.equal(lockScreenErrorText('Windows did not let Skypaw change the lock screen. Your organisation may manage it.', 'windows'),
    'Windows did not let Skypaw change the lock screen. Your organisation may manage it.');
  assert.equal(lockScreenErrorText(new Error('unsupported: x'), 'mac'), 'macOS does not let Skypaw set the lock screen here.');
  assert.equal(lockScreenErrorText(new TypeError('Failed to fetch'), 'windows'), 'Skypaw could not read this wallpaper’s picture.');
  assert.match(lockScreenErrorText('x'.repeat(500), 'windows'), /^Windows did not accept/);
  assert.match(lockScreenErrorText(undefined, 'mac'), /^macOS did not accept/);
  assert.match(restoreNoteText('spotlight', 'windows')!, /Spotlight.*Settings › Personalization › Lock screen/);
  assert.match(restoreNoteText('no-original', 'mac')!, /System Settings › Wallpaper/);
  assert.equal(restoreNoteText(null, 'windows'), null);
  assert.match(lockScreenHint('mac'), /while Skypaw is closed/);
  assert.match(lockScreenHint('windows'), /Spotlight/);
  assert.doesNotMatch(lockScreenHint('mac'), /Windows/);
});

test('lock screen picture extension: bytes first, then URL, then content type', () => {
  assert.equal(pictureExt(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), '/a.png'), 'jpg');
  assert.equal(pictureExt(new Uint8Array([0x89, 0x50, 0x4e, 0x47]), ''), 'png');
  assert.equal(pictureExt(new Uint8Array([1, 2]), '/assets/winter-lake-abc.JPEG?v=1'), 'jpg');
  assert.equal(pictureExt(new Uint8Array([1, 2]), 'blob:x', 'image/webp'), 'webp');
  assert.equal(pictureExt(new Uint8Array([1, 2])), '');
});

// ── The runner, with a fake clock and fake Rust calls ──

function harness(start: LockScreenPrefs = { enabled: false, appliedId: null }, opts: { fail?: Set<string> } = {}) {
  let t = 10_000;
  const timers: Array<{ fn: () => void; at: number }> = [];
  const calls: string[] = [];
  let saved: LockScreenPrefs = start;
  const sync = createLockScreenSync({
    platform: 'windows',
    source: {
      has: id => id !== 'gradient',
      load: async id => ({ id, bytes: new Uint8Array([0xff, 0xd8, 0xff]), ext: 'jpg' } as LockScreenPicture),
    },
    apply: async p => { calls.push(`apply:${p.id}`); if (opts.fail?.has(p.id)) throw 'Windows did not accept the picture for the lock screen (0x80004005).'; return { appliedId: p.id }; },
    restore: async () => { calls.push('restore'); return { restored: true, note: 'spotlight' }; },
    prefs: { load: () => start, save: p => { saved = p; } },
    now: () => t,
    setTimer: (fn, ms) => { const x = { fn, at: t + ms }; timers.push(x); return x; },
    clearTimer: x => { const i = timers.indexOf(x as typeof timers[number]); if (i >= 0) timers.splice(i, 1); },
  });
  const advance = async (ms: number) => {
    t += ms;
    for (const x of timers.filter(x => x.at <= t)) { timers.splice(timers.indexOf(x), 1); x.fn(); }
    await sync.idle();
  };
  return { sync, calls, advance, saved: () => saved, timers };
}

test('lock screen runner: nothing happens until the system says it is supported, and while off', async () => {
  const h = harness();
  h.sync.setWallpaper('winter-lake');
  h.sync.setEnabled(true);
  await h.sync.idle();
  assert.deepEqual(h.calls, []);
  h.sync.setSupported(true);
  await h.sync.idle();
  assert.deepEqual(h.calls, ['apply:winter-lake']);
  assert.equal(h.sync.getStatus().appliedId, 'winter-lake');
  assert.deepEqual(h.saved(), { enabled: true, appliedId: 'winter-lake' });

  const off = harness();
  off.sync.setSupported(true);
  off.sync.setWallpaper('winter-lake');
  await off.sync.idle();
  assert.deepEqual(off.calls, [], 'the option is off by default');
});

test('lock screen runner: quick switches send only the last wallpaper after the gap', async () => {
  const h = harness({ enabled: true, appliedId: null });
  h.sync.setSupported(true);
  h.sync.setWallpaper('a');
  await h.sync.idle();
  h.sync.setWallpaper('b');
  h.sync.setWallpaper('c');
  h.sync.setWallpaper('gradient');   // no picture: kept as it is
  h.sync.setWallpaper('d');
  await h.sync.idle();
  assert.deepEqual(h.calls, ['apply:a']);
  await h.advance(LOCK_SCREEN_GAP_MS);
  assert.deepEqual(h.calls, ['apply:a', 'apply:d']);
  h.sync.setWallpaper('gradient');
  await h.advance(LOCK_SCREEN_GAP_MS * 2);
  assert.deepEqual(h.calls, ['apply:a', 'apply:d'], 'a placeholder leaves the last picture');
});

test('lock screen runner: the same wallpaper after a restart is not sent again; off restores with a note', async () => {
  const h = harness({ enabled: true, appliedId: 'winter-lake' });
  h.sync.setSupported(true);
  h.sync.setWallpaper('winter-lake');
  await h.sync.idle();
  assert.deepEqual(h.calls, []);
  h.sync.setEnabled(false);
  await h.sync.idle();
  assert.deepEqual(h.calls, ['restore']);
  const s = h.sync.getStatus();
  assert.equal(s.appliedId, null);
  assert.match(s.note!, /Spotlight/);
  assert.deepEqual(h.saved(), { enabled: false, appliedId: null });
});

test('lock screen runner: giving the desktop back restores the own picture', async () => {
  const h = harness({ enabled: true, appliedId: null });
  h.sync.setSupported(true);
  h.sync.setWallpaper('a');
  await h.sync.idle();
  h.sync.setWallpaper(null);
  await h.advance(LOCK_SCREEN_GAP_MS);
  assert.deepEqual(h.calls, ['apply:a', 'restore']);
});

test('lock screen runner: a failure is shown inline, not retried in a loop, and a click tries again', async () => {
  const h = harness({ enabled: true, appliedId: null }, { fail: new Set(['bad']) });
  h.sync.setSupported(true);
  h.sync.setWallpaper('bad');
  await h.sync.idle();
  assert.equal(h.sync.getStatus().error, 'Windows did not accept the picture for the lock screen (0x80004005).');
  assert.equal(h.sync.getStatus().busy, false);
  await h.advance(LOCK_SCREEN_GAP_MS * 3);
  assert.deepEqual(h.calls, ['apply:bad'], 'not retried by itself');
  h.sync.setEnabled(false);
  await h.sync.idle();
  assert.deepEqual(h.calls, ['apply:bad'], 'nothing was applied, so nothing to restore');
  h.sync.setEnabled(true);
  await h.advance(LOCK_SCREEN_GAP_MS);
  assert.deepEqual(h.calls, ['apply:bad', 'apply:bad'], 'turning it on again is a fresh try');
  h.sync.setWallpaper('good');
  await h.advance(LOCK_SCREEN_GAP_MS);
  assert.deepEqual(h.calls, ['apply:bad', 'apply:bad', 'apply:good']);
  assert.equal(h.sync.getStatus().error, null);
});

test('lock screen runner: a picture that cannot be read becomes an inline error', async () => {
  let t = 0;
  const sync = createLockScreenSync({
    platform: 'mac',
    source: { has: () => true, load: () => { throw new TypeError('Load failed'); } },
    apply: async () => ({}), restore: async () => ({}),
    prefs: { load: () => ({ enabled: true, appliedId: null }), save: () => {} },
    now: () => t, setTimer: () => 0, clearTimer: () => {},
  });
  sync.setSupported(true);
  sync.setWallpaper('x');
  await sync.idle();
  t += 1;
  assert.equal(sync.getStatus().error, 'Skypaw could not read this wallpaper’s picture.');
  assert.equal(sync.getStatus().busy, false);
});

test('lock screen runner: listeners hear every change and can unsubscribe', async () => {
  const h = harness({ enabled: true, appliedId: null });
  let n = 0;
  const off = h.sync.subscribe(() => { n++; });
  h.sync.setSupported(true);
  h.sync.setWallpaper('a');
  await h.sync.idle();
  assert.ok(n >= 3, `supported, busy, applied (got ${n})`);
  off();
  const before = n;
  h.sync.setEnabled(false);
  await h.sync.idle();
  assert.equal(n, before);
});

test('lock screen: the one-time offer shows only when it can help', async () => {
  const { shouldOfferLockScreen } = await import('./lockScreen.ts');
  const base = { supported: true, enabled: false, done: false, ready: true, wallpaperId: 'snow-on-seventh' };
  assert.equal(shouldOfferLockScreen(base), true);
  assert.equal(shouldOfferLockScreen({ ...base, supported: null }), false, 'not before the system answered');
  assert.equal(shouldOfferLockScreen({ ...base, supported: false }), false, 'unsupported system');
  assert.equal(shouldOfferLockScreen({ ...base, enabled: true }), false, 'already on');
  assert.equal(shouldOfferLockScreen({ ...base, done: true }), false, 'answered once: never again');
  assert.equal(shouldOfferLockScreen({ ...base, ready: false }), false, 'not in the first moments');
  assert.equal(shouldOfferLockScreen({ ...base, wallpaperId: null }), false, 'no Skypaw wallpaper on the desktop');
});
