/* Sable service worker — generated at build time. Caches the app shell for offline use. */
const VERSION = 'sable-557d33fd8a5f';
const FILES = ["./","assets/fraunces-latin-ext-full-italic-B8-t4Nou.woff2","assets/fraunces-latin-ext-full-normal-YHFkNujK.woff2","assets/fraunces-latin-full-italic-D2JnYqd-.woff2","assets/fraunces-latin-full-normal-CFFu7zhK.woff2","assets/index-D1gBAunc.js","assets/jost-latin-ext-wght-normal-BDUtSsKd.woff2","assets/jost-latin-wght-normal-ObQm3Zd1.woff2","assets/style-DD1kNL6E.css","icons/icon-180.png","icons/icon-192.png","icons/icon-512.png","icons/icon.svg","index.html","manifest.webmanifest"];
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
