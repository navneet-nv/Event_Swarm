// Keeps the page for the door on the phone, so that it also opens without internet. It only looks after
// /door and the files of that page. Everything else, and everything from the API, is not touched.
const CACHE = 'door-1';

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('door-') && name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

// The page says what it was made of, because these files were loaded before this program was there
self.addEventListener('message', (event) => {
  if (event.data?.type !== 'keep') return;
  const keep = caches.open(CACHE).then((cache) => cache.addAll(event.data.urls));
  event.waitUntil(keep.then(() => event.source?.postMessage({ type: 'kept' })));
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate') {
    // The newest version when there is internet, and the kept one when there is none
    event.respondWith(fetch(request).catch(() => caches.match('/door', { ignoreVary: true })));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    event.respondWith(
      caches.match(request, { ignoreVary: true }).then((kept) => kept ?? fetch(request)),
    );
  }
});
