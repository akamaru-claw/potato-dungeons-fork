// Service Worker: Spielen ohne Netz (Solo), aber jeder Deploy kommt sofort an.
// - HTML: immer zuerst Netz (no-store), Cache nur als Notfall
// - /v/<build>/…: unveränderlich, Cache zuerst (neuer Build = neuer Pfad)
// - /assets/…: Cache zuerst, im Hintergrund aktualisieren
const BUILD = new URL(self.location.href).searchParams.get('b') || 'dev';
const CACHE = 'pd2-' + BUILD;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('pd2-') && k !== CACHE && k !== 'pd2-assets') await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname === '/ws' || url.pathname === '/healthz') return;
  if (e.request.mode === 'navigate' || url.pathname === '/' || url.pathname.endsWith('.html')) {
    e.respondWith((async () => {
      try {
        const r = await fetch(e.request, { cache: 'no-store' });
        const c = await caches.open(CACHE); c.put('/', r.clone());
        return r;
      } catch {
        return (await caches.match('/')) || new Response('Offline', { status: 503 });
      }
    })());
    return;
  }
  if (url.pathname.startsWith('/v/')) {
    e.respondWith((async () => {
      const c = await caches.open(CACHE);
      const hit = await c.match(e.request);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) c.put(e.request, r.clone());
      return r;
    })());
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith((async () => {
      const c = await caches.open('pd2-assets');
      const hit = await c.match(e.request);
      const net = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }).catch(() => null);
      return hit || (await net) || new Response('', { status: 504 });
    })());
  }
});
