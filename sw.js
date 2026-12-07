// Offline cache for the app shell.
const CACHE = 'reel-studio-v4';
const FILES = ['./', 'index.html', 'app.js', 'render.js', 'analysis.js', 'pixelfont.js', 'store.js', 'splitter.js', 'manifest.webmanifest',
  'model.js', 'split-worker.js', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/icon-maskable-512.png'];
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES))); self.skipWaiting(); });
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE).map(k => caches.delete(k)))));
  self.clients.claim();
});
// Cross-origin isolation headers let the splitter use several CPU cores (SharedArrayBuffer).
function isolate(r) {
  if (!r || r.status === 0 || r.type === 'opaque') return r;
  const h = new Headers(r.headers);
  h.set('Cross-Origin-Opener-Policy', 'same-origin');
  h.set('Cross-Origin-Embedder-Policy', 'credentialless');
  h.set('Cross-Origin-Resource-Policy', 'same-origin');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}
// network first so updates show up, cache as fallback when offline.
// The splitter model pieces are big and stored separately by the app, so they are not cached here.
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.includes('/models/')) return;
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return isolate(r);
  }).catch(() => caches.match(e.request).then(isolate)));
});
