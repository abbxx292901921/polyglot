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
