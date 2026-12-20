// Segmented control (iOS-style sliding thumb) + accessible switch control.
// Both are plain buttons with ARIA state; the thumb is decorative and moves
// with a CSS variable so no layout is measured in JS.

import { el, icon } from "../dom.js";

export function segmented({ label = "", options = [], value = null, onChange = null, className = "" } = {}) {
  const list = options.filter((o) => o && o.value != null);
  let index = Math.max(0, list.findIndex((o) => o.value === value));
  let current = list[index]?.value ?? null;

  const thumb = el("span", { class: "seg-thumb", "aria-hidden": "true" });
  const buttons = [];

  function paint() {
    node.style.setProperty("--seg-count", String(Math.max(1, list.length)));
    node.style.setProperty("--seg-index", String(index));
    buttons.forEach((b, i) => {
      b.setAttribute("aria-selected", i === index ? "true" : "false");
      b.tabIndex = i === index ? 0 : -1;
    });
  }

  function choose(next, { silent = false } = {}) {
    const i = list.findIndex((o) => o.value === next);
    if (i === -1) return;
    const changed = i !== index || current !== next;
    index = i;
    current = next;
    paint();
    if (changed && !silent) {
      try { onChange?.(next); } catch (e) { console.error("segmented onChange failed", e); }
    }
  }

  function onKeydown(e, i) {
    const dir = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    if (!dir || !list.length) return;
    e.preventDefault();
    const next = (i + dir + list.length) % list.length;
    buttons[next].focus?.();
    choose(list[next].value);
  }

  list.forEach((opt, i) => {
    buttons.push(el("button", {
      class: "seg",
      type: "button",
      role: "tab",
      "data-value": String(opt.value),
      "aria-selected": "false",
      onclick: () => choose(opt.value),
      onkeydown: (e) => onKeydown(e, i)
    },
      opt.icon ? icon(opt.icon, "icon icon-sm") : null,
      el("span", { class: "seg-label", text: opt.label ?? String(opt.value) }),
      opt.badge != null ? el("span", { class: "seg-badge", text: String(opt.badge) }) : null
    ));
  });

  const node = el("div", {
    class: `segmented ${className}`.trim(),
    role: "tablist",
    "aria-label": label || null
  }, thumb, ...buttons);
  paint();

  return {
    el: node,
    get value() { return current; },
    setValue(next, { silent = true } = {}) { choose(next, { silent }); },
    focus() { buttons[index]?.focus?.(); },
    dispose() {}
  };
}

// iOS switch row control. Returns { el, setChecked, isChecked } so callers can
// mirror external state changes without rebuilding the node.
export function switchControl({ checked = false, label = "", onChange = null, disabled = false } = {}) {
  let state = !!checked;
  const node = el("button", {
    class: "switch",
    type: "button",
    role: "switch",
    "aria-label": label || null,
    "aria-checked": state ? "true" : "false",
    disabled: !!disabled,
    onclick: () => {
      if (disabled) return;
      state = !state;
      node.setAttribute("aria-checked", state ? "true" : "false");
      try { onChange?.(state); } catch (e) { console.error("switch onChange failed", e); }
    }
  });
  return {
    el: node,
    isChecked: () => state,
    setChecked(next) {
      state = !!next;
      node.setAttribute("aria-checked", state ? "true" : "false");
    }
  };
}
