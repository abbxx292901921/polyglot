// Keyboard + visualViewport tracking for the iOS layout. Batches every
// visualViewport event to one style write per frame and skips writes that
// change nothing, because each --kb-offset write invalidates style for the
// whole document. Also marks composer focus so chrome can get out of the way.

import { frameOnce } from "../dom.js";

export function initKeyboard({ root = document.documentElement } = {}) {
  const vv = typeof window !== "undefined" ? window.visualViewport : null;
  let offset = 0;
  let focusTimer = 0;

  const syncFocus = () => {
    let focused = false;
    try {
      const active = document.activeElement;
      focused = !!(active && typeof active.closest === "function" && active.closest(".composer"));
    } catch { focused = false; }
    root.classList.toggle("composer-focus", focused);
  };

  const apply = () => {
    if (!vv) return;
    const layoutH = window.innerHeight || vv.height || 0;
    const gap = Math.max(0, Math.round(layoutH - vv.height));
    if (gap === offset) return;
    offset = gap;
    root.style.setProperty("--kb-offset", `${gap}px`);
    root.style.setProperty("--vvh", `${Math.round(vv.height)}px`);
    root.classList.toggle("kb-open", gap > 80);
  };
  const schedule = frameOnce(apply);

  const onResize = () => schedule();
  const onFocusIn = () => {
    if (focusTimer) { clearTimeout(focusTimer); focusTimer = 0; }
    syncFocus();
  };
  const onFocusOut = () => {
    if (focusTimer) clearTimeout(focusTimer);
    focusTimer = setTimeout(() => { focusTimer = 0; syncFocus(); }, 0);
  };

  try {
    vv?.addEventListener("resize", onResize);
    vv?.addEventListener("scroll", onResize);
    window.addEventListener("orientationchange", onResize);
  } catch { /* noop */ }
  if (typeof document !== "undefined" && typeof document.addEventListener === "function") {
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("focusout", onFocusOut);
  }
  apply();

  return {
    refresh: apply,
    offset: () => offset,
    clearFocus() { root.classList.remove("composer-focus"); },
    dispose() {
      if (focusTimer) { clearTimeout(focusTimer); focusTimer = 0; }
      try {
        vv?.removeEventListener("resize", onResize);
        vv?.removeEventListener("scroll", onResize);
        window.removeEventListener("orientationchange", onResize);
      } catch { /* noop */ }
      document.removeEventListener?.("focusin", onFocusIn);
      document.removeEventListener?.("focusout", onFocusOut);
      schedule.cancel?.();
    }
  };
}

// Autogrow fallback for engines without CSS field-sizing: content. Where
// field-sizing works (Safari 26.2+), the browser sizes the textarea with
// zero JS layout reads. Resolves to a cleanup function.
export function bindAutogrow(textarea, { maxHeight = 168, minHeight = 24 } = {}) {
  if (!textarea) return () => {};
  let supported = false;
  try {
    supported = typeof CSS !== "undefined" && CSS.supports?.("field-sizing", "content");
  } catch { supported = false; }
  if (supported) {
    textarea.classList.add("field-sizing");
    const noop = () => {};
    noop.fit = () => {};
    return noop;
  }
  const fit = () => {
    textarea.style.setProperty("height", "auto");
    const next = Math.max(minHeight, Math.min(maxHeight, textarea.scrollHeight || minHeight));
    textarea.style.setProperty("height", `${next}px`);
    textarea.style.setProperty("overflow-y", (textarea.scrollHeight || 0) > maxHeight ? "auto" : "hidden");
  };
  let last = "";
  const onInput = () => {
    const v = textarea.value;
    if (v === last) return;
    last = v;
    fit();
  };
  textarea.addEventListener("input", onInput);
  fit();
  const cleanup = () => textarea.removeEventListener("input", onInput);
  cleanup.fit = fit;
  return cleanup;
}
