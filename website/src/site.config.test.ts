// Download URL strategy and HTML tokens. Run with: npm run web:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { SITE, windowsDownloadUrl, macDownloadUrl, checksumsUrl, resolveRepo, resolveSiteUrl, fillTokens, htmlTokens, downloadHost, type SiteConfig } from './site.config.ts';

// Tests start from an unset repo and site URL, so they don't depend on the owner's real values in SITE.
const cfg = (over: Partial<SiteConfig> = {}): SiteConfig => ({ ...SITE, github: { owner: 'OWNER', repo: 'REPO' }, siteUrl: '', ...over });

test('the shipped config points at the public site repository', () => {
  assert.deepEqual(SITE.github, { owner: 'mariogoooo4-ctrl', repo: 'skypaw' });
  assert.equal(windowsDownloadUrl(SITE), 'https://github.com/mariogoooo4-ctrl/skypaw/releases/latest/download/Skypaw-Setup.exe');
  assert.equal(macDownloadUrl(SITE), 'https://github.com/mariogoooo4-ctrl/skypaw/releases/latest/download/Skypaw-Mac.dmg');
  assert.equal(checksumsUrl(SITE), 'https://github.com/mariogoooo4-ctrl/skypaw/releases/latest/download/SHA256SUMS.txt');
});

test('Mac download: latest-release asset with the exact name, local disk image while the repo is a placeholder', () => {
  assert.equal(SITE.macAsset, 'Skypaw-Mac.dmg');
  assert.equal(macDownloadUrl(cfg()), 'downloads/Skypaw-Mac.dmg');
  assert.equal(macDownloadUrl(cfg({ github: { owner: 'octo', repo: 'skypaw' } })),
    'https://github.com/octo/skypaw/releases/latest/download/Skypaw-Mac.dmg');
  assert.equal(macDownloadUrl(cfg(), { SKYPAW_GITHUB_REPOSITORY: 'someone/site' }),
    'https://github.com/someone/site/releases/latest/download/Skypaw-Mac.dmg');
  // The Windows override (a mirror for the .exe) does not move the Mac file.
  assert.equal(macDownloadUrl(cfg({ windowsUrlOverride: 'https://dl.example.org/Skypaw-Setup.exe', github: { owner: 'octo', repo: 'skypaw' } })),
    'https://github.com/octo/skypaw/releases/latest/download/Skypaw-Mac.dmg');
});

test('checksums link: the release SHA256SUMS.txt, or a local copy', () => {
  assert.equal(checksumsUrl(cfg({ github: { owner: 'octo', repo: 'skypaw' } })), 'https://github.com/octo/skypaw/releases/latest/download/SHA256SUMS.txt');
  assert.equal(checksumsUrl(cfg()), 'downloads/SHA256SUMS.txt');
});

test('placeholder OWNER/REPO falls back to the local setup file', () => {
  assert.equal(windowsDownloadUrl(cfg({ github: { owner: 'OWNER', repo: 'REPO' } })), 'downloads/Skypaw-Setup.exe');
});

test('a real repo uses the latest-release asset URL with the exact asset name', () => {
  assert.equal(windowsDownloadUrl(cfg({ github: { owner: 'octo', repo: 'skypaw' } })),
    'https://github.com/octo/skypaw/releases/latest/download/Skypaw-Setup.exe');
});

test('the Pages workflow can supply the repo through the environment; config wins', () => {
  const env = { SKYPAW_GITHUB_REPOSITORY: 'someone/skypaw-site' };
  assert.deepEqual(resolveRepo(cfg(), env), { owner: 'someone', repo: 'skypaw-site' });
  assert.deepEqual(resolveRepo(cfg({ github: { owner: 'octo', repo: 'skypaw' } }), env), { owner: 'octo', repo: 'skypaw' });
  assert.equal(resolveRepo(cfg(), { SKYPAW_GITHUB_REPOSITORY: 'bad value' }), null);
});

test('an explicit override wins over everything', () => {
  assert.equal(windowsDownloadUrl(cfg({ windowsUrlOverride: 'https://dl.example.org/Skypaw-Setup.exe', github: { owner: 'octo', repo: 'skypaw' } })),
    'https://dl.example.org/Skypaw-Setup.exe');
});

test('tokens are filled and escaped; unknown tokens stay', () => {
  const t = htmlTokens(cfg({ legalName: 'A & B <Ltd>' }));
  assert.equal(fillTokens('<p>%SKYPAW_LEGAL_NAME% %SKYPAW_NOPE%</p>', t), '<p>A &amp; B &lt;Ltd&gt; %SKYPAW_NOPE%</p>');
  assert.match(t.SHA256, /^[0-9a-f]{64}$/);
  assert.equal(t.SIZE, '94 MB');
  assert.equal(t.MAC_ASSET, 'Skypaw-Mac.dmg');
  assert.equal(t.MAC_URL, 'downloads/Skypaw-Mac.dmg');
  assert.equal(t.MAC_MIN_OS, 'macOS 11');
  assert.equal(t.CHECKSUMS_URL, 'downloads/SHA256SUMS.txt');
  assert.ok(!('MAC_MAILTO' in t), 'the Mac waiting-list mailto is gone');
  assert.equal(downloadHost('https://github.com/a/b/releases/latest/download/x.exe'), 'GitHub');
  assert.equal(downloadHost('downloads/Skypaw-Setup.exe'), 'this website');
});

test('the site URL comes from the config, else from the Pages workflow, and must be http(s)', () => {
  assert.equal(resolveSiteUrl(cfg()), '');
  assert.equal(resolveSiteUrl(cfg(), { SKYPAW_SITE_URL: 'https://octo.github.io/skypaw/' }), 'https://octo.github.io/skypaw');
  assert.equal(resolveSiteUrl(cfg({ siteUrl: 'https://skypaw.app' }), { SKYPAW_SITE_URL: 'https://octo.github.io/skypaw' }), 'https://skypaw.app');
  assert.equal(resolveSiteUrl(cfg(), { SKYPAW_SITE_URL: 'javascript:alert(1)' }), '');
  assert.equal(htmlTokens(cfg(), { SKYPAW_SITE_URL: 'https://octo.github.io/skypaw' }).SITE_URL, 'https://octo.github.io/skypaw');
});

// The public pages: every %SKYPAW_*% token they use is known, and the Mac is a real download now.
const PAGES = ['index.html', 'privacy.html', '404.html'];
const page = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

test('every token in the public pages is filled', () => {
  const tokens = htmlTokens(SITE);
  for (const f of PAGES) {
    const filled = fillTokens(page(f), tokens);
    assert.deepEqual(filled.match(/%SKYPAW_[A-Z0-9_]+%/g) ?? [], [], f);
  }
});

test('the public pages offer a Mac download, not a waiting list', () => {
  for (const f of PAGES) assert.doesNotMatch(page(f), /coming soon|tell me when/i, f);
  const html = page('index.html');
  const macLinks = html.match(/<a [^>]*data-dl="mac"[^>]*>/g) ?? [];
  assert.ok(macLinks.length >= 4, 'top bar, hero, final call and "download it again"');
  for (const a of macLinks) {
    assert.match(a, /href="%SKYPAW_MAC_URL%"/, a);
    assert.match(a, /download="%SKYPAW_MAC_ASSET%"/, a);
  }
  assert.equal((html.match(/Download for Mac \(beta\)/g) ?? []).length, 3, 'top bar, hero and final call');
  assert.match(html, /id="mac-panel"[\s\S]*Open Anyway/);
});
