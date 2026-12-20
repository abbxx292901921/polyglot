// Tab + push-stack router for v2. Four root tabs (Home, Characters, Chat,
// Library) plus full-screen pages (detail, settings, lab) mirrored into
// history so the hardware/browser Back button pops a page instead of leaving
// the app. Tab switches use replaceState and never pile history entries.
//
// Navigation rules:
// - Switching tabs keeps each tab's own push stack (Characters remembers a
//   pushed detail); tapping the tab you are already on pops to its root.
// - Settings is pushed over the current tab with its own sub-page stack.
// - Back pops locally first (synchronous, works everywhere) and asks history
//   to step back too so the browser entry stays aligned. popstate applies the
//   recorded snapshot (identical state when it came from a local pop).

import { clear } from "../dom.js";
import { STORAGE } from "../store.js";
import { err as logErr } from "../../../js/diagnostics.js";

export const ROOT_TABS = ["home", "chars", "chat", "library"];
const ALL_TABS = new Set([...ROOT_TABS, "lab"]);
const PERSISTENT = ["home", "chars", "chat", "library", "settings", "lab"];

const ROOT_IDS = {
  home: "view-home",
  chars: "view-chars",
  chat: "chat-pane",
  library: "view-library",
  settings: "view-settings",
  lab: "view-lab",
  detail: "view-detail"
};

function cleanStacks(stacks) {
  const chars = Array.isArray(stacks?.characters) ? stacks.characters : [];
  return {
    characters: chars
      .filter((s) => s && s.view === "detail" && Number.isFinite(Number(s.id)))
      .map((s) => ({ view: "detail", id: Number(s.id) }))
  };
}

function sanitizeNav(raw, base) {
  const tab = ALL_TABS.has(raw?.tab) ? raw.tab : base.tab;
  return {
    tab,
    stacks: cleanStacks(raw?.stacks),
    settingsOpen: !!raw?.settingsOpen,
    settingsStack: Array.isArray(raw?.settingsStack)
      ? raw.settingsStack.filter((s) => typeof s === "string" && /^[a-z-]{2,24}$/.test(s))
      : [],
    libraryTab: ["presets", "books", "regex"].includes(raw?.libraryTab) ? raw.libraryTab : base.libraryTab
  };
}

function snapshot(nav, depth) {
  return {
    v2: true,
    depth,
    tab: nav.tab,
    stacks: { characters: nav.stacks.characters.map((s) => ({ ...s })) },
    settingsOpen: nav.settingsOpen,
    settingsStack: [...nav.settingsStack],
    libraryTab: nav.libraryTab
  };
}

export function activeKeyOf(nav) {
  if (!nav) return "home";
  if (nav.settingsOpen) return "settings";
  if (nav.tab === "chars") {
    const top = nav.stacks.characters[nav.stacks.characters.length - 1];
    if (top) return `detail:${top.id}`;
  }
  if (nav.tab === "lab") return "lab";
  return ROOT_TABS.includes(nav.tab) ? nav.tab : "home";
}

export function createRouter({ store, views, ctx, onChange = null, persistTab = true }) {
  const roots = {};
  for (const [key, id] of Object.entries(ROOT_IDS)) {
    const node = document.getElementById(id);
    if (node) roots[key] = node;
  }
  const mounted = new Map(); // view key -> cleanup fn
  let detailMountedId = null;
  let depth = 0;
  let activeKey = null;
  let lastRootTab = ROOT_TABS.includes(store.get().nav.tab) ? store.get().nav.tab : "home";
  let lastDetailId = null;
  const scrollPos = new Map();

  const motionOn = () =>
    store.get().prefs.toggles.motion !== false &&
    !document.documentElement.classList.contains("calm");

  function canVT() {
    return typeof document.startViewTransition === "function";
  }

  function mountInto(key, params = null) {
    const root = roots[key];
    const view = views[key];
    if (!root || !view || mounted.has(key)) return;
    // Views own their root markup (chat reuses the static pane from
    // index.html; everything else clears and builds its skeleton). Unmounting
    // clears the root, so a remount always starts from a clean node.
    let cleanup = null;
    try {
      cleanup = view.mount(root, ctx, params);
    } catch (e) {
      logErr("E_UI_VIEW", `${key} mount failed: ${e?.message || e}`);
    }
    const fn = typeof cleanup === "function"
      ? cleanup
      : (cleanup && typeof cleanup.unmount === "function" ? () => cleanup.unmount() : null);
    mounted.set(key, fn || (() => {}));
  }

  function unmountKey(key) {
    const fn = mounted.get(key);
    if (fn) {
      try { fn(); } catch (e) { logErr("E_UI_VIEW", `${key} unmount failed: ${e?.message || e}`); }
    }
    mounted.delete(key);
    const root = roots[key];
    if (root) clear(root);
  }

  function focusRoot(root) {
    if (!root || typeof root.focus !== "function") return;
    try { root.focus({ preventScroll: true }); } catch { /* noop */ }
  }

  function rootKeyOf(key) {
    if (key.startsWith("detail:")) return "chars";
    return key;
  }

  function applyView(nav) {
    const key = activeKeyOf(nav);
    const detailId = key.startsWith("detail:") ? Number(key.slice("detail:".length)) : null;
    const detailKey = detailId != null;
    const changed = key !== activeKey;
    const prevKey = activeKey;

    const swap = () => {
      // Remember scroll position of the root we are leaving.
      if (prevKey && changed) {
        const prevRootKey = rootKeyOf(prevKey);
        if (PERSISTENT.includes(prevKey) && roots[prevRootKey]) {
          const top = roots[prevRootKey].scrollTop;
          if (typeof top === "number") scrollPos.set(prevKey, top);
        }
      }

      // Lazy-mount the persistent root view for this key exactly once.
      const rootKey = rootKeyOf(key);
      if (PERSISTENT.includes(rootKey) && roots[rootKey] && !mounted.has(rootKey)) {
        mountInto(rootKey);
      }

      // Detail mounts fresh for each character id and unmounts on pop.
      if (detailKey) {
        if (detailMountedId !== detailId) {
          if (mounted.has("detail")) unmountKey("detail");
          detailMountedId = detailId;
          mountInto("detail", { id: detailId });
        }
      } else if (mounted.has("detail")) {
        unmountKey("detail");
        detailMountedId = null;
      }

      // Visibility is driven ONLY by `hidden` (never innerHTML / display strings).
      for (const [k, root] of Object.entries(roots)) {
        let visible;
        if (k === "detail") visible = detailKey;
        else if (k === "settings" || k === "lab") visible = k === key;
        else visible = k === key;
        root.hidden = !visible;
        root.classList.toggle("is-active", visible);
      }

      activeKey = key;
      if (detailKey) lastDetailId = detailId;
      else if (key === "chars") lastDetailId = null;
      if (ROOT_TABS.includes(key)) lastRootTab = key;

      // Restore the persistent root's saved scroll position after showing it.
      if (PERSISTENT.includes(key) && key !== "chat") {
        const saved = scrollPos.get(key);
        const root = roots[key];
        if (saved != null && root) {
          const restore = () => {
            if (activeKey === key && typeof root.scrollTop === "number") root.scrollTop = saved;
          };
          if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(restore);
          else restore();
        }
      }

      try { onChange?.(nav, key); } catch (e) { logErr("E_UI_VIEW", `onChange failed: ${e?.message || e}`); }

      // Move focus to the newly shown page for keyboard / VoiceOver users.
      if (changed) {
        const focusTarget = detailKey ? roots.detail : roots[key];
        if (focusTarget) {
          const defer = () => focusRoot(focusTarget);
          if (typeof window.requestAnimationFrame === "function") window.requestAnimationFrame(defer);
          else defer();
        }
      }
    };

    if (changed && activeKey && motionOn() && canVT()) {
      try {
        const transition = document.startViewTransition(swap);
        if (transition && typeof transition.finished?.catch === "function") transition.finished.catch(() => {});
        return;
      } catch { /* fall through to the synchronous swap */ }
    }
    swap();
  }

  function persistTabKey(tab) {
    if (!persistTab) return;
    if (!ROOT_TABS.includes(tab)) return;
    try { localStorage.setItem(STORAGE.tab, tab); } catch { /* noop */ }
    lastRootTab = tab;
  }

  function writeHistory(nav, nextDepth, mode) {
    try {
      const snap = snapshot(nav, nextDepth);
      if (mode === "push") history.pushState(snap, "");
      else history.replaceState(snap, "");
      return true;
    } catch {
      return false;
    }
  }

  function commit(nav, mode) {
    store.set((s) => ({ ...s, nav }));
    if (mode === "push") {
      depth++;
      writeHistory(nav, depth, "push");
    } else {
      depth = 0;
      writeHistory(nav, 0, "replace");
    }
    applyView(nav);
  }

  function go(tab) {
    if (!ALL_TABS.has(tab)) return;
    const cur = store.get().nav;
    const onSameTab = cur.tab === tab;
    const atRoot = !cur.settingsOpen && !cur.stacks.characters.length;
    if (onSameTab && atRoot) return;
    persistTabKey(tab);
    // Switching tabs preserves the per-tab stack; tapping the current tab
    // (or leaving a tab that is under Settings) pops to the tab root.
    const keepStack = tab === "chars" && !onSameTab && !cur.settingsOpen;
    const next = {
      ...cur,
      tab,
      stacks: keepStack ? cur.stacks : { characters: [] },
      settingsOpen: false,
      settingsStack: []
    };
    commit(next, "replace");
  }

  function pushDetail(id) {
    const num = Number(id);
    if (!Number.isFinite(num)) return;
    const cur = store.get().nav;
    const top = cur.stacks.characters[cur.stacks.characters.length - 1];
    if (cur.tab === "chars" && !cur.settingsOpen && top && top.id === num) return;
    // Detail is pushed in the Characters stack: go to the Characters tab and
    // open the character (replacing whatever was current with a push from the
    // root so Back always returns to the shelf).
    const stack = [{ view: "detail", id: num }];
    try { localStorage.setItem(STORAGE.detailChar, String(num)); } catch { /* noop */ }
    commit({
      ...cur,
      tab: "chars",
      stacks: { ...cur.stacks, characters: stack },
      settingsOpen: false,
      settingsStack: []
    }, "push");
  }

  function openLab() {
    const cur = store.get().nav;
    if (cur.tab === "lab" && !cur.settingsOpen) return;
    commit({ ...cur, tab: "lab", settingsOpen: false, settingsStack: [] }, "replace");
  }

  function openSettings(sub = null) {
    const cur = store.get().nav;
    if (cur.settingsOpen) {
      if (sub) settingsSub(sub);
      return;
    }
    const settingsStack = sub ? [sub] : [];
    commit({ ...cur, settingsOpen: true, settingsStack }, "push");
  }

  function settingsSub(page) {
    const cur = store.get().nav;
    if (!cur.settingsOpen || typeof page !== "string" || !page) return;
    if (cur.settingsStack[cur.settingsStack.length - 1] === page) return;
    commit({ ...cur, settingsStack: [...cur.settingsStack, page] }, "push");
  }

  function canGoBack() {
    return depth > 0;
  }

  function popLocal() {
    const cur = store.get().nav;
    let next = null;
    if (cur.settingsStack.length) {
      next = { ...cur, settingsStack: cur.settingsStack.slice(0, -1) };
    } else if (cur.settingsOpen) {
      next = { ...cur, settingsOpen: false, settingsStack: [] };
    } else if (cur.stacks.characters.length) {
      next = { ...cur, stacks: { ...cur.stacks, characters: cur.stacks.characters.slice(0, -1) } };
    }
    if (!next) return false;
    depth = Math.max(0, depth - 1);
    store.set((s) => ({ ...s, nav: next }));
    writeHistory(next, depth, "replace");
    applyView(next);
    return true;
  }

  // Back is synchronous: pop local state, then step the browser history so
  // popstate lands on the same snapshot (idempotent applyView).
  function back() {
    const popped = popLocal();
    if (!popped) return;
    try { history.back(); } catch { /* history unavailable */ }
  }

  function settingsBack() {
    const cur = store.get().nav;
    if (cur.settingsStack.length || cur.settingsOpen) back();
  }

  function closeSettings() {
    const cur = store.get().nav;
    if (!cur.settingsOpen) return;
    back();
  }

  function popDetail() {
    const cur = store.get().nav;
    if (!cur.stacks.characters.length) return;
    back();
  }

  function onPopState(event) {
    const state = event?.state;
    if (!state || state.v2 !== true) return;
    depth = Number.isFinite(Number(state.depth)) ? Math.max(0, Number(state.depth)) : 0;
    const base = store.get().nav;
    const nav = sanitizeNav(state, base);
    if (ROOT_TABS.includes(nav.tab)) lastRootTab = nav.tab;
    store.set((s) => ({ ...s, nav }));
    applyView(nav);
  }

  function start() {
    const raw = store.get().nav;
    const nav = sanitizeNav(raw, raw);
    // A reload never restores a pushed stack; settings/lab overlays are not
    // persisted, so the first view is always a root tab.
    nav.stacks = { characters: [] };
    nav.settingsOpen = false;
    nav.settingsStack = [];
    if (nav.tab === "lab" || nav.tab === "settings") nav.tab = ROOT_TABS.includes(raw.tab) ? raw.tab : lastRootTab;
    store.set((s) => ({ ...s, nav }));
    depth = 0;
    writeHistory(nav, 0, "replace");
    window.addEventListener("popstate", onPopState);
    applyView(nav);
  }

  // Public "back to previous root tab" used by the lab header.
  function leaveLab() {
    go(lastRootTab || "home");
  }

  function dispose() {
    window.removeEventListener("popstate", onPopState);
    for (const key of [...mounted.keys()]) unmountKey(key);
  }

  return {
    start,
    dispose,
    go,
    pushDetail,
    popDetail,
    back,
    openSettings,
    settingsSub,
    settingsBack,
    closeSettings,
    openLab,
    leaveLab,
    canGoBack,
    activeKey: () => activeKey,
    depth: () => depth,
    lastDetailId: () => lastDetailId,
    _onPopState: onPopState,
    _refresh: () => applyView(store.get().nav)
  };
}
