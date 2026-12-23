// Content-Security-Policy for the built pages (used by vite.config.ts, tested in src/csp.test.ts).
import { createHash } from 'node:crypto';

/** sha256 source expressions for every inline <script> (no src) in the page. */
export function inlineScriptHashes(html: string): string[] {
  return [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
    // The HTML parser turns CRLF (and lone CR) into LF before the browser hashes a script.
    .map(m => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n'), 'utf8').digest('base64')}'`);
}

/** Only this site's own files; inline scripts by hash; inline styles allowed (the CSS is inlined). */
export function contentSecurityPolicy(html: string): string {
  return [
    "default-src 'self'",
    `script-src 'self' ${inlineScriptHashes(html).join(' ')}`.trim(),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
  ].join('; ');
}
