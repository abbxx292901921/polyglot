// Floating bottom tab bar: 4 root tabs with a sliding glass lens. The lens is
// positioned with --tab-index (equal-width cells, CSS translate only). Hidden
// whenever a full-screen page or the Style Lab is active; CSS also slides it
// away while the keyboard is open.

import { el, icon, triggerHaptic } from "../dom.js";

export const TAB_ITEMS = [
  { id: "home", label: "Home", icon: "home" },
  { id: "chars", label: "Characters", icon: "characters" },
  { id: "chat", label: "Chat", icon: "chat" },
  { id: "library", label: "Library", icon: "library" }
];

export function initTabBar({ store, router, root = document.getElementById("tabbar") } = {}) {
  if (!root) return { el: null, sync() {}, dispose() {} };
  const buttons = new Map();
  const lens = el("span", { class: "tab-lens", "aria-hidden": "true" });
  const nodes = [];
  for (const item of TAB_ITEMS) {
    const btn = el("button", {
      class: "tab",
      type: "button",
      "data-tab": item.id,
      onclick: () => {
        triggerHaptic(store.get().prefs.toggles.haptic, 8);
        router.go(item.id);
      }
    },
      el("span", { class: "tab-icon", "aria-hidden": "true" }, icon(item.icon)),
      el("span", { class: "tab-label", text: item.label })
    );
    buttons.set(item.id, btn);
    nodes.push(btn);
  }
  root.replaceChildren(lens, ...nodes);

  function sync(nav) {
    const tab = nav?.tab || "home";
    const hidden = !!nav?.settingsOpen || tab === "lab" || tab === "settings";
    root.hidden = hidden;
    root.classList.toggle("hidden", hidden);
    const activeIndex = TAB_ITEMS.findIndex((item) => item.id === tab);
    root.style.setProperty("--tab-index", String(Math.max(0, activeIndex)));
    if (tab !== "chat") {
      document.documentElement?.classList?.remove?.("in-active-chat");
      document.documentElement?.classList?.remove?.("composer-focus");
    }
    for (const item of TAB_ITEMS) {
      const btn = buttons.get(item.id);
      const active = !hidden && item.id === tab;
      btn.classList.toggle("active", active);
      if (active) {
        btn.setAttribute("aria-current", "page");
        btn.tabIndex = 0;
      } else {
        btn.removeAttribute("aria-current");
        btn.tabIndex = 0;
      }
    }
  }

  const unsub = store.subscribe((state) => sync(state.nav), (state) => state.nav);
  sync(store.get().nav);

  return {
    el: root,
    buttons,
    sync,
    dispose() { unsub(); }
  };
}
