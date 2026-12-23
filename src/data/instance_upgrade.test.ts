/**
 * "Runs twice" guards (automated, source level).
 *
 * Owner report: after installing, the app seemed to run twice. Causes and fixes:
 *  - No single-instance lock: a second launch (shortcut while the app is in the tray,
 *    the installer's "Run Skypaw", the login Run entry) started a second process with
 *    its own tray, overlay and desktop layer. Fixed with tauri-plugin-single-instance.
 *  - The rename ATMOS → Skypaw moved Tauri's install folder / Apps entry, so an old
 *    ATMOS install stayed next to Skypaw, and its "Start with Windows" entry kept
 *    starting the old exe. Fixed by the NSIS hooks (old install removed, Run value
 *    pointed at the new exe) and by autostart.rs (only "on" if it starts THIS exe).
 * These tests do NOT run the installer or the app.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const url = (p: string) => new URL(`../../${p}`, import.meta.url);
const read = (p: string) => readFileSync(url(p), 'utf8');

const conf = JSON.parse(read('src-tauri/tauri.conf.json'));
const cargo = read('src-tauri/Cargo.toml');
const lib = read('src-tauri/src/lib.rs');
const autostart = read('src-tauri/src/autostart.rs');

test('the single-instance plugin is a dependency and is the first plugin registered', () => {
  assert.match(cargo, /^tauri-plugin-single-instance = "2"$/m);
  const run = lib.slice(lib.indexOf('pub fn run()'));
  const first = run.indexOf('.plugin(');
  assert.ok(first > 0, 'run() registers plugins');
  assert.equal(run.indexOf('.plugin(tauri_plugin_single_instance::init('), first, 'single-instance must be registered first');
  // The second launch brings up the running app's main window.
  const cb = run.slice(first, run.indexOf('}));', first));
  assert.match(cb, /get_webview_window\("main"\)/);
  assert.match(cb, /reveal_main\(/);
});

test('the installer hooks are wired in and exist', () => {
  const hooks = conf.bundle.windows.nsis.installerHooks;
  assert.equal(hooks, './windows/installer-hooks.nsh');
  assert.ok(existsSync(url('src-tauri/windows/installer-hooks.nsh')));
});

test('the hooks and the app use the same Run value name, kept from ATMOS', () => {
  const nsh = read('src-tauri/windows/installer-hooks.nsh');
  assert.match(autostart, /pub const RUN_VALUE: &str = "ATMOS";/);
  assert.match(nsh, /!define SKYPAW_RUNVALUE "ATMOS"/);
  // Old install: its uninstall entry and install-dir record (publisher ATMOS).
  assert.match(nsh, /Uninstall\\ATMOS"/);
  assert.match(nsh, /!define SKYPAW_OLD_MANUPRODUCTKEY "Software\\ATMOS\\ATMOS"/);
  // Silent old uninstall (keeps app data), never a recursive delete of a folder.
  assert.match(nsh, /uninstall\.exe" \/S _\?=\$SkypawOldDir/);
  assert.doesNotMatch(nsh, /RMDir \/r/i);
  const code = nsh.split('\n').filter(l => !l.trim().startsWith(';')).join('\n');
  assert.doesNotMatch(code, /com\.atmos\.desktop|BUNDLEID|\$APPDATA|\$LOCALAPPDATA/, 'the hooks never touch the app data folders');
  // Every hook macro Tauri supports that we define is spelled right.
  for (const m of nsh.matchAll(/^!macro (NSIS_HOOK_\w+)/gm)) {
    assert.ok(['NSIS_HOOK_PREINSTALL', 'NSIS_HOOK_POSTINSTALL', 'NSIS_HOOK_PREUNINSTALL', 'NSIS_HOOK_POSTUNINSTALL'].includes(m[1]), m[1]);
  }
});

test('autostart state is read from the Run value target, not from its mere existence', () => {
  assert.match(autostart, /run_command_starts\(&cmd, &exe\)/);
  assert.doesNotMatch(lib, /RegQueryValueExW/, 'the old existence-only check is gone from lib.rs');
});
