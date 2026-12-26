/* Polyglot Companion for Google AI Studio.
   Zero-dependency, zero-network, reversible UI & library layer over aistudio.google.com.
   Features:
   - Obsidian Starlight / Ember / Biolume themes + twinkling CSS starfield + Zen mode
   - Safe amber "dialogue" & lavender *action* highlights (never touches inputs/code/menus)
   - Character Vault: import PNG/JSON V2/V3 cards (tEXt/zTXt/iTXt), hold/edit/delete
     multiple characters, pick alternate greetings, auto-apply System Instructions
   - Custom Prompts Library (built-in templates + custom CRUD)
   - Personas ({{user}}) & Pinned Lore Notes
   - One-tap macro assembly ({{char}}, {{user}}) + token estimate + clipboard fallback
   - Chat Import/Export: read Polyglot AI Studio JSON or chat JSON, copy formatted
     history, or export visible AI Studio turns to Markdown
   - Full companion library JSON backup/restore */

(() => {
  if (document.getElementById("pg-ais-widget")) return;

  const PREF_KEY = "polyglot.aistudio.prefs";
  const LIB_KEY = "polyglot.aistudio.library";

  const DEFAULT_PREFS = { theme: "starlight", zen: false, stars: true, highlight: true };
  const BUILTIN_PROMPTS = [
    {
      id: "cinematic",
      name: "Cinematic RP",
      text: "You are {{char}} in an ongoing roleplay with {{user}}. Stay in character and portray {{char}}, NPCs, and the world with concrete sensory detail and natural dialogue.\n\nNever write {{user}}'s dialogue, thoughts, or actions — advance one clear beat and leave room for {{user}} to respond. Use \"quotes\" for speech and *italics* for actions."
    },
    {
      id: "novel",
      name: "Literary Novel",
      text: "Co-write an immersive interactive novel starring {{char}} and {{user}}. Favor close third-person prose, precise verbs, subtext-heavy dialogue, and strong continuity. Never decide or speak for {{user}}. End each turn at a natural beat."
    },
    {
      id: "banter",
      name: "Quick Banter",
      text: "Roleplay as {{char}} talking with {{user}}. Keep replies snappy, witty, and concise (1-3 short paragraphs), staying true to {{char}}'s voice and leaving clear hooks for {{user}}."
    }
  ];

  const DEFAULT_LIB = {
    activeCharId: null,
    activePromptId: "cinematic",
    activePersonaId: "default",
    notes: "",
    characters: [],
    prompts: BUILTIN_PROMPTS.map((p) => ({ ...p })),
    personas: [{ id: "default", name: "You", description: "" }]
  };

  let prefs = { ...DEFAULT_PREFS };
  let lib = clone(DEFAULT_LIB);
  try {
    const p = JSON.parse(localStorage.getItem(PREF_KEY) || "null");
    if (p && typeof p === "object") prefs = { ...DEFAULT_PREFS, ...p };
  } catch { /* noop */ }
  try {
    const l = JSON.parse(localStorage.getItem(LIB_KEY) || "null");
    if (l && typeof l === "object") {
      lib = {
        ...clone(DEFAULT_LIB),
        ...l,
        characters: Array.isArray(l.characters) ? l.characters : [],
        prompts: Array.isArray(l.prompts) && l.prompts.length ? l.prompts : BUILTIN_PROMPTS.map((p) => ({ ...p })),
        personas: Array.isArray(l.personas) && l.personas.length ? l.personas : [{ id: "default", name: "You", description: "" }]
      };
    }
  } catch { /* noop */ }

  function clone(x) { return JSON.parse(JSON.stringify(x)); }
  function uid(p) { return `${p}_${Math.random().toString(36).slice(2, 9)}`; }
  function savePrefs() { try { localStorage.setItem(PREF_KEY, JSON.stringify(prefs)); } catch { /* noop */ } }
  function saveLib() { try { localStorage.setItem(LIB_KEY, JSON.stringify(lib)); } catch { /* quota */ } }
  function estTokens(t) { return t ? Math.max(1, Math.ceil(String(t).length / 3.8)) : 0; }

  let toastEl = null;
  let toastTimer = 0;
  function showToast(msg) {
    if (toastTimer) clearTimeout(toastTimer);
    if (toastEl) toastEl.remove();
    toastEl = document.createElement("div");
    toastEl.className = "pg-dr-toast";
    toastEl.textContent = String(msg || "");
    document.body.appendChild(toastEl);
    toastTimer = setTimeout(() => { toastEl?.remove(); toastEl = null; }, 2600);
  }

  async function copyText(text, label = "Text") {
    try {
      await navigator.clipboard.writeText(String(text || ""));
      showToast(`${label} copied`);
      return true;
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = String(text || "");
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        ta.remove();
        showToast(ok ? `${label} copied` : "Copy blocked");
        return ok;
      } catch {
        showToast("Copy blocked");
        return false;
      }
    }
  }

  function downloadFile(filename, text, mime = "application/json") {
    const blob = new Blob([String(text || "")], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { a.remove(); URL.revokeObjectURL(url); }, 400);
  }

  // --- Minimal V2/V3 PNG + JSON character card parser ---------------------
  const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
  function latin1(bytes) { let s = ""; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]); return s; }
  function splitNull(bytes) { const i = bytes.indexOf(0); return i === -1 ? [bytes, new Uint8Array(0)] : [bytes.slice(0, i), bytes.slice(i + 1)]; }
  async function inflateZlib(data) {
    if (typeof DecompressionStream === "undefined") throw new Error("Compressed PNG chunk unsupported in this browser.");
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate"));
    return new Uint8Array(await new Response(stream).arrayBuffer());
  }
  function decodeCardPayload(text, maybeRaw) {
    const t = String(text || "").trim();
    if (maybeRaw && (t.startsWith("{") || t.startsWith("["))) return JSON.parse(t);
    const bin = atob(t.replace(/\s+/g, ""));
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return JSON.parse(new TextDecoder("utf-8").decode(bytes));
  }
  async function parseCardFile(file) {
    const isPng = file.type === "image/png" || /\.png$/i.test(file.name || "");
    let raw;
    if (isPng) {
      const u8 = new Uint8Array(await file.arrayBuffer());
      for (let i = 0; i < 8; i++) if (u8[i] !== PNG_SIG[i]) throw new Error("Not a valid PNG file.");
      const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
      let pos = 8;
      let v2 = null, v3 = null;
      while (pos + 8 <= u8.length) {
        const len = dv.getUint32(pos);
        const type = String.fromCharCode(u8[pos + 4], u8[pos + 5], u8[pos + 6], u8[pos + 7]);
        const data = u8.slice(pos + 8, pos + 8 + len);
        pos += 12 + len;
        if (type === "IEND") break;
        let kw = "", text = "", maybeRaw = false;
        if (type === "tEXt") {
          const [k, v] = splitNull(data);
          kw = latin1(k); text = latin1(v);
        } else if (type === "zTXt") {
          const [k, rest] = splitNull(data);
          kw = latin1(k);
          if (kw === "chara" || kw === "ccv3") {
            text = new TextDecoder("utf-8").decode(await inflateZlib(rest.slice(1)));
            maybeRaw = true;
          }
        } else if (type === "iTXt") {
          const kEnd = data.indexOf(0);
          kw = latin1(data.slice(0, kEnd));
          if (kw === "chara" || kw === "ccv3") {
            const comp = data[kEnd + 1];
            const langEnd = data.indexOf(0, kEnd + 3);
            const trEnd = data.indexOf(0, langEnd + 1);
            let payload = data.slice(trEnd + 1);
            if (comp === 1) payload = await inflateZlib(payload);
            text = new TextDecoder("utf-8").decode(payload);
            maybeRaw = true;
          }
        }
        if (kw === "ccv3" && text && !v3) v3 = decodeCardPayload(text, maybeRaw);
        else if (kw === "chara" && text && !v2) v2 = decodeCardPayload(text, maybeRaw);
      }
      raw = v3 || v2;
      if (!raw) throw new Error("PNG has no chara/ccv3 metadata chunk.");
    } else {
      raw = JSON.parse(await file.text());
    }
    let d = raw;
    for (let i = 0; i < 3; i++) {
      if (d?.data && typeof d.data === "object" && (d.data.name || d.data.description || d.data.first_mes)) d = d.data;
      else break;
    }
    const str = (v) => Array.isArray(v) ? v.filter(Boolean).join("\n\n") : (v == null ? "" : String(v));
    return {
      id: uid("char"),
      name: str(d.name || d.char_name || file.name.replace(/\.[^.]+$/, "")).trim().slice(0, 80) || "Character",
      description: str(d.description),
      personality: str(d.personality),
      scenario: str(d.scenario),
      first_mes: str(d.first_mes || d.char_greeting),
      mes_example: str(d.mes_example || d.char_example),
      system_prompt: str(d.system_prompt),
      alternate_greetings: Array.isArray(d.alternate_greetings) ? d.alternate_greetings.map(String).filter((s) => s.trim()) : []
    };
  }

  // --- System prompt builder + macro resolver -----------------------------
  function activeChar() { return lib.characters.find((c) => c.id === lib.activeCharId) || null; }
  function activePrompt() { return lib.prompts.find((p) => p.id === lib.activePromptId) || lib.prompts[0] || null; }
  function activePersona() { return lib.personas.find((p) => p.id === lib.activePersonaId) || lib.personas[0] || { name: "You", description: "" }; }

  function resolveMacros(text, ch, pe) {
    const cName = ch?.name || "Character";
    const uName = pe?.name || "You";
    return String(text || "")
      .replace(/\{\{\s*char\s*\}\}/gi, cName)
      .replace(/\{\{\s*(?:user|persona)\s*\}\}/gi, uName);
  }

  function buildCombinedSystem() {
    const ch = activeChar();
    const pr = activePrompt();
    const pe = activePersona();
    const parts = [];
    if (pr?.text?.trim()) parts.push(pr.text.trim());
    if (ch) {
      if (ch.system_prompt?.trim()) parts.push(ch.system_prompt.trim());
      if (ch.description?.trim()) parts.push(`Description:\n${ch.description.trim()}`);
      if (ch.personality?.trim()) parts.push(`Personality:\n${ch.personality.trim()}`);
      if (ch.scenario?.trim()) parts.push(`Scenario:\n${ch.scenario.trim()}`);
      if (ch.mes_example?.trim()) parts.push(`Example dialogue:\n${ch.mes_example.trim()}`);
    }
    if (pe?.description?.trim()) parts.push(`[User Persona: ${pe.name || "You"}]\n${pe.description.trim()}`);
    if (lib.notes?.trim()) parts.push(`[Pinned Lore & Notes]\n${lib.notes.trim()}`);
    return resolveMacros(parts.join("\n\n"), ch, pe);
  }

  // Safely try to populate AI Studio's System Instructions textarea + copy fallback.
  async function applyToSystemInstructions(text) {
    if (!text || !text.trim()) { showToast("Nothing to apply yet"); return; }
    const candidates = Array.from(document.querySelectorAll("textarea")).filter((ta) => {
      const meta = `${ta.getAttribute("aria-label") || ""} ${ta.getAttribute("placeholder") || ""} ${ta.id || ""} ${ta.className || ""}`.toLowerCase();
      return meta.includes("system") || meta.includes("instruction");
    });
    if (candidates.length) {
      const ta = candidates[0];
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      if (setter) setter.call(ta, text);
      else ta.value = text;
      ta.dispatchEvent(new Event("input", { bubbles: true }));
      ta.dispatchEvent(new Event("change", { bubbles: true }));
      await copyText(text, "Applied & copied System Instructions");
      return;
    }
    await copyText(text, "Copied — open System Instructions & paste");
  }

  // --- Theme & safe quote/action highlighter ------------------------------
  function applyPrefs() {
    const root = document.documentElement;
    root.dataset.pgTheme = prefs.theme;
    root.classList.toggle("pg-zen", !!prefs.zen);
    root.classList.toggle("pg-no-stars", !prefs.stars);
  }

  const SKIP_TAGS = new Set([
    "TEXTAREA", "INPUT", "SELECT", "OPTION", "PRE", "CODE", "SCRIPT", "STYLE",
    "NOSCRIPT", "SVG", "PATH", "BUTTON", "NAV", "HEADER", "FOOTER", "LABEL"
  ]);
  function shouldSkip(node) {
    let cur = node.parentElement;
    while (cur) {
      if (SKIP_TAGS.has(cur.tagName)) return true;
      if (cur.isContentEditable) return true;
      if (cur.id === "pg-ais-widget" || cur.id === "pg-ais-drawer") return true;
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
    let m, last = 0, frag = null;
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
      const p = el.parentNode;
      if (!p) return;
      p.replaceChild(document.createTextNode(el.textContent || ""), el);
      p.normalize();
    });
  }
  let scanning = false;
  function scanTurns() {
    if (!prefs.highlight || scanning) return;
    scanning = true;
    try {
      document.querySelectorAll("ms-chat-turn, ms-text-chunk").forEach((turn) => {
        const w = document.createTreeWalker(turn, NodeFilter.SHOW_TEXT);
        const batch = [];
        let n;
        while ((n = w.nextNode())) if (!shouldSkip(n)) batch.push(n);
        batch.forEach(highlightTextNode);
      });
    } finally { scanning = false; }
  }
  let scanTimer = 0;
  const scheduleScan = () => {
    if (!prefs.highlight || scanTimer) return;
    scanTimer = setTimeout(() => { scanTimer = 0; scanTurns(); }, 260);
  };
  new MutationObserver(() => scheduleScan()).observe(document.body, { childList: true, subtree: true });

  // --- Drawer UI helpers --------------------------------------------------
  function h(tag, attrs = {}, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = String(v);
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
      else if (k === "value" || k === "hidden" || k === "checked" || k === "disabled") el[k] = v;
      else el.setAttribute(k, v === true ? "" : String(v));
    }
    for (const kid of kids.flat()) {
      if (kid == null || kid === false) continue;
      el.appendChild(typeof kid === "object" ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }

  let activeTab = "chars";
  let stagedImport = null; // { title, systemText, historyText }
  let editingCharId = null;

  const widget = h("div", { id: "pg-ais-widget" });
  const pill = h("button", { id: "pg-ais-pill", type: "button" },
    h("span", { class: "pg-spark", text: "✦" }),
    h("span", { text: "Polyglot" })
  );
  const drawer = h("div", { id: "pg-ais-drawer", hidden: true });
  const body = h("div", { class: "pg-dr-body" });
  const tokBadge = h("span", { class: "pg-dr-sub" });

  function updateTokBadge() {
    const combined = buildCombinedSystem();
    tokBadge.textContent = `~${estTokens(combined)} sys tok`;
  }

  const tabBtns = [["chars", "Chars"], ["prompts", "Prompts"], ["chat", "Chat"], ["look", "Look"]].map(([id, label]) => {
    const b = h("button", {
      class: "pg-dr-tab", type: "button", text: label,
      onclick: () => { activeTab = id; editingCharId = null; paintDrawer(); }
    });
    return [id, b];
  });

  function paintChars() {
    const fileIn = h("input", {
      type: "file", accept: "image/png,application/json,.png,.json", multiple: true, hidden: true,
      onchange: async () => {
        const files = Array.from(fileIn.files || []);
        fileIn.value = "";
        let ok = 0;
        for (const f of files) {
          try {
            const c = await parseCardFile(f);
            lib.characters.unshift(c);
            lib.activeCharId = c.id;
            ok++;
          } catch (e) {
            showToast(`${f.name}: ${e.message}`);
          }
        }
        if (ok) { saveLib(); showToast(`Imported ${ok} character${ok === 1 ? "" : "s"}`); paintDrawer(); }
      }
    });

    body.append(
      h("div", { class: "pg-dr-row" },
        h("button", { class: "pg-dr-btn primary", type: "button", text: "+ Import Card (.png/.json)", onclick: () => fileIn.click() }),
        h("button", {
          class: "pg-dr-btn", type: "button", text: "+ New",
          onclick: () => {
            const c = { id: uid("char"), name: "New Character", description: "", personality: "", scenario: "", first_mes: "", mes_example: "", system_prompt: "", alternate_greetings: [] };
            lib.characters.unshift(c); lib.activeCharId = c.id; editingCharId = c.id; saveLib(); paintDrawer();
          }
        }),
        fileIn
      )
    );

    if (editingCharId) {
      const ch = lib.characters.find((x) => x.id === editingCharId);
      if (ch) {
        const mk = (label, key, multi = false) => {
          const inp = multi
            ? h("textarea", { class: "pg-dr-textarea", value: ch[key] || "", placeholder: label, oninput: () => { ch[key] = inp.value; saveLib(); updateTokBadge(); } })
            : h("input", { class: "pg-dr-input", type: "text", value: ch[key] || "", placeholder: label, oninput: () => { ch[key] = inp.value; saveLib(); updateTokBadge(); } });
          return h("div", {}, h("span", { class: "pg-dr-hint", text: label }), inp);
        };
        body.append(h("div", { class: "pg-dr-card is-active" },
          h("div", { class: "pg-dr-row" },
            h("span", { class: "pg-dr-name", text: `Editing: ${ch.name}` }),
            h("button", { class: "pg-dr-btn", type: "button", text: "Done", onclick: () => { editingCharId = null; paintDrawer(); } })
          ),
          mk("Name", "name"),
          mk("Description", "description", true),
          mk("Personality", "personality", true),
          mk("Scenario", "scenario", true),
          mk("First message", "first_mes", true),
          mk("System prompt override", "system_prompt", true)
        ));
        return;
      }
    }

    if (!lib.characters.length) {
      body.append(h("div", { class: "pg-dr-card" },
        h("span", { class: "pg-dr-hint", text: "No characters held yet. Import a V2/V3 PNG or JSON character card — they stay stored locally inside AI Studio." })
      ));
      return;
    }

    for (const ch of lib.characters) {
      const active = ch.id === lib.activeCharId;
      body.append(h("div", { class: `pg-dr-card${active ? " is-active" : ""}` },
        h("div", { class: "pg-dr-row" },
          h("span", { class: "pg-dr-name", text: ch.name || "Character" }),
          active ? h("span", { class: "pg-dr-badge", text: "Active" }) : null
        ),
        h("span", { class: "pg-dr-hint", text: (ch.description || ch.scenario || "No description yet.").slice(0, 110) }),
        h("div", { class: "pg-dr-row" },
          h("button", { class: "pg-dr-btn", type: "button", text: active ? "Selected" : "Select", onclick: () => { lib.activeCharId = ch.id; saveLib(); paintDrawer(); } }),
          h("button", { class: "pg-dr-btn", type: "button", text: "1st msg", onclick: () => copyText(resolveMacros(ch.first_mes || "", ch, activePersona()), "First message") }),
          h("button", { class: "pg-dr-btn", type: "button", text: "Edit", onclick: () => { editingCharId = ch.id; paintDrawer(); } }),
          h("button", { class: "pg-dr-btn danger", type: "button", text: "×", onclick: () => { lib.characters = lib.characters.filter((x) => x.id !== ch.id); if (lib.activeCharId === ch.id) lib.activeCharId = lib.characters[0]?.id || null; saveLib(); paintDrawer(); } })
        )
      ));
    }
  }

  function paintPrompts() {
    const pe = activePersona();
    const peName = h("input", { class: "pg-dr-input", type: "text", value: pe.name || "", placeholder: "Your name ({{user}})", oninput: () => { pe.name = peName.value; saveLib(); updateTokBadge(); } });
    const peDesc = h("textarea", { class: "pg-dr-textarea", value: pe.description || "", placeholder: "Persona description injected with every System Instruction…", oninput: () => { pe.description = peDesc.value; saveLib(); updateTokBadge(); } });
    const notesTa = h("textarea", { class: "pg-dr-textarea", value: lib.notes || "", placeholder: "Pinned lore, rules, or world facts (always appended to System Instructions)…", oninput: () => { lib.notes = notesTa.value; saveLib(); updateTokBadge(); } });

    body.append(
      h("div", { class: "pg-dr-card" },
        h("span", { class: "pg-dr-name", text: "Your Persona ({{user}})" }),
        peName, peDesc
      ),
      h("div", { class: "pg-dr-card" },
        h("span", { class: "pg-dr-name", text: "Pinned Lore / World Notes" }),
        notesTa
      ),
      h("div", { class: "pg-dr-row" },
        h("span", { class: "pg-dr-name", text: "Custom System Prompts" }),
        h("button", { class: "pg-dr-btn", type: "button", text: "+ New", onclick: () => {
          const p = { id: uid("pr"), name: "Custom Prompt", text: "Write in vivid, grounded prose as {{char}} with {{user}}." };
          lib.prompts.unshift(p); lib.activePromptId = p.id; saveLib(); paintDrawer();
        } })
      )
    );

    for (const p of lib.prompts) {
      const active = p.id === lib.activePromptId;
      const nm = h("input", { class: "pg-dr-input", type: "text", value: p.name || "", oninput: () => { p.name = nm.value; saveLib(); } });
      const tx = h("textarea", { class: "pg-dr-textarea", value: p.text || "", oninput: () => { p.text = tx.value; saveLib(); updateTokBadge(); } });
      body.append(h("div", { class: `pg-dr-card${active ? " is-active" : ""}` },
        h("div", { class: "pg-dr-row" },
          active ? h("span", { class: "pg-dr-badge", text: "Active" }) : h("button", { class: "pg-dr-btn", type: "button", text: "Use", onclick: () => { lib.activePromptId = p.id; saveLib(); paintDrawer(); } }),
          lib.prompts.length > 1 ? h("button", { class: "pg-dr-btn danger", type: "button", text: "Delete", onclick: () => { lib.prompts = lib.prompts.filter((x) => x.id !== p.id); if (lib.activePromptId === p.id) lib.activePromptId = lib.prompts[0].id; saveLib(); paintDrawer(); } }) : null
        ),
        nm, tx
      ));
    }
  }

  function paintChat() {
    const importIn = h("input", {
      type: "file", accept: "application/json,.json", hidden: true,
      onchange: async () => {
        const f = importIn.files?.[0];
        importIn.value = "";
        if (!f) return;
        try {
          const j = JSON.parse(await f.text());
          let systemText = "";
          let turns = [];
          let title = f.name;
          if (j.systemInstruction || Array.isArray(j.contents)) {
            systemText = (j.systemInstruction?.parts || []).map((p) => p.text || "").join("\n\n");
            turns = (j.contents || []).map((c) => `${c.role === "model" ? "**Model:**" : "**User:**"}\n${(c.parts || []).map((p) => p.text || "").join("")}`);
          } else if (j.kind === "chat" && Array.isArray(j.messages)) {
            title = j.chat?.title || j.character?.name || title;
            systemText = j.character ? [j.character.system_prompt, j.character.description, j.character.personality, j.character.scenario].filter(Boolean).join("\n\n") : "";
            turns = j.messages.map((m) => `${m.role === "assistant" ? `**${j.character?.name || "Assistant"}:**` : "**User:**"}\n${m.content || ""}`);
          } else {
            throw new Error("Expected Polyglot AI Studio JSON or chat JSON.");
          }
          stagedImport = { title, systemText, historyText: turns.join("\n\n---\n\n"), count: turns.length };
          showToast(`Loaded ${turns.length} turns`);
          paintDrawer();
        } catch (e) {
          showToast(e.message || "Invalid chat JSON");
        }
      }
    });

    const libImportIn = h("input", {
      type: "file", accept: "application/json,.json", hidden: true,
      onchange: async () => {
        const f = libImportIn.files?.[0];
        libImportIn.value = "";
        if (!f) return;
        try {
          const j = JSON.parse(await f.text());
          if (!j || typeof j !== "object" || !Array.isArray(j.characters)) throw new Error("Not a Polyglot AI Studio backup.");
          lib = { ...clone(DEFAULT_LIB), ...j };
          saveLib();
          showToast(`Restored ${lib.characters.length} character(s)`);
          paintDrawer();
        } catch (e) { showToast(e.message || "Restore failed"); }
      }
    });

    body.append(
      h("div", { class: "pg-dr-card" },
        h("span", { class: "pg-dr-name", text: "Import Chat from Polyglot" }),
        h("span", { class: "pg-dr-hint", text: "Load a Polyglot AI Studio JSON or chat JSON to copy System Instructions + formatted history into AI Studio." }),
        h("div", { class: "pg-dr-row" },
          h("button", { class: "pg-dr-btn primary", type: "button", text: "Load Chat JSON", onclick: () => importIn.click() }),
          importIn
        )
      ),
      stagedImport ? h("div", { class: "pg-dr-card is-active" },
        h("span", { class: "pg-dr-name", text: `${stagedImport.title} (${stagedImport.count} turns)` }),
        h("div", { class: "pg-dr-row" },
          stagedImport.systemText ? h("button", { class: "pg-dr-btn primary", type: "button", text: "Apply System", onclick: () => applyToSystemInstructions(stagedImport.systemText) }) : null,
          stagedImport.historyText ? h("button", { class: "pg-dr-btn", type: "button", text: "Copy History", onclick: () => copyText(stagedImport.historyText, "Chat history") }) : null
        )
      ) : null,
      h("div", { class: "pg-dr-card" },
        h("span", { class: "pg-dr-name", text: "Export Visible AI Studio Chat" }),
        h("div", { class: "pg-dr-row" },
          h("button", {
            class: "pg-dr-btn", type: "button", text: "Download .md",
            onclick: () => {
              const turns = Array.from(document.querySelectorAll("ms-chat-turn")).map((t, i) => `## Turn ${i + 1}\n\n${(t.innerText || "").trim()}`);
              if (!turns.length) { showToast("No visible chat turns found"); return; }
              downloadFile(`aistudio-chat-${new Date().toISOString().slice(0, 10)}.md`, turns.join("\n\n---\n\n"), "text/markdown");
              showToast(`Exported ${turns.length} turns`);
            }
          })
        )
      ),
      h("div", { class: "pg-dr-card" },
        h("span", { class: "pg-dr-name", text: "Companion Library Backup" }),
        h("span", { class: "pg-dr-hint", text: "Back up or move your held characters, prompts, persona & lore notes between browsers." }),
        h("div", { class: "pg-dr-row" },
          h("button", { class: "pg-dr-btn", type: "button", text: "Backup JSON", onclick: () => { downloadFile(`polyglot-aistudio-backup-${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(lib, null, 2)); showToast("Backup downloaded"); } }),
          h("button", { class: "pg-dr-btn", type: "button", text: "Restore JSON", onclick: () => libImportIn.click() }),
          libImportIn
        )
      )
    );
  }

  function paintLook() {
    const mkToggle = (label, key, onFlip) => h("button", {
      type: "button",
      class: `pg-menu-btn${prefs[key] ? " is-on" : ""}`,
      onclick: () => { prefs[key] = !prefs[key]; savePrefs(); applyPrefs(); onFlip?.(prefs[key]); paintDrawer(); }
    }, h("span", { text: label }), h("span", { text: prefs[key] ? "ON" : "OFF" }));

    body.append(
      mkToggle("Zen mode (hide sidebars)", "zen"),
      mkToggle("Starfield backdrop", "stars"),
      mkToggle("Quote / action colors", "highlight", (on) => { if (on) scanTurns(); else clearHighlights(); }),
      h("div", { class: "pg-menu-themes" },
        ...[["starlight", "Violet"], ["ember", "Ember"], ["biolume", "Biolume"]].map(([id, label]) =>
          h("button", {
            type: "button",
            class: `pg-theme-dot${prefs.theme === id ? " is-on" : ""}`,
            text: label,
            onclick: () => { prefs.theme = id; savePrefs(); applyPrefs(); paintDrawer(); }
          })
        )
      )
    );
  }

  function paintDrawer() {
    updateTokBadge();
    for (const [id, b] of tabBtns) b.classList.toggle("is-on", activeTab === id);
    body.textContent = "";
    if (activeTab === "prompts") paintPrompts();
    else if (activeTab === "chat") paintChat();
    else if (activeTab === "look") paintLook();
    else paintChars();
  }

  drawer.append(
    h("div", { class: "pg-dr-head" },
      h("span", { class: "pg-dr-title" }, h("span", { class: "pg-spark", text: "✦" }), "Polyglot Studio"),
      h("div", { class: "pg-dr-row" },
        tokBadge,
        h("button", { class: "pg-dr-btn", type: "button", text: "×", "aria-label": "Close", onclick: () => { drawer.hidden = true; } })
      )
    ),
    h("div", { class: "pg-dr-tabs" }, ...tabBtns.map(([, b]) => b)),
    body,
    h("div", { class: "pg-dr-foot" },
      h("button", { class: "pg-dr-btn", type: "button", text: "Copy System", onclick: () => copyText(buildCombinedSystem(), "System Instructions") }),
      h("button", { class: "pg-dr-btn primary", type: "button", text: "Apply to AI Studio", onclick: () => applyToSystemInstructions(buildCombinedSystem()) })
    )
  );

  pill.addEventListener("click", () => {
    drawer.hidden = !drawer.hidden;
    if (!drawer.hidden) paintDrawer();
  });

  widget.append(pill);
  document.body.append(widget, drawer);
  applyPrefs();
  updateTokBadge();
  if (prefs.highlight) scheduleScan();
})();
