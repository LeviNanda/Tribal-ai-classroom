/* Tribal AI Classroom service worker: app-shell caching.
 * Caches static assets and pages only. API responses, tokens and student
 * data are NEVER cached. Full offline lesson downloads + sync queue are not
 * implemented yet (see FINAL_IMPLEMENTATION_REPORT.md). */
// Bump this version whenever the frontend is rebuilt/redeployed. A constant
// name + cache-first assets can pin browsers to a previous build whose hashed
// chunks no longer exist on the server (blank/broken page, dead login link).
const CACHE = 'tribal-ai-shell-v2';

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Never cache API data, auth or uploaded covers.
  if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/covers/')) return;

  if (request.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const fresh = await fetch(request);
        const cache = await caches.open(CACHE);
        cache.put('/index.html', fresh.clone());
        return fresh;
      } catch {
        return (await caches.match('/index.html')) || Response.error();
      }
    })());
    return;
  }

  // HTML/JS/CSS: network-first (fallback to cache offline) so a redeploy is
  // picked up immediately instead of serving a stale build from cache.
  // Images/fonts stay cache-first for speed.
  const isAppCode = /\.(?:html|js|css)$/.test(url.pathname);
  event.respondWith((async () => {
    if (isAppCode) {
      try {
        const fresh = await fetch(request);
        if (fresh.ok) {
          const cache = await caches.open(CACHE);
          cache.put(request, fresh.clone());
        }
        return fresh;
      } catch {
        return (await caches.match(request)) || Response.error();
      }
    }
    const cached = await caches.match(request);
    if (cached) return cached;
    const fresh = await fetch(request);
    if (fresh.ok) {
      const cache = await caches.open(CACHE);
      cache.put(request, fresh.clone());
    }
    return fresh;
  })());
});
