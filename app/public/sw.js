const SHARE_CACHE_NAME = "fanvault-share-inbox";
const SHELL_CACHE_NAME = "fanvault-pwa-shell-v2";

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE_NAME)
      .then((cache) => cache.addAll(["/", "/manifest.webmanifest", "/icon-192.png"]))
      .catch(() => undefined)
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith("fanvault-pwa-shell-") && key !== SHELL_CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (url.pathname.startsWith("/v1/")) {
    return;
  }

  // 1. Handle PWA Web Share Target POSTs
  if (event.request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const rawFiles = formData.getAll("files");
          const cache = await caches.open(SHARE_CACHE_NAME);

          const existingKeys = await cache.keys();
          await Promise.all(existingKeys.map((req) => cache.delete(req)));

          let index = 0;
          for (const entry of rawFiles) {
            if (entry && typeof entry !== "string" && typeof entry.arrayBuffer === "function") {
              const filename = entry.name || `foto-${Date.now()}-${index + 1}`;
              const headers = new Headers({
                "Content-Type": entry.type || "application/octet-stream",
                "X-Share-Filename": encodeURIComponent(filename),
              });
              await cache.put(
                `/__share-inbox/${Date.now()}-${index}`,
                new Response(entry, { headers })
              );
              index += 1;
            }
          }
        } catch {
          // Redirect even if reading formData fails so the app can recover gracefully
        }

        return Response.redirect("/share?from=pwa", 303);
      })()
    );
    return;
  }

  // 2. Network-first navigation handler (satisfies Firefox/Chromium PWA installability
  // without interfering with /v1 API, uploads, or media streaming)
  if (
    event.request.method === "GET" &&
    event.request.mode === "navigate" &&
    url.origin === self.location.origin &&
    !url.pathname.startsWith("/v1/")
  ) {
    event.respondWith(
      fetch(event.request)
        .then((response) => {
          if (response && response.ok && url.pathname === "/") {
            const clone = response.clone();
            void caches.open(SHELL_CACHE_NAME).then((cache) => cache.put("/", clone));
          }
          return response;
        })
        .catch(async () => {
          const cached = await caches.match("/");
          return cached || Response.error();
        })
    );
  }
});
