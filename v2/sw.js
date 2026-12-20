/* Cleanup worker for the retired /v2/ preview scope.
   Deletes preview caches and unregisters itself so bookmarks land cleanly on root. */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith("polyglot-v2-")).map((k) => caches.delete(k)));
    await self.registration.unregister();
    const clients = await self.clients.matchAll({ type: "window" });
    for (const c of clients) c.navigate("../");
  })());
});
