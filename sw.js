// Pass-through service worker (no offline cache, by design — see v2-brain.md).
// Only clears legacy caches. It must NOT navigate open clients on activate:
// that forced a full reload mid-boot on every fresh install/update, doubling
// the first load. Only page navigations are proxied; everything else goes
// straight to the network without waking the worker.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});
self.addEventListener('fetch', e => {
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request));
});
