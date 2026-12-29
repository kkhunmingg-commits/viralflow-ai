/* ViralFlow service worker: makes the site installable and shows an offline page.
 * Pages and API calls always go to the network (they are private and change often);
 * only hashed build assets and icons are cached. Bump VERSION to drop old caches. */
const VERSION = "vf-v3";
const OFFLINE = "/offline.html";

/* 29 Dec: the website on the owner's PC sits behind a slow relay that drops a request now and then. A lost GET is asked
 * again before the page misses its script or font. An answer with an error status is an answer: not asked again. */
async function fetchAgain(request) {
  for (const wait of [300, 1200]) {
    try { return await fetch(request.clone()); } catch { await new Promise((done) => setTimeout(done, wait)); }
  }
  return fetch(request);
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((cache) => cache.addAll([OFFLINE, "/icons/vf-icon-192.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key !== VERSION).map((key) => caches.delete(key))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  if (request.mode === "navigate") {
    event.respondWith(fetchAgain(request).catch(() => caches.match(OFFLINE)));
    return;
  }
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(caches.match(request).then((hit) => hit || fetchAgain(request).then((response) => {
      if (response.ok) { const copy = response.clone(); caches.open(VERSION).then((cache) => cache.put(request, copy)); }
      return response;
    })));
  }
});
