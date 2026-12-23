// OS detection and download choice for the Skypaw website.
// Run with: npm run web:test   (Node's built-in runner, native TypeScript stripping)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectOS, primaryFor, secondaryFor, formatSize, type NavigatorLike, type ReleaseInfo } from './download.ts';

const UA = {
  win11Chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winEdge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
  winFirefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
  winArm: 'Mozilla/5.0 (Windows NT 10.0; ARM64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  macFirefox: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.7; rv:133.0) Gecko/20100101 Firefox/133.0',
  iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  ipadLegacy: 'Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/12.1 Mobile/15E148 Safari/604.1',
  android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
  linux: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  ubuntuFirefox: 'Mozilla/5.0 (X11; Ubuntu; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
  chromeos: 'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  winPhone: 'Mozilla/5.0 (Windows Phone 10.0; Android 6.0.1; Microsoft; Lumia 950) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/52.0.2743.116 Mobile Safari/537.36 Edge/15.14977',
  bot: 'curl/8.9.1',
} as const;

const nav = (userAgent: string, extra: Partial<NavigatorLike> = {}): NavigatorLike => ({ userAgent, maxTouchPoints: 0, ...extra });

test('Windows from the UA string (Chrome, Edge, Firefox, ARM)', () => {
  for (const ua of [UA.win11Chrome, UA.winEdge, UA.winFirefox, UA.winArm]) assert.equal(detectOS(nav(ua)), 'windows', ua);
});

test('Windows touch laptops stay Windows', () => {
  assert.equal(detectOS(nav(UA.win11Chrome, { maxTouchPoints: 10 })), 'windows');
});

test('macOS from the UA string', () => {
  assert.equal(detectOS(nav(UA.macSafari)), 'macos');
  assert.equal(detectOS(nav(UA.macFirefox)), 'macos');
});

test('iPadOS that reports itself as a Mac is told apart by touch points', () => {
  assert.equal(detectOS(nav(UA.macSafari, { maxTouchPoints: 5, platform: 'MacIntel' })), 'ios');
  assert.equal(detectOS(nav(UA.macSafari, { maxTouchPoints: 1 })), 'macos', 'one touch point is not a tablet');
});

test('iPhone, older iPad and Android', () => {
  assert.equal(detectOS(nav(UA.iphone, { maxTouchPoints: 5 })), 'ios');
  assert.equal(detectOS(nav(UA.ipadLegacy, { maxTouchPoints: 5 })), 'ios');
  assert.equal(detectOS(nav(UA.android, { maxTouchPoints: 5 })), 'android');
});

test('Linux and ChromeOS count as linux; Windows Phone and bots as unknown', () => {
  assert.equal(detectOS(nav(UA.linux)), 'linux');
  assert.equal(detectOS(nav(UA.ubuntuFirefox)), 'linux');
  assert.equal(detectOS(nav(UA.chromeos)), 'linux');
  assert.equal(detectOS(nav(UA.winPhone)), 'unknown');
  assert.equal(detectOS(nav(UA.bot)), 'unknown');
});

test('userAgentData.platform wins over the UA string', () => {
  // Chromium with a frozen/reduced UA string: the client hint is the source of truth.
  assert.equal(detectOS(nav(UA.linux, { userAgentData: { platform: 'Windows' } })), 'windows');
  assert.equal(detectOS(nav(UA.win11Chrome, { userAgentData: { platform: 'macOS' } })), 'macos');
  assert.equal(detectOS(nav(UA.linux, { userAgentData: { platform: 'Android', mobile: true } })), 'android');
  assert.equal(detectOS(nav(UA.linux, { userAgentData: { platform: 'Chrome OS' } })), 'linux');
});

test('empty or unknown hints fall back to the UA string', () => {
  assert.equal(detectOS(nav(UA.win11Chrome, { userAgentData: { platform: '' } })), 'windows');
  assert.equal(detectOS(nav(UA.macSafari, { userAgentData: { platform: 'Unknown' } })), 'macos');
  assert.equal(detectOS(nav(UA.macSafari, { userAgentData: null })), 'macos');
});

test('legacy navigator.platform as the last resort', () => {
  assert.equal(detectOS({ userAgent: '', platform: 'Win32' }), 'windows');
  assert.equal(detectOS({ userAgent: '', platform: 'MacIntel', maxTouchPoints: 0 }), 'macos');
  assert.equal(detectOS({ userAgent: '', platform: 'MacIntel', maxTouchPoints: 5 }), 'ios');
  assert.equal(detectOS({ userAgent: '', platform: 'iPhone' }), 'ios');
  assert.equal(detectOS({ userAgent: '', platform: 'Linux x86_64' }), 'linux');
  assert.equal(detectOS({}), 'unknown');
  assert.equal(detectOS(null), 'unknown');
  assert.equal(detectOS(undefined), 'unknown');
});

const release: ReleaseInfo = JSON.parse(readFileSync(new URL('./release.json', import.meta.url), 'utf8'));

test('release.json points at the one setup file and has a real hash', () => {
  assert.equal(release.windows.file, 'downloads/Skypaw-Setup.exe');
  assert.match(release.windows.sha256, /^[0-9a-f]{64}$/);
  assert.ok(release.windows.sizeBytes > 1_000_000);
});

test('release.json: the Mac build is a universal, unnotarized beta disk image', () => {
  assert.equal(release.mac.available, true);
  assert.equal(release.mac.file, 'downloads/Skypaw-Mac.dmg');
  assert.equal(release.mac.arch, 'universal');
  assert.equal(release.mac.minOs, 'macOS 11');
  assert.equal(release.mac.signed, false);
  assert.equal(release.mac.notarized, false);
  assert.equal(release.mac.beta, true);
  // Size and hash come from the CI release (SHA256SUMS.txt), not from this file.
  assert.equal(release.mac.sizeBytes, undefined);
  assert.equal(release.mac.sha256, undefined);
});

test('primary button per OS', () => {
  assert.deepEqual(primaryFor('windows', release), { kind: 'windows', href: 'downloads/Skypaw-Setup.exe' });
  assert.deepEqual(primaryFor('macos', release), { kind: 'mac', href: 'downloads/Skypaw-Mac.dmg' });
  // Without a Mac build the Mac visitor falls back to the "not yet" state.
  assert.deepEqual(primaryFor('macos', { ...release, mac: { available: false } }), { kind: 'mac-soon' });
  assert.deepEqual(primaryFor('macos', { ...release, mac: { available: true } }), { kind: 'mac-soon' }, 'available but no file');
  for (const os of ['linux', 'ios', 'android', 'unknown'] as const) {
    assert.deepEqual(primaryFor(os, release), { kind: 'desktop-only', href: 'downloads/Skypaw-Setup.exe' }, os);
  }
});

test('secondary link: Mac for Windows visitors, Windows for Mac visitors, none for phones', () => {
  assert.deepEqual(secondaryFor('windows', release), { kind: 'mac', href: 'downloads/Skypaw-Mac.dmg' });
  assert.deepEqual(secondaryFor('macos', release), { kind: 'windows', href: 'downloads/Skypaw-Setup.exe' });
  assert.equal(secondaryFor('windows', { ...release, mac: { available: false } }), null);
  for (const os of ['linux', 'ios', 'android', 'unknown'] as const) assert.equal(secondaryFor(os, release), null, os);
});

test('a Mac visitor (Safari or Chromium hints) gets the disk image first, a Windows visitor the setup file', () => {
  const pick = (n: NavigatorLike) => primaryFor(detectOS(n), release).kind;
  assert.equal(pick(nav(UA.macSafari)), 'mac');
  assert.equal(pick(nav(UA.win11Chrome, { userAgentData: { platform: 'macOS' } })), 'mac');
  assert.equal(pick(nav(UA.win11Chrome)), 'windows');
  assert.equal(pick(nav(UA.macSafari, { maxTouchPoints: 5 })), 'desktop-only', 'iPad asking for the desktop site');
});

test('size label', () => {
  assert.equal(formatSize(98_576_816), '94 MB');
  assert.equal(formatSize(5 * 1024 * 1024), '5.0 MB');
  assert.equal(formatSize(0), '');
});
