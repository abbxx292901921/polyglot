// ==UserScript==
// @name         Polyglot Starlight for Google AI Studio
// @namespace    polyglot
// @version      1.0.0
// @description  Obsidian Starlight theme, twinkling stars, glass composer, Zen mode, and amber/lavender dialogue & action highlights for Google AI Studio.
// @match        https://aistudio.google.com/*
// @run-at       document-idle
// @grant        none
// ==/UserScript==

(() => {
  if (!document.getElementById("pg-ais-style")) {
    const style = document.createElement("style");
    style.id = "pg-ais-style";
    style.textContent = "/* Polyglot \"Obsidian Starlight\" custom UI overlay for Google AI Studio.\n   Zero external requests, zero fonts fetched, reversible with a single toggle.\n   Targets semantic AI Studio / Angular Material structures defensively so minor\n   upstream class renames still inherit the obsidian glass atmosphere cleanly. */\n\n:root {\n  --pg-bg: #05060c;\n  --pg-bg2: #0a0d1a;\n  --pg-panel: #111526;\n  --pg-ink: #f1f3fb;\n  --pg-muted: #9da6c4;\n  --pg-line: #252c49;\n  --pg-accent: #a78bfa;\n  --pg-accent-2: #f59e0b;\n  --pg-dialogue: #ffbe64;\n  --pg-action: #a9b5d6;\n  --pg-user-bg: rgba(45, 36, 86, 0.56);\n  --pg-ai-bg: rgba(16, 20, 36, 0.72);\n  --pg-glass: rgba(15, 18, 34, 0.72);\n  --pg-radius: 20px;\n}\n\nhtml[data-pg-theme=\"ember\"] {\n  --pg-bg: #090507;\n  --pg-bg2: #140a0e;\n  --pg-panel: #1d1117;\n  --pg-line: #3b222c;\n  --pg-accent: #fb7185;\n  --pg-accent-2: #fbbf24;\n  --pg-dialogue: #fcd34d;\n  --pg-user-bg: rgba(74, 24, 38, 0.54);\n  --pg-ai-bg: rgba(24, 14, 19, 0.74);\n  --pg-glass: rgba(24, 13, 18, 0.74);\n}\n\nhtml[data-pg-theme=\"biolume\"] {\n  --pg-bg: #040808;\n  --pg-bg2: #081211;\n  --pg-panel: #0e1d1c;\n  --pg-line: #1f3d39;\n  --pg-accent: #34d399;\n  --pg-accent-2: #f59e0b;\n  --pg-dialogue: #fbbf24;\n  --pg-user-bg: rgba(15, 56, 48, 0.54);\n  --pg-ai-bg: rgba(11, 24, 23, 0.74);\n  --pg-glass: rgba(10, 22, 21, 0.74);\n}\n\n/* ---------- Obsidian canvas, nebula glow & twinkling CSS stars ---------- */\n\nhtml,\nbody,\nms-app,\n.mat-app-background,\n.layout-wrapper {\n  background-color: var(--pg-bg) !important;\n  color: var(--pg-ink) !important;\n  color-scheme: dark !important;\n}\n\nbody::before,\nbody::after {\n  content: \"\";\n  position: fixed;\n  inset: 0;\n  pointer-events: none;\n  z-index: 0;\n}\n\nbody::before {\n  background:\n    radial-gradient(64% 48% at 14% 8%, color-mix(in srgb, var(--pg-accent) 18%, transparent), transparent 68%),\n    radial-gradient(56% 44% at 88% 16%, color-mix(in srgb, var(--pg-accent-2) 13%, transparent), transparent 70%),\n    radial-gradient(72% 40% at 50% 100%, color-mix(in srgb, var(--pg-accent) 12%, transparent), transparent 74%);\n  opacity: 0.92;\n}\n\nbody::after {\n  background-image:\n    radial-gradient(1.4px 1.4px at 9% 12%, rgba(255, 255, 255, 0.85) 50%, transparent 100%),\n    radial-gradient(1px 1px at 21% 34%, rgba(205, 224, 255, 0.72) 50%, transparent 100%),\n    radial-gradient(1.6px 1.6px at 36% 10%, rgba(255, 232, 198, 0.82) 50%, transparent 100%),\n    radial-gradient(1px 1px at 51% 28%, rgba(255, 255, 255, 0.62) 50%, transparent 100%),\n    radial-gradient(1.3px 1.3px at 66% 14%, rgba(206, 192, 255, 0.78) 50%, transparent 100%),\n    radial-gradient(1.1px 1.1px at 80% 25%, rgba(255, 255, 255, 0.78) 50%, transparent 100%),\n    radial-gradient(1.8px 1.8px at 92% 11%, rgba(255, 224, 180, 0.85) 50%, transparent 100%),\n    radial-gradient(1px 1px at 15% 65%, rgba(255, 255, 255, 0.56) 50%, transparent 100%),\n    radial-gradient(1.4px 1.4px at 31% 78%, rgba(190, 225, 255, 0.7) 50%, transparent 100%),\n    radial-gradient(1px 1px at 46% 59%, rgba(255, 255, 255, 0.5) 50%, transparent 100%),\n    radial-gradient(1.5px 1.5px at 62% 83%, rgba(255, 228, 200, 0.68) 50%, transparent 100%),\n    radial-gradient(1.1px 1.1px at 76% 68%, rgba(255, 255, 255, 0.62) 50%, transparent 100%),\n    radial-gradient(1.6px 1.6px at 89% 53%, rgba(210, 196, 255, 0.78) 50%, transparent 100%),\n    radial-gradient(1.2px 1.2px at 5% 88%, rgba(190, 240, 230, 0.62) 50%, transparent 100%),\n    radial-gradient(1.3px 1.3px at 70% 41%, rgba(255, 205, 220, 0.64) 50%, transparent 100%),\n    radial-gradient(2px 2px at 83% 79%, rgba(255, 255, 255, 0.74) 45%, transparent 100%);\n  opacity: 0.68;\n  animation: pg-star-twinkle 7.5s ease-in-out infinite alternate;\n}\n\nhtml.pg-no-stars body::after {\n  opacity: 0 !important;\n  animation: none !important;\n}\n\n@media (prefers-reduced-motion: reduce) {\n  body::after { animation: none !important; }\n}\n\n@keyframes pg-star-twinkle {\n  0% { opacity: 0.45; }\n  50% { opacity: 0.8; }\n  100% { opacity: 0.55; }\n}\n\n/* Keep AI Studio workspace transparent over the starfield */\nms-app > *,\nms-prompt-renderer,\nms-chat-session,\nms-autoscroll-container,\nmain,\n.prompt-container,\n.chat-view-container {\n  position: relative;\n  z-index: 1;\n  background-color: transparent !important;\n}\n\n/* ---------- Glass header, sidebars & Zen mode ---------- */\n\nms-toolbar,\nheader,\n.toolbar-container {\n  background: var(--pg-glass) !important;\n  -webkit-backdrop-filter: blur(20px) saturate(1.5) !important;\n  backdrop-filter: blur(20px) saturate(1.5) !important;\n  border-bottom: 1px solid var(--pg-line) !important;\n}\n\nms-navbar-v3,\nms-right-side-panel,\n.run-settings-panel,\naside {\n  background: rgba(9, 11, 22, 0.76) !important;\n  -webkit-backdrop-filter: blur(18px) saturate(1.4) !important;\n  backdrop-filter: blur(18px) saturate(1.4) !important;\n  border-color: var(--pg-line) !important;\n}\n\nhtml.pg-zen ms-navbar-v3,\nhtml.pg-zen ms-right-side-panel,\nhtml.pg-zen .left-nav,\nhtml.pg-zen .right-panel {\n  display: none !important;\n}\n\n/* ---------- Polyglot-style centered chat bubbles ---------- */\n\nms-chat-turn {\n  max-width: 820px !important;\n  margin-left: auto !important;\n  margin-right: auto !important;\n  width: 100% !important;\n}\n\nms-chat-turn .chat-turn-container,\nms-chat-turn .turn-content {\n  border-radius: var(--pg-radius) !important;\n  border: 1px solid color-mix(in srgb, var(--pg-ink) 8%, var(--pg-line)) !important;\n  background: var(--pg-ai-bg) !important;\n  box-shadow: 0 8px 28px rgba(0, 0, 0, 0.28) !important;\n  padding: 14px 18px !important;\n  margin: 8px 12px !important;\n  line-height: 1.62 !important;\n  font-size: 15.5px !important;\n  color: var(--pg-ink) !important;\n}\n\nms-chat-turn .chat-turn-container.user,\nms-chat-turn[data-turn-role=\"User\"] .chat-turn-container,\nms-chat-turn .user-prompt-container {\n  background: var(--pg-user-bg) !important;\n  border-color: color-mix(in srgb, var(--pg-accent) 34%, var(--pg-line)) !important;\n}\n\n/* Collapse bulky thought panels cleanly like Polyglot's thought chip */\nms-thought-chunk,\n.thought-panel {\n  border-radius: 14px !important;\n  background: rgba(103, 232, 249, 0.06) !important;\n  border: 1px solid rgba(103, 232, 249, 0.24) !important;\n}\n\n/* ---------- Dialogue & Action highlights (applied safely by JS) ---------- */\n\n.pg-dialogue {\n  color: var(--pg-dialogue) !important;\n  font-style: normal;\n}\n\n.pg-action {\n  color: var(--pg-action) !important;\n  font-style: italic !important;\n  opacity: 0.9;\n}\n\n/* ---------- Floating glass prompt composer ---------- */\n\nms-prompt-input-wrapper,\n.prompt-input-wrapper,\n.prompt-box-container {\n  background: var(--pg-glass) !important;\n  -webkit-backdrop-filter: blur(24px) saturate(1.6) !important;\n  backdrop-filter: blur(24px) saturate(1.6) !important;\n  border: 1px solid color-mix(in srgb, var(--pg-accent) 30%, var(--pg-line)) !important;\n  border-radius: 26px !important;\n  box-shadow: 0 14px 38px rgba(0, 0, 0, 0.45), inset 0 1px 0 rgba(255, 255, 255, 0.08) !important;\n  max-width: 820px !important;\n  margin-left: auto !important;\n  margin-right: auto !important;\n}\n\ntextarea,\ninput[type=\"text\"],\n.system-instructions-textarea {\n  color: var(--pg-ink) !important;\n  caret-color: var(--pg-accent) !important;\n}\n\n/* Luminous violet → amber gradient on Run button */\nbutton.run-button,\nbutton[type=\"submit\"][aria-label*=\"Run\" i] {\n  background: linear-gradient(135deg, var(--pg-accent), color-mix(in srgb, var(--pg-accent-2) 55%, var(--pg-accent))) !important;\n  color: #070810 !important;\n  border-radius: 999px !important;\n  font-weight: 700 !important;\n  box-shadow: 0 6px 20px color-mix(in srgb, var(--pg-accent) 42%, transparent) !important;\n}\n\n/* ---------- Clean scrollbars ---------- */\n\n* {\n  scrollbar-width: thin;\n  scrollbar-color: color-mix(in srgb, var(--pg-muted) 36%, transparent) transparent;\n}\n::-webkit-scrollbar { width: 6px; height: 6px; }\n::-webkit-scrollbar-thumb {\n  background: color-mix(in srgb, var(--pg-muted) 32%, transparent);\n  border-radius: 999px;\n}\n\n/* ---------- Floating Polyglot control pill ---------- */\n\n#pg-ais-widget {\n  position: fixed;\n  left: 14px;\n  bottom: 14px;\n  z-index: 2147483600;\n  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, \"SF Pro Text\", system-ui, sans-serif;\n  display: flex;\n  flex-direction: column-reverse;\n  align-items: flex-start;\n  gap: 8px;\n}\n\n#pg-ais-pill {\n  display: inline-flex;\n  align-items: center;\n  gap: 6px;\n  height: 36px;\n  padding: 0 13px;\n  border-radius: 999px;\n  border: 1px solid color-mix(in srgb, var(--pg-accent) 40%, var(--pg-line));\n  background: var(--pg-glass);\n  -webkit-backdrop-filter: blur(20px) saturate(1.6);\n  backdrop-filter: blur(20px) saturate(1.6);\n  color: var(--pg-ink);\n  font-size: 12px;\n  font-weight: 700;\n  cursor: pointer;\n  box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);\n}\n\n#pg-ais-pill .pg-spark {\n  color: var(--pg-accent);\n  font-size: 13px;\n}\n\n#pg-ais-menu {\n  display: flex;\n  flex-direction: column;\n  gap: 6px;\n  min-width: 210px;\n  padding: 10px;\n  border-radius: 18px;\n  border: 1px solid var(--pg-line);\n  background: rgba(10, 12, 24, 0.92);\n  -webkit-backdrop-filter: blur(24px) saturate(1.6);\n  backdrop-filter: blur(24px) saturate(1.6);\n  box-shadow: 0 16px 40px rgba(0, 0, 0, 0.55);\n  color: var(--pg-ink);\n}\n\n#pg-ais-menu[hidden] {\n  display: none !important;\n}\n\n.pg-menu-btn {\n  display: flex;\n  align-items: center;\n  justify-content: space-between;\n  gap: 10px;\n  width: 100%;\n  min-height: 34px;\n  padding: 6px 10px;\n  border-radius: 11px;\n  border: 1px solid var(--pg-line);\n  background: rgba(255, 255, 255, 0.04);\n  color: var(--pg-ink);\n  font-size: 12.5px;\n  font-weight: 600;\n  cursor: pointer;\n}\n\n.pg-menu-btn.is-on {\n  border-color: color-mix(in srgb, var(--pg-accent) 55%, var(--pg-line));\n  background: color-mix(in srgb, var(--pg-accent) 18%, transparent);\n}\n\n.pg-menu-themes {\n  display: grid;\n  grid-template-columns: repeat(3, 1fr);\n  gap: 5px;\n  margin-top: 2px;\n}\n\n.pg-theme-dot {\n  height: 30px;\n  border-radius: 10px;\n  border: 1px solid var(--pg-line);\n  background: rgba(255, 255, 255, 0.05);\n  color: var(--pg-ink);\n  font-size: 11px;\n  font-weight: 700;\n  cursor: pointer;\n}\n\n.pg-theme-dot.is-on {\n  border-color: var(--pg-accent);\n  background: color-mix(in srgb, var(--pg-accent) 24%, transparent);\n}\n\n@media (max-width: 640px) {\n  #pg-ais-widget {\n    left: 10px;\n    bottom: 72px;\n  }\n  ms-chat-turn .chat-turn-container,\n  ms-chat-turn .turn-content {\n    margin: 6px 6px !important;\n    padding: 12px 14px !important;\n    border-radius: 18px !important;\n  }\n}\n";
    (document.head || document.documentElement).appendChild(style);
  }
})();

/* Safe, zero-dependency companion script for Polyglot for Google AI Studio.
   - Adds a tiny floating "✦ Polyglot" pill to toggle Zen mode, Starfield,
     Quote/Action highlights, and Starlight / Ember / Biolume palettes.
   - Highlights "dialogue" (amber) and *actions* (lavender) ONLY inside
     read-only rendered model response text nodes — strictly skipping inputs,
     textareas, [contenteditable], pre, code, buttons, menus, and headers.
   - Zero network requests, zero key reading, fully reversible. */

(() => {
  if (document.getElementById("pg-ais-widget")) return;

  const PREF_KEY = "polyglot.aistudio.prefs";
  const DEFAULTS = { theme: "starlight", zen: false, stars: true, highlight: true };
  let prefs = { ...DEFAULTS };
  try {
    const saved = JSON.parse(localStorage.getItem(PREF_KEY) || "null");
    if (saved && typeof saved === "object") prefs = { ...DEFAULTS, ...saved };
  } catch { /* ignore storage restrictions */ }

  const savePrefs = () => {
    try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* noop */ }
  };

  function applyPrefs() {
    const root = document.documentElement;
    root.dataset.pgTheme = prefs.theme;
    root.classList.toggle("pg-zen", !!prefs.zen);
    root.classList.toggle("pg-no-stars", !prefs.stars);
  }

  // --- Non-destructive dialogue/action highlighter ------------------------
  const SKIP_TAGS = new Set([
    "TEXTAREA", "INPUT", "SELECT", "OPTION", "PRE", "CODE", "SCRIPT", "STYLE",
    "NOSCRIPT", "SVG", "PATH", "BUTTON", "NAV", "HEADER", "FOOTER", "LABEL"
  ]);

  function shouldSkip(node) {
    let cur = node.parentElement;
    while (cur) {
      if (SKIP_TAGS.has(cur.tagName)) return true;
      if (cur.isContentEditable) return true;
      if (cur.id === "pg-ais-widget") return true;
      if (cur.classList?.contains("pg-dialogue") || cur.classList?.contains("pg-action")) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  const TOKEN_RE = /("[^"\n]{1,600}"|“[^”\n]{1,600}”|\*[^*\n]{1,400}\*)/g;

  function highlightTextNode(textNode) {
    const text = textNode.nodeValue;
    if (!text || (!text.includes('"') && !text.includes("“") && !text.includes("*"))) return;
    if (shouldSkip(textNode)) return;
    TOKEN_RE.lastIndex = 0;
    let m;
    let last = 0;
    let frag = null;
    while ((m = TOKEN_RE.exec(text)) !== null) {
      if (!frag) frag = document.createDocumentFragment();
      if (m.index > last) frag.appendChild(document.createTextNode(text.slice(last, m.index)));
      const tok = m[0];
      const isAction = tok.startsWith("*") && tok.endsWith("*") && tok.length > 2;
      const span = document.createElement(isAction ? "em" : "span");
      span.className = isAction ? "pg-action" : "pg-dialogue";
      span.textContent = tok;
      frag.appendChild(span);
      last = m.index + tok.length;
    }
    if (!frag) return;
    if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  function clearHighlights() {
    document.querySelectorAll(".pg-dialogue, .pg-action").forEach((el) => {
      const parent = el.parentNode;
      if (!parent) return;
      parent.replaceChild(document.createTextNode(el.textContent || ""), el);
      parent.normalize();
    });
  }

  let scanning = false;
  function scanTurns() {
    if (!prefs.highlight || scanning) return;
    scanning = true;
    try {
      const turns = document.querySelectorAll("ms-chat-turn, ms-text-chunk");
      turns.forEach((turn) => {
        const walker = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
        const batch = [];
        let n;
        while ((n = walker.nextNode())) {
          if (!shouldSkip(n)) batch.push(n);
        }
        batch.forEach(highlightTextNode);
      });
    } finally {
      scanning = false;
    }
  }

  let scanTimer = 0;
  const scheduleScan = () => {
    if (!prefs.highlight || scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = 0; scanTurns(); }, 220);
  };

  const obs = new MutationObserver(() => scheduleScan());
  obs.observe(document.body, { childList: true, subtree: true });

  // --- Floating control pill ----------------------------------------------
  const widget = document.createElement("div");
  widget.id = "pg-ais-widget";

  const pill = document.createElement("button");
  pill.id = "pg-ais-pill";
  pill.type = "button";
  const spark = document.createElement("span");
  spark.className = "pg-spark";
  spark.textContent = "✦";
  const pillText = document.createElement("span");
  pillText.textContent = "Polyglot";
  pill.append(spark, pillText);

  const menu = document.createElement("div");
  menu.id = "pg-ais-menu";
  menu.hidden = true;

  function mkToggle(label, key, onFlip) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "pg-menu-btn";
    const sync = () => {
      b.classList.toggle("is-on", !!prefs[key]);
      b.textContent = "";
      const l = document.createElement("span"); l.textContent = label;
      const r = document.createElement("span"); r.textContent = prefs[key] ? "ON" : "OFF";
      b.append(l, r);
    };
    b.addEventListener("click", () => {
      prefs[key] = !prefs[key];
      savePrefs();
      applyPrefs();
      sync();
      onFlip?.(prefs[key]);
    });
    sync();
    return b;
  }

  const zenBtn = mkToggle("Zen mode", "zen");
  const starsBtn = mkToggle("Starfield", "stars");
  const hlBtn = mkToggle("Quote / action colors", "highlight", (on) => {
    if (on) scanTurns();
    else clearHighlights();
  });

  const themesRow = document.createElement("div");
  themesRow.className = "pg-menu-themes";
  const themeBtns = [["starlight", "Violet"], ["ember", "Ember"], ["biolume", "Biolume"]].map(([id, label]) => {
    const tb = document.createElement("button");
    tb.type = "button";
    tb.className = "pg-theme-dot";
    tb.textContent = label;
    tb.addEventListener("click", () => {
      prefs.theme = id;
      savePrefs();
      applyPrefs();
      syncThemes();
    });
    themesRow.appendChild(tb);
    return [id, tb];
  });
  function syncThemes() {
    for (const [id, tb] of themeBtns) tb.classList.toggle("is-on", prefs.theme === id);
  }
  syncThemes();

  menu.append(zenBtn, starsBtn, hlBtn, themesRow);
  pill.addEventListener("click", () => { menu.hidden = !menu.hidden; });
  widget.append(pill, menu);
  document.body.appendChild(widget);

  applyPrefs();
  if (prefs.highlight) scheduleScan();
})();

