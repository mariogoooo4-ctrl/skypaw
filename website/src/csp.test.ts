// Content-Security-Policy hashes. Run with: npm run web:test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { contentSecurityPolicy, inlineScriptHashes } from '../csp.ts';

const sha = (s: string) => `'sha256-${createHash('sha256').update(s, 'utf8').digest('base64')}'`;

test('inline scripts are hashed in the LF form the browser sees, src scripts are skipped', () => {
  const html = '<script>\r\n  var a = 1;\r\n</script><script type="module" src="./x.js"></script><noscript>x</noscript>';
  assert.deepEqual(inlineScriptHashes(html), [sha('\n  var a = 1;\n')]);
});

test('the policy allows only this site, by hash for inline scripts', () => {
  const p = contentSecurityPolicy('<script>go()</script>');
  assert.match(p, /^default-src 'self'; script-src 'self' 'sha256-[A-Za-z0-9+/=]+'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/);
  assert.ok(!/script-src[^;]*unsafe-inline/.test(p));
});

test('every public page gets a hash for each of its inline scripts', () => {
  for (const page of ['index.html', '404.html', 'privacy.html']) {
    const html = readFileSync(new URL(`../${page}`, import.meta.url), 'utf8');
    const inline = (html.match(/<script(?![^>]*\bsrc=)[^>]*>/g) ?? []).length;
    assert.equal(inlineScriptHashes(html).length, inline, page);
  }
});
