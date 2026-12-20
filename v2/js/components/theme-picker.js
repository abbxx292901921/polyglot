// Theme picker for Settings and Style Lab: six choices (System, four built-in
// palettes, Custom with six color pickers) + a live preview of both bubbles.
// All colors are applied through theme.js; swatches and preview react to the
// real theme variables on <html>.

import { el, icon } from "../dom.js";
import { THEMES } from "../../../js/config.js";
import {
  THEME_ORDER, V2_THEMES, CUSTOM_FIELDS, buildCustomVars, readSavedCustom
} from "../services/theme.js";

const OPTIONS = [
  { id: "system", label: "System", sub: "Follows iOS light/dark" },
  { id: "starlight", label: V2_THEMES.starlight.label, sub: "Obsidian black + stars" },
  { id: "ember", label: V2_THEMES.ember.label, sub: "Rose & amber dusk" },
  { id: "biolume", label: V2_THEMES.biolume.label, sub: "Emerald & copper night" },
  { id: "polyglot", label: V2_THEMES.polyglot.label, sub: "Classic deep blue" },
  { id: "agnai", label: V2_THEMES.agnai.label, sub: "Warm editorial brown" },
  { id: "amoled", label: V2_THEMES.amoled.label, sub: "True black + stars" },
  { id: "light", label: V2_THEMES.light.label, sub: "Warm paper, dark ink" },
  { id: "custom", label: "Custom", sub: "Your six colors" }
];

const HEX6 = /^#[0-9a-f]{6}$/i;

function makeSwatch() {
  return el("span", { class: "theme-swatch", "aria-hidden": "true" },
    el("span", { class: "swatch-bar swatch-bar-a" }),
    el("span", { class: "swatch-bar swatch-bar-b" }),
    el("span", { class: "swatch-dot" })
  );
}

function paintSwatch(swatch, vars, system = false) {
  const v = vars || THEMES.polyglot;
  swatch.style.setProperty("--sw-bg", v.bg);
  swatch.style.setProperty("--sw-bg2", v.bg2 || v.bg);
  swatch.style.setProperty("--sw-panel", v.panel);
  swatch.style.setProperty("--sw-ink", v.ink);
  swatch.style.setProperty("--sw-accent", v.accent);
  swatch.style.setProperty("--sw-action", v.action || v.muted || v.ink);
  swatch.style.setProperty("--sw-dialogue", v.dialogue || v.accent);
  swatch.classList.toggle("is-system", !!system);
}

export function createThemePicker({ store, theme, className = "" } = {}) {
  const buttons = new Map();
  const swatches = new Map();
  const checks = new Map();
  let selected = THEME_ORDER.includes(store.get().prefs.theme.name) ? store.get().prefs.theme.name : "starlight";
  let lastCustom = readSavedCustom();

  const grid = el("div", { class: "theme-grid", role: "group", "aria-label": "Theme" });

  for (const opt of OPTIONS) {
    const swatch = makeSwatch();
    swatches.set(opt.id, swatch);
    if (opt.id === "custom") paintSwatch(swatch, lastCustom, false);
    else if (opt.id === "system") paintSwatch(swatch, V2_THEMES.starlight, true);
    else paintSwatch(swatch, V2_THEMES[opt.id] || THEMES[opt.id], false);

    const check = el("span", { class: "theme-check", "aria-hidden": "true" }, icon("check", "icon icon-sm"));
    checks.set(opt.id, check);
    const btn = el("button", {
      class: "theme-option",
      type: "button",
      "aria-pressed": "false",
      "data-theme-id": opt.id,
      onclick: () => choose(opt.id)
    }, swatch, el("span", { class: "theme-option-text" },
        el("span", { class: "theme-option-label", text: opt.label }),
        el("span", { class: "theme-option-sub", text: opt.sub })
      ), check);
    buttons.set(opt.id, btn);
    grid.appendChild(btn);
  }

  const fields = {};
  const colorGrid = el("div", { class: "color-grid" });
  const customPanel = el("div", { class: "custom-editor", hidden: true },
    el("p", { class: "custom-title", text: "Custom colors" }),
    colorGrid
  );

  function onColor(key, raw) {
    const value = String(raw || "").trim().toLowerCase();
    if (!HEX6.test(value)) return;
    const next = buildCustomVars({ ...(lastCustom || {}), [key]: value });
    lastCustom = next;
    theme.apply("custom", next);
    paintSwatch(swatches.get("custom"), next, false);
  }

  CUSTOM_FIELDS.forEach((f) => {
    const inputId = `custom-color-${f.key}`;
    const input = el("input", {
      class: "color-input",
      type: "color",
      id: inputId,
      value: (lastCustom?.[f.key] || "#000000").toLowerCase(),
      "aria-label": f.label,
      oninput: (e) => onColor(f.key, e?.target?.value ?? input.value)
    });
    const hex = el("code", { class: "color-hex", text: (lastCustom?.[f.key] || "#000000") });
    const label = el("label", { class: "color-field", for: inputId },
      el("span", { class: "color-name", text: f.label }),
      el("span", { class: "color-value" }, input, hex)
    );
    if (colorGrid) colorGrid.appendChild(label);
    fields[f.key] = { input, hex, label, name: f.label };
  });

  const preview = el("div", { class: "theme-preview", "aria-hidden": "true" },
    el("div", { class: "preview-bubble preview-user" },
      el("span", { class: "dialogue", text: "\"Stay a while.\"" })
    ),
    el("div", { class: "preview-bubble preview-ai" },
      el("p", null,
        el("em", { class: "action", text: "*She smiles*" }),
        " ",
        el("span", { class: "dialogue", text: "\"You made it.\"" })
      ),
      el("p", { class: "preview-muted", text: "Bubble, action and dialogue colors update live." })
    )
  );

  const node = el("div", { class: `theme-picker ${className}`.trim() }, grid, customPanel, preview);

  function choose(id) {
    if (!THEME_ORDER.includes(id)) return;
    if (id === "custom") {
      const cur = store.get().prefs.theme;
      const vars = cur.name === "custom" && cur.vars ? cur.vars : lastCustom;
      lastCustom = buildCustomVars(vars || readSavedCustom());
      theme.apply("custom", lastCustom);
    } else {
      theme.apply(id);
    }
  }

  function paintFields(vars) {
    if (!vars) return;
    for (const f of CUSTOM_FIELDS) {
      const entry = fields[f.key];
      if (!entry) continue;
      const val = String(vars[f.key] || "#000000").toLowerCase();
      if (entry.input.value !== val) entry.input.value = val;
      entry.hex.textContent = val;
    }
  }

  function sync() {
    const pref = store.get().prefs.theme;
    selected = THEME_ORDER.includes(pref.name) ? pref.name : "polyglot";
    if (selected === "custom" && pref.vars && typeof pref.vars === "object") {
      lastCustom = buildCustomVars(pref.vars);
    }
    for (const [id, btn] of buttons) {
      const on = id === selected;
      btn.classList.toggle("selected", on);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      const check = checks.get(id);
      if (check) check.hidden = !on;
    }
    paintSwatch(swatches.get("custom"), lastCustom, false);
    customPanel.hidden = selected !== "custom";
    paintFields(lastCustom);
  }

  const unsub = store.subscribe(() => sync(), (s) => s.prefs.theme);
  sync();

  return {
    el: node,
    sync,
    choose,
    getCustomVars: () => ({ ...lastCustom }),
    dispose() { unsub(); }
  };
}
