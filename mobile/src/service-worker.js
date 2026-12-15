const cachedPaths = new Set(PRECACHE);
const networkOnlyPaths = new Set([
  '/auth/callback',
  '/security-check',
  '/security-check.html',
  '/security-check.js',
  '/privacy.html',
  '/privacy',
  '/terms.html',
  '/terms',
  '/beta.html',
  '/beta',
  '/site-info.css',
]);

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
  if (networkOnlyPaths.has(url.pathname)) return;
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


self.addEventListener('push', event=>{
 const raw=event.data?.text()||'打开提醒中心'
 let packet
 try{packet=JSON.parse(raw)}catch{}
 const {owner,kind,id,count}=packet||{}
 const data={owner,kind,id,type:'reminders'}
 const notify=self.registration.showNotification(packet?.title||'Local Workbench',{
 body:packet?.body||raw,tag:id?'workbench-'+kind+'-'+id:'workbench-reminders',data
 })
 const badge=Number.isSafeInteger(count)&&self.navigator.setAppBadge?(count?self.navigator.setAppBadge(count):self.navigator.clearAppBadge()).catch(()=>{}):null
 event.waitUntil(Promise.all([notify,badge]))
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 event.waitUntil((async()=>{
 const [client]=await self.clients.matchAll({type:'window'})
 const data=event.notification.data
 const route=data?.owner?'&'+new URLSearchParams({owner:data.owner,kind:data.kind||'',id:data.id||''}):''
 if(!client)return self.clients.openWindow('/#/?reminders'+route)
 await client.focus()
 client.postMessage(data?.owner?data:'reminders')
 })())
})
