// Service worker registration + update toast/banner + online/offline status
// for the v2 preview scope (./ under /v2/). Registration starts immediately
// when the document is already loaded so it is not skipped after a slow boot.

import { el } from "../dom.js";
import { STORAGE } from "../store.js";

export function registerSW({ banner = null, onUpdate = null } = {}) {
  if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
  const start = async () => {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
      const show = () => {
        try { banner?.classList.add("show"); banner && (banner.hidden = false); } catch { /* noop */ }
        try { onUpdate?.(); } catch { /* noop */ }
      };
      if (reg.waiting && navigator.serviceWorker.controller) show();
      reg.addEventListener?.("updatefound", () => {
        const worker = reg.installing;
        if (!worker) return;
        worker.addEventListener?.("statechange", () => {
          if (worker.state === "installed" && navigator.serviceWorker.controller) show();
        });
      });
      navigator.serviceWorker.addEventListener?.("controllerchange", () => {
        if (reg.waiting || reg.active) show();
      });
      return reg;
    } catch {
      // file:// preview, private mode or blocked storage: app still works.
      return null;
    }
  };
  if (typeof document !== "undefined" && document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}

export function initNetworkStatus({ banner = null } = {}) {
  if (!banner) return { dispose() {} };
  const apply = () => {
    const offline = typeof navigator !== "undefined" && navigator.onLine === false;
    banner.hidden = !offline;
    banner.classList.toggle("show", offline);
    if (offline) banner.textContent = "Offline — the shell and your library still work; sending needs a connection.";
  };
  window.addEventListener("online", apply);
  window.addEventListener("offline", apply);
  apply();
  return {
    refresh: apply,
    dispose() {
      window.removeEventListener("online", apply);
      window.removeEventListener("offline", apply);
    }
  };
}

// One-time notice in this browser tab: the preview shares the live v1
// library on the same origin, so point people at a vault export first.
export function maybeShowPreviewNotice({ banner, onExport, onDismiss } = {}) {
  if (!banner) return;
  let dismissed = false;
  try {
    dismissed = sessionStorage.getItem(STORAGE.previewDismissed) === "1";
  } catch { dismissed = false; }
  if (dismissed) {
    banner.hidden = true;
    return;
  }
  banner.hidden = false;
  banner.replaceChildren(
    el("span", { class: "banner-text", text: "Experimental v2 preview — it uses your existing library. Export a vault before you explore." }),
    el("span", { class: "banner-actions" },
      el("button", {
        class: "banner-btn", type: "button", text: "Export",
        onclick: () => onExport?.()
      }),
      el("button", {
        class: "banner-btn ghost", type: "button", text: "Dismiss", "aria-label": "Dismiss preview notice",
        onclick: () => {
          banner.hidden = true;
          try { sessionStorage.setItem(STORAGE.previewDismissed, "1"); } catch { /* noop */ }
          onDismiss?.();
        }
      })
    )
  );
}
