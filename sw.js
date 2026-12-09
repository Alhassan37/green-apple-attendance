// Service worker: keeps the app working with no internet and sends queued records later.
// Paths are relative so the site works from any folder (e.g. GitHub Pages /green-apple-attendance/).
importScripts('config.js', 'sync.js');
const CACHE = 'ga-att-v3';
const SHELL = [
  './', 'index.html', 'app.js', 'config.js', 'sync.js', 'style.css', 'manifest.json', 'logo.svg',
  'vendor/jsQR.js', 'vendor/qrcode.js', 'kiosk.html', 'kiosk.js',
];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  const url = new URL(req.url);
  if (req.method !== 'GET') return;
  const sameOrigin = url.origin === location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return; // database calls go straight to the network
  // Stale-while-revalidate: answer from cache at once (works offline), refresh in background.
  e.respondWith(caches.open(CACHE).then(async cache => {
    const cached = await cache.match(req, { ignoreSearch: req.mode === 'navigate' });
    const network = fetch(req).then(resp => {
      if (resp.ok || resp.type === 'opaque') cache.put(req, resp.clone());
      return resp;
    }).catch(() => cached);
    return cached || network;
  }));
});

self.addEventListener('sync', e => {
  if (e.tag === 'ga-sync') e.waitUntil(gaSync());
});
self.addEventListener('message', e => {
  if (e.data === 'sync') e.waitUntil(gaSync().catch(() => {}));
});
