const SHARE_CACHE_NAME = "fanvault-share-inbox";

self.addEventListener("install", () => {
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "POST" || url.pathname !== "/share-target") {
    return;
  }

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
});
