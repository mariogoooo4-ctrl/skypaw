/**
 * TASK 052 — stability guards (source level; the behaviour itself is verified at
 * runtime on the release build, see TASK_052_DELIVERY_REPORT.md).
 *
 * 1. A minimized main window is hidden from WebView2 like the tray: WebView2 does
 *    not hide the page on minimize, so the Effects previews kept animating
 *    (~34 % of one core minimized vs ~19 % in the tray, measured).
 * 2. Listener / timer hygiene of the long-lived windows: every subscription made
 *    in an effect is released by its cleanup (duplicate listeners were the risk
 *    for repeated hide/show and scene switching).
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p: string) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');

test('minimize: the main window becomes hidden to WebView2 and visible again on restore', () => {
  const lib = read('src-tauri/src/lib.rs');
  const handler = lib.slice(lib.indexOf('.on_window_event('), lib.indexOf('.invoke_handler('));
  assert.ok(handler.length > 0, 'window event handler found');
  assert.match(handler, /WindowEvent::Resized/, 'resize / minimize transitions handled');
  assert.match(handler, /is_minimized\(\)/, 'minimized state read from the window');
  assert.match(handler, /MAIN_MINIMIZED\.swap/, 'acts on transitions only (Resized also fires during drags)');
  assert.match(handler, /if minimized \{ set_webview_visible\(&win, false\); \}/, 'minimize hides the page');
  assert.match(handler, /set_webview_visible\(&win, true\)/, 'restore shows the page');
  assert.match(handler, /is_visible\(\)/, 'restore does not reveal a window that is in the tray');
  // The tray path is unchanged.
  assert.match(handler, /CloseRequested[\s\S]*prevent_close\(\)[\s\S]*window\.hide\(\)[\s\S]*set_webview_visible\(&win, false\)/);
});

test('hygiene: window listeners, intervals and Tauri subscriptions are released by their effects', () => {
  const files = [
    'src/App.tsx', 'src/pages/OverlayView.tsx', 'src/pages/DesktopView.tsx', 'src/pages/QuickControlsView.tsx',
    'src/components/SnowCanvas.tsx', 'src/components/RainCanvas.tsx', 'src/components/AutumnLeavesCanvas.tsx',
    'src/components/DesktopRain.tsx', 'src/components/DesktopAmbient.tsx', 'src/components/WeatherTimeWidget.tsx',
  ];
  for (const f of files) {
    const s = read(f);
    const count = (re: RegExp) => (s.match(re) ?? []).length;
    // >=: a listener that re-subscribes (DesktopView's DPR media query) removes before it adds.
    assert.ok(count(/removeEventListener\(/g) >= count(/addEventListener\(/g), `${f}: every addEventListener has a removeEventListener`);
    assert.ok(count(/clearInterval\(/g) >= count(/setInterval\(/g), `${f}: every setInterval has a clearInterval`);
    // Tauri listen() resolves asynchronously: the unlisten must also run when cleanup came first.
    if (/\blisten(<[^>]*>)?\(/.test(s)) assert.match(s, /if \(disposed\) fn\(\); else unlisten = fn;/, `${f}: StrictMode-safe unlisten`);
  }
});
