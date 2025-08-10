// Eenvoudige service worker voor offline gebruik
const CACHE = "vochtvrij-cache-v1";
const OFFLINE_URLS = [
  "/",
  "/index.html",
  "/manifest.json"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE)
      .then((cache) => cache.addAll(OFFLINE_URLS))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

// Network-first, fallback naar cache, en bij totaal falen val terug op index.html
self.addEventListener("fetch", (event) => {
  event.respondWith(
    fetch(event.request)
      .then((resp) => {
        const clone = resp.clone();
        caches.open(CACHE).then((cache) => cache.put(event.request, clone));
        return resp;
      })
      .catch(() =>
        caches.match(event.request).then((r) => r || caches.match("/index.html"))
      )
  );
});
