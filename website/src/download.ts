/**
 * Download buttons for the Skypaw website.
 *
 * The markup works without JavaScript: every download is a plain
 * <a href="…/Skypaw-Setup.exe" download> or <a href="…/Skypaw-Mac.dmg" download>. This module only
 *   1. detects the visitor's OS (navigator.userAgentData.platform where the
 *      browser has it, the user-agent string otherwise; iPadOS that reports
 *      itself as a Mac is told apart by its touch points), and
 *   2. fills in labels and picks which button is primary.
 * Pure functions are exported for tests (website/src/download.test.ts).
 */

export type OS = 'windows' | 'macos' | 'linux' | 'ios' | 'android' | 'unknown';

export interface ReleaseInfo {
  version: string;
  windows: { file: string; sizeBytes: number; sha256: string; arch?: string; minOs?: string; signed?: boolean };
  /** The Mac build: one universal disk image. Size and hash are left out until a CI release is staged. */
  mac: { available: boolean; file?: string; sizeBytes?: number; sha256?: string; arch?: string; minOs?: string;
    signed?: boolean; notarized?: boolean; beta?: boolean };
}

/** The subset of Navigator that detection reads (so tests can pass a plain object). */
export interface NavigatorLike {
  userAgent?: string;
  platform?: string;
  maxTouchPoints?: number;
  userAgentData?: { platform?: string; mobile?: boolean } | null;
}

/** Visitor OS from navigator data. Order matters: iOS and Android before their desktop cousins. */
export function detectOS(nav: NavigatorLike | null | undefined): OS {
  if (!nav) return 'unknown';
  const ua = nav.userAgent ?? '';
  const touch = nav.maxTouchPoints ?? 0;

  // 1. User-Agent Client Hints (Chromium): an exact platform name.
  const hint = nav.userAgentData?.platform?.toLowerCase().trim();
  if (hint) {
    if (hint === 'windows') return 'windows';
    if (hint === 'macos' || hint === 'mac os' || hint === 'mac os x') return 'macos';
    if (hint === 'android') return 'android';
    if (hint === 'ios' || hint === 'ipados') return 'ios';
    if (hint === 'chrome os' || hint === 'chromeos' || hint === 'linux') return 'linux';
  }

  // 2. User-agent string.
  if (/\b(iPhone|iPad|iPod)\b/.test(ua)) return 'ios';
  if (/\bWindows Phone\b/i.test(ua)) return 'unknown';   // also says "Android"; neither OS can run Skypaw
  if (/\bAndroid\b/i.test(ua)) return 'android';
  if (/\bWindows\b|\bWin64\b|\bWin32\b|\bWOW64\b/.test(ua)) return 'windows';
  if (/\bMacintosh\b|\bMac OS X\b/.test(ua)) {
    // iPadOS 13+ Safari asks for the desktop site and says "Macintosh"; real Macs have no touch screen.
    return touch > 1 ? 'ios' : 'macos';
  }
  if (/\bCrOS\b|\bLinux\b|\bX11\b/.test(ua)) return 'linux';

  // 3. Legacy navigator.platform.
  const pf = (nav.platform ?? '').toLowerCase();
  if (pf.startsWith('win')) return 'windows';
  if (pf === 'iphone' || pf === 'ipad' || pf === 'ipod') return 'ios';
  if (pf.startsWith('mac')) return touch > 1 ? 'ios' : 'macos';
  if (pf.includes('linux')) return 'linux';
  return 'unknown';
}

export type PrimaryChoice =
  | { kind: 'windows'; href: string }          // download the installer
  | { kind: 'mac-soon' }                       // macOS visitor: no Mac build in release.json
  | { kind: 'mac'; href: string }              // macOS visitor: download the disk image
  | { kind: 'desktop-only'; href: string };    // phone/tablet/Linux/unknown: Windows link, offered as secondary

const macFile = (release: ReleaseInfo): string | null => (release.mac.available && release.mac.file ? release.mac.file : null);

/** What the primary call to action should be for an OS. */
export function primaryFor(os: OS, release: ReleaseInfo): PrimaryChoice {
  if (os === 'windows') return { kind: 'windows', href: release.windows.file };
  if (os === 'macos') { const f = macFile(release); return f ? { kind: 'mac', href: f } : { kind: 'mac-soon' }; }
  return { kind: 'desktop-only', href: release.windows.file };
}

/** The other desktop download, offered as the secondary link: Mac for Windows visitors, Windows for Mac visitors. */
export function secondaryFor(os: OS, release: ReleaseInfo): { kind: 'windows' | 'mac'; href: string } | null {
  if (os === 'windows') { const f = macFile(release); return f ? { kind: 'mac', href: f } : null; }
  if (os === 'macos') return { kind: 'windows', href: release.windows.file };
  return null;
}

/** 98576816 → "94 MB" (binary megabytes, as Windows Explorer shows them). */
export function formatSize(bytes: number): string {
  if (!(bytes > 0)) return '';
  const mb = bytes / (1024 * 1024);
  return mb >= 10 ? `${Math.round(mb)} MB` : `${mb.toFixed(1)} MB`;
}

export const OS_LABELS: Readonly<Record<OS, string>> = {
  windows: 'Windows', macos: 'macOS', linux: 'Linux', ios: 'iPhone or iPad', android: 'Android', unknown: 'your device',
};

/**
 * Wire up download buttons inside `root` (progressive enhancement; the links already work).
 *
 * Markup hooks (all optional):
 *   [data-download="windows"]  <a href="downloads/Skypaw-Setup.exe" download> … </a>
 *   [data-download="mac"]      <a href="downloads/Skypaw-Mac.dmg" download> (disabled only if release.json has no Mac build)
 *   [data-download-size]       filled with "94 MB"
 *   [data-download-version]    filled with "1.0.0-rc9"
 *   [data-download-sha256]     filled with the installer's SHA-256
 *   [data-os-label]            filled with the visitor's OS name
 *   [data-os-note]             filled with a one-line note for non-Windows visitors (hidden on Windows)
 * The root gets data-os="<os>" and data-primary="<choice>" for CSS (e.g. to reorder buttons).
 */
export function initDownloads(root: ParentNode & { setAttribute?: (k: string, v: string) => void }, release: ReleaseInfo,
  nav: NavigatorLike = typeof navigator !== 'undefined' ? (navigator as unknown as NavigatorLike) : {}): { os: OS; primary: PrimaryChoice } {
  const os = detectOS(nav);
  const primary = primaryFor(os, release);
  root.setAttribute?.('data-os', os);
  root.setAttribute?.('data-primary', primary.kind);

  const all = (sel: string) => Array.from(root.querySelectorAll<HTMLElement>(sel));
  const size = formatSize(release.windows.sizeBytes);
  for (const el of all('[data-download-size]')) el.textContent = size;
  for (const el of all('[data-download-version]')) el.textContent = release.version;
  for (const el of all('[data-download-sha256]')) el.textContent = release.windows.sha256;
  for (const el of all('[data-os-label]')) el.textContent = OS_LABELS[os];

  for (const a of all('[data-download="windows"]')) {
    if (a instanceof HTMLAnchorElement) {
      a.href = release.windows.file;
      a.setAttribute('download', release.windows.file.split('/').pop() ?? '');
      a.setAttribute('type', 'application/vnd.microsoft.portable-executable');
    }
    a.dataset.primary = String(primary.kind === 'windows');
  }
  for (const el of all('[data-download="mac"]')) {
    const file = macFile(release);
    if (file && el instanceof HTMLAnchorElement) {
      el.href = file;
      el.setAttribute('download', file.split('/').pop() ?? '');
      el.removeAttribute('aria-disabled');
      delete el.dataset.soon;
    } else {
      el.setAttribute('aria-disabled', 'true');
      if (el instanceof HTMLAnchorElement) el.removeAttribute('href');
      el.dataset.soon = 'true';
    }
    el.dataset.primary = String(primary.kind === 'mac' || primary.kind === 'mac-soon');
  }
  const note = os === 'windows' ? ''
    : os === 'macos' ? (macFile(release) ? '' : 'Skypaw for Mac is not available right now. The Windows version is ready.')
      : os === 'ios' || os === 'android' ? 'Skypaw is a desktop app for Windows and Mac. Open this page on your computer to install it.'
        : os === 'linux' ? 'Skypaw runs on Windows 11 and macOS 11 or later. A Linux version is not planned yet.'
          : '';
  for (const el of all('[data-os-note]')) { el.textContent = note; el.hidden = note === ''; }
  return { os, primary };
}
