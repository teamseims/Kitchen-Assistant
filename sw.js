// Offline support: the app's own files are served from the cache and refreshed in the background.
// Bump VERSION when files are added or renamed.
const VERSION = 'koekken-v2';
const ASSETS = [
  './',
  'index.html',
  'css/app.css',
  'css/kogebog.css',
  'fonts/eb-garamond-latin-400-normal.woff2',
  'fonts/eb-garamond-latin-400-italic.woff2',
  'fonts/eb-garamond-latin-500-normal.woff2',
  'fonts/eb-garamond-latin-600-normal.woff2',
  'fonts/eb-garamond-latin-600-italic.woff2',
  'fonts/eb-garamond-latin-700-normal.woff2',
  'fonts/caveat-latin-500-normal.woff2',
  'fonts/caveat-latin-700-normal.woff2',
  'js/app.js',
  'js/util.js',
  'js/model.js',
  'js/parse.js',
  'js/clock.js',
  'js/sound.js',
  'js/sample.js',
  'js/instruction.js',
  'js/config.js',
  'manifest.webmanifest',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(
    caches
      .open(VERSION)
      .then((c) => c.addAll(ASSETS))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== self.location.origin) return;
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const hit = await cache.match(req, { ignoreSearch: true });
      const net = fetch(req)
        .then((res) => {
          if (res.ok) cache.put(req, res.clone());
          return res;
        })
        .catch(() => hit);
      return hit || net;
    }),
  );
});
