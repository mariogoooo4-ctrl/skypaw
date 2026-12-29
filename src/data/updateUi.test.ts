/**
 * The update state outside the main window (src/data/updateUi.ts): what the tray menu and Quick
 * Controls get from the main window's update store, and the line Quick Controls shows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { UPDATE_UI_NONE, parseUpdateUi, quickUpdateLine, sameUpdateUi, updateUiOf } from './updateUi.ts';

const src = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('update ui: ready, installing and a failed install are shared; everything else is none', () => {
  assert.deepEqual(updateUiOf({ kind: 'ready', version: '1.4.0' }, true), { kind: 'ready', version: '1.4.0' });
  assert.deepEqual(updateUiOf({ kind: 'installing', version: '1.4.0' }, true), { kind: 'installing', version: '1.4.0' });
  assert.deepEqual(updateUiOf({ kind: 'error', version: '1.4.0' }, true), { kind: 'failed', version: '1.4.0' });
  assert.deepEqual(updateUiOf({ kind: 'error', version: '1.4.0' }, false), UPDATE_UI_NONE, 'nothing left to install');
  assert.deepEqual(updateUiOf({ kind: 'error' }, true), UPDATE_UI_NONE, 'a check error stays in Settings');
  for (const kind of ['idle', 'checking', 'upToDate', 'downloading', 'needsMove']) assert.deepEqual(updateUiOf({ kind, version: '1.4.0' }, false), UPDATE_UI_NONE, kind);
  assert.ok(sameUpdateUi({ kind: 'ready', version: '1' }, { kind: 'ready', version: '1' }));
  assert.ok(!sameUpdateUi({ kind: 'ready', version: '1' }, { kind: 'failed', version: '1' }));
});

test('update ui: tolerant parse and the Quick Controls line', () => {
  assert.deepEqual(parseUpdateUi({ kind: 'ready', version: '1.4.0' }), { kind: 'ready', version: '1.4.0' });
  assert.deepEqual(parseUpdateUi({ kind: 'ready', version: null }), UPDATE_UI_NONE);
  assert.deepEqual(parseUpdateUi({ kind: 'nope', version: '1' }), UPDATE_UI_NONE);
  assert.deepEqual(parseUpdateUi(null), UPDATE_UI_NONE);
  assert.deepEqual(parseUpdateUi('x'), UPDATE_UI_NONE);
  assert.deepEqual(quickUpdateLine({ kind: 'ready', version: '1.4.0' }), { text: 'Skypaw 1.4.0 is ready', button: 'Restart' });
  assert.equal(quickUpdateLine({ kind: 'failed', version: '1.4.0' })?.button, 'Try again');
  assert.equal(quickUpdateLine({ kind: 'installing', version: '1.4.0' })?.button, null);
  assert.equal(quickUpdateLine(UPDATE_UI_NONE), null);
});

test('update ui: wired through Rust to the tray menu and Quick Controls, actions back to the main window', () => {
  const store = src('components/updateStore.ts'), qc = src('pages/QuickControlsView.tsx');
  const rs = readFileSync(new URL('../../src-tauri/src/update_support.rs', import.meta.url), 'utf8');
  const lib = readFileSync(new URL('../../src-tauri/src/lib.rs', import.meta.url), 'utf8');
  assert.match(store, /invoke\('set_update_state'/);
  assert.match(store, /listen\(UPDATE_ACTION_EVENT/);
  assert.match(qc, /invoke\('get_update_state'\)/);
  assert.match(qc, /emitTo\('main', UPDATE_ACTION_EVENT/);
  assert.match(rs, /"atmos:\/\/update-state"/);
  assert.match(rs, /"atmos:\/\/update-action"/);
  assert.match(lib, /update_support::set_update_state/);
  assert.match(lib, /update_support::TRAY_ITEM_ID => \{/);
  // Closing the main window hides it (its page, and so the updater, keeps running).
  assert.match(lib, /CloseRequested \{ api, \.\. \} = event \{\s*api\.prevent_close\(\);\s*let _ = window\.hide\(\);/);
});

test('update card: held while the first-start welcome is open, so it is never under its backdrop', () => {
  const b = src('components/UpdateBanner.tsx');
  assert.match(b, /held = false/);
  assert.match(b, /if \(held\) card = null;/);
  assert.match(b, /useEffect\(\(\) => startAutoUpdates\(\), \[\]\)/, 'checks still start while held');
  assert.match(src('App.tsx'), /<UpdateBanner held=\{welcome\}/);
});

test('mac archives: the universal check tests each slice name as a word (lipo prints "x86_64 arm64")', () => {
  const sh = readFileSync(new URL('../../scripts/mac_updater_archives.sh', import.meta.url), 'utf8');
  assert.doesNotMatch(sh, /\*" arm64 "\*" x86_64 "\*/, 'that pattern needs two spaces between the names and never matches');
  assert.match(sh, /\*" arm64 "\*\) has_arm=1/);
  assert.match(sh, /\*" x86_64 "\*\) has_x64=1/);
});

test('mac signing: one certificate for the app and both updater halves, ad-hoc only without the secret', () => {
  const yml = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
  const setup = readFileSync(new URL('../../scripts/mac_codesign_setup.sh', import.meta.url), 'utf8');
  const sh = readFileSync(new URL('../../scripts/mac_updater_archives.sh', import.meta.url), 'utf8');
  assert.ok(yml.indexOf('bash scripts/mac_codesign_setup.sh\n') < yml.indexOf('npm run tauri build -- --target universal-apple-darwin'), 'identity before the build');
  assert.match(yml, /APPLE_CERTIFICATE: \$\{\{ secrets\.APPLE_CERTIFICATE \}\}/);
  assert.match(yml, /if: always\(\)\n\s+run: bash scripts\/mac_codesign_setup\.sh --cleanup/);
  assert.match(setup, /echo "APPLE_SIGNING_IDENTITY=-" >> "\$env_out"/, 'ad-hoc without the secret');
  assert.match(setup, /echo "APPLE_SIGNING_IDENTITY=\$identity" >> "\$env_out"/);
  assert.doesNotMatch(setup, /echo [^\n]*\$\{?APPLE_CERTIFICATE(_PASSWORD)?\b|set -x/, 'never prints the password');
  assert.match(sh, /identity="\$\{APPLE_SIGNING_IDENTITY:--\}"/);
  assert.match(sh, /codesign --force --sign "\$identity"/, 'halves re-signed with the same certificate');
  assert.match(sh, /--test-requirement="=\$app_dr"/, 'each half satisfies the installed app\'s requirement');
});

test('mac release: the disk image ships unsigned, only the app inside is signed', () => {
  const yml = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8');
  const collect = yml.slice(yml.indexOf('- name: Collect Skypaw-Mac.dmg'), yml.indexOf('cp "$dmg" out/Skypaw-Mac.dmg'));
  assert.match(collect, /hdiutil convert "\$dmg" -format UDZO -ov -o "\$dmg\.unsigned\.dmg"/);
  assert.doesNotMatch(collect, /^\s*codesign --remove-signature/m, 'does not work on disk images');
  assert.match(collect, /::error::the disk image is still signed/);
  assert.ok(collect.indexOf('hdiutil convert') < collect.indexOf('hdiutil verify'), 'verify the new image');
});
