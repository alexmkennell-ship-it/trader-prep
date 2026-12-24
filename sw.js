// Only cache the app shell. Market data and personal requests use the network.
const CACHE = 'trader-prep-v106';
const ASSETS = [
  './', './index.html', './manifest.webmanifest', './icon-192.png',
  './icon-512.png', './favicon-32.png', './theme.css', './style.css', './main.js', './market.js', './journal.js'
];
const shell = new Set(ASSETS.map(path => new URL(path, self.registration.scope).href));

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS.map(path => new Request(new URL(path, self.registration.scope), {cache: 'reload'})))).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => /^trader-prep-v\d+$/.test(key) && key !== CACHE)
      .map(key => caches.delete(key))
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (req.mode === 'navigate') url.search = '';
  if (!shell.has(url.href)) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (req.mode === 'navigate') {
      try {
        const response = await fetch(req);
        if (response.ok) return response;
        return (await cache.match(url.href)) || response;
      } catch {
        return (await cache.match(url.href)) || Response.error();
      }
    }
    return (await cache.match(req)) || fetch(req);
  })());
});

self.addEventListener('message', event => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});
