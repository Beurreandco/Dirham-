import { defineConfig, type Plugin } from 'vite';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const OUT_DIR = '../coach';

/**
 * Writes sw.js into the build output with the exact list of emitted files, so the
 * home-screen (PWA) install works offline and picks up new builds automatically.
 */
function serviceWorker(): Plugin {
  let root = '';
  return {
    name: 'sable-service-worker',
    apply: 'build',
    configResolved(config) { root = resolve(config.root, config.build.outDir); },
    closeBundle() {
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const name of readdirSync(dir)) {
          const full = join(dir, name);
          if (statSync(full).isDirectory()) walk(full);
          else files.push(relative(root, full).split('\\').join('/'));
        }
      };
      walk(root);
      const list = files.filter((f) => f !== 'sw.js' && !f.endsWith('.map') && f !== 'README.md').sort();
      const hash = createHash('sha256');
      for (const f of list) hash.update(f).update(readFileSync(join(root, f)));
      const version = hash.digest('hex').slice(0, 12);
      const sw = `/* Sable service worker — generated at build time. Caches the app shell for offline use. */
const VERSION = 'sable-${version}';
const FILES = ${JSON.stringify(['./', ...list])};
self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('sable-') && k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  const url = new URL(e.request.url);
  if (url.origin !== location.origin) return;
  if (e.request.mode === 'navigate') {
    // Network first for the page itself so a new build shows up as soon as there is a connection.
    e.respondWith(
      fetch(e.request)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => {
              c.put('./', copy);
              // Another app on this site may have cleared the cache: fill it again while there is a connection.
              c.keys().then((keys) => { if (keys.length < FILES.length) c.addAll(FILES).catch(() => {}); });
            });
          }
          return res;
        })
        .catch(() => caches.match('./', { cacheName: VERSION }).then((hit) => hit || caches.match('index.html'))),
    );
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return res;
    })),
  );
});
`;
      writeFileSync(join(root, 'sw.js'), sw);
    },
  };
}

/**
 * `vite build --mode artifact` makes the copy that runs inside Claude: no service worker, no
 * manifest or icons (the viewer ignores them), just the page and its assets.
 */
function artifactPage(): Plugin {
  return {
    name: 'sable-artifact-page',
    transformIndexHtml(html) {
      return html
        .replace(/^<link rel="(?:manifest|apple-touch-icon|icon)"[^>]*>\n/gm, '')
        .replace(/^<meta name="(?:apple-mobile-web-app[a-z-]*|mobile-web-app-capable|theme-color)"[^>]*>\n/gm, '');
    },
  };
}

export default defineConfig(({ mode }) => {
  const artifact = mode === 'artifact';
  return {
    base: './',
    oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
    publicDir: artifact ? false : 'public',
    plugins: [artifact ? artifactPage() : serviceWorker()],
    build: {
      // The Claude copy never lands in ../coach, whatever the command line says: a build there would wipe the home-screen app's icons and service worker.
      outDir: artifact ? 'dist-claude' : OUT_DIR,
      emptyOutDir: true,
      // Write syntax that older iPhones understand (back to Safari 14). The default output uses newer
      // forms, such as ranged media queries, which they skip, and the phone-size rules go with them.
      target: ['es2020', 'safari14', 'chrome87', 'firefox78', 'edge88'],
      assetsDir: 'assets',
      assetsInlineLimit: 0,
      cssCodeSplit: false,
      sourcemap: false,
      chunkSizeWarningLimit: 2000,
    },
  };
});
