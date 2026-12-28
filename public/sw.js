const CACHE_NAME = 'dn-static-v2';

self.addEventListener('install', () => {
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((key) => key.startsWith('dn-static-')).map((key) => caches.delete(key))),
      )
      .then(() => self.registration.unregister())
      .then(() => self.clients.matchAll({ type: 'window' }))
      .then((clients) => {
        for (const client of clients) {
          client.navigate(client.url).catch(() => {});
        }
      })
      .catch(() => {}),
  );
});

self.addEventListener('fetch', () => {
  // Pass all requests straight to network so updates never serve stale white-screen chunks
});
