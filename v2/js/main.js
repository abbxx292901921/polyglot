// Polyglot v2 preview boot. Wires the shell, store, theme, dialogs, router
// and views synchronously before the first await, then hydrates the shared
// IndexedDB library. A refusal or error never leaves a dead shell: the error
// banner appears and diagnostics records the cause.

import { createAppStore, updateSelection } from "./store.js";
import * as repo from "./repo.js";
import { V2_VERSION, V2_LABEL } from "./version.js";
import { createTheme } from "./services/theme.js";
import { initDialogs, createDialogsApi } from "./services/dialogs.js";
import { initKeyboard } from "./services/keyboard.js";
import { initPrivacy } from "./services/privacy.js";
import { createPaletteService } from "./services/palette.js";
import { createRouter } from "./services/router.js";
import { registerSW, initNetworkStatus, maybeShowPreviewNotice } from "./services/sw-register.js";
import { exportVaultFile } from "./services/vault-files.js";
import { createGenerationService } from "./services/generation.js";
import { initTabBar } from "./components/tabbar.js";
import { mount as mountHome } from "./views/home.js";
import { mount as mountChars } from "./views/chars.js";
import { mount as mountDetail } from "./views/detail.js";
import { mount as mountChat } from "./views/chat.js";
import { mount as mountLibrary } from "./views/library.js";
import { mount as mountSettings } from "./views/settings.js";
import { mount as mountLab } from "./views/lab.js";
import { info as logInfo, err as logErr } from "../../js/diagnostics.js";

const VIEWS = {
  home: { mount: mountHome },
  chars: { mount: mountChars },
  detail: { mount: mountDetail },
  chat: { mount: mountChat },
  library: { mount: mountLibrary },
  settings: { mount: mountSettings },
  lab: { mount: mountLab }
};

const byId = (id) => (typeof document !== "undefined" && document.getElementById ? document.getElementById(id) : null);

const marker = {
  version: V2_VERSION,
  label: V2_LABEL,
  wired: false,
  ready: false,
  error: null,
  startedAt: Date.now(),
  bootedAt: 0
};
try { globalThis.__V2_BOOT__ = marker; } catch { /* frozen global in tests */ }
try { if (typeof window !== "undefined") window.__polyglotV2Version = V2_VERSION; } catch { /* noop */ }

// --- synchronous shell ------------------------------------------------------

const store = createAppStore();
const dialogs = createDialogsApi();
const theme = createTheme(store);
const palette = createPaletteService();
const generation = createGenerationService({ repo, store });
const privacy = initPrivacy(store, byId("privacy-shield"));
const keyboard = initKeyboard({ root: document.documentElement });
initDialogs({
  host: byId("dialog-host"),
  toast: byId("toast-region"),
  status: byId("status-region")
});

// Error banner + diagnostics wiring before anything can throw.
const errorBanner = byId("error-banner");
const errorDismiss = byId("error-dismiss");
const showErrorBanner = () => {
  if (!errorBanner) return;
  try { errorBanner.hidden = false; } catch { /* noop */ }
};
if (errorDismiss) errorDismiss.addEventListener("click", () => { if (errorBanner) errorBanner.hidden = true; });

function reportFailure(code, message) {
  try { logErr(code, String(message || "Unknown error").slice(0, 400)); } catch { /* noop */ }
  showErrorBanner();
  try { marker.error = String(message || "Unknown error").slice(0, 400); } catch { /* noop */ }
}

window.addEventListener("error", (event) => {
  const msg = event?.message || event?.error?.message || "Script error";
  reportFailure("E_UI_GLOBAL", msg);
});
window.addEventListener("unhandledrejection", (event) => {
  const reason = event?.reason;
  const msg = reason?.message || (typeof reason === "string" ? reason : "Unhandled rejection");
  reportFailure("E_UI_GLOBAL", msg);
});

// Solid surfaces + calm motion mirror the persisted prefs onto <html>.
function syncHtmlClasses() {
  const rootEl = document.documentElement;
  if (!rootEl) return;
  const s = store.get();
  rootEl.classList.toggle("solid", !!s.prefs.solid);
  rootEl.classList.toggle("calm", s.prefs.toggles.motion === false);
}
store.subscribe(syncHtmlClasses, (s) => `${s.prefs.solid}|${s.prefs.toggles.motion}`);
syncHtmlClasses();

const ctx = {
  store,
  repo,
  dialogs,
  theme,
  palette,
  keyboard,
  privacy,
  generation,
  version: V2_VERSION,
  label: V2_LABEL,
  router: null
};
const router = createRouter({ store, views: VIEWS, ctx });
ctx.router = router;

initTabBar({ store, router, root: byId("tabbar") });

// Reload button inside the update banner.
const reloadBtn = byId("reload-btn");
if (reloadBtn) {
  reloadBtn.addEventListener("click", () => {
    try { window.location.reload(); } catch { /* noop */ }
  });
}

// --- boot ------------------------------------------------------------------

// Kick off IndexedDB hydration synchronously so views mounted below await the
// real boot promise instead of racing it with an already-resolved whenReady().
const bootPromise = (() => {
  try {
    return repo.bootstrap();
  } catch (e) {
    return Promise.reject(e);
  }
})();

router.start();
marker.wired = true;

// Preview entry point: /v2/?lab=1 opens the Style Lab directly.
try {
  const params = new URLSearchParams(window.location.search || "");
  if (params.get("lab") === "1") router.openLab();
} catch { /* noop */ }

export const booted = (async () => {
  let bootError = null;
  try {
    const boot = await bootPromise;
    const stored = store.get().selection;
    const seeded = stored.providerId == null && boot?.activeProviderId != null
      ? { ...stored, providerId: boot.activeProviderId }
      : stored;
    const resolved = await repo.resolveSelection(seeded);
    if (resolved.changed || seeded !== stored) updateSelection(store, resolved.selection);
    repo.notifyAll();
    store.set((s) => ({ ...s, boot: { ready: true, error: null } }));
    marker.ready = true;
    marker.bootedAt = Date.now();
    logInfo("E_UI_BOOT", `v2 preview ready (${V2_VERSION})`);
  } catch (e) {
    bootError = e;
    const msg = e?.message || "Could not open the library.";
    store.set((s) => ({ ...s, boot: { ready: false, error: msg } }));
    reportFailure("E_UI_BOOT", msg);
    dialogs.toast("Could not open your library — details are in Settings → Diagnostics.", { kind: "error", ms: 4200 });
  } finally {
    // Service worker + offline status + one-time preview notice are useful
    // even when IndexedDB is blocked, so they run regardless of boot outcome.
    try {
      registerSW({
        banner: byId("update-banner"),
        onUpdate: () => { logInfo("E_UI_SW", "update available"); }
      });
    } catch { /* noop */ }
    try {
      initNetworkStatus({ banner: byId("offline-banner") });
    } catch { /* noop */ }
    try {
      maybeShowPreviewNotice({
        banner: byId("preview-banner"),
        onExport: async () => {
          try {
            await exportVaultFile(repo, { includeKeys: false });
            dialogs.toast("Vault exported — API keys stripped", { kind: "success" });
          } catch (e) {
            dialogs.toast(`Export failed: ${e?.message || "unknown error"}`, { kind: "error" });
          }
        }
      });
    } catch { /* noop */ }

    const onResume = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      try {
        const p = repo.reconcileOnResume();
        if (p && typeof p.catch === "function") p.catch(() => {});
      } catch { /* noop */ }
    };
    try {
      document.addEventListener("visibilitychange", onResume);
      window.addEventListener("pageshow", onResume);
    } catch { /* noop */ }
  }
  return { ok: !bootError, error: bootError };
})();
