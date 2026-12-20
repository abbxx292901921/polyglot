// Promise-based dialogs for v2, built on native <dialog> + showModal().
// Replaces every window.prompt / confirm / alert from v1 with bottom sheets,
// centered alert cards, action sheets and a small toast capsule. All markup
// is built with DOM nodes + textContent (never innerHTML).

import { el, icon } from "../dom.js";

let hostEl = null;
let toastEl = null;
let statusEl = null;
let seq = 0;

export function initDialogs({ host, toast, status } = {}) {
  hostEl = host || document.getElementById("dialog-host");
  toastEl = toast || document.getElementById("toast-region");
  statusEl = status || document.getElementById("status-region");
}

export function announce(message) {
  if (!statusEl) return;
  statusEl.textContent = "";
  statusEl.textContent = String(message ?? "");
}

function focusSoon(node) {
  if (!node || typeof node.focus !== "function") return;
  try { node.focus({ preventScroll: true }); } catch { try { node.focus(); } catch { /* noop */ } }
}

function attachGrabSwipe(zone, card, onDismiss) {
  if (!zone || typeof zone.addEventListener !== "function") return;
  let active = false;
  let startY = 0;
  let startAt = 0;
  let dy = 0;
  let pid = null;
  const finish = () => {
    if (!active) return;
    active = false;
    card.classList.remove("dragging");
    card.style.removeProperty("--drag-y");
    try { zone.releasePointerCapture?.(pid); } catch { /* noop */ }
  };
  zone.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    active = true;
    pid = e.pointerId;
    startY = e.clientY;
    startAt = Date.now();
    dy = 0;
    card.classList.add("dragging");
    try { zone.setPointerCapture?.(pid); } catch { /* noop */ }
  });
  zone.addEventListener("pointermove", (e) => {
    if (!active || e.pointerId !== pid) return;
    dy = Math.max(0, e.clientY - startY);
    card.style.setProperty("--drag-y", `${dy}px`);
  });
  const end = (e) => {
    if (!active) return;
    const dt = Math.max(1, Date.now() - startAt);
    const velocity = dy / dt;
    const height = card.getBoundingClientRect?.().height || 360;
    const shouldDismiss = dy > height * 0.32 || velocity > 0.65;
    finish();
    if (shouldDismiss) onDismiss();
  };
  zone.addEventListener("pointerup", end);
  zone.addEventListener("pointercancel", end);
}

function openDialog({
  className = "",
  cancelValue = null,
  swipe = false,
  build,
  onReady = null
}) {
  return new Promise((resolve) => {
    if (!hostEl) {
      resolve(cancelValue);
      return;
    }
    let trigger = null;
    try { trigger = document.activeElement; } catch { trigger = null; }
    const dialog = el("dialog", { class: `dlg ${className}`.trim() });
    const card = el("div", { class: "dlg-card" });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      try {
        if (dialog.open && typeof dialog.close === "function") dialog.close();
      } catch { /* noop */ }
      try { dialog.removeAttribute("open"); } catch { /* noop */ }
      try { dialog.remove(); } catch { /* noop */ }
      try {
        if (trigger && typeof trigger.focus === "function" && document.contains?.(trigger)) {
          trigger.focus({ preventScroll: true });
        }
      } catch { /* noop */ }
      resolve(value);
    };
    const api = { card, dialog, finish, cancelValue };
    build(card, api);
    dialog.appendChild(card);
    dialog.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(cancelValue);
    });
    dialog.addEventListener("click", (e) => {
      if (e.target === dialog) finish(cancelValue);
    });
    const swipeZone = card.querySelector(".dlg-grab-zone");
    if (swipe) attachGrabSwipe(swipeZone, card, () => finish(cancelValue));
    hostEl.appendChild(dialog);
    try {
      if (typeof dialog.showModal === "function") dialog.showModal();
      else dialog.setAttribute("open", "");
    } catch {
      dialog.setAttribute("open", "");
    }
    if (onReady) onReady(card, finish);
  });
}

function grabber() {
  return el("div", { class: "dlg-grab-zone" },
    el("div", { class: "dlg-grab", "aria-hidden": "true" })
  );
}

// Bottom sheet (centered card on wide screens) with one text field and
// inline validation. Resolves the trimmed string, or null on cancel.
export function sheetPrompt({
  title: heading = "",
  label = "",
  value: initial = "",
  placeholder = "",
  hint = "",
  confirmLabel = "Save",
  cancelLabel = "Cancel",
  validate = null,
  multiline = false,
  maxLength = 4000
} = {}) {
  return openDialog({
    className: "dlg-sheet",
    cancelValue: null,
    swipe: true,
    build(card, api) {
      card.appendChild(grabber());
      const titleId = `dlg-title-${++seq}`;
      card.setAttribute("aria-labelledby", titleId);
      card.appendChild(el("h2", { class: "dlg-title", id: titleId, text: heading }));
      const inputId = `dlg-input-${++seq}`;
      if (label) card.appendChild(el("label", { class: "field-label", for: inputId, text: label }));
      const input = multiline
        ? el("textarea", {
            class: "input dlg-input", id: inputId, rows: 4, placeholder,
            maxlength: maxLength, spellcheck: "true", autocapitalize: "sentences",
            value: initial
          })
        : el("input", {
            class: "input dlg-input", id: inputId, type: "text", placeholder,
            maxlength: maxLength, autocomplete: "off", autocapitalize: "sentences",
            spellcheck: "false", enterkeyhint: "done", value: initial
          });
      card.appendChild(input);
      const hintEl = hint ? el("p", { class: "field-hint", text: hint }) : null;
      if (hintEl) card.appendChild(hintEl);
      const err = el("p", { class: "field-error", role: "alert", hidden: true });
      card.appendChild(err);
      const showError = (msg) => {
        err.textContent = msg;
        err.hidden = false;
        input.setAttribute("aria-invalid", "true");
      };
      const clearError = () => {
        err.hidden = true;
        err.textContent = "";
        input.removeAttribute("aria-invalid");
      };
      const submit = () => {
        const raw = input.value;
        const v = raw.trim();
        if (validate) {
          let result = null;
          try { result = validate(v, raw); } catch (e) { result = e?.message || "Invalid value"; }
          if (typeof result === "string" && result) {
            showError(result);
            focusSoon(input);
            return;
          }
          if (result === false) {
            showError("That value doesn't look right.");
            focusSoon(input);
            return;
          }
        }
        api.finish(v);
      };
      input.addEventListener("input", clearError);
      if (!multiline) {
        input.addEventListener("keydown", (e) => {
          if (e.key === "Enter" && !e.isComposing) {
            e.preventDefault();
            submit();
          }
        });
      }
      const actions = el("div", { class: "dlg-actions" },
        el("button", { class: "btn btn-ghost", type: "button", text: cancelLabel, onclick: () => api.finish(null) }),
        el("button", { class: "btn btn-primary", type: "button", text: confirmLabel, onclick: submit })
      );
      card.appendChild(actions);
      queueMicrotask(() => focusSoon(input));
    },
    onReady(card) {
      const input = card.querySelector(".dlg-input");
      if (!input) return;
      try { input.focus({ preventScroll: true }); } catch { /* noop */ }
      try { if (typeof input.select === "function") input.select(); } catch { /* noop */ }
    }
  });
}

// iOS-style centered alert: stacked glass buttons, red destructive label.
// Resolves true on confirm, false on cancel/backdrop/Escape.
export function sheetConfirm({
  title: heading = "",
  message = "",
  confirmLabel = "Confirm",
  cancelLabel = "Cancel",
  danger = false,
  details = null
} = {}) {
  return openDialog({
    className: "dlg-alert-wrap",
    cancelValue: false,
    build(card, api) {
      card.classList.add("dlg-alert");
      const titleId = `dlg-title-${++seq}`;
      card.setAttribute("role", "alertdialog");
      card.setAttribute("aria-labelledby", titleId);
      card.appendChild(el("h2", { class: "dlg-alert-title", id: titleId, text: heading }));
      if (message) card.appendChild(el("p", { class: "dlg-alert-msg", text: message }));
      if (Array.isArray(details) && details.length) {
        card.appendChild(el("ul", { class: "dlg-details" },
          ...details.map((d) => el("li", { text: d }))
        ));
      }
      const buttons = el("div", { class: "dlg-alert-buttons" },
        el("button", {
          class: "dlg-alert-btn", type: "button", text: cancelLabel,
          onclick: () => api.finish(false)
        }),
        el("button", {
          class: `dlg-alert-btn ${danger ? "danger" : "primary"}`, type: "button", text: confirmLabel,
          onclick: () => api.finish(true)
        })
      );
      card.appendChild(buttons);
    }
  });
}

export function alertDialog({ title: heading = "", message = "", confirmLabel = "OK" } = {}) {
  return openDialog({
    className: "dlg-alert-wrap",
    cancelValue: true,
    build(card, api) {
      card.classList.add("dlg-alert");
      const titleId = `dlg-title-${++seq}`;
      card.setAttribute("role", "alertdialog");
      card.setAttribute("aria-labelledby", titleId);
      if (heading) card.appendChild(el("h2", { class: "dlg-alert-title", id: titleId, text: heading }));
      if (message) card.appendChild(el("p", { class: "dlg-alert-msg", text: message }));
      card.appendChild(el("div", { class: "dlg-alert-buttons" },
        el("button", {
          class: "dlg-alert-btn primary", type: "button", text: confirmLabel,
          onclick: () => api.finish(true)
        })
      ));
    }
  });
}

// iOS action sheet: grouped glass rows + detached Cancel. Resolves the
// chosen action's `value`, or null.
export function actionSheet({ title: heading = "", message = "", actions = [] } = {}) {
  return openDialog({
    className: "dlg-actionsheet-wrap",
    cancelValue: null,
    swipe: true,
    build(card, api) {
      card.classList.add("dlg-actionsheet");
      card.appendChild(grabber());
      if (heading || message) {
        const head = el("div", { class: "action-head" });
        if (heading) head.appendChild(el("h2", { class: "action-title", text: heading }));
        if (message) head.appendChild(el("p", { class: "action-msg", text: message }));
        card.appendChild(head);
      }
      const group = el("div", { class: "action-group" });
      for (const action of actions) {
        if (!action || action.label == null) continue;
        const btn = el("button", {
          class: `action-item${action.danger ? " danger" : ""}`,
          type: "button",
          disabled: !!action.disabled,
          onclick: () => api.finish(action.value)
        },
          action.icon ? icon(action.icon, "icon action-icon") : null,
          el("span", { class: "action-label", text: action.label }),
          action.hint ? el("span", { class: "action-hint", text: action.hint }) : null
        );
        group.appendChild(btn);
      }
      card.appendChild(group);
      card.appendChild(el("button", {
        class: "action-cancel", type: "button", text: "Cancel",
        onclick: () => api.finish(null)
      }));
    }
  });
}

// Medium/large sheet list with optional search. Resolves item.value or null.
export function sheetPicker({
  title: heading = "",
  message = "",
  items = [],
  value: current = null,
  emptyLabel = "Nothing here yet.",
  searchable = null
} = {}) {
  return openDialog({
    className: "dlg-sheet dlg-picker-wrap",
    cancelValue: null,
    swipe: true,
    build(card, api) {
      const titleId = `dlg-title-${++seq}`;
      card.setAttribute("aria-labelledby", titleId);
      card.appendChild(grabber());
      const head = el("div", { class: "picker-head" },
        el("h2", { class: "dlg-title", id: titleId, text: heading }),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => api.finish(null) }, icon("close"))
      );
      card.appendChild(head);
      if (message) card.appendChild(el("p", { class: "field-hint", text: message }));
      const useSearch = searchable ?? items.length > 7;
      let searchInput = null;
      if (useSearch) {
        searchInput = el("input", {
          class: "input picker-search", type: "search", placeholder: "Search…",
          autocomplete: "off", autocapitalize: "none", spellcheck: "false",
          "aria-label": "Search options"
        });
        card.appendChild(searchInput);
      }
      const list = el("div", { class: "picker-list", role: "listbox", "aria-labelledby": titleId });
      card.appendChild(list);
      const empty = el("p", { class: "picker-empty", text: emptyLabel, hidden: true });
      card.appendChild(empty);

      const norm = items.map((it) => (typeof it === "object" && it !== null ? it : { value: it, label: String(it) }));
      const renderList = (query = "") => {
        const q = query.trim().toLowerCase();
        const visible = norm.filter((it) => !q || `${it.label || ""} ${it.sub || ""} ${it.keywords || ""}`.toLowerCase().includes(q));
        list.replaceChildren();
        if (!visible.length) {
          empty.hidden = false;
          return;
        }
        empty.hidden = true;
        for (const it of visible) {
          const selected = current != null && it.value === current;
          const row = el("button", {
            class: `picker-row${selected ? " selected" : ""}`,
            type: "button",
            role: "option",
            "aria-selected": selected ? "true" : "false",
            onclick: () => api.finish(it.value)
          },
            it.icon ? icon(it.icon, "icon picker-icon") : null,
            el("span", { class: "picker-text" },
              el("span", { class: "picker-label", text: it.label ?? String(it.value) }),
              it.sub ? el("span", { class: "picker-sub", text: it.sub }) : null
            ),
            selected ? icon("check", "icon picker-check") : null
          );
          list.appendChild(row);
        }
      };
      renderList();
      if (searchInput) {
        searchInput.addEventListener("input", () => renderList(searchInput.value));
      }
    }
  });
}

// Compact glass capsule at the top. Max 3 on screen; auto-dismisses.
export function toast(message, { kind = "info", ms = 2600 } = {}) {
  if (!toastEl) return () => {};
  const node = el("div", { class: `toast toast-${kind}`, role: "status" },
    el("span", { class: "toast-text", text: String(message ?? "") })
  );
  while (toastEl.children.length >= 3) toastEl.firstElementChild?.remove();
  toastEl.appendChild(node);
  // Force a frame so the entry transition plays.
  if (typeof window.requestAnimationFrame === "function") {
    window.requestAnimationFrame(() => node.classList.add("show"));
  } else {
    node.classList.add("show");
  }
  let removed = false;
  const dismiss = () => {
    if (removed) return;
    removed = true;
    node.classList.remove("show");
    node.classList.add("out");
    setTimeout(() => node.remove(), 180);
  };
  if (ms > 0) setTimeout(dismiss, ms);
  return dismiss;
}

export function closeAllDialogs() {
  if (!hostEl) return;
  for (const dlg of Array.from(hostEl.querySelectorAll("dialog"))) {
    try { dlg.close?.(); } catch { /* noop */ }
    dlg.remove();
  }
}

export function createDialogsApi() {
  return { sheetPrompt, sheetConfirm, alertDialog, actionSheet, sheetPicker, toast, announce };
}
