/**
 * Skypaw website configuration: the ONE place for names, wording and links.
 *
 * The build (vite.config.ts) reads this file and writes the values into the HTML, so
 * every link works without JavaScript. The page scripts read them back from the DOM.
 * Change a value here, then run `npm run web:build`.
 *
 * Owner TODOs are marked "TODO-owner". See website/README.md.
 */
import release from './release.json' with { type: 'json' };
import { formatSize } from './download.ts';

export interface SiteConfig {
  product: string;
  /** Price wording on the page (eyebrow, FAQ). */
  price: string;
  /** Inbox for the footer contact link and the Mac beta feedback link. */
  contactEmail: string;
  /** Name in the footer copyright line. */
  legalName: string;
  /** GitHub repository that hosts the releases and Pages. "OWNER/REPO" means not set yet. */
  github: { owner: string; repo: string };
  /** Exact asset name attached to every GitHub Release. Keep it stable so old links keep working. */
  windowsAsset: string;
  /** Relative download used when GitHub is not set (a local folder copy; `npm run web:stage` puts the exe there). */
  localDownload: string;
  /** Optional: force a download URL (object storage, a mirror). Empty = use the strategy below. */
  windowsUrlOverride: string;
  /** Exact Mac asset name on every GitHub Release (a universal disk image). Keep it stable too. */
  macAsset: string;
  /** Relative Mac download used when GitHub is not set (a local folder copy). */
  macLocalDownload: string;
  /** Checksums file published next to both downloads on every GitHub Release. */
  checksumsAsset: string;
  /** Public site URL for og:url / canonical / absolute og:image. Empty = SKYPAW_SITE_URL from the environment, or left out. */
  siteUrl: string;
}

export const SITE: SiteConfig = {
  product: 'Skypaw',
  // Owner confirmed 2026-12-23: Skypaw is a free app.
  price: 'Free',
  // TODO-owner: a real inbox you read (BRIEF §8.3).
  contactEmail: 'hello@example.com',
  // TODO-owner: legal name for the footer (and the code-signing certificate).
  legalName: 'Skypaw',
  // Public website repository; its Releases hold Skypaw-Setup.exe and Skypaw-Mac.dmg (owner's usual account).
  github: { owner: 'mariogoooo4-ctrl', repo: 'skypaw' },
  windowsAsset: 'Skypaw-Setup.exe',
  localDownload: 'downloads/Skypaw-Setup.exe',
  windowsUrlOverride: '',
  macAsset: 'Skypaw-Mac.dmg',
  macLocalDownload: 'downloads/Skypaw-Mac.dmg',
  checksumsAsset: 'SHA256SUMS.txt',
  siteUrl: 'https://mariogoooo4-ctrl.github.io/skypaw/',
};

export const isPlaceholderRepo = (g: { owner: string; repo: string }): boolean =>
  !g.owner || !g.repo || g.owner === 'OWNER' || g.repo === 'REPO' || !/^[\w.-]+$/.test(g.owner) || !/^[\w.-]+$/.test(g.repo);

/**
 * The GitHub repo to use: the config value when set, otherwise `OWNER/REPO` from the
 * environment (SKYPAW_GITHUB_REPOSITORY, set by the Pages workflow to github.repository).
 */
export function resolveRepo(cfg: SiteConfig, env: Record<string, string | undefined> = {}): { owner: string; repo: string } | null {
  if (!isPlaceholderRepo(cfg.github)) return cfg.github;
  const fromEnv = (env.SKYPAW_GITHUB_REPOSITORY ?? '').trim().split('/');
  if (fromEnv.length === 2) {
    const g = { owner: fromEnv[0], repo: fromEnv[1] };
    if (!isPlaceholderRepo(g)) return g;
  }
  return null;
}

/**
 * Windows download URL strategy:
 *   1. windowsUrlOverride, when set;
 *   2. https://github.com/OWNER/REPO/releases/latest/download/Skypaw-Setup.exe, when the repo is known;
 *   3. the relative downloads/Skypaw-Setup.exe (local folder copy, `npm run web:stage`).
 */
export function windowsDownloadUrl(cfg: SiteConfig, env: Record<string, string | undefined> = {}): string {
  if (cfg.windowsUrlOverride.trim()) return cfg.windowsUrlOverride.trim();
  return latestAssetUrl(cfg, env, cfg.windowsAsset) ?? cfg.localDownload;
}

/** https://github.com/OWNER/REPO/releases/latest/download/<asset>, or null while the repo is a placeholder. */
function latestAssetUrl(cfg: SiteConfig, env: Record<string, string | undefined>, asset: string): string | null {
  const repo = resolveRepo(cfg, env);
  return repo ? `https://github.com/${repo.owner}/${repo.repo}/releases/latest/download/${encodeURIComponent(asset)}` : null;
}

/**
 * Mac download URL strategy (no override: the Mac file only ever comes from the release):
 *   1. https://github.com/OWNER/REPO/releases/latest/download/Skypaw-Mac.dmg, when the repo is known;
 *   2. the relative downloads/Skypaw-Mac.dmg (local folder copy).
 */
export function macDownloadUrl(cfg: SiteConfig, env: Record<string, string | undefined> = {}): string {
  return latestAssetUrl(cfg, env, cfg.macAsset) ?? cfg.macLocalDownload;
}

/**
 * The release's SHA256SUMS.txt: the authoritative hashes for both downloads (the size and hash in
 * release.json describe one staged build and go stale with each CI release).
 * Falls back to downloads/SHA256SUMS.txt next to a local copy.
 */
export function checksumsUrl(cfg: SiteConfig, env: Record<string, string | undefined> = {}): string {
  return latestAssetUrl(cfg, env, cfg.checksumsAsset) ?? `downloads/${cfg.checksumsAsset}`;
}

/**
 * Public site URL (no trailing slash): the config value, otherwise SKYPAW_SITE_URL from the
 * environment (the Pages workflow sets it to the Pages URL), otherwise '' (left out).
 * Social cards need it: og:image must be an absolute URL.
 */
export function resolveSiteUrl(cfg: SiteConfig, env: Record<string, string | undefined> = {}): string {
  const url = (cfg.siteUrl.trim() || (env.SKYPAW_SITE_URL ?? '').trim()).replace(/\/+$/, '');
  return /^https?:\/\/[^\s"<>]+$/.test(url) ? url : '';
}

/** Who serves the download (for the privacy page). */
export function downloadHost(url: string): string {
  if (/^https:\/\/github\.com\//.test(url)) return 'GitHub';
  const m = /^https?:\/\/([^/]+)/.exec(url);
  return m ? m[1] : 'this website';
}

/** Every %SKYPAW_*% token the HTML pages may use. */
export function htmlTokens(cfg: SiteConfig = SITE, env: Record<string, string | undefined> = {}): Record<string, string> {
  const url = windowsDownloadUrl(cfg, env);
  const repo = resolveRepo(cfg, env);
  return {
    PRODUCT: cfg.product,
    PRICE: cfg.price,
    EMAIL: cfg.contactEmail,
    LEGAL_NAME: cfg.legalName,
    YEAR: String(new Date().getFullYear()),
    DOWNLOAD_URL: url,
    DOWNLOAD_HOST: downloadHost(url),
    ASSET: cfg.windowsAsset,
    VERSION: release.version,
    SIZE: formatSize(release.windows.sizeBytes),
    BYTES: String(release.windows.sizeBytes),
    SHA256: release.windows.sha256,
    MAC_URL: macDownloadUrl(cfg, env),
    MAC_ASSET: cfg.macAsset,
    MAC_MIN_OS: release.mac.minOs,
    CHECKSUMS_URL: checksumsUrl(cfg, env),
    CHECKSUMS_ASSET: cfg.checksumsAsset,
    REPO_URL: repo ? `https://github.com/${repo.owner}/${repo.repo}` : '',
    RELEASES_URL: repo ? `https://github.com/${repo.owner}/${repo.repo}/releases` : '',
    SITE_URL: resolveSiteUrl(cfg, env),
  };
}

/** Replace %SKYPAW_NAME% tokens (HTML-escaped). Unknown tokens are left as they are. */
export function fillTokens(html: string, tokens: Record<string, string>): string {
  const esc = (v: string) => v.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  return html.replace(/%SKYPAW_([A-Z0-9_]+)%/g, (m, k: string) => (k in tokens ? esc(tokens[k]) : m));
}
