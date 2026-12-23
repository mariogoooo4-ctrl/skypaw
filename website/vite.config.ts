// Static Skypaw website: plain HTML + CSS + TypeScript modules, no runtime framework.
// Build: npm run web:build  → website/dist/   Dev: npm run web:dev
import { defineConfig, type Plugin } from 'vite';
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { SITE, htmlTokens, fillTokens, resolveSiteUrl } from './src/site.config.ts';
import { contentSecurityPolicy } from './csp.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
// The public pages. lab.html and wireframe.html are internal: served by the dev server,
// built only with SKYPAW_INTERNAL=1 (never deployed by the Pages workflow).
const PUBLIC_PAGES = ['index', '404', 'privacy'];
const internal = process.env.SKYPAW_INTERNAL === '1';
const pages = Object.fromEntries(
  readdirSync(root).filter(f => f.endsWith('.html')).map(f => f.replace(/\.html$/, ''))
    .filter(name => internal || PUBLIC_PAGES.includes(name))
    .map(name => [name, resolve(root, `${name}.html`)]),
);

/** Writes site.config.ts values (download URL, version, hash, email…) into the HTML as %SKYPAW_*% tokens. */
function siteTokens(): Plugin {
  const tokens = htmlTokens(SITE, process.env);
  return {
    name: 'skypaw-site-tokens',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        let out = fillTokens(html, tokens);
        // With a public site URL: canonical link, og:url and an absolute og:image (social cards need one).
        const base = resolveSiteUrl(SITE, process.env);
        if (base) {
          const page = ctx.filename.replace(/\\/g, '/').split('/').pop() ?? 'index.html';
          const url = `${base}/${page === 'index.html' ? '' : page}`;
          out = out
            .replace('<meta property="og:image" content="img/', `<meta property="og:image" content="${base}/img/`)
            .replace('</title>', `</title>\n  <link rel="canonical" href="${url}">\n  <meta property="og:url" content="${url}">`);
        }
        return out;
      },
    },
  };
}

/**
 * Inlines the page's own stylesheet into <head> (critical CSS, one less render-blocking request),
 * then drops the CSS file from the output once every page has it inlined.
 */
function inlineCss(): Plugin {
  const inlined = new Set<string>(), linked = new Set<string>();
  return {
    name: 'skypaw-inline-css',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html, ctx) {
        const bundle = ctx.bundle;
        if (!bundle) return html;
        return html.replace(/<link rel="stylesheet"[^>]*href="\.\/(assets\/[^"]+\.css)"[^>]*>/g, (tag, file: string) => {
          const asset = bundle[file];
          if (!asset || asset.type !== 'asset') return tag;
          const css = typeof asset.source === 'string' ? asset.source : new TextDecoder().decode(asset.source);
          if (/url\(/.test(css)) { linked.add(file); return tag; }   // relative urls would break when inlined
          inlined.add(file);
          return `<style>${css}</style>`;
        });
      },
    },
    generateBundle(_opts, bundle) {
      for (const file of inlined) if (!linked.has(file)) delete bundle[file];
    },
  };
}

/**
 * Content-Security-Policy as a <meta> tag (GitHub Pages can't send headers), with a sha256 hash for
 * each inline script, so nothing but this site's own files can run (BRIEF H-2).
 * frame-ancestors can't be set from a meta tag.
 */
function csp(): Plugin {
  return {
    name: 'skypaw-csp',
    apply: 'build',
    enforce: 'post',
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        const policy = contentSecurityPolicy(html);
        return html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta http-equiv="Content-Security-Policy" content="${policy}">`);
      },
    },
  };
}

export default defineConfig({
  root,
  base: './',                       // relative URLs: dist/ works from any folder or host path
  publicDir: 'public',
  appType: 'mpa',
  plugins: [siteTokens(), inlineCss(), csp()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,              // run tools/stage_download.py after building
    target: 'es2020',
    assetsInlineLimit: 0,
    sourcemap: false,
    modulePreload: { polyfill: false },
    rollupOptions: { input: pages },
  },
  server: { port: 5190, strictPort: true, host: '127.0.0.1' },
  preview: { port: 5191, strictPort: true, host: '127.0.0.1' },
});
