/**
 * ATMOS 1.0.0 Release Candidate 1 — source-level release guards (automated).
 *
 * These read the release configuration files and fail if a change would break the
 * Windows release: product name / version drift between tauri.conf.json, Cargo.toml and
 * package.json, an identifier change (which would orphan the user's settings in
 * %LOCALAPPDATA%\com.atmos.desktop), a per-machine (admin) NSIS installer, the template
 * Tauri icons coming back, or the public-build wallpaper alias disappearing.
 * They do NOT prove the installer works; see RELEASE_CHECKLIST.md for what was run.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';

const url = (p: string) => new URL(`../../${p}`, import.meta.url);
const read = (p: string) => readFileSync(url(p), 'utf8');
const sha256 = (p: string) => createHash('sha256').update(readFileSync(url(p))).digest('hex');

const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
const pkg = JSON.parse(read('package.json'));
const cargo = read('src-tauri/Cargo.toml');
const cargoPackage = cargo.slice(cargo.indexOf('[package]'), cargo.indexOf('\n[', cargo.indexOf('[package]') + 1));
const cargoField = (k: string) => cargoPackage.match(new RegExp(`^${k}\\s*=\\s*"([^"]*)"`, 'm'))?.[1];

const RC_VERSION = '1.0.0';

test('product name is Skypaw, the main window title matches, and the app id is unchanged (settings carry over)', () => {
  assert.equal(conf.productName, 'Skypaw');
  assert.equal(conf.app.windows[0].title, 'Skypaw');
  assert.equal(conf.identifier, 'com.atmos.desktop');
});

test('version 1.0.0 is numeric (MSI) and identical in tauri.conf.json, Cargo.toml, package.json, package-lock.json', () => {
  assert.equal(conf.version, RC_VERSION);
  assert.match(conf.version, /^\d+\.\d+\.\d+$/, 'MSI ProductVersion must be numeric');
  assert.equal(cargoField('version'), RC_VERSION);
  assert.equal(pkg.version, RC_VERSION);
  const lock = JSON.parse(read('package-lock.json'));
  assert.equal(lock.version, RC_VERSION);
  assert.equal(lock.packages[''].version, RC_VERSION);
  // Cargo.lock is updated by cargo itself; when present it must agree.
  const lockEntry = read('src-tauri/Cargo.lock').match(/name = "atmos"\r?\nversion = "([^"]+)"/);
  assert.equal(lockEntry?.[1], RC_VERSION);
});

test('package metadata is no longer the Tauri template', () => {
  assert.notEqual(cargoField('description'), 'A Tauri App');
  assert.ok(!/authors\s*=\s*\["you"\]/.test(cargoPackage), 'Cargo authors still the template "you"');
  assert.equal(cargoField('name'), 'atmos', 'crate name drives atmos.exe / atmos_lib; do not rename');
});

test('identifier is unchanged (user data lives in %LOCALAPPDATA%\\com.atmos.desktop)', () => {
  assert.equal(conf.identifier, 'com.atmos.desktop');
});

test('bundle: NSIS + MSI, publisher/copyright/descriptions set', () => {
  const b = conf.bundle;
  assert.equal(b.active, true);
  assert.deepEqual([...b.targets].sort(), ['msi', 'nsis']);
  for (const k of ['publisher', 'copyright', 'shortDescription', 'longDescription', 'category']) {
    assert.ok(typeof b[k] === 'string' && b[k].trim().length > 0, `bundle.${k} missing`);
  }
});

test('NSIS installs per user (no admin) and the MSI upgrade code is pinned', () => {
  const w = conf.bundle.windows;
  assert.equal(w.nsis.installMode, 'currentUser');
  assert.match(w.wix.upgradeCode, /^[0-9A-F]{8}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{12}$/i);
  assert.equal(w.wix.upgradeCode.toUpperCase(), 'CDAB690B-D6F0-4BE2-ADAD-67C247B372F1', 'never change: MSI upgrades key on it');
  // No build-time WebView2 download; Windows 11 ships the runtime, older systems fetch it at install.
  assert.equal(w.webviewInstallMode.type, 'downloadBootstrapper');
});

test('no signing identity is claimed in the config (the RC is unsigned)', () => {
  const w = conf.bundle.windows;
  assert.equal(w.certificateThumbprint ?? null, null);
  assert.equal(w.signCommand ?? null, null);
});

test('icons are not the Tauri template icons', () => {
  // SHA-256 of the template icons shipped by create-tauri-app (as committed before RC1).
  const TEMPLATE: Record<string, string> = {
    'icon.ico': 'e38ca88e1d5490f3dcbc3c3fa525f7fcb7b80fff3cb2f3a4eb1b2d018c0915c1',
    'icon.png': 'b5d93c8ec365c08b11bd006e46a46e227c681d30bb295af3d017573bfc752a83',
    '32x32.png': 'd151f11e325f7502de0c739a2e51697aa569fd4701ae6e11fae1a3b4c7d5f157',
    '128x128.png': '1f3689f6374b0553996fdc99743799216703835070145d7f0e6ec11e6280139e',
    '128x128@2x.png': '69194785eef4323955af73b0c03362ac0804db056c2424f9715076cabc0ed103',
    'icon.icns': '3dc10493b7de48a61de58f768f8a5708d3a44a068c148cedf0502b9b9b71ba5d',
  };
  for (const [f, h] of Object.entries(TEMPLATE)) {
    assert.ok(existsSync(url(`src-tauri/icons/${f}`)), `missing icon ${f}`);
    assert.notEqual(sha256(`src-tauri/icons/${f}`), h, `${f} is still the Tauri template icon`);
  }
  for (const f of conf.bundle.icon as string[]) assert.ok(existsSync(url(`src-tauri/${f}`)), `bundle icon ${f} missing`);
  // RC2: the icon is the owner's mascot logo; the 16–32 px ICO frames use a face crop of the same art.
  for (const f of ['atmos-logo-owner.png', 'atmos-icon-1024.png', 'atmos-icon-small.png']) assert.ok(existsSync(url(`src-tauri/icons/source/${f}`)), `icon source ${f} missing`);
  assert.ok(existsSync(url('tools/brand/make_brand.py')), 'brand script committed');
});

test('public build swaps out the local-only (licence-unverified) wallpapers', () => {
  const vite = read('vite.config.ts');
  assert.match(vite, /ATMOS_PUBLIC_BUILD\s*===\s*"1"/);
  assert.match(vite, /find:\s*\/\^\\\.\\\/localWallpapers\$\//);
  assert.match(vite, /localWallpapers\.public\.ts/);
  const stub = read('src/data/localWallpapers.public.ts');
  assert.match(stub, /localWallpapers:\s*Wallpaper\[\]\s*=\s*\[\]/);
  assert.match(stub, /LOCAL_WALLPAPER_DEFS:\s*readonly Wallpaper\[\]\s*=\s*\[\]/);
  const script = read('scripts/build-release.ps1');
  assert.match(script, /\$env:ATMOS_PUBLIC_BUILD = "1"/);
});

test('UI version labels come from package.json (no hard-coded version); no runtime web fonts; ATMOS favicon', () => {
  for (const f of ['src/components/Settings.tsx']) {
    const s = read(f);
    assert.ok(!/v\d+\.\d+\.\d+/.test(s), `${f} hard-codes a version`);
    assert.match(s, /__APP_VERSION__/);
  }
  assert.match(read('vite.config.ts'), /__APP_VERSION__: JSON\.stringify\(appVersion\)/);
  const html = read('index.html');
  assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(html), 'no Google Fonts request at runtime');
  assert.ok(!html.includes('vite.svg'), 'no Vite favicon');
});
