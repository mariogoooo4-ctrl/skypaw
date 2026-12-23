/**
 * macOS port — the platform wording (src/data/platform.ts, design/MACOS_PORT.md): the Windows
 * words stay the 1.0 words, the Mac words name the Mac's own places and never Windows.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectPlatform, PLATFORM_TEXT } from './platform.ts';

test('platform: WKWebView on a Mac is "mac", WebView2 and unknown are "windows"', () => {
  assert.equal(detectPlatform({ platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15' }), 'mac');
  assert.equal(detectPlatform({ platform: '', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)' }), 'mac');
  assert.equal(detectPlatform({ platform: 'Win32', userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/131.0' }), 'windows');
  assert.equal(detectPlatform({}), 'windows');
  assert.equal(detectPlatform(undefined), 'windows');
});

test('platform: the Windows words are unchanged', () => {
  const w = PLATFORM_TEXT.windows;
  assert.equal(w.startupLabel, 'Start Skypaw with Windows');
  assert.equal(w.startupHint, 'Your look comes back when you sign in');
  assert.equal(w.startupError, 'Windows did not accept the change. Try again.');
  assert.equal(w.startupDefaultOn, true);
  assert.equal(w.giveBackLabel, 'Give the desktop back to Windows');
  assert.equal(w.giveBackTitle, 'Your Windows wallpaper comes back; your looks stay here');
  assert.equal(w.giveBackDone, 'Your Windows wallpaper is back');
  assert.equal(w.applyFailed('x'), 'Windows didn’t let me change the wallpaper (x). Try again?');
  assert.equal(w.layerRefused, 'Windows did not accept the desktop layer.');
  assert.equal(w.aboutVersion, 'for Windows');
  assert.equal(w.aboutUpdates, 'Install a newer setup over this one');
  assert.equal(w.noDisplays, 'Windows did not report any. Skypaw uses your main display.');
  assert.equal(w.trayWait, 'I’ll wait in the tray, down here.');
  assert.equal(w.trayHint, 'Click me there to open Skypaw, or right-click for Pause and Next look.');
  assert.equal(w.trayBar, 'taskbar');
});

test('platform: the Mac words never say Windows, tray or taskbar, and login start is off by default', () => {
  const m = PLATFORM_TEXT.mac;
  assert.deepEqual(Object.keys(m).sort(), Object.keys(PLATFORM_TEXT.windows).sort());
  for (const [k, v] of Object.entries(m)) {
    const text = typeof v === 'function' ? v('x') : String(v);
    assert.ok(!/Windows|tray|taskbar|right-click|sign in/.test(text), `${k}: ${text}`);
  }
  assert.equal(m.startupDefaultOn, false);
  assert.equal(m.startupLabel, 'Open Skypaw at login');
  assert.equal(m.trayBar, 'menubar');
});
