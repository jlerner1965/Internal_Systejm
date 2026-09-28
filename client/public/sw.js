// The app, installed: on a phone's home screen or a computer's dock it opens
// like an app. This worker steps in only when the network is gone, to say so.
// It keeps no copy of the pages or the data, so a new release is never stuck
// behind an old one, and nothing of the business sits on the device.
// A new name makes browsers fetch the offline page again — change it whenever
// offline.html changes.
const CACHE = 'aragocor-offline-v1';
const OFFLINE = '/offline.html';

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.add(OFFLINE)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

// Pages only: try the network; with none, the offline page. Everything else —
// the app's files, the API — goes straight to the network as usual.
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return;
  event.respondWith(fetch(event.request).catch(() => caches.match(OFFLINE)));
});
