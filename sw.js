// Service worker: guarda la app completa en caché para usarla sin conexión.
// Al publicar una versión nueva, subí VERSION: el navegador baja la nueva
// versión en segundo plano y la app ofrece "Actualizar".
const VERSION = 'v1.19.0';
const CACHE = `portal-viajes-${VERSION}`;

const APP_SHELL = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/app.js',
  './js/db.js',
  './js/repo.js',
  './js/ui.js',
  './js/utils.js',
  './js/directions.js',
  './js/money.js',
  './js/worldmap.js',
  './js/land-data.js',
  './js/views/map.js',
  './js/config.js',
  './js/sync.js',
  './js/bridge.js',
  './vendor/d3.min.js',
  './js/views/trips.js',
  './js/views/destinations.js',
  './js/views/route.js',
  './js/views/budget.js',
  './js/budget.js',
  './js/spending.js',
  './js/docs.js',
  './js/views/stays.js',
  './js/views/transfers.js',
  './js/views/activities.js',
  './js/views/itinerary.js',
  './js/views/logs.js',
  './js/views/expenses.js',
  './js/views/bookings.js',
  './js/views/checklist.js',
  './fonts/Barlow-Regular.woff',
  './fonts/Barlow-Medium.woff',
  './fonts/Barlow-SemiBold.woff',
  './fonts/BarlowCondensed-SemiBold.woff',
  './fonts/BarlowCondensed-Bold.woff',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
];

self.addEventListener('install', (event) => {
  // cache: 'reload' evita guardar copias viejas del caché HTTP del navegador.
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' })))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('portal-viajes-') && k !== CACHE && k !== 'portal-viajes-map').map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'SKIP_WAITING') self.skipWaiting();
});

// Cache-first para los archivos de la app; red como respaldo.
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Contornos del mapa desde jsDelivr: se guardan la primera vez para usarlos sin conexión.
  if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.includes('/world-atlas@')) {
    event.respondWith(caches.open('portal-viajes-map').then(async (c) => {
      const hit = await c.match(req);
      if (hit) return hit;
      const res = await fetch(req);
      if (res.ok || res.type === 'opaque') c.put(req, res.clone());
      return res;
    }));
    return;
  }
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(req, copy));
        }
        return res;
      }).catch(() => req.mode === 'navigate' ? caches.match('./index.html') : Response.error());
    })
  );
});
