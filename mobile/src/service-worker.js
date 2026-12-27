const GRACE_CACHE = 'workbench-mobile-grace-assets';
const cachedPaths = new Set(PRECACHE);
const networkOnlyPaths = new Set([
  '/api/web-search',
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

function isExpectedAssetType(path, response) {
  if (!response || !response.ok) return false;
  const ct = (response.headers.get('content-type') || '').toLowerCase();
  if (path === '/' || path.endsWith('.html')) return ct.includes('text/html');
  if (path.endsWith('.css')) return ct.includes('text/css');
  if (path.endsWith('.js') || path.endsWith('.mjs')) {
    return ct.includes('javascript') || ct.includes('ecmascript');
  }
  if (path.endsWith('.wasm')) return ct.includes('wasm') || ct.includes('octet-stream');
  if (path.endsWith('.svg')) return ct.includes('image/svg');
  if (path.endsWith('.png')) return ct.includes('image/png');
  if (path.endsWith('.webmanifest') || path.endsWith('.json')) {
    return ct.includes('json') || ct.includes('manifest');
  }
  return !ct.includes('text/html');
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        await Promise.all(
          PRECACHE.map(async (path) => {
            const response = await fetch(new Request(path, { cache: 'reload', redirect: 'error' }));
            if (!isExpectedAssetType(path, response)) {
              throw new Error(
                `Invalid precache response for ${path}: ${response.status} ${response.headers.get('content-type') || ''}`,
              );
            }
            await cache.put(path, response);
          }),
        );
      } catch (cause) {
        await caches.delete(CACHE).catch(() => {});
        throw cause;
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const keys = await caches.keys();
      const staleKeys = keys.filter(
        (key) => key.startsWith('workbench-mobile-') && key !== CACHE && key !== GRACE_CACHE,
      );
      if (staleKeys.length) {
        try {
          await caches.delete(GRACE_CACHE);
          const grace = await caches.open(GRACE_CACHE);
          for (const key of staleKeys) {
            const oldCache = await caches.open(key);
            const entries = await oldCache.keys();
            for (const req of entries) {
              const pathname = new URL(req.url).pathname;
              if (!pathname.startsWith('/assets/') || cachedPaths.has(pathname)) continue;
              const hit = await oldCache.match(req);
              if (hit && isExpectedAssetType(pathname, hit)) {
                await grace.put(pathname, hit);
              }
            }
          }
        } catch {}
      }
      await Promise.all(staleKeys.map((key) => caches.delete(key)));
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
        // The active worker owns a complete, versioned shell. The next worker updates it atomically.
        const cache = await caches.open(CACHE);
        const shell = await cache.match('/');
        if (shell && isExpectedAssetType('/', shell) && url.pathname === '/') return shell;
        try {
          const response = await fetch(request, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
          if (response.status < 500) return response;
        } catch {}
        return shell ?? Response.error();
      })(),
    );
    return;
  }
  const path = url.pathname;
  if (!cachedPaths.has(path) && !path.startsWith('/assets/')) return;

  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      const hit = await cache.match(path);
      if (hit && isExpectedAssetType(path, hit)) return hit;
      if (path.startsWith('/assets/')) {
        const grace = await caches.open(GRACE_CACHE);
        const graceHit = await grace.match(path);
        if (graceHit && isExpectedAssetType(path, graceHit)) return graceHit;
      }
      const network = await fetch(request);
      if (path.startsWith('/assets/') && !isExpectedAssetType(path, network)) {
        return new Response('Asset mismatch', {
          status: 404,
          headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      return network;
    })(),
  );
});


self.addEventListener('push', event=>{
 const raw=event.data?.text()||'打开提醒中心'
 let packet
 try{packet=JSON.parse(raw)}catch{}
 const {owner,kind,id,count}=packet||{}
 const data={owner,kind,id,type:'reminders',slot:packet?.slot,itemTitle:packet?.itemTitle,trigger:packet?.trigger,version:packet?.version}
 const notify=self.registration.showNotification(packet?.title||'Local Workbench',{
 ...(packet?.point&&packet?.version&&self.Notification?.maxActions>0?{actions:[{action:'complete-point',title:'标记完成'},{action:'later-point',title:'10 分钟后'}].slice(0,self.Notification.maxActions)}:{}),
 body:packet?.body||raw,tag:id?'workbench-'+kind+'-'+id:'workbench-reminders',data
 })
 const badge=Number.isSafeInteger(count)&&self.navigator.setAppBadge?(count?self.navigator.setAppBadge(count):self.navigator.clearAppBadge()).catch(()=>{}):null
 event.waitUntil(Promise.all([notify,badge]))
})
self.addEventListener('notificationclick',event=>{
 event.notification.close()
 event.waitUntil((async()=>{
 const [client]=await self.clients.matchAll({type:'window'})
 const data={...event.notification.data,action:event.action}
 let ticket=''
 if(!client&&data.action&&data.version){
   try{
     const box=await caches.open('wb-clicks')
     const nonce=crypto.randomUUID()
     await box.put('/reminder-click',Response.json({nonce,data,created:Date.now()}))
     ticket=nonce
   }catch{}
 }
 const route=data?.owner?'&'+new URLSearchParams({owner:data.owner,kind:data.kind||'',id:data.id||'',ticket}):''
 if(!client)return self.clients.openWindow('/#/?reminders'+route)
 await client.focus()
 client.postMessage(data?.owner?data:'reminders')
 })())
})
