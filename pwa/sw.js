/*
 * Service worker de las dos apps. Solo guarda el "cascarón" (páginas, código y tipografías);
 * los datos de Firebase nunca pasan por aquí.
 * Las páginas se piden siempre primero a internet, así cada publicación se ve al abrir la app.
 */
const CACHE = 'cpv-__VERSION__';
const ARCHIVOS = ['__ARCHIVOS__'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches
      .keys()
      .then((ks) => Promise.all(ks.filter((k) => k.startsWith('cpv-') && k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

async function guardar(req, res) {
  // las hojas de estilo de Google llegan como respuesta "opaque"
  if (res.ok || res.type === 'opaque') {
    const copia = res.clone();
    const c = await caches.open(CACHE);
    await c.put(req, copia).catch(() => {});
  }
  return res;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (req.mode === 'navigate') {
    e.respondWith(
      fetch(req)
        .then((r) => guardar(req, r))
        .catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || Response.error())),
    );
    return;
  }

  const propio = url.origin === location.origin && url.pathname.includes('/assets/');
  const fuente = url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com';
  if (propio || fuente) e.respondWith(caches.match(req).then((r) => r || fetch(req).then((x) => guardar(req, x))));
});
