// Small observable UI store. Holds session/UI state only — never whole data
// tables (those live in repo.js caches). Listeners run in a microtask and
// may pass a selector so a view only wakes for the slice it cares about.

import { prefersReducedMotion } from "./dom.js";

export const AVATAR_MODES = ["off", "header", "background", "both"];
export const SELECTION_KEYS = ["characterId", "chatId", "personaId", "presetId", "providerId"];
export const DOMAIN_NAMES = ["characters", "personas", "chats", "messages", "lorebooks", "presets", "providers", "regex"];

export const STORAGE = {
  toggles: "polyglot.toggles",
  haptic: "polyglot.haptic",
  theme: "polyglot.theme",
  themeVars: "polyglot.themeVars",
  detailChar: "polyglot.detailChar",
  view: "polyglot.view",
  tab: "polyglot.v2.tab",
  libraryTab: "polyglot.v2.libraryTab",
  pins: "polyglot.v2.pins",
  solid: "polyglot.v2.solid",
  privacy: "polyglot.v2.privacy",
  world: "polyglot.v2.world",
  lastExport: "polyglot.v2.lastExport",
  customTheme: "polyglot.v2.customTheme",
  composerDrafts: "polyglot.v2.composerDrafts",
  previewDismissed: "polyglot.v2.previewDismissed"
};

function lsGet(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function lsSet(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch { /* private mode / quota: prefs stay session-only */ }
}

function lsRemove(key) {
  try {
    localStorage.removeItem(key);
  } catch { /* noop */ }
}

function parseJson(raw, fallback) {
  try {
    const v = JSON.parse(raw || "null");
    return v ?? fallback;
  } catch {
    return fallback;
  }
}

export function readToggles() {
  const t = parseJson(lsGet(STORAGE.toggles), null);
  if (t && typeof t === "object") {
    return {
      stream: t.stream !== false,
      thought: t.thought !== false,
      haptic: t.haptic !== false,
      motion: typeof t.motion === "boolean" ? t.motion : !prefersReducedMotion(),
      avatar: AVATAR_MODES.includes(t.avatar) ? t.avatar : "header"
    };
  }
  return { stream: true, thought: true, haptic: true, motion: !prefersReducedMotion(), avatar: "header" };
}

export function writeToggles(toggles) {
  const t = normalizeToggles(toggles);
  lsSet(STORAGE.toggles, JSON.stringify(t));
  // v1 mirrors haptics as its own key; keep it in sync.
  lsSet(STORAGE.haptic, t.haptic ? "on" : "off");
  return t;
}

export function normalizeToggles(partial = {}, base = readToggles()) {
  const src = { ...base, ...(partial || {}) };
  return {
    stream: src.stream !== false,
    thought: src.thought !== false,
    haptic: src.haptic !== false,
    motion: typeof src.motion === "boolean" ? src.motion : !prefersReducedMotion(),
    avatar: AVATAR_MODES.includes(src.avatar) ? src.avatar : "header"
  };
}

export function readSelection() {
  const out = {};
  for (const key of SELECTION_KEYS) {
    const n = Number(lsGet(`polyglot.${key}`));
    out[key] = Number.isFinite(n) && n > 0 ? n : null;
  }
  return out;
}

export function persistSelection(selection) {
  for (const key of SELECTION_KEYS) {
    const v = selection?.[key];
    if (v == null) lsRemove(`polyglot.${key}`);
    else lsSet(`polyglot.${key}`, String(v));
  }
}

export function readFlag(key, fallback) {
  const raw = lsGet(key);
  if (raw === "1") return true;
  if (raw === "0") return false;
  return fallback;
}

export function writeFlag(key, on) {
  lsSet(key, on ? "1" : "0");
}

// Raw string access for v2-only scalar prefs (lastExport, etc.). Views pass
// their own STORAGE key; unknown keys are never touched.
export function readString(key, fallback = "") {
  const raw = lsGet(key);
  return raw == null ? fallback : raw;
}

export function writeString(key, value) {
  if (value == null) lsRemove(key);
  else lsSet(key, value);
}

export function readPins() {
  const raw = parseJson(lsGet(STORAGE.pins), []);
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))];
}

export function writePins(ids) {
  const clean = [...new Set((ids || []).map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0))];
  lsSet(STORAGE.pins, JSON.stringify(clean));
  return clean;
}

export function readComposerDrafts() {
  const raw = parseJson(lsGet(STORAGE.composerDrafts), {});
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out = {};
  for (const [k, v] of Object.entries(raw)) {
    if (typeof v === "string" && v) out[k] = v.slice(0, 8000);
  }
  return out;
}

export function writeComposerDrafts(map) {
  const entries = Object.entries(map || {})
    .filter(([, v]) => typeof v === "string" && v.trim())
    .slice(-20);
  const trimmed = Object.fromEntries(entries.map(([k, v]) => [k, v.slice(0, 8000)]));
  try {
    if (entries.length) lsSet(STORAGE.composerDrafts, JSON.stringify(trimmed));
    else lsRemove(STORAGE.composerDrafts);
  } catch { /* noop */ }
  return trimmed;
}

export function readSavedTab() {
  const t = lsGet(STORAGE.tab);
  return ["home", "chars", "chat", "library"].includes(t) ? t : "home";
}

export function createStore(initial) {
  let state = initial;
  const subs = new Set();
  let queued = false;
  let flushScheduled = false;

  const flush = () => {
    flushScheduled = false;
    if (!queued) return;
    queued = false;
    for (const sub of [...subs]) {
      if (!sub.active) continue;
      try {
        if (!sub.select || sub.select(state) !== sub.last) {
          sub.last = sub.select ? sub.select(state) : undefined;
          sub.fn(state);
        }
      } catch (e) {
        console.error("store subscriber failed", e);
      }
    }
  };
  const schedule = () => {
    if (!queued) queued = true;
    if (flushScheduled) return;
    flushScheduled = true;
    queueMicrotask(flush);
  };

  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === "function" ? patch(state) : { ...state, ...patch };
      if (!next || next === state) return state;
      state = next;
      schedule();
      return state;
    },
    subscribe(fn, select = null) {
      const sub = { fn, select, active: true, last: select ? select(state) : undefined };
      subs.add(sub);
      return () => {
        sub.active = false;
        subs.delete(sub);
      };
    }
  };
}

export function createAppStore() {
  const savedTheme = lsGet(STORAGE.theme) || "starlight";
  const themeVars = parseJson(lsGet(STORAGE.themeVars), null);
  const savedTab = readSavedTab();
  const libraryTab = ["presets", "books", "regex"].includes(lsGet(STORAGE.libraryTab))
    ? lsGet(STORAGE.libraryTab)
    : "presets";
  return createStore({
    boot: { ready: false, error: null },
    nav: {
      tab: savedTab,
      stacks: { characters: [] },
      settingsOpen: false,
      settingsStack: [],
      libraryTab
    },
    selection: readSelection(),
    prefs: {
      toggles: readToggles(),
      theme: { name: savedTheme, vars: themeVars && typeof themeVars === "object" ? themeVars : null },
      solid: readFlag(STORAGE.solid, false),
      privacyShield: readFlag(STORAGE.privacy, true),
      pins: readPins()
    },
    generation: { status: "idle", chatId: null, kind: null, startedAt: 0, headersAt: 0, firstTokenAt: 0 },
    drafts: { composer: readComposerDrafts(), preset: {}, provider: {} }
  });
}

// --- persisted actions ----------------------------------------------------

export function updateSelection(store, partial) {
  const next = { ...store.get().selection, ...partial };
  persistSelection(next);
  store.set((s) => ({ ...s, selection: next }));
  return next;
}

export function updateToggles(store, partial) {
  const next = writeToggles(normalizeToggles(partial, store.get().prefs.toggles));
  store.set((s) => ({ ...s, prefs: { ...s.prefs, toggles: next } }));
  return next;
}

export function togglePin(store, chatId) {
  const cur = store.get().prefs.pins;
  const next = cur.includes(chatId) ? cur.filter((id) => id !== chatId) : [...cur, chatId];
  const saved = writePins(next);
  store.set((s) => ({ ...s, prefs: { ...s.prefs, pins: saved } }));
  return saved;
}

export function setSolid(store, on) {
  writeFlag(STORAGE.solid, !!on);
  store.set((s) => ({ ...s, prefs: { ...s.prefs, solid: !!on } }));
}

export function setPrivacyShield(store, on) {
  writeFlag(STORAGE.privacy, !!on);
  store.set((s) => ({ ...s, prefs: { ...s.prefs, privacyShield: !!on } }));
}

export function setLibraryTab(store, tab) {
  if (!["presets", "books", "regex"].includes(tab)) return;
  lsSet(STORAGE.libraryTab, tab);
  store.set((s) => ({ ...s, nav: { ...s.nav, libraryTab: tab } }));
}

export function setComposerDraft(store, chatId, text) {
  if (chatId == null) return;
  const cur = { ...store.get().drafts.composer };
  if (text && text.trim()) cur[chatId] = text;
  else delete cur[chatId];
  const saved = writeComposerDrafts(cur);
  store.set((s) => ({ ...s, drafts: { ...s.drafts, composer: saved } }));
}

export function storageKeysSnapshot() {
  return Object.values(STORAGE);
}
