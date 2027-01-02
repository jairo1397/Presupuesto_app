// Abre al instante desde la copia local y se actualiza en segundo plano.
const CACHE = 'presupuesto-v12';
// El lector de capturas pesa unos 6 MB: se guarda aparte al usarlo por primera vez y no se vuelve a bajar en cada versión.
const OCR = 'kipu-ocr-1';
const FILES = ['./', 'app.css', 'app.js', 'captura.js', 'cloud.js', 'firebase-config.js',
  'vendor/firebase-app.js', 'vendor/firebase-auth.js', 'vendor/firebase-firestore-lite.js', 'iconos.js', 'inter.woff2', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/maskable-512.png'];
self.addEventListener('install', e => {
  self.skipWaiting();
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))));
});
self.addEventListener('activate', e => e.waitUntil(
  caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('presupuesto-') && k !== CACHE).map(k => caches.delete(k)))).then(() => clients.claim())));
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || !e.request.url.startsWith(self.registration.scope)) return;
  // El widget se descarga siempre desde la red, para no entregar una versión antigua.
  if (new URL(e.request.url).pathname.includes('/descargas/')) return;
  if (new URL(e.request.url).pathname.includes('/vendor/ocr/')) {
    return e.respondWith(caches.open(OCR).then(async c => {
      const hit = await c.match(e.request.url);
      if (hit) return hit;
      const r = await fetch(e.request);
      if (r.ok) await c.put(e.request.url, r.clone());
      return r;
    }));
  }
  const key = e.request.mode === 'navigate' ? self.registration.scope : e.request.url;
  const fresh = caches.open(CACHE).then(async c => {
    const r = await fetch(key, { cache: 'no-cache' });
    if (r.ok) await c.put(key, r.clone());
    return r;
  });
  e.waitUntil(fresh.catch(() => {}));
  e.respondWith(caches.open(CACHE).then(c => c.match(key)).then(hit => hit || fresh));
});
