// Ravi Sweets PWA Service Worker with Auto-Update Mechanism
const CACHE_NAME = 'ravi-sweets-cache-v3';

// Assets to precache immediately on install
const PRECACHE_ASSETS = [
  '/',
  '/manifest.json',
  '/logo.png',
  '/icon-192x192.png',
  '/icon-512x512.png',
  '/icon-maskable.png',
  '/apple-touch-icon.png',
  '/favicon.png',
];

// Install Event: Cache essential shell and activate immediately
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(PRECACHE_ASSETS).catch((err) => {
        console.warn('PWA precache warning:', err);
      });
    })
  );
  // Force active immediately without waiting for existing clients to close
  self.skipWaiting();
});

// Activate Event: Clean up outdated caches and take control of all open tabs
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => {
      return self.clients.claim();
    })
  );
});

// Fetch Event: Network-first for pages and API calls, cache-first for static assets
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  // Ignore non-GET and chrome-extension / non-http requests
  if (request.method !== 'GET' || !url.protocol.startsWith('http')) {
    return;
  }

  // Let Next.js handle JS/CSS chunks, RSC payloads, and API routes directly without SW caching
  if (
    url.pathname.startsWith('/_next/') ||
    url.pathname.startsWith('/api/') ||
    url.searchParams.has('_rsc')
  ) {
    return;
  }

  // Navigation requests: Network-first with no-store so UI updates appear immediately
  const isStaticMedia =
    /\.(png|jpg|jpeg|webp|svg|ico|woff2?|ttf)$/i.test(url.pathname) ||
    url.pathname === '/manifest.json';

  if (request.mode === 'navigate' || !isStaticMedia) {
    event.respondWith(
      fetch(request, { cache: 'no-store' })
        .then((networkResponse) => {
          if (networkResponse.status === 200 && request.mode === 'navigate') {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(() => {
          return caches.match(request).then((cached) => {
            return cached || (request.mode === 'navigate' ? caches.match('/') : undefined);
          });
        })
    );
    return;
  }

  // Static Media Assets (images, fonts, icons)
  event.respondWith(
    caches.match(request).then((cachedResponse) => {
      const fetchPromise = fetch(request)
        .then((networkResponse) => {
          if (networkResponse.status === 200) {
            const clone = networkResponse.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return networkResponse;
        })
        .catch(() => cachedResponse);

      // Return cached immediately if available, else await network
      return cachedResponse || fetchPromise;
    })
  );
});

// Listen for message from client to skip waiting
self.addEventListener('message', (event) => {
  if (event.data && (event.data === 'SKIP_WAITING' || event.data.type === 'SKIP_WAITING')) {
    self.skipWaiting();
  }
});

