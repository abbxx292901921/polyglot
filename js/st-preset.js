/* Polyglot st-preset — turn a SillyTavern prompt preset into Polyglot fields.
   Pure module: no DOM, no storage, no fetch. Imported JSON is untrusted, so
   every field is read defensively and reduced to plain strings/numbers.

   A SillyTavern preset carries:
   - prompts: prompt blocks (identifier, name, content, role, marker,
     injection_depth, system_prompt) plus marker placeholders such as
     chatHistory, charDescription, worldInfoBefore and dialogueExamples.
   - prompt_order: arrays of {identifier, enabled} that decide what is on.
   - sampler values at the top level (temperature, top_p, openai_max_tokens...).

   Polyglot presets hold one front system prompt, one jailbreak, one
   depth-injected author's note and samplers. Mapping:
   - enabled non-marker blocks listed BEFORE the chatHistory marker become
     the system prompt, joined in order;
   - enabled non-marker blocks listed AFTER chatHistory become the author's
     note, injected at the shallowest depth those blocks request;
   - markers are skipped because Polyglot already sends the card, persona,
     lorebooks and history in their own places;
   - samplers map one-to-one, and reasoning_effort becomes effort mode. */

const str = (v) => (typeof v === "string" ? v.trim() : "");
const num = (v) => {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && v.trim()) {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
};

const MARKER_IDS = new Set([
  "worldInfoBefore",
  "worldInfoAfter",
  "charDescription",
  "charPersonality",
  "scenario",
  "personaDescription",
  "chatHistory",
  "dialogueExamples"
]);

const EFFORT_VALUES = new Set(["minimal", "low", "medium", "high", "xhigh", "none"]);

export function isSillyTavernPreset(data) {
  if (!data || typeof data !== "object" || Array.isArray(data)) return false;
  // Polyglot exports keep prompts as an object and samplers separately.
  if (data.samplers && typeof data.samplers === "object" && !Array.isArray(data.samplers)) return false;
  if (!Array.isArray(data.prompts)) return false;
  if (Array.isArray(data.prompt_order) && data.prompt_order.length) return true;
  return data.prompts.some((p) => p && typeof p === "object" && ("identifier" in p || "marker" in p || "system_prompt" in p));
}

function pickOrder(data) {
  const groups = Array.isArray(data.prompt_order) ? data.prompt_order : [];
  for (const g of groups) {
    if (g && Array.isArray(g.order) && g.order.length) return g.order;
  }
  return null;
}

function cleanName(fileName) {
  const raw = String(fileName || "").split(/[\\/]/).pop() || "";
  return raw
    .replace(/\.[^.]+$/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

function clampNum(v, min, max) {
  if (v == null) return null;
  return Math.min(max, Math.max(min, v));
}

function mapSamplers(data) {
  const out = {};
  const temp = num(data.temperature);
  if (temp != null) out.temperature = clampNum(temp, 0, 2);
  const topP = num(data.top_p);
  if (topP != null && topP > 0 && topP <= 1) out.top_p = topP;
  const topK = num(data.top_k);
  if (topK != null && topK >= 0) out.top_k = Math.round(topK);
  const minP = num(data.min_p);
  if (minP != null) out.min_p = clampNum(minP, 0, 1);
  const freq = num(data.frequency_penalty);
  if (freq != null) out.frequency_penalty = clampNum(freq, -2, 2);
  const pres = num(data.presence_penalty);
  if (pres != null) out.presence_penalty = clampNum(pres, -2, 2);
  const maxTokens = num(data.openai_max_tokens) ?? num(data.max_tokens);
  if (maxTokens != null && maxTokens > 0) out.max_tokens = Math.round(maxTokens);
  const context = num(data.openai_max_context) ?? num(data.max_context);
  if (context != null && context >= 512) out.context_window_limit = Math.round(context);
  if (Array.isArray(data.stop)) {
    const stops = data.stop.map(str).filter(Boolean);
    if (stops.length) out.stop = [...new Set(stops)];
  }
  return out;
}

function mapReasoning(data) {
  const effort = str(data.reasoning_effort).toLowerCase();
  if (!effort || effort === "auto" || !EFFORT_VALUES.has(effort)) return null;
  if (effort === "none") return { mode: "off", value: "" };
  return { mode: "effort", value: effort };
}

export function convertSillyTavernPreset(data, fileName = "") {
  if (!isSillyTavernPreset(data)) {
    throw new Error("E_ST_PRESET: not a SillyTavern preset (expected a prompts array).");
  }
  const prompts = data.prompts;
  const order = pickOrder(data);
  const byId = new Map();
  for (const p of prompts) {
    if (!p || typeof p !== "object") continue;
    const id = str(p.identifier || p.id || p.name);
    if (id && !byId.has(id)) byId.set(id, p);
  }

  const rows = [];
  if (order) {
    for (const o of order) {
      const id = str(o?.identifier);
      const p = byId.get(id);
      if (!p) continue;
      const enabled = o && o.enabled !== undefined ? o.enabled !== false : p.enabled !== false;
      rows.push({ p, enabled });
    }
  } else {
    for (const p of prompts) {
      if (p && typeof p === "object") rows.push({ p, enabled: p.enabled !== false });
    }
  }

  const splitAt = rows.findIndex((r) => str(r.p.identifier || r.p.id) === "chatHistory");
  const systemBlocks = [];
  const noteBlocks = [];
  for (let i = 0; i < rows.length; i++) {
    const { p, enabled } = rows[i];
    if (!enabled) continue;
    if (p.marker === true) continue;
    const id = str(p.identifier || p.id);
    if (MARKER_IDS.has(id)) continue;
    if (p.system_prompt === true && !str(p.content)) continue;
    const content = typeof p.content === "string" ? p.content : "";
    if (!content.trim()) continue;
    if (splitAt >= 0 && i > splitAt) noteBlocks.push({ content, depth: num(p.injection_depth) });
    else systemBlocks.push({ content });
  }

  const system = systemBlocks.map((b) => b.content).join("\n\n").trim();
  const authorsNote = noteBlocks.map((b) => b.content).join("\n\n").trim();
  if (!system && !authorsNote) {
    throw new Error("E_ST_PRESET: no enabled prompt blocks with content were found.");
  }

  let noteDepth = 1;
  if (noteBlocks.length) {
    const depths = noteBlocks.map((b) => b.depth).filter((d) => d != null && d >= 0);
    if (depths.length) noteDepth = Math.max(0, Math.min(20, Math.round(Math.min(...depths))));
  }

  const reasoning = mapReasoning(data);
  const name = str(data.name) || cleanName(fileName) || "SillyTavern preset";
  return {
    preset: {
      name,
      model: "",
      reasoning_mode: reasoning ? reasoning.mode : "off",
      reasoning_value: reasoning ? reasoning.value : "",
      reasoning_budget: 2048,
      reasoning_kwargs: "",
      reasoning_modes: null,
      agentic_format: "auto",
      samplers: mapSamplers(data),
      prompts: {
        system,
        jailbreak: "",
        authors_note: authorsNote,
        authors_note_depth: noteDepth,
        reasoning_style: "",
        prefill_enabled: false,
        prefill_text: "*"
      }
    },
    stats: {
      systemBlocks: systemBlocks.length,
      noteBlocks: noteBlocks.length,
      systemChars: system.length,
      noteChars: authorsNote.length,
      droppedBlocks: rows.filter((r) => !r.enabled).length
    }
  };
}
