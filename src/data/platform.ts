/**
 * Platform wording (macOS port, design/MACOS_PORT.md). The app is the same on Windows and
 * macOS; only the words that name the operating system, its taskbar / menu bar and its
 * login-start setting differ. The Windows strings are the 1.0 strings, unchanged (including
 * the giveBackFailed toast, whose apostrophe was mis-encoded in 1.0 and is kept byte for byte
 * so this port does not change the Windows UI; fix it separately).
 *
 * The platform is read from the WebView's navigator: WKWebView on a Mac reports "MacIntel"
 * (Apple silicon too) and a "Macintosh" user agent; WebView2 reports "Win32".
 */

export type Platform = 'windows' | 'mac';

interface NavigatorLike { platform?: string; userAgent?: string }

export function detectPlatform(nav: NavigatorLike | undefined | null): Platform {
  const p = nav?.platform ?? '';
  const ua = nav?.userAgent ?? '';
  return /^Mac/i.test(p) || /Macintosh|Mac OS X/.test(ua) ? 'mac' : 'windows';
}

export interface PlatformText {
  /** The system's name in sentences ("Windows didn’t let me …"). */
  os: string;
  /** The login-start switch (Settings, last onboarding step). */
  startupLabel: string;
  startupHint: string;
  startupError: string;
  /** Whether the onboarding box starts ticked (a Mac app does not open at login unless asked). */
  startupDefaultOn: boolean;
  giveBackLabel: string;
  giveBackTitle: string;
  giveBackDone: string;
  giveBackFailed: string;
  applyFailed: (why: string) => string;
  layerRefused: string;
  aboutVersion: string;
  aboutUpdates: string;
  noDisplays: string;
  /** Onboarding step 3: where the icon lives, and the mock bar drawn under the mascot. */
  trayWait: string;
  trayHint: string;
  trayBar: 'taskbar' | 'menubar';
}

export const PLATFORM_TEXT: Record<Platform, PlatformText> = {
  windows: {
    os: 'Windows',
    startupLabel: 'Start Skypaw with Windows',
    startupHint: 'Your look comes back when you sign in',
    startupError: 'Windows did not accept the change. Try again.',
    startupDefaultOn: true,
    giveBackLabel: 'Give the desktop back to Windows',
    giveBackTitle: 'Your Windows wallpaper comes back; your looks stay here',
    giveBackDone: 'Your Windows wallpaper is back',
    giveBackFailed: 'Windows didnâ€™t let me give the desktop back. Try again?',
    applyFailed: why => `Windows didn’t let me change the wallpaper (${why}). Try again?`,
    layerRefused: 'Windows did not accept the desktop layer.',
    aboutVersion: 'for Windows',
    aboutUpdates: 'Install a newer setup over this one',
    noDisplays: 'Windows did not report any. Skypaw uses your main display.',
    trayWait: 'I’ll wait in the tray, down here.',
    trayHint: 'Click me there to open Skypaw, or right-click for Pause and Next look.',
    trayBar: 'taskbar',
  },
  mac: {
    os: 'macOS',
    startupLabel: 'Open Skypaw at login',
    startupHint: 'Your look comes back when you log in',
    startupError: 'macOS did not accept the change. Move Skypaw to your Applications folder and try again.',
    startupDefaultOn: false,
    giveBackLabel: 'Give the desktop back to macOS',
    giveBackTitle: 'Your Mac wallpaper comes back; your looks stay here',
    giveBackDone: 'Your Mac wallpaper is back',
    giveBackFailed: 'macOS didn’t let me give the desktop back. Try again?',
    applyFailed: why => `macOS didn’t let me change the wallpaper (${why}). Try again?`,
    layerRefused: 'macOS did not accept the desktop layer.',
    aboutVersion: 'for Mac',
    aboutUpdates: 'Drag a newer Skypaw into Applications to replace this one',
    noDisplays: 'macOS did not report any. Skypaw uses your main display.',
    trayWait: 'I’ll wait in the menu bar, up here.',
    trayHint: 'Click me there for Open Skypaw, Pause and Next look.',
    trayBar: 'menubar',
  },
};

export const PLATFORM: Platform = detectPlatform(typeof navigator === 'undefined' ? undefined : navigator);
export const IS_MAC = PLATFORM === 'mac';
/** The wording for the platform the app runs on. */
export const TEXT: PlatformText = PLATFORM_TEXT[PLATFORM];
