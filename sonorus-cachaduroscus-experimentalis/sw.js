// Service worker de la app Sonorus: guarda la interfaz para que abra rápido.
// Siempre intenta primero la red (así las actualizaciones aparecen solas)
// y usa lo guardado solo si no hay conexión. No toca VDO.Ninja ni Supabase.
const CACHE = "sonorus-v1";
const SHELL = [
  "./", "./index.html", "./sala.css", "./sala.js", "./app.js", "./config.js", "./vdo-tema.css",
  "./foro/", "./foro/index.html", "./foro/foro.css", "./foro/foro.js",
  "./app/icon-192.png", "./app/icon-512.png", "./app/criatura.png", "./manifest.webmanifest",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).catch(() => {}));
  self.skipWaiting();
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});

self.addEventListener("fetch", (e) => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== location.origin || !url.pathname.startsWith(new URL(self.registration.scope).pathname)) return;
  e.respondWith(
    fetch(req).then((res) => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true }).then((r) => r || caches.match("./index.html")))
  );
});
