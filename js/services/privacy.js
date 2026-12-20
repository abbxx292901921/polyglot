// Privacy shield: when the app goes to the background, an opaque blur layer
// covers everything until it returns, so the iOS app-switcher snapshot never
// shows the conversation or library. Default on; toggle in Settings/lab.

import { STORAGE, setPrivacyShield } from "../store.js";

export function initPrivacy(store, shieldEl, { root = document.documentElement } = {}) {
  if (!shieldEl) return { dispose() {} };
  let hideTimer = 0;

  const show = () => {
    if (!store.get().prefs.privacyShield) return;
    clearTimeout(hideTimer);
    shieldEl.hidden = false;
    shieldEl.classList.add("show");
    root.classList.add("shielded");
  };
  const hide = () => {
    if (shieldEl.hidden) return;
    shieldEl.classList.remove("show");
    hideTimer = setTimeout(() => {
      if (document.visibilityState === "visible") {
        shieldEl.hidden = true;
        root.classList.remove("shielded");
      }
    }, 180);
  };
  const onVisibility = () => {
    if (document.visibilityState === "hidden") show();
    else hide();
  };
  const onPageHide = () => show();
  const onPageShow = () => hide();

  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("visibilitychange", onVisibility);
  }
  if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
  }

  const unsubscribe = store.subscribe(() => {
    if (!store.get().prefs.privacyShield) {
      clearTimeout(hideTimer);
      shieldEl.hidden = true;
      shieldEl.classList.remove("show");
      root.classList.remove("shielded");
    }
  }, (s) => s.prefs.privacyShield);

  // Exported for tests / Settings preview.
  const flash = (ms = 900) => {
    if (!store.get().prefs.privacyShield) return false;
    show();
    clearTimeout(hideTimer);
    hideTimer = setTimeout(hide, ms);
    return true;
  };

  return {
    flash,
    setEnabled(on) {
      setPrivacyShield(store, on);
    },
    dispose() {
      clearTimeout(hideTimer);
      unsubscribe();
      try {
        document.removeEventListener?.("visibilitychange", onVisibility);
        window.removeEventListener?.("pagehide", onPageHide);
        window.removeEventListener?.("pageshow", onPageShow);
      } catch { /* noop */ }
    },
    _storageKey: STORAGE.privacy
  };
}
