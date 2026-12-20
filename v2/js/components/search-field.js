// Search field with a trailing clear button and a debounced change callback.

import { el, icon, debounce } from "../dom.js";

export function searchField({
  placeholder = "Search…",
  label = "Search",
  value = "",
  onInput = null,
  delay = 160,
  name = ""
} = {}) {
  let current = String(value ?? "");
  const inputId = `search-${++searchField._seq}`;
  const input = el("input", {
    class: "input search-input",
    id: inputId,
    type: "search",
    name: name || null,
    placeholder,
    value: current,
    autocomplete: "off",
    autocapitalize: "none",
    spellcheck: "false",
    enterkeyhint: "search",
    "aria-label": label
  });
  const clearBtn = el("button", {
    class: "search-clear",
    type: "button",
    "aria-label": "Clear search",
    hidden: !current,
    onclick: () => {
      if (!input.value) return;
      input.value = "";
      current = "";
      syncClear();
      debounced.cancel?.();
      emit("", true);
      input.focus?.();
    }
  }, icon("close", "icon icon-sm"));

  const emit = (text, immediate = false) => {
    try { onInput?.(text, { immediate }); } catch (e) { console.error("searchField onInput failed", e); }
  };
  const debounced = debounce((text) => emit(text, false), Math.max(0, Number(delay) || 0));

  function syncClear() {
    clearBtn.hidden = !input.value;
    node.classList.toggle("has-value", !!input.value);
  }
  function setValue(next, { silent = true } = {}) {
    current = String(next ?? "");
    input.value = current;
    syncClear();
    debounced.cancel?.();
    if (!silent) emit(current, true);
  }

  input.addEventListener("input", () => {
    current = input.value;
    syncClear();
    if (!current) {
      debounced.cancel?.();
      emit("", false);
      return;
    }
    debounced(current);
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      e.preventDefault();
      debounced.cancel?.();
      emit(input.value, true);
    }
  });

  const node = el("div", { class: `search-field${current ? " has-value" : ""}` },
    el("span", { class: "search-icon", "aria-hidden": "true" }, icon("search", "icon icon-sm")),
    input,
    clearBtn
  );
  syncClear();

  return {
    el: node,
    input,
    getValue: () => input.value,
    setValue,
    focus() { input.focus?.(); },
    dispose() { debounced.cancel?.(); }
  };
}
searchField._seq = 0;
