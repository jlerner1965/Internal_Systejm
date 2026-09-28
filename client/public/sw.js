// The app, installed: on a phone's home screen or a computer's dock it opens
// like an app. This worker steps in only when the network is gone, to say so.
// It keeps no copy of the pages or the data, so a new release is never stuck
// behind an old one, and nothing of the business sits on the device.

// A new name makes browsers fetch the offline page again — change it whenever
// offline/index.html changes.
const CACHE = 'aragocor-offline-v2';
// A directory's index: served as it is by Cloudflare and by Express alike,
// where /offline.html is redirected — and a browser will not show a
// redirected response in place of a page.
const OFFLINE = '/offline/';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    // Kept as a fresh response of its own, so nothing about how it was
    // fetched (a redirect on the way, say) travels with it.
    const res = await fetch(OFFLINE, { cache: 'no-store' });
    if (!res.ok) throw new Error(`The offline page answered ${res.status}`); // tried again on the next visit
    const page = new Response(await res.blob(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
    await (await caches.open(CACHE)).put(OFFLINE, page);
    await self.skipWaiting();
  })());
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
