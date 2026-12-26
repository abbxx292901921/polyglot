// Pure context-assembly module for Polyglot v2.
// Wraps js/prompt-engine.js and js/regex-engine.js with exact v1 rules
// (system prompt ordering, persona injection, lorebook scan, author's note
// depth injection, prompt regex pass, token budget, and auto-titling).
// Zero DOM, zero IndexedDB, zero network — golden-tested against v1.

import {
  resolveMacros,
  estimateTokens,
  estimateMessages,
  scanLorebook,
  buildMessages,
  stripThoughtTags
} from "../prompt-engine.js";
import { applyRules } from "../regex-engine.js";
import { DEFAULT_PROMPTS, DEFAULT_SAMPLERS } from "../config.js";

export function characterLabel(character) {
  const n = typeof character?.name === "string" ? character.name.trim() : "";
  return n || "Character";
}

export function personaLabel(persona) {
  const n = typeof persona?.name === "string" ? persona.name.trim() : "";
  return n || "You";
}

// Match v1's system prompt composition: preset system prompt, character card
// blocks (description, personality, scenario, example dialogue, card system
// prompt override/addition), and active persona description.
export function buildSystemSections({ character = null, persona = null, preset = null } = {}) {
  const prompts = { ...DEFAULT_PROMPTS, ...(preset?.prompts || {}) };
  const charParts = [];
  if (character) {
    const desc = String(character.description || "").trim();
    const pers = String(character.personality || "").trim();
    const scen = String(character.scenario || "").trim();
    const ex = String(character.mes_example || character.examples || "").trim();
    const cardSys = String(character.system_prompt || "").trim();
    if (cardSys) charParts.push(cardSys);
    if (desc) charParts.push(`Description:\n${desc}`);
    if (pers) charParts.push(`Personality:\n${pers}`);
    if (scen) charParts.push(`Scenario:\n${scen}`);
    if (ex) charParts.push(`Example dialogue:\n${ex}`);
  }
  const personaPart = persona && String(persona.description || "").trim()
    ? `[User Persona: ${personaLabel(persona)}]\n${String(persona.description).trim()}`
    : "";
  const presetSystem = String(prompts.system || "").trim();
  const sections = [];
  if (presetSystem) sections.push(presetSystem);
  if (charParts.length) sections.push(charParts.join("\n\n"));
  if (personaPart) sections.push(personaPart);
  return {
    presetSystem,
    characterText: charParts.join("\n\n"),
    personaText: personaPart,
    system: sections.join("\n\n"),
    jailbreak: String(prompts.jailbreak || "").trim(),
    authorsNote: String(prompts.authors_note || "").trim(),
    authorsNoteDepth: Math.max(0, Number(prompts.authors_note_depth ?? 2) || 0),
    reasoningStyle: String(prompts.reasoning_style || ""),
    prefill: prompts.prefill_enabled ? String(prompts.prefill_text || "") : ""
  };
}

// Shared (character_id == null) + character-linked lorebooks, flattened into
// one array of enabled/disabled entries for scanLorebook().
export function collectLoreEntries(lorebooks = [], character = null) {
  const charId = character?.id ?? null;
  const entries = [];
  for (const book of (Array.isArray(lorebooks) ? lorebooks : [])) {
    if (!book || book.enabled === false) continue;
    const owner = book.character_id ?? null;
    if (owner != null && owner !== charId) continue;
    for (const e of (Array.isArray(book.entries) ? book.entries : [])) {
      if (e) entries.push(e);
    }
  }
  // Inline character lore entries (if stored directly on the character card).
  if (Array.isArray(character?.character_book?.entries)) {
    for (const e of character.character_book.entries) {
      if (e) entries.push(e);
    }
  }
  if (Array.isArray(character?.lore_entries)) {
    for (const e of character.lore_entries) {
      if (e) entries.push(e);
    }
  }
  return entries;
}

// Build recent text window used to scan lorebook keywords (latest user text
// plus the last 4 messages on the active chain).
export function recentScanText(history = [], extraText = "") {
  const tail = (Array.isArray(history) ? history : []).slice(-4).map((m) => String(m?.content || ""));
  if (extraText) tail.push(String(extraText));
  return tail.join("\n");
}

export function buildChatContext({
  character = null,
  persona = null,
  preset = null,
  lorebooks = [],
  regexRules = [],
  history = [],
  extraScanText = "",
  extraDirective = "",
  prefill = null,
  includeAuthorsNote = true,
  reasoningStyle = ""
} = {}) {
  const sections = buildSystemSections({ character, persona, preset });
  const samplers = { ...DEFAULT_SAMPLERS, ...(preset?.samplers || {}) };
  const limit = Math.max(1024, Number(samplers.context_window_limit ?? 8192) || 8192);
  const maxTokens = Math.max(64, Number(samplers.max_tokens ?? 800) || 800);
  const macroCtx = {
    char: characterLabel(character),
    user: personaLabel(persona),
    persona: personaLabel(persona)
  };
  const systemText = extraDirective
    ? [sections.system, String(extraDirective).trim()].filter(Boolean).join("\n\n")
    : sections.system;
  const loreEntries = collectLoreEntries(lorebooks, character);
  const scanText = recentScanText(history, extraScanText);
  const cleanHistory = (Array.isArray(history) ? history : []).map((m) => ({
    role: m.role === "assistant" ? "assistant" : m.role === "system" ? "system" : "user",
    content: m.role === "assistant" ? stripThoughtTags(m.content || "") : String(m.content || "")
  }));
  const effPrefill = prefill !== null
    ? (prefill ? String(prefill) : null)
    : (sections.prefill.trim() ? resolveMacros(sections.prefill, macroCtx) : null);

  const built = buildMessages({
    system: systemText,
    jailbreak: sections.jailbreak,
    authorsNote: includeAuthorsNote ? sections.authorsNote : "",
    authorsNoteDepth: sections.authorsNoteDepth,
    loreEntries,
    recentText: scanText,
    history: cleanHistory,
    prefill: effPrefill,
    reasoningStyle: reasoningStyle || sections.reasoningStyle || preset?.reasoning_style || "",
    macroCtx,
    budget: { limit, maxTokens }
  });

  // Apply prompt-placement regex rules after context assembly (same order as v1).
  let messages = built.messages;
  let regexNotes = [];
  if (Array.isArray(regexRules) && regexRules.length) {
    const charId = character?.id ?? null;
    messages = messages.map((m) => {
      try {
        const res = applyRules(m.content, regexRules, { place: "prompt", characterId: charId });
        if (res.skipped?.length) regexNotes.push(...res.skipped);
        return res.text === m.content ? m : { ...m, content: res.text };
      } catch {
        return m;
      }
    });
  }

  return {
    messages,
    estimated: estimateMessages(messages),
    dropped: built.dropped,
    loreHits: built.loreHits,
    limit,
    maxTokens,
    sections,
    macroCtx,
    regexNotes
  };
}

// Token usage breakdown for the context meter ring and breakdown sheet.
// Components sum accurately to `total` (each section includes its 4-token
// message framing overhead when non-empty).
export function estimateUsage({
  character = null,
  persona = null,
  preset = null,
  lorebooks = [],
  history = [],
  draftText = ""
} = {}) {
  const sections = buildSystemSections({ character, persona, preset });
  const samplers = { ...DEFAULT_SAMPLERS, ...(preset?.samplers || {}) };
  const limit = Math.max(1024, Number(samplers.context_window_limit ?? 8192) || 8192);
  const maxTokens = Math.max(64, Number(samplers.max_tokens ?? 800) || 800);
  const macroCtx = {
    char: characterLabel(character),
    user: personaLabel(persona),
    persona: personaLabel(persona)
  };
  const tok = (s) => (s && s.trim() ? estimateTokens(resolveMacros(s, macroCtx)) : 0);
  const system = tok(sections.presetSystem);
  const characterTok = tok(sections.characterText);
  const personaTok = tok(sections.personaText);
  const jailbreak = tok(sections.jailbreak);
  const note = tok(sections.authorsNote);
  const loreEntries = collectLoreEntries(lorebooks, character);
  const hits = scanLorebook(loreEntries, recentScanText(history, draftText));
  let lore = 0;
  for (const e of hits) lore += tok(e.content || "");
  let historyTok = 0;
  for (const m of (Array.isArray(history) ? history : [])) {
    const content = m.role === "assistant" ? stripThoughtTags(m.content || "") : String(m.content || "");
    if (content) historyTok += estimateTokens(content) + 4;
  }
  const draft = draftText && draftText.trim() ? estimateTokens(draftText) + 4 : 0;
  const overhead = (system + characterTok + personaTok > 0 ? 4 : 0)
    + (jailbreak > 0 ? 4 : 0)
    + (note > 0 ? 4 : 0)
    + (hits.length * 4);
  const total = system + characterTok + personaTok + jailbreak + note + lore + historyTok + draft + overhead;
  const available = Math.max(1, limit - maxTokens);
  const pct = Math.min(1, total / available);
  return {
    total,
    available,
    limit,
    maxTokens,
    system,
    character: characterTok,
    persona: personaTok,
    jailbreak,
    note,
    lore,
    loreHits: hits.length,
    history: historyTok,
    draft,
    overhead,
    remaining: Math.max(0, available - total),
    pct
  };
}

// Same auto-titling rule as v1: first non-empty user message when chat still
// wears the generic "Chat ..." timestamp title.
export function isDefaultChatTitle(title) {
  const t = String(title || "").trim();
  return !t || /^Chat\s+\d/i.test(t) || t === "New chat" || t === "Conversation";
}

export function autoTitleFromText(text, max = 44) {
  const clean = String(text || "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return "";
  return clean.length > max ? `${clean.slice(0, max - 1).trimEnd()}…` : clean;
}

// Extract the leading system prompt text (plus any inline system blocks) for
// pasting directly into Google AI Studio's "System Instructions" field.
export function extractSystemInstructions(messages = []) {
  const list = Array.isArray(messages) ? messages : [];
  return list
    .filter((m) => m && m.role === "system" && String(m.content || "").trim())
    .map((m) => String(m.content).trim())
    .join("\n\n");
}

// Build a Google AI Studio / Gemini generateContent-compatible JSON object.
// Merges all system messages into systemInstruction, maps assistant -> model,
// and never includes API keys or provider credentials.
export function formatForAIStudio({ messages = [], preset = null } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const systemText = extractSystemInstructions(list);
  const contents = [];
  for (const m of list) {
    if (!m || m.role === "system") continue;
    const text = String(m.content || "");
    if (!text.trim()) continue;
    const role = m.role === "assistant" ? "model" : "user";
    const last = contents[contents.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += `\n\n${text}`;
    } else {
      contents.push({ role, parts: [{ text }] });
    }
  }
  const sam = { ...DEFAULT_SAMPLERS, ...(preset?.samplers || {}) };
  const generationConfig = {
    temperature: Number(sam.temperature ?? 0.9),
    topP: Number(sam.top_p ?? 1.0),
    maxOutputTokens: Math.max(1, Number(sam.max_tokens ?? 800))
  };
  if (Array.isArray(sam.stop) && sam.stop.length) {
    generationConfig.stopSequences = sam.stop.filter((s) => String(s).length);
  }
  const out = {};
  if (systemText) out.systemInstruction = { parts: [{ text: systemText }] };
  out.contents = contents;
  out.generationConfig = generationConfig;
  return out;
}

// Readable Markdown / plain-text export suitable for pasting into any chat UI.
export function formatAsPlainPrompt(messages = [], { characterName = "Assistant", userName = "User" } = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const systemText = extractSystemInstructions(list);
  const parts = [];
  if (systemText) {
    parts.push(`### System Instructions\n\n${systemText}`);
  }
  const turns = list.filter((m) => m && m.role !== "system" && String(m.content || "").trim());
  if (turns.length) {
    const lines = turns.map((m) => {
      const label = m.role === "assistant" ? characterName : userName;
      return `**${label}:**\n${String(m.content).trim()}`;
    });
    parts.push(`### Conversation\n\n${lines.join("\n\n---\n\n")}`);
  }
  return parts.join("\n\n====================\n\n");
}

