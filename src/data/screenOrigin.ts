/**
 * Where this window's top-left corner is on the screen, in CSS px, in the frame of the Rust
 * cursor poll (top-left origin of the primary screen, y down).
 *
 * WebView2 (Windows) reports window.screenLeft / screenTop that way. WebKit on macOS reports
 * screenTop from the BOTTOM of the primary screen (AppKit coordinates): the full-screen overlay
 * at the very top reads screenTop = 768 on a 768-point screen (lab/mac, macOS 15). Subtracting
 * that put every cursor sample a screen height above the snow, so sweeping and snowballs never
 * happened on a Mac. The overlay and the desktop layer always sit on the primary screen, whose
 * height is window.screen.height.
 */
import { IS_MAC } from './platform.ts';

export function originFrom(screenLeft: number, screenTop: number, screenHeight: number, mac: boolean): { x: number; y: number } {
  return mac ? { x: screenLeft, y: screenHeight - screenTop } : { x: screenLeft, y: screenTop };
}

export function windowOrigin(): { x: number; y: number } {
  return originFrom(window.screenLeft, window.screenTop, window.screen.height, IS_MAC);
}
