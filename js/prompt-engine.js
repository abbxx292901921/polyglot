/* Polyglot prompt-engine — context pipeline, zero dependencies.
   Pure functions: macros, lorebook scan, token budget, depth inject, prefill.
   All card/lorebook text is treated as data; escaping happens at render time
   in app.js (renderRich), never here. */

const MACRO_DEPTH = 10;

function rollDice(spec) {
  const m = /^(\d+)d(\d+)$/i.exec(spec.trim());
  if (!m) return spec;
  const n = Math.min(100, parseInt(m[1], 10));
  const sides = Math.min(1000, parseInt(m[2], 10));
  if (!(n >= 1 && sides >= 1)) return spec;
  let total = 0;
  for (let i = 0; i < n; i++) total += 1 + Math.floor(Math.random() * sides);
  return String(total);
}

function pickRandom(spec) {
  const opts = spec.split(",").map((s) => s.trim()).filter((s) => s.length);
  if (!opts.length) return "";
  return opts[Math.floor(Math.random() * opts.length)];
}

// Recursively resolve {{char}} {{user}} {{persona}} {{time}} {{date}}
// {{random:a,b,c}} {{roll:XdY}}. Case-insensitive, max MACRO_DEPTH passes.
export function resolveMacros(text, ctx = {}) {
  let out = String(text ?? "");
  const now = new Date();
  const vars = {
    char: ctx.char ?? "",
    user: ctx.user ?? ctx.persona ?? "",
    persona: ctx.persona ?? ctx.user ?? ""
  };
  for (let d = 0; d < MACRO_DEPTH; d++) {
    let changed = false;
    out = out.replace(/\{\{\s*([a-zA-Z_]+)(?::([^{}]*))?\s*\}\}/g, (m, name, arg) => {
      changed = true;
      const key = name.toLowerCase();
      if (key === "char") return vars.char;
      if (key === "user") return vars.user;
      if (key === "persona") return vars.persona;
      if (key === "time") return now.toLocaleTimeString();
      if (key === "date") return now.toLocaleDateString();
      if (key === "random") return pickRandom(arg ?? "");
      if (key === "roll") return rollDice(arg ?? "");
      return m; // unknown macro: leave intact
    });
    if (!changed) break;
  }
  return out;
}

// Heuristic token estimate (~3.8 chars/token for English prose).
export function estimateTokens(text) {
  if (!text) return 0;
  return Math.max(1, Math.ceil(String(text).length / 3.8));
}

export function estimateMessages(messages) {
  let n = 0;
  for (const m of messages) n += estimateTokens(m.content) + 4;
  return n;
}

// Scan recent text (latest input + last 4 messages) for lorebook keyword hits.
// entries: [{keys:[...], content, enabled!==false, insertion_order}].
// Case-insensitive substring match. Sorted by insertion_order ascending.
export function scanLorebook(entries = [], recentText = "") {
  const hay = String(recentText ?? "").toLowerCase();
  if (!hay) return [];
  const hits = [];
  for (const e of entries) {
    if (!e || e.enabled === false) continue;
    const keys = Array.isArray(e.keys) ? e.keys : [];
    for (const k of keys) {
      const key = String(k ?? "").trim().toLowerCase();
      if (key && hay.includes(key)) {
        hits.push(e);
        break;
      }
    }
  }
  hits.sort((a, b) => (a.insertion_order ?? 0) - (b.insertion_order ?? 0));
  return hits;
}

// Insert authorsNote as a system message exactly `depth` turns above the
// latest message (depth=2 → 2 turns above). Clamped into range.
export function injectAtDepth(messages, noteContent, depth) {
  if (!noteContent) return messages;
  const out = [...messages];
  const d = Math.max(0, Math.min(out.length, Number(depth) || 0));
  out.splice(out.length - d, 0, { role: "system", content: noteContent });
  return out;
}

// Drop oldest non-system messages until the estimate fits
// (limit - maxTokens). System messages + the final message are never dropped.
export function applyTokenBudget(messages, { limit = 8192, maxTokens = 800 } = {}) {
  const budget = Math.max(512, limit - maxTokens);
  let msgs = [...messages];
  let dropped = 0;
  while (msgs.length > 1 && estimateMessages(msgs) > budget) {
    // Find oldest droppable index: not system, not the last message.
    const idx = msgs.findIndex((m, i) => i < msgs.length - 1 && m.role !== "system");
    if (idx === -1) break;
    msgs.splice(idx, 1);
    dropped++;
  }
  return { messages: msgs, estimated: estimateMessages(msgs), dropped };
}

// ---------- Message tree (chat branching) ----------
// Rows are flat {id, chat_id, timestamp, role, content, parent_id?...}.
// parent_id links a message to its parent; rows without one (all pre-
// branch chats) form a linear chain in time order. All helpers are pure.

// Oldest-first sort shared by every tree walk.
export function sortRows(rows) {
  return [...(rows || [])].sort((a, b) =>
    (a.timestamp - b.timestamp) || (a.id - b.id));
}

// Map id -> effective parent id (null = root). An explicit parent_id wins
// when it points at another row of the same chat (deleted parents and
// cross-chat junk fall back to linear order).
export function parentMap(rows) {
  const sorted = sortRows(rows);
  const ids = new Set(sorted.map((m) => m.id));
  const map = new Map();
  sorted.forEach((m, i) => {
    const p = m.parent_id;
    map.set(m.id, (p != null && ids.has(p) && p !== m.id) ? p : (i > 0 ? sorted[i - 1].id : null));
  });
  return map;
}

// Walk from leafId back to the root, oldest-first. Guards cycles.
// leafId null/unknown -> latest message (classic linear behavior).
export function activeChain(rows, leafId = null) {
  const sorted = sortRows(rows);
  if (!sorted.length) return [];
  const byId = new Map(sorted.map((m) => [m.id, m]));
  const pmap = parentMap(sorted);
  let leaf = (leafId != null && byId.has(leafId)) ? byId.get(leafId) : sorted[sorted.length - 1];
  const chain = [];
  const seen = new Set();
  let cur = leaf;
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id);
    chain.unshift(cur);
    const p = pmap.get(cur.id);
    cur = p == null ? null : byId.get(p);
  }
  return chain;
}

// Map parent id (null = roots) -> child rows in time order, for the graph.
export function childrenMap(rows) {
  const sorted = sortRows(rows);
  const pmap = parentMap(sorted);
  const kids = new Map();
  for (const m of sorted) {
    const p = pmap.get(m.id);
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(m);
  }
  return kids;
}

// Tidy tree layout over an explicit parent map. Items are {id, parent}.
// Leaves take sequential lanes; a parent sits at the mean of its children,
// so a long straight chain stays in ONE column instead of stretching a
// column per message. Returns {depth, lane, maxDepth} keyed by item id.
// Pure geometry for the SVG branch graph in app.js.
export function tidyLayout(items) {
  const list = [...(items || [])];
  const byId = new Map(list.map((n) => [n.id, n]));
  const kids = new Map();
  const roots = [];
  for (const n of list) {
    const p = n.parent != null && byId.has(n.parent) && n.parent !== n.id ? n.parent : null;
    if (p == null) {
      roots.push(n);
      continue;
    }
    if (!kids.has(p)) kids.set(p, []);
    kids.get(p).push(n);
  }
  const depth = new Map();
  const lane = new Map();
  let next = 0;
  const visit = (n, path) => {
    if (depth.has(n.id)) return;
    if (path.has(n.id)) { depth.set(n.id, 0); lane.set(n.id, next++); return; }
    path.add(n.id);
    let d = 0;
    for (const k of (kids.get(n.id) || [])) {
      visit(k, path);
      d = Math.max(d, (depth.get(k.id) ?? 0) + 1);
    }
    const ks = kids.get(n.id) || [];
    depth.set(n.id, d);
    if (!ks.length) {
      lane.set(n.id, next++);
    } else {
      let sum = 0;
      for (const k of ks) sum += lane.get(k.id) ?? 0;
      lane.set(n.id, sum / ks.length);
    }
    path.delete(n.id);
  };
  const path = new Set();
  for (const r of roots) visit(r, path);
  for (const n of list) if (!depth.has(n.id)) visit(n, path);
  let maxDepth = 0;
  for (const v of depth.values()) maxDepth = Math.max(maxDepth, v);
  return { depth, lane, maxDepth };
}

// Agentic-format normalizer for strict gateways (Nemotron/Step/Kimi NIM
// additionalProperties:false endpoints): their chat templates require one
// optional leading system message, strict user/assistant alternation, and a
// final user turn. Merges are content-preserving ("\n\n" joins); a trailing
// assistant turn (continue/prefill flows) is kept and followed by a user
// nudge so the model extends it instead of being handed an invalid shape.
export function normalizeAgentic(messages = []) {
  const sys = [];
  const rest = [];
  for (const m of (Array.isArray(messages) ? messages : [])) {
    if (!m || typeof m.content !== "string" || !m.content.trim()) continue;
    (m.role === "system" ? sys : rest).push(m);
  }
  const out = [];
  if (sys.length) out.push({ role: "system", content: sys.map((m) => m.content).join("\n\n") });
  let merged = 0;
  for (const m of rest) {
    const role = m.role === "assistant" ? "assistant" : "user";
    const last = out[out.length - 1];
    if (last && last.role === role) {
      last.content += "\n\n" + m.content;
      merged++;
    } else {
      out.push({ role, content: m.content });
    }
  }
  let nudged = false;
  if (!out.length || out[out.length - 1].role !== "user") {
    out.push({ role: "user", content: "(Continue seamlessly from where you stopped. Do not repeat yourself.)" });
    nudged = true;
  }
  return { messages: out, merged, nudged };
}

// Prompt-side softener for always-thinking checkpoints with no API knob
// (step-5, kimi-k2-thinking, qwq, step-3.5-flash): a short system directive
// is the only lever those models expose.
const SOFTENERS = {
  brief: "Reasoning style: keep your internal reasoning brief — at most a few short sentences — then give your reply.",
  terse: "Reasoning style: skip extended deliberation. Reason in one or two short sentences at most, then reply immediately."
};

// Inline reasoning tags some models/relays leak into the visible content
// stream. Chat history must never carry them back to the provider: they waste
// context, confuse the next turn, and strict templates can reject them.
const THOUGHT_TAG_NAMES = "think|thinking|thought|reasoning";
const THOUGHT_BLOCK_RE = new RegExp(`<\\s*(${THOUGHT_TAG_NAMES})\\b[^>]*>[\\s\\S]*?<\\s*/\\s*\\1\\s*>`, "gi");
const THOUGHT_LEADING_OPEN_RE = new RegExp(`^\\s*<\\s*(?:${THOUGHT_TAG_NAMES})\\b[^>]*>[\\s\\S]*$`, "i");
const THOUGHT_CONTROL_BLOCK_RE = /<\|begin_of_thought\|>[\s\S]*?<\|end_of_thought\|>/gi;
const THOUGHT_CONTROL_TOKEN_RE = /<\|(?:begin|end)_of_thought\|>/gi;

// Removes complete  thinking/<thinking>/<thought>/<reasoning> blocks (any
// case), the <|begin_of_thought|> block, and an unclosed leading thought
// block. Ordinary prose that merely mentions a tag later is kept.
export function stripThoughtTags(text) {
  let out = String(text ?? "");
  if (!out) return out;
  let changed = false;
  const controlBlock = out.replace(THOUGHT_CONTROL_BLOCK_RE, "");
  if (controlBlock !== out) { out = controlBlock; changed = true; }
  const control = out.replace(THOUGHT_CONTROL_TOKEN_RE, "");
  if (control !== out) { out = control; changed = true; }
  const blocks = out.replace(THOUGHT_BLOCK_RE, "");
  if (blocks !== out) { out = blocks; changed = true; }
  if (THOUGHT_LEADING_OPEN_RE.test(out)) {
    out = out.replace(THOUGHT_LEADING_OPEN_RE, "");
    changed = true;
  }
  if (!changed) return out;
  return out.replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

// Full pipeline: macros → lorebook → stages → depth inject → budget → prefill.
// history: [{role, content}] oldest→newest (already macro-safe raw text).
// stageBlocks: prebuilt system strings from stages.js buildStageBlocks (already safe).
export function buildMessages({
  system = "",
  jailbreak = "",
  authorsNote = "",
  authorsNoteDepth = 2,
  loreEntries = [],
  activeLore = null,
  stageBlocks = [],
  recentText = "",
  history = [],
  prefill = null,
  reasoningStyle = "",
  macroCtx = {},
  budget = {}
} = {}) {
  const softener = SOFTENERS[String(reasoningStyle || "").toLowerCase()] || "";
  const sys = [resolveMacros(system, macroCtx), softener].filter((s) => s && s.trim()).join("\n\n");
  const jb = jailbreak ? resolveMacros(jailbreak, macroCtx) : "";
  const note = authorsNote ? resolveMacros(authorsNote, macroCtx) : "";
  const lore = activeLore ?? scanLorebook(loreEntries, recentText);
  let msgs = [];
  if (sys) msgs.push({ role: "system", content: sys });
  for (const e of lore) {
    const c = resolveMacros(e.content || "", macroCtx);
    if (c) msgs.push({ role: "system", content: `[Lorebook: ${(e.keys || []).join(", ")}]\n${c}` });
  }
  for (const b of (Array.isArray(stageBlocks) ? stageBlocks : [])) {
    if (typeof b === "string" && b.trim()) msgs.push({ role: "system", content: b.slice(0, 4000) });
  }
  if (jb) msgs.push({ role: "system", content: jb });
  for (const h of history) {
    const content = h.role === "assistant" && typeof h.content === "string"
      ? stripThoughtTags(h.content)
      : h.content;
    msgs.push({ role: h.role, content });
  }
  if (note) msgs = injectAtDepth(msgs, note, authorsNoteDepth);
  const { messages, estimated, dropped } = applyTokenBudget(msgs, budget);
  if (prefill) messages.push({ role: "assistant", content: prefill });
  return { messages, estimated, dropped, loreHits: lore.length };
}
