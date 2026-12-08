// Service worker: permite instalar la app y usarla sin internet.
// Al publicar cambios, sube el número de VERSION para que los celulares se actualicen.
const VERSION = 'despensa-v2';
const SHELL = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'categories.js',
  'vendor/p2p.js',
  'manifest.json',
  'icons/icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const sameOrigin = url.origin === self.location.origin;
  const isFont = /fonts\.(googleapis|gstatic)\.com$/.test(url.hostname);
  if (!sameOrigin && !isFont) return; // conexiones de sincronización y demás: directo a la red

  // Primero la red (así siempre ves la última versión); sin conexión, la copia guardada
  e.respondWith(
    caches.open(VERSION).then(async (cache) => {
      const key = req.mode === 'navigate' ? 'index.html' : req;
      const fromCache = () => cache.match(key, { ignoreSearch: req.mode === 'navigate' });
      const network = fetch(req).then((res) => {
        if (res.ok || res.type === 'opaque') cache.put(key, res.clone());
        return res;
      });
      // si la red tarda más de 3 s y hay copia guardada, se usa la copia
      const timeout = new Promise((resolve) => setTimeout(() => fromCache().then((c) => c && resolve(c)), 3000));
      try {
        return await Promise.race([network, timeout]);
      } catch {
        return (await fromCache()) || Response.error();
      }
    })
  );
});

// Al tocar una notificación, abrir la app
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  e.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      const c = list.find((w) => 'focus' in w);
      return c ? c.focus() : self.clients.openWindow('./');
    })
  );
});
