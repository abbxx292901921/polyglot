// Theme engine for v2. Built-in themes come from shared js/config.js; v2
// adds "System" (follows the OS live) and "custom" (six pickers). Every
// applied theme also derives readable bubbles, accent ink, danger, code and
// chat scrim tokens via luminance, ported from v1's applyTheme.

import { THEMES } from "../../../js/config.js";
import { STORAGE } from "../store.js";

export const THEME_ORDER = ["system", "starlight", "ember", "biolume", "polyglot", "agnai", "amoled", "light", "custom"];

export const V2_THEMES = {
  ...THEMES,
  starlight: {
    label: "Starlight",
    bg: "#05060c", bg2: "#0a0c18", panel: "#121526",
    ink: "#f2f4fb", muted: "#9ea6c4", line: "#252b47",
    accent: "#a78bfa", action: "#a8b4d0", dialogue: "#ffbe64",
    stars: true
  },
  ember: {
    label: "Ember Dusk",
    bg: "#090507", bg2: "#130a0e", panel: "#1d1116",
    ink: "#faf0f2", muted: "#c49ca4", line: "#3a222b",
    accent: "#fb7185", action: "#b59ba4", dialogue: "#fbbf24",
    stars: true
  },
  biolume: {
    label: "Biolume",
    bg: "#040808", bg2: "#081211", panel: "#0e1d1c",
    ink: "#ecfbf7", muted: "#8fb7ae", line: "#1f3c38",
    accent: "#34d399", action: "#94b5b0", dialogue: "#f59e0b",
    stars: true
  }
};

const FALLBACK = V2_THEMES.starlight;

export function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return { r: 15, g: 20, b: 32 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

export function isHex6(v) {
  return /^#[0-9a-f]{6}$/i.test(String(v || ""));
}

export function rgbLum(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

export function mixHex(a, b, t) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  const ch = (p, q) => Math.round(p + (q - p) * t).toString(16).padStart(2, "0");
  return `#${ch(x.r, y.r)}${ch(x.g, y.g)}${ch(x.b, y.b)}`;
}

export function isLightTheme(vars) {
  return rgbLum(vars?.bg) > 0.5;
}

// Build a complete custom palette from user-picked fields. Missing fields
// derive from the base so light and dark custom themes both stay readable.
export function buildCustomVars(partial = {}) {
  const base = { ...FALLBACK, ...(partial || {}) };
  const bg = isHex6(base.bg) ? base.bg : FALLBACK.bg;
  const panel = isHex6(base.panel) ? base.panel : FALLBACK.panel;
  const ink = isHex6(base.ink) ? base.ink : FALLBACK.ink;
  const accent = isHex6(base.accent) ? base.accent : FALLBACK.accent;
  const action = isHex6(base.action) ? base.action : FALLBACK.action;
  const dialogue = isHex6(base.dialogue) ? base.dialogue : FALLBACK.dialogue;
  const light = rgbLum(bg) > 0.5;
  return {
    bg,
    bg2: isHex6(base.bg2) ? base.bg2 : mixHex(bg, light ? "#ffffff" : "#000000", light ? 0.5 : 0.16),
    panel,
    ink,
    muted: isHex6(base.muted) ? base.muted : mixHex(panel, ink, 0.6),
    line: isHex6(base.line) ? base.line : mixHex(panel, ink, 0.16),
    accent,
    action,
    dialogue
  };
}

export function deriveTokens(v) {
  const light = rgbLum(v.bg) > 0.5;
  const rgb = hexToRgb(v.bg);
  return {
    "--accent-ink": rgbLum(v.accent) > 0.28 ? "#070810" : "#ffffff",
    "--bubble-user": light ? mixHex(v.panel, v.accent, 0.16) : mixHex(v.panel, v.accent, 0.34),
    "--bubble-ai": light ? v.panel : mixHex(v.panel, v.bg, 0.18),
    "--accent-soft": light ? mixHex(v.panel, v.accent, 0.12) : mixHex(v.bg2, v.accent, 0.22),
    "--code-bg": light ? "rgba(15, 20, 32, 0.08)" : "rgba(0, 0, 0, 0.42)",
    "--diag-bg": light ? mixHex(v.bg, "#000000", 0.04) : mixHex(v.bg, "#000000", 0.4),
    "--danger": light ? "#b3261e" : "#fb7185",
    "--chat-scrim-a": `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.48)`,
    "--chat-scrim-b": `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.78)`
  };
}

function systemPrefersLight() {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-color-scheme: light)").matches);
  } catch {
    return false;
  }
}

// Resolve a stored theme name to the concrete palette that should render.
// `custom` falls back to the stored custom vars; unknown names fall back to
// Polyglot Dark exactly like v1.
export function resolveTheme(name, customVars = null) {
  const id = String(name || "starlight");
  if (id === "system") {
    const effective = systemPrefersLight() ? "light" : "starlight";
    return { id: "system", effective, label: "System", vars: { ...V2_THEMES[effective] } };
  }
  if (id === "custom" && customVars && typeof customVars === "object") {
    const vars = buildCustomVars(customVars);
    return { id: "custom", effective: "custom", label: "Custom", vars };
  }
  if (V2_THEMES[id]) {
    return { id, effective: id, label: V2_THEMES[id].label, vars: { ...V2_THEMES[id] } };
  }
  return { id: "starlight", effective: "starlight", label: V2_THEMES.starlight.label, vars: { ...V2_THEMES.starlight } };
}

const CSS_VARS = ["bg", "bg2", "panel", "ink", "muted", "line", "accent", "action", "dialogue"];

function writeVars(target, vars, paletteId) {
  const light = isLightTheme(vars);
  for (const k of CSS_VARS) target.style.setProperty(`--${k}`, vars[k]);
  for (const [k, val] of Object.entries(deriveTokens(vars))) target.style.setProperty(k, val);
  target.dataset.theme = light ? "light" : "dark";
  target.dataset.palette = paletteId || "starlight";
  const showStars = !light && (vars.stars === true || paletteId === "amoled" || paletteId === "starlight" || paletteId === "ember" || paletteId === "biolume");
  target.dataset.stars = showStars ? "on" : "off";
}

export function createTheme(store) {
  let resolved = resolveTheme("starlight", null);
  let media = null;
  const root = document.documentElement;

  const refresh = () => {
    const prefs = store.get().prefs.theme;
    resolved = resolveTheme(prefs.name, prefs.vars);
    writeVars(root, resolved.vars, resolved.effective);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute("content", resolved.vars.bg);
    // Keep the v1 theme preset list (if both UIs ever share a tab) in sync.
    const sel = document.getElementById("theme-preset");
    if (sel && sel.value !== resolved.id) sel.value = resolved.id;
  };

  const apply = (name, customVars = undefined, { persist = true } = {}) => {
    const cur = store.get().prefs.theme;
    const nextName = THEME_ORDER.includes(name) ? name : "starlight";
    let nextVars = customVars !== undefined ? customVars : cur.vars;
    if (nextName === "custom") {
      nextVars = buildCustomVars(nextVars || readSavedCustom() || fallbackCustomBase());
    } else {
      nextVars = null;
    }
    if (persist) {
      try {
        const resolvedNow = resolveTheme(nextName, nextVars);
        localStorage.setItem(STORAGE.theme, nextName);
        localStorage.setItem(STORAGE.themeVars, JSON.stringify(resolvedNow.vars));
        if (nextName === "custom") localStorage.setItem(STORAGE.customTheme, JSON.stringify(nextVars));
      } catch { /* private mode: session-only theme */ }
    }
    store.set((s) => ({ ...s, prefs: { ...s.prefs, theme: { name: nextName, vars: nextVars } } }));
    refresh();
    return resolved;
  };

  const onSystemChange = () => {
    if (store.get().prefs.theme.name === "system") refresh();
  };

  const unwatch = store.subscribe(() => refresh(), (s) => s.prefs.theme);

  try {
    media = window.matchMedia("(prefers-color-scheme: light)");
    media.addEventListener?.("change", onSystemChange);
    if (!media.addEventListener && media.addListener) media.addListener(onSystemChange);
  } catch { media = null; }

  // Initial theme is applied synchronously at creation (before first paint
  // if the module runs in <head>-like order at end of body).
  const bootPref = store.get().prefs.theme;
  const bootResolved = bootPref.name === "custom"
    ? resolveTheme("custom", bootPref.vars || readSavedCustom())
    : resolveTheme(bootPref.name, bootPref.vars);
  resolved = bootResolved;
  writeVars(root, bootResolved.vars, bootResolved.effective);
  if (THEME_ORDER.includes(bootPref.name)) {
    try {
      localStorage.setItem(STORAGE.theme, bootPref.name);
    } catch { /* noop */ }
  }

  return {
    apply,
    refresh,
    current: () => resolved,
    dispose() {
      unwatch();
      try {
        media?.removeEventListener?.("change", onSystemChange);
        if (media && !media.removeEventListener && media.removeListener) media.removeListener(onSystemChange);
      } catch { /* noop */ }
    }
  };
}

export function fallbackCustomBase() {
  return {
    bg: FALLBACK.bg, bg2: FALLBACK.bg2, panel: FALLBACK.panel,
    ink: FALLBACK.ink, muted: FALLBACK.muted, line: FALLBACK.line,
    accent: FALLBACK.accent, action: FALLBACK.action, dialogue: FALLBACK.dialogue
  };
}

// Last user-tuned custom palette (v2-only key) so switching to a built-in
// theme and back to Custom keeps the picks. Falls back to the Polyglot base.
export function readSavedCustom() {
  try {
    const raw = localStorage.getItem(STORAGE.customTheme);
    const v = raw ? JSON.parse(raw) : null;
    if (v && typeof v === "object") return buildCustomVars(v);
  } catch { /* private mode / corrupt value */ }
  return buildCustomVars(fallbackCustomBase());
}

export const CUSTOM_FIELDS = [
  { key: "bg", label: "Background" },
  { key: "panel", label: "Panel" },
  { key: "ink", label: "Ink" },
  { key: "accent", label: "Accent" },
  { key: "action", label: "Action *text*" },
  { key: "dialogue", label: "Dialogue \"text\"" }
];
