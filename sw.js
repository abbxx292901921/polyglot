/* Polyglot v2.0.0 service worker — offline-first shell, network-first updates.
   - Precaches the v2 shell + every module it imports + the shared icons.
   - Navigations inside /v2/: network first (instant updates), cached shell offline.
   - Same-origin static assets inside /v2/ and the explicit shared-core allowlist:
     cache first, then network + cache-put.
   - Never caches API-shaped URLs, non-GET requests, cross-origin requests, or
     anything belonging to v1 outside the explicit allowlist. Never precaches
     stages.js, supervisor.js or game-frame.js (they are cut from v2).
   Keep CACHE in sync with v2/js/version.js (checked by tools/v2-guards.test.mjs). */

const CACHE = "polyglot-v2.0.2";
const SCOPE = self.registration.scope;
const V2_PATH = new URL("./", SCOPE).pathname;

const ASSETS = [
  "./",
  "./index.html",
  "./manifest.json",
  "./css/tokens.css",
  "./css/base.css",
  "./css/chrome.css",
  "./css/components.css",
  "./css/views.css",
  "./js/version.js",
  "./js/dom.js",
  "./js/store.js",
  "./js/repo.js",
  "./js/main.js",
  "./js/services/dialogs.js",
  "./js/services/theme.js",
  "./js/services/palette.js",
  "./js/services/keyboard.js",
  "./js/services/privacy.js",
  "./js/services/router.js",
  "./js/services/sw-register.js",
  "./js/services/vault-files.js",
  "./js/services/context.js",
  "./js/services/generation.js",
  "./js/services/chat-io.js",
  "./js/services/card-import.js",
  "./js/services/story-brain.js",
  "./js/components/tabbar.js",
  "./js/components/header.js",
  "./js/components/composer.js",
  "./js/components/message.js",
  "./js/components/empty-state.js",
  "./js/components/segmented.js",
  "./js/components/avatar.js",
  "./js/components/search-field.js",
  "./js/components/keyed.js",
  "./js/components/theme-picker.js",
  "./js/components/context-meter.js",
  "./js/components/context-visualizer.js",
  "./js/components/graph-sheet.js",
  "./js/components/persona-sheet.js",
  "./js/components/card-editor.js",
  "./js/components/library-editors.js",
  "./js/components/story-drawer.js",
  "./js/views/home.js",
  "./js/views/chars.js",
  "./js/views/detail.js",
  "./js/views/chat.js",
  "./js/views/library.js",
  "./js/views/settings.js",
  "./js/views/lab.js",
  "./js/config.js",
  "./js/db.js",
  "./js/minigames.js",
  "./js/diagnostics.js",
  "./js/prompt-engine.js",
  "./js/regex-engine.js",
  "./js/rich-render.js",
  "./js/chat-tree.js",
  "./js/api-client.js",
  "./js/sse-streamer.js",
  "./js/reasoning-modes.js",
  "./js/model-catalog.js",
  "./js/st-preset.js",
  "./js/png-parser.js",
  "./icons/icon.svg",
  "./icons/icon-180.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png"
];

const ALLOWED = new Set(ASSETS.map((a) => new URL(a, SCOPE).pathname));

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(ASSETS)).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") self.skipWaiting();
});

function isApiRequest(url) {
  return (
    url.pathname.includes("/chat/completions") ||
    url.pathname.includes("/completions") ||
    url.pathname.includes("/messages") ||
    url.pathname.includes("/v1/")
  );
}

// Avoid keeping the radio awake on a dead/captive connection: fall back to
// the cached shell after a short timeout.
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error("E_SW_TIMEOUT: network timeout")), ms);
    promise.then(
      (v) => { clearTimeout(t); resolve(v); },
      (e) => { clearTimeout(t); reject(e); }
    );
  });
}

function isShellPath(pathname) {
  return pathname === V2_PATH || pathname === `${V2_PATH}index.html`;
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || isApiRequest(url)) return;

  const inV2 = url.pathname.startsWith(V2_PATH);

  if (req.mode === "navigate") {
    if (!inV2) return; // never answer or cache v1 navigations
    const shell = isShellPath(url.pathname);
    event.respondWith(
      (async () => {
        try {
          const res = await withTimeout(fetch(req), 2500);
          if (shell && res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put("./index.html", copy)).catch(() => {});
          }
          return res;
        } catch {
          if (!shell) return Response.error();
          const hit = (await caches.match("./index.html")) || (await caches.match("./"));
          return hit || Response.error();
        }
      })()
    );
    return;
  }

  // Only v2-scope assets and the explicit shared allowlist are served from
  // cache. Anything else (v1's app.js, style.css, sw.js...) passes through.
  if (!inV2 && !ALLOWED.has(url.pathname)) return;

  event.respondWith(
    caches.match(req, { ignoreSearch: inV2 }).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res && res.status === 200 && res.type === "basic") {
          const copy = res.clone();
          caches.open(CACHE).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      });
    })
  );
});
