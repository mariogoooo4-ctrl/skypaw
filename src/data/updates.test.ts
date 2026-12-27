/**
 * In-app updates (src/data/updates.ts): the saved preference, when an automatic check is due,
 * version comparison, download percent and the short error messages shown in Settings.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CHECK_INTERVAL_MS, FIRST_CHECK_DELAY_MS, LS_UPDATES, UPDATE_PREFS_DEFAULT, compareVersions, describeUpdateError,
  loadUpdatePrefs, nextCheckDelay, parseUpdatePrefs, progressPercent, saveUpdatePrefs,
} from './updates.ts';

function memory() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m };
}

test('updates prefs: automatic checks are on by default and bad data falls back to it', () => {
  assert.deepEqual(parseUpdatePrefs(null), { autoCheck: true, lastCheckAt: 0 });
  assert.deepEqual(parseUpdatePrefs(''), UPDATE_PREFS_DEFAULT);
  assert.deepEqual(parseUpdatePrefs('{nope'), UPDATE_PREFS_DEFAULT);
  assert.deepEqual(parseUpdatePrefs('null'), UPDATE_PREFS_DEFAULT);
  assert.deepEqual(parseUpdatePrefs('42'), UPDATE_PREFS_DEFAULT);
  assert.deepEqual(parseUpdatePrefs('{"autoCheck":"no","lastCheckAt":-5}'), UPDATE_PREFS_DEFAULT);
  assert.deepEqual(parseUpdatePrefs('{"autoCheck":false,"lastCheckAt":1700000000000}'), { autoCheck: false, lastCheckAt: 1700000000000 });
  assert.deepEqual(parseUpdatePrefs('{"autoCheck":false,"lastCheckAt":"x"}'), { autoCheck: false, lastCheckAt: 0 });
});

test('updates prefs: saved and read back through storage; a throwing store is ignored', () => {
  const s = memory();
  assert.deepEqual(loadUpdatePrefs(s), UPDATE_PREFS_DEFAULT);
  saveUpdatePrefs({ autoCheck: false, lastCheckAt: 123 }, s);
  assert.ok(s.m.has(LS_UPDATES));
  assert.deepEqual(loadUpdatePrefs(s), { autoCheck: false, lastCheckAt: 123 });
  const broken = { getItem: () => { throw new Error('denied'); }, setItem: () => { throw new Error('full'); } };
  assert.deepEqual(loadUpdatePrefs(broken), UPDATE_PREFS_DEFAULT);
  assert.doesNotThrow(() => saveUpdatePrefs({ autoCheck: true, lastCheckAt: 1 }, broken));
  assert.deepEqual(loadUpdatePrefs(null), UPDATE_PREFS_DEFAULT);
});

test('updates schedule: first check about 10 s after start, then every 6 hours', () => {
  const start = 1_000_000_000;
  const on = { autoCheck: true, lastCheckAt: 0 };
  assert.equal(nextCheckDelay(on, start, start, false), FIRST_CHECK_DELAY_MS);
  assert.equal(nextCheckDelay(on, start + 4_000, start, false), FIRST_CHECK_DELAY_MS - 4_000);
  assert.equal(nextCheckDelay(on, start + 60_000, start, false), 0);
  // Checked 1 hour before this start: wait the rest of the 6 hours, not 10 s.
  const recent = { autoCheck: true, lastCheckAt: start - 60 * 60_000 };
  assert.equal(nextCheckDelay(recent, start, start, false), CHECK_INTERVAL_MS - 60 * 60_000);
  // Checked long ago: the start delay wins.
  const old = { autoCheck: true, lastCheckAt: start - 2 * CHECK_INTERVAL_MS };
  assert.equal(nextCheckDelay(old, start, start, false), FIRST_CHECK_DELAY_MS);
  // After a check this session: the next one is 6 hours after it.
  const just = { autoCheck: true, lastCheckAt: start + 10_000 };
  assert.equal(nextCheckDelay(just, start + 10_000, start, true), CHECK_INTERVAL_MS);
  assert.equal(nextCheckDelay(just, start + 10_000 + CHECK_INTERVAL_MS + 5, start, true), 0);
});

test('updates schedule: off means no check; a last check in the future (clock change) is ignored', () => {
  const start = 1_000_000_000;
  assert.equal(nextCheckDelay({ autoCheck: false, lastCheckAt: 0 }, start, start, false), null);
  assert.equal(nextCheckDelay({ autoCheck: false, lastCheckAt: start - CHECK_INTERVAL_MS * 9 }, start + 1e9, start, true), null);
  const future = { autoCheck: true, lastCheckAt: start + 30 * 24 * 3600_000 };
  assert.equal(nextCheckDelay(future, start, start, false), FIRST_CHECK_DELAY_MS);
  assert.equal(nextCheckDelay(future, start + 20_000, start, true), 0);
});

test('updates: version comparison', () => {
  assert.equal(compareVersions('1.0.2', '1.0.3'), -1);
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1);
  assert.equal(compareVersions('1.1.0', '1.0.99'), 1);
  assert.equal(compareVersions('v1.0.2', '1.0.2'), 0);
  assert.equal(compareVersions('2.0', '2.0.0'), 0);
  assert.equal(compareVersions('1.0.3-rc1', '1.0.3'), 0);
  assert.equal(compareVersions(' 2.0.0 ', '10.0.0'), -1);
});

test('updates: download percent', () => {
  assert.equal(progressPercent(0, undefined), null);
  assert.equal(progressPercent(10, 0), null);
  assert.equal(progressPercent(0, 200), 0);
  assert.equal(progressPercent(99, 200), 49);
  assert.equal(progressPercent(200, 200), 100);
  assert.equal(progressPercent(500, 200), 100);
});

test('updates: errors become one short, calm line', () => {
  // The plugin's own messages (tauri-plugin-updater 2.x Error Display strings).
  assert.match(describeUpdateError('Could not fetch a valid release JSON from the remote'), /No update is published yet/);
  assert.match(describeUpdateError(new Error('Download request failed with status: 404 Not Found')), /No update is published yet/);
  assert.match(describeUpdateError('signature verification failed: the signature was created with a different key'), /could not be verified/);
  assert.match(describeUpdateError('Minisign Error: Signature verification failed'), /could not be verified/);
  assert.match(describeUpdateError('Network Error: error sending request for url (https://github.com/...)'), /Check your connection/);
  assert.match(describeUpdateError('dns error: No such host is known. (os error 11001)'), /Check your connection/);
  assert.match(describeUpdateError('operation timed out'), /Check your connection/);
  assert.match(describeUpdateError('the platform `darwin-aarch64` was not found in the response `platforms` object'), /for this computer/);
  assert.match(describeUpdateError('None of the fallback platforms `["windows-x86_64-nsis"]` were found in the response `platforms` object'), /for this computer/);
  assert.match(describeUpdateError('Authentication failed or was cancelled'), /could not be installed here/);
  assert.match(describeUpdateError('Permission denied (os error 13)'), /could not be installed here/);
  assert.match(describeUpdateError({ weird: true }), /Could not check for updates/);
  assert.match(describeUpdateError(undefined), /Could not check for updates/);
  for (const m of [describeUpdateError('x'), describeUpdateError('timeout'), describeUpdateError('signature')]) {
    assert.ok(m.length <= 90, m);
    assert.ok(/\.$/.test(m), m);
  }
});

test('updates config: signed GitHub endpoint, passive per-user Windows install, main window only', () => {
  const conf = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.conf.json', import.meta.url), 'utf8'));
  const u = conf.plugins.updater;
  assert.deepEqual(u.endpoints, ['https://github.com/mariogoooo4-ctrl/skypaw/releases/latest/download/latest.json']);
  assert.equal(u.windows.installMode, 'passive');
  assert.equal(conf.bundle.windows.nsis.installMode, 'currentUser');
  assert.equal(conf.bundle.createUpdaterArtifacts, true);
  const pub = Buffer.from(u.pubkey, 'base64').toString('utf8');
  assert.match(pub, /^untrusted comment: minisign public key: [0-9A-F]{16}\nRW[A-Za-z0-9+/=]{54}\n?$/);
  const noKey = JSON.parse(readFileSync(new URL('../../src-tauri/tauri.no-updater.conf.json', import.meta.url), 'utf8'));
  assert.equal(noKey.bundle.createUpdaterArtifacts, false);
  const cap = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/updater.json', import.meta.url), 'utf8'));
  assert.deepEqual(cap.windows, ['main']);
  assert.deepEqual([...cap.permissions].sort(), ['process:allow-restart', 'updater:default']);
  const def = JSON.parse(readFileSync(new URL('../../src-tauri/capabilities/default.json', import.meta.url), 'utf8'));
  assert.ok(!def.permissions.some((p: string) => p.startsWith('updater:') || p.startsWith('process:')));
});
