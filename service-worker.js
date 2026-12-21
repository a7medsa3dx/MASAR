
const CACHE_NAME = "teamhub-v19";

const FILES_TO_CACHE = [
  "/",
  "/index.html",
  "/manifest.json",
  "/teamhub-logo.png",
  "/teamhub-icon-192.png",
  "/teamhub-icon-512.png",
  "/apple-touch-icon.png",
  "/favicon.ico",
  "/manifest.json?v=7",
  "/teamhub-icon-192.png?v=4",
  "/teamhub-icon-512.png?v=4",
  "/teamhub-icon-maskable-192.png?v=4",
  "/teamhub-icon-maskable-512.png?v=4",
  "/apple-touch-icon.png?v=4",
  "/favicon.ico?v=4",
  "/favicon-16.png?v=4",
  "/favicon-32.png?v=4",
  "/favicon-48.png?v=4"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(FILES_TO_CACHE);
    })
  );

  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => (name.startsWith("el-lithy-group-") || name.startsWith("wanees-") || name.startsWith("teamhub-")) && name !== CACHE_NAME)
          .map((name) => caches.delete(name))
      );
    })
  );

  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);

  if (url.origin !== self.location.origin) return;
  // An invitation URL contains a short-lived token. Never cache that navigation.
  if (url.pathname === "/invite" || url.pathname === "/invite/" || url.pathname === "/platform-registry") return;

  event.respondWith(
    fetch(event.request, { cache: "no-store" })
      .then((response) => {
        if (response && response.ok) {
          const copy = response.clone();

          caches.open(CACHE_NAME).then((cache) => {
            cache.put(event.request, copy);
          });
        }

        return response;
      })
      .catch(async () => {
        const cached = await caches.match(event.request);

        if (cached) return cached;

        if (event.request.mode === "navigate") {
          return caches.match("/index.html");
        }

        return new Response("غير متصل بالإنترنت", {
          status: 503,
          headers: {
            "Content-Type": "text/plain; charset=utf-8"
          }
        });
      })
  );
});


self.addEventListener("push", (event) => {
  let payload = {};
  try {
    payload = event.data ? event.data.json() : {};
  } catch (_) {
    payload = { body: event.data ? event.data.text() : "" };
  }
  const title = payload.title === "TEAMHUB" ? "Masar" : (payload.title || "Masar");
  const options = {
    body: payload.body || "لديك رسالة أو تنبيه جديد.",
    icon: "/teamhub-icon-192.png?v=4",
    badge: "/favicon-48.png?v=4",
    tag: payload.tag || "teamhub-message",
    renotify: true,
    requireInteraction: payload.kind === "task",
    silent: false,
    vibrate: [180, 90, 180],
    timestamp: payload.timestamp || Date.now(),
    data: { url: payload.url || (payload.kind === "task" ? "/?open=notes" : "/?open=chat"), kind: payload.kind || "chat" },
    dir: "auto",
    lang: "ar"
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = event.notification.data && event.notification.data.url
    ? event.notification.data.url
    : "/";
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of windows) {
      if ("focus" in client) {
        await client.focus();
        client.postMessage({ type: event.notification.data?.kind === "task" ? "TEAMHUB_OPEN_NOTES" : "TEAMHUB_OPEN_CHAT", url: target });
        if ("navigate" in client && target) await client.navigate(target);
        return;
      }
    }
    if (self.clients.openWindow) await self.clients.openWindow(target);
  })());
});
