// Offline cache. Bump VERSION whenever you deploy changes.
const VERSION = 'palisiksa-v2';
const FILES = ['./', 'index.html', 'styles.css', 'manifest.webmanifest', 'icon.svg', 'icon-180.png', 'icon-192.png', 'icon-512.png',
  'vendor/qrcode.js', 'js/app.js', 'js/curriculum.js', 'js/translit.js', 'js/sync.js',
  'fonts/noto-serif-thai-latin-400-normal.woff2', 'fonts/noto-serif-thai-latin-600-normal.woff2', 'fonts/noto-serif-thai-latin-ext-400-normal.woff2', 'fonts/noto-serif-thai-latin-ext-600-normal.woff2', 'fonts/noto-serif-thai-thai-400-normal.woff2', 'fonts/noto-serif-thai-thai-600-normal.woff2', 'fonts/sarabun-latin-400-normal.woff2', 'fonts/sarabun-latin-600-normal.woff2', 'fonts/sarabun-latin-ext-400-normal.woff2', 'fonts/sarabun-latin-ext-600-normal.woff2', 'fonts/sarabun-thai-400-normal.woff2', 'fonts/sarabun-thai-600-normal.woff2'];
self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(FILES)).then(() => self.skipWaiting())));
self.addEventListener('activate', e => e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', e => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return; // never touch Gemini calls
  // network-first so updates show up, cache fallback for offline
  e.respondWith(fetch(e.request).then(r => { const copy = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copy)); return r; })
    .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html'))));
});
