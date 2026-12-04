const CACHE_NAME = 'yoshop-v143';
const isGitHubPreview = self.location.hostname.endsWith('.github.dev');

const APP_SHELL_URLS = [
  '/',
  '/index.html',
  '/kiosk.html',
  '/order-status.html',
  '/order-status.css',
  '/order-status.js',
  '/order-display.html',
  '/order-display.css',
  '/order-display.js',
  '/kiosk.css',
  '/kiosk.css?v=20261108-kiosk-quantity-controls-v1',
  '/kiosk.js',
  '/kiosk.js?v=20261108-kiosk-quantity-controls-v1',
  '/service-queue-display.html',
  '/service-queue-display.css?v=20261109-service-queue-v3',
  '/service-queue-display-theme.css?v=20261109-service-queue-theme-v1',
  '/service-queue-display.js?v=20261109-service-queue-v2',
  '/manifest.json',
  '/assetlinks.json',

  '/style.css',
  '/style.css?v=20261204-startup-feedback-v1',
  '/app.js',
  '/app.js?v=20261204-startup-feedback-v1',
  '/kiosk.css?v=20261109-service-ticket-v3',
  '/service-ticket-page.css?v=20261109-service-ticket-layout-v5',
  '/kiosk.js?v=20261109-service-ticket-v4',
  '/invoice-utils.mjs',
  '/business-mode-utils.mjs',
  '/clinic-utils.mjs',
  '/pharmacy-utils.mjs',
  '/water-station-utils.mjs',

  '/offline-architecture.mjs',
  '/auth-utils.mjs',
  '/audit-utils.mjs',
  '/sync-utils.mjs',
  '/theme-utils.mjs',
  '/repository-service.mjs',
  '/cloud-service.mjs',
  '/permission-utils.mjs',

  '/assets/icons/android192x192.png',
  '/assets/icons/android512x512.png',
  '/assets/icons/ios192.png',
  '/assets/icons/ios512.png',
  '/assets/icons/wind400.png',
  '/assets/icons/market.png',
  '/assets/icons/loading.svg',
  '/assets/icons/Unlocked.svg',
  '/assets/icons/wrong.svg',
  '/assets/icons/icon.png',
  '/assets/icons/Cloud.svg.svg',
  '/assets/icons/No%20Connection.svg',

  'https://cdn.jsdelivr.net/npm/chart.js',
  'https://cdn.jsdelivr.net/npm/jsbarcode@3.11.5/dist/JsBarcode.all.min.js',

  'https://www.gstatic.com/firebasejs/12.13.0/firebase-app.js',
  'https://www.gstatic.com/firebasejs/12.13.0/firebase-analytics.js',
  'https://www.gstatic.com/firebasejs/12.13.0/firebase-firestore.js',
  'https://www.gstatic.com/firebasejs/12.13.0/firebase-storage.js',
  'https://www.gstatic.com/firebasejs/12.13.0/firebase-auth.js',
  'https://www.gstatic.com/firebasejs/12.13.0/firebase-functions.js',
  'https://www.gstatic.com/firebasejs/12.13.0/firebase-messaging.js'
];

const OPTIONAL_LIBRARY_URLS = new Set([
  'https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js',
  'https://unpkg.com/html5-qrcode',
  'https://unpkg.com/peerjs@1.5.2/dist/peerjs.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js'
]);

const QUERYLESS_APP_PATHS = new Set([
  '/',
  '/index.html',
  '/kiosk.html',
  '/order-status.html',
  '/order-status.css',
  '/order-status.js',
  '/order-display.html',
  '/order-display.css',
  '/order-display.js',
  '/kiosk.css',
  '/kiosk.js',
  '/manifest.json',
  '/assetlinks.json',
  '/app.js',
  '/invoice-utils.mjs',
  '/business-mode-utils.mjs',
  '/clinic-utils.mjs',
  '/pharmacy-utils.mjs',
  '/water-station-utils.mjs',
  '/style.css',
  '/offline-architecture.mjs',
  '/auth-utils.mjs',
  '/audit-utils.mjs',
  '/sync-utils.mjs',
  '/theme-utils.mjs',
  '/repository-service.mjs',
  '/cloud-service.mjs',
  '/permission-utils.mjs'
]);

const STATIC_APP_PATHS = new Set(
  APP_SHELL_URLS
    .filter((url) => url.startsWith('/'))
    .map((url) => new URL(url, self.location.origin).pathname)
);
const STATIC_EXTERNAL_APP_URLS = new Set(
  APP_SHELL_URLS
    .filter((url) => !url.startsWith('/'))
    .concat([...OPTIONAL_LIBRARY_URLS])
    .map((url) => new URL(url, self.location.origin).href)
);
const NAVIGATION_NETWORK_TIMEOUT_MS = 2500;

function getCacheKey(request) {
  const url = new URL(request.url);

  if (url.origin !== self.location.origin) {
    return request;
  }

  if (QUERYLESS_APP_PATHS.has(url.pathname)) {
    return url.pathname === '/' ? '/index.html' : url.pathname;
  }

  return request;
}

function isStaticAppRequest(request) {
  const url = new URL(request.url);
  return (url.origin === self.location.origin && STATIC_APP_PATHS.has(url.pathname)) ||
    STATIC_EXTERNAL_APP_URLS.has(url.href);
}

async function putInCache(request, response) {
  if (!response) return response;

  const cache = await caches.open(CACHE_NAME);
  const copy = response.clone();
  await cache.put(getCacheKey(request), copy);
  return response;
}

async function fetchAndCache(request) {
  const response = await fetch(request);
  if (!response || (!response.ok && response.type !== 'opaque')) {
    throw new Error(`Unable to fetch ${request.url}`);
  }
  await putInCache(request, response.clone())
    .catch((error) => console.warn('[SW] Could not cache app asset:', request.url, error));
  return response;
}

async function getOfflineResponse(request) {
  const cachedResponse = await caches.match(getCacheKey(request), { ignoreSearch: true });
  if (cachedResponse) return cachedResponse;

  if (request.mode === 'navigate') {
    return (
      await caches.match('/index.html') ||
      await caches.match('/') ||
      new Response('YoShop is offline. Open the app once while online to finish installing offline files.', {
        status: 503,
        headers: { 'Content-Type': 'text/plain' }
      })
    );
  }

  if (request.destination === 'style') {
    return new Response('', { headers: { 'Content-Type': 'text/css' } });
  }

  if (request.destination === 'script') {
    return new Response('/* Offline: script resource unavailable */', {
      status: 503,
      headers: { 'Content-Type': 'text/javascript; charset=utf-8' }
    });
  }

  if (request.destination === 'image') {
    return new Response(null, { status: 204 });
  }

  return new Response('Offline: resource not available', {
    status: 408,
    headers: { 'Content-Type': 'text/plain' }
  });
}

function fetchNavigationWithTimeout(request) {
  return Promise.race([
    fetch(request),
    new Promise((resolve) => setTimeout(() => resolve(null), NAVIGATION_NETWORK_TIMEOUT_MS))
  ]);
}

async function cacheAppShell() {
  const cache = await caches.open(CACHE_NAME);

  await Promise.allSettled(
    APP_SHELL_URLS.map((url) => {
      const request = new Request(url, { cache: 'reload' });
      return fetch(request).then((response) => {
        if (!response || (!response.ok && response.type !== 'opaque')) {
          throw new Error(`Unable to cache ${url}`);
        }

        return cache.put(getCacheKey(request), response);
      });
    })
  );
}

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(isGitHubPreview ? Promise.resolve() : cacheAppShell());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((cacheNames) => Promise.all(
        cacheNames
          .filter((cacheName) => cacheName !== CACHE_NAME)
          .map((cacheName) => caches.delete(cacheName))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const { request } = event;

  if (request.method !== 'GET') return;
  if (isGitHubPreview) return;

  if (
    request.url.includes('fiveserver.js') ||
    request.url.includes('livereload.js') ||
    request.url.startsWith('chrome-extension:')
  ) {
    return;
  }

  if (request.mode === 'navigate') {
    const networkResponse = fetchNavigationWithTimeout(request)
      .then((response) => {
        if (!response || (!response.ok && response.type !== 'opaque')) {
          throw new Error('Navigation request failed');
        }
        return putInCache(request, response.clone());
      })
      .catch(() => null);

    event.waitUntil(networkResponse.then(() => undefined));
    event.respondWith(networkResponse.then((response) => response || getOfflineResponse(request)));
    return;
  }

  if (isStaticAppRequest(request)) {
    const cachedResponse = caches.match(getCacheKey(request), { ignoreSearch: true });
    const networkUpdate = fetchAndCache(request).catch(() => null);

    event.waitUntil(networkUpdate.then(() => undefined));
    event.respondWith(
      cachedResponse.then((cached) => cached || networkUpdate)
        .then((response) => response || getOfflineResponse(request))
    );
    return;
  }

  event.respondWith(
    fetch(request)
      .then((networkResponse) => {
        if (!networkResponse || (!networkResponse.ok && networkResponse.type !== 'opaque')) {
          throw new Error('Network error');
        }
        putInCache(request, networkResponse.clone()).catch(() => { });
        return networkResponse;
      })
      .catch(() => getOfflineResponse(request))
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('push', (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (error) {
    payload = {notification: {body: event.data?.text() || 'A new kiosk request is waiting for staff.'}};
  }
  const notification = payload.notification || {};
  const data = payload.data || {};
  event.waitUntil(self.registration.showNotification(notification.title || 'YoShop order alert', {
    body: notification.body || 'A new kiosk request is waiting for staff.',
    icon: '/assets/icons/icon.png',
    tag: data.type === 'kiosk-order' ? 'kiosk-attention' : 'kiosk-order-alert',
    data
  }));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const clientsList = await self.clients.matchAll({type: 'window', includeUncontrolled: true});
    const appClient = clientsList.find(client => new URL(client.url).origin === self.location.origin);
    if (appClient) {
      await appClient.focus();
      appClient.postMessage({type: 'OPEN_KIOSK_ORDERS'});
    } else {
      await self.clients.openWindow('/index.html#kioskMenuTab');
    }
  })());
});
