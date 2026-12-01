const cachedPaths = new Set(PRECACHE);

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      await cache.addAll(
        PRECACHE.map((path) => new Request(path, { cache: 'reload', redirect: 'error' })),
      );
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      await Promise.all(
        keys
          .filter((key) => key.startsWith('workbench-mobile-') && key !== CACHE)
          .map((key) => caches.delete(key)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (url.pathname === '/auth/callback') return;
  if (request.mode === 'navigate') {
    event.respondWith(
      (async () => {
        try {
          const response = await fetch(request, {
            cache: 'no-store',
            signal: AbortSignal.timeout(4000),
          });
          if (response.status < 500) return response;
        } catch {
          // A cached release is available on slow or disconnected networks.
        }
        // Cloudflare redirects /index.html. Cache the direct root response for offline navigation.
        const cache = await caches.open(CACHE);
        return (await cache.match('/')) ?? Response.error();
      })(),
    );
    return;
  }
  const path = url.pathname;
  if (!cachedPaths.has(path)) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      return (await cache.match(path)) ?? fetch(request);
    })(),
  );
});
