// Offline support. Raise VERSION with every release so devices fetch the new files.
const VERSION = 'likho-3';
const CORE = ['./', 'index.html', 'manifest.webmanifest', 'css/app.css', 'icons/icon-180.png', 'icons/icon-512.png',
  'js/main.js', 'js/library.js', 'js/editor.js', 'js/ink.js', 'js/ui.js', 'js/db.js', 'js/pdf.js', 'js/files.js', 'js/audio.js', 'js/native.js',
  'vendor/perfect-freehand.js', 'vendor/fflate.js', 'vendor/pdf-lib.js', 'vendor/pdfjs/pdf.js', 'vendor/pdfjs/pdf.worker.js',
  'vendor/pdfjs/wasm/openjpeg.wasm', 'vendor/pdfjs/wasm/jbig2.wasm', 'vendor/pdfjs/wasm/qcms_bg.wasm'];

self.addEventListener('install', e => e.waitUntil(caches.open(VERSION).then(c => c.addAll(CORE.map(u => new Request(u, { cache: 'reload' }))))));
self.addEventListener('activate', e => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('likho-') && k !== VERSION) await caches.delete(k);
  await self.clients.claim();
})()));
self.addEventListener('message', e => { if (e.data === 'go') self.skipWaiting(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith((async () => {
    const c = await caches.open(VERSION), hit = await c.match(e.request, { ignoreSearch: true });
    if (hit) return hit;
    const r = await fetch(e.request);
    if (r.ok) c.put(e.request, r.clone()); // PDF fonts and character maps, kept once used
    return r;
  })());
});
