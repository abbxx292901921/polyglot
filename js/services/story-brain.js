// Behind-the-scenes Story Brain (genre-agnostic narrative state engine).
// The engine owns canonical truth, causality, knowledge boundaries (who knows
// what), off-screen ticking clocks, open narrative threads, pacing rhythm, and
// anti-repetition craft notes — leaving the LLM purely free to write prose.
//
// Zero DOM, zero IndexedDB migration, zero external calls.
// Snapshots persist in localStorage under STORAGE.world (capped per chat),
// keyed by message ID so jumping branches in the Graph Sheet rewinds the
// entire world state cleanly.

import { STORAGE } from "../store.js";

export const MOODS = ["quiet", "warm", "rain", "dawn", "tension"];
export const PACING_PHASES = ["establish", "build", "escalate", "turn", "breathe"];
const MAX_FACTS = 24;
const MAX_THREADS = 12;
const MAX_CLOCKS = 6;
const MAX_OBJECTS = 16;
const MAX_CAST = 10;
const MAX_SNAPSHOTS_PER_CHAT = 40;

const COMMON_CRUTCHES = [
  "shivers", "breath catches", "smirks", "chuckles softly", "couldn't help but",
  "electricity", "a beat passes", "eyes widen", "heart races", "lets out a breath",
  "voice barely a whisper", "leans in close", "studies you", "raises an eyebrow",
  "for a long moment", "unspoken"
];

export function createInitialWorldState({ enabled = false, location = "", time = "", weather = "", mood = "quiet", cast = [] } = {}) {
  return {
    enabled: !!enabled,
    turn: 0,
    tension: 25, // 0..100 — drives pacing rhythm
    phase: "establish",
    nextDirective: "", // optional manual nudge ("complication" | "breathe" | "timeskip" | custom text)
    scene: {
      location: String(location || "").trim().slice(0, 80),
      time: String(time || "").trim().slice(0, 60),
      weather: String(weather || "").trim().slice(0, 60),
      mood: MOODS.includes(mood) ? mood : "quiet"
    },
    cast: Array.isArray(cast) ? cast.map((s) => String(s || "").trim().slice(0, 40)).filter(Boolean).slice(0, MAX_CAST) : [],
    // Canonical facts with explicit knowledge boundaries (dramatic irony!)
    // { id, fact, knownBy: string[] } — empty knownBy = global/narrator truth
    facts: [],
    // Physical continuity: { id, item, holder, status }
    objects: [],
    // Unresolved narrative hooks: { id, text, dormant: number, status: "open"|"resolved" }
    threads: [],
    // Off-screen ticking events: { id, label, current, max, onFull }
    clocks: []
  };
}

function cloneState(s) {
  return {
    enabled: s?.enabled === true,
    turn: Number(s?.turn) || 0,
    tension: Math.max(0, Math.min(100, Number(s?.tension) || 0)),
    phase: PACING_PHASES.includes(s?.phase) ? s.phase : "establish",
    nextDirective: String(s?.nextDirective || ""),
    scene: {
      location: String(s?.scene?.location || ""),
      time: String(s?.scene?.time || ""),
      weather: String(s?.scene?.weather || ""),
      mood: MOODS.includes(s?.scene?.mood) ? s.scene.mood : "quiet"
    },
    cast: Array.isArray(s?.cast) ? [...s.cast] : [],
    facts: Array.isArray(s?.facts) ? s.facts.map((f) => ({ id: f.id, fact: f.fact, knownBy: [...(f.knownBy || [])] })) : [],
    objects: Array.isArray(s?.objects) ? s.objects.map((o) => ({ ...o })) : [],
    threads: Array.isArray(s?.threads) ? s.threads.map((t) => ({ ...t })) : [],
    clocks: Array.isArray(s?.clocks) ? s.clocks.map((c) => ({ ...c })) : []
  };
}

function slugId(prefix) {
  return `${prefix}_${Math.random().toString(36).slice(2, 8)}`;
}

// Compute the next pacing phase from current tension and turn count.
export function computePacingPhase(tension, turn, lastPhase = "establish") {
  const t = Math.max(0, Math.min(100, Number(tension) || 0));
  if (turn <= 1) return "establish";
  if (lastPhase === "turn") return "breathe";
  if (t >= 80) return "turn";
  if (t >= 55) return "escalate";
  if (t >= 28) return "build";
  return "breathe";
}

// Pure local craft scanner: checks the last 4 assistant turns for repeated
// sentence starters, overused cliché phrases, and flat rhythm. Zero API calls.
export function analyzeCraft(history = []) {
  const asst = (Array.isArray(history) ? history : [])
    .filter((m) => m && m.role === "assistant" && typeof m.content === "string" && m.content.trim())
    .slice(-4)
    .map((m) => m.content);
  if (asst.length < 2) return { warnings: [], repeatedOpeners: [], clichés: [] };

  const openerCount = new Map();
  for (const text of asst) {
    const firstWords = text.replace(/[*_"']/g, "").trim().split(/\s+/).slice(0, 2).join(" ").toLowerCase();
    if (firstWords.length >= 3) openerCount.set(firstWords, (openerCount.get(firstWords) || 0) + 1);
  }
  const repeatedOpeners = [...openerCount.entries()].filter(([, n]) => n >= 2).map(([w]) => w);

  const combined = asst.join("\n").toLowerCase();
  const clichés = [];
  for (const phrase of COMMON_CRUTCHES) {
    const hits = combined.split(phrase).length - 1;
    if (hits >= 2) clichés.push(phrase);
  }

  const warnings = [];
  if (repeatedOpeners.length) {
    warnings.push(`Vary your opening — avoid starting again with "${repeatedOpeners[0]}".`);
  }
  if (clichés.length) {
    warnings.push(`Skip overused phrasing: ${clichés.slice(0, 3).map((c) => `"${c}"`).join(", ")}.`);
  }
  const lengths = asst.map((t) => t.length);
  const avg = lengths.reduce((a, b) => a + b, 0) / lengths.length;
  const variance = lengths.every((l) => Math.abs(l - avg) < avg * 0.12);
  if (asst.length >= 3 && variance && avg > 200) {
    warnings.push("Vary reply length and cadence — mix a sharp short beat with concrete sensory detail.");
  }
  return { warnings, repeatedOpeners, clichés };
}

// Parse and strip a hidden <world>{...}</world> block emitted by the model.
// Returns { cleanText, delta } — always safe, never throws, leaves normal prose untouched.
export function parseWorldDelta(rawText) {
  const input = String(rawText ?? "");
  const re = /<world>\s*([\s\S]*?)\s*<\/world>/gi;
  let lastJson = null;
  let found = false;
  const cleanText = input.replace(re, (_m, body) => {
    found = true;
    lastJson = String(body || "").trim();
    return "";
  }).replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();

  if (!found || !lastJson) return { cleanText: input, delta: null };
  // Also allow fenced ```json inside <world> just in case a model wraps it.
  const stripped = lastJson.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  let parsed = null;
  try {
    parsed = JSON.parse(stripped);
  } catch {
    return { cleanText, delta: null };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { cleanText, delta: null };
  }
  return { cleanText, delta: parsed };
}

// Apply a validated delta and advance turn counters, dormant hooks, and pacing.
export function applyWorldDelta(prevState, delta = null, { advanceTurn = true } = {}) {
  const next = cloneState(prevState || createInitialWorldState());
  if (advanceTurn) {
    next.turn += 1;
    next.nextDirective = "";
    for (const th of next.threads) {
      if (th.status === "open") th.dormant = (Number(th.dormant) || 0) + 1;
    }
  }
  if (!delta || typeof delta !== "object") {
    next.phase = computePacingPhase(next.tension, next.turn, next.phase);
    return next;
  }

  if (typeof delta.location === "string" && delta.location.trim()) {
    next.scene.location = delta.location.trim().slice(0, 80);
  }
  if (typeof delta.time === "string" && delta.time.trim()) {
    next.scene.time = delta.time.trim().slice(0, 60);
  }
  if (typeof delta.weather === "string" && delta.weather.trim()) {
    next.scene.weather = delta.weather.trim().slice(0, 60);
  }
  if (typeof delta.mood === "string" && MOODS.includes(delta.mood.trim().toLowerCase())) {
    next.scene.mood = delta.mood.trim().toLowerCase();
  }
  if (typeof delta.tension === "number" && Number.isFinite(delta.tension)) {
    next.tension = Math.max(0, Math.min(100, Math.round(delta.tension)));
  } else if (typeof delta.tensionDelta === "number" && Number.isFinite(delta.tensionDelta)) {
    next.tension = Math.max(0, Math.min(100, Math.round(next.tension + delta.tensionDelta)));
  }

  if (Array.isArray(delta.cast)) {
    next.cast = [...new Set(delta.cast.map((s) => String(s || "").trim().slice(0, 40)).filter(Boolean))].slice(0, MAX_CAST);
  }

  if (Array.isArray(delta.addFacts)) {
    for (const f of delta.addFacts) {
      const factText = typeof f === "string" ? f.trim() : String(f?.fact || "").trim();
      if (!factText) continue;
      const knownBy = Array.isArray(f?.knownBy)
        ? f.knownBy.map((s) => String(s || "").trim().slice(0, 40)).filter(Boolean)
        : [];
      if (!next.facts.some((x) => x.fact.toLowerCase() === factText.toLowerCase())) {
        next.facts.push({ id: slugId("f"), fact: factText.slice(0, 140), knownBy });
      }
    }
    if (next.facts.length > MAX_FACTS) next.facts = next.facts.slice(-MAX_FACTS);
  }

  if (Array.isArray(delta.addObjects)) {
    for (const o of delta.addObjects) {
      const item = typeof o === "string" ? o.trim() : String(o?.item || "").trim();
      if (!item) continue;
      const holder = String(o?.holder || "").trim().slice(0, 40);
      const status = String(o?.status || "intact").trim().slice(0, 40);
      const existing = next.objects.find((x) => x.item.toLowerCase() === item.toLowerCase());
      if (existing) {
        if (holder) existing.holder = holder;
        if (status) existing.status = status;
      } else {
        next.objects.push({ id: slugId("o"), item: item.slice(0, 60), holder, status });
      }
    }
    if (next.objects.length > MAX_OBJECTS) next.objects = next.objects.slice(-MAX_OBJECTS);
  }

  if (Array.isArray(delta.addThreads)) {
    for (const t of delta.addThreads) {
      const text = typeof t === "string" ? t.trim() : String(t?.text || "").trim();
      if (!text) continue;
      if (!next.threads.some((x) => x.text.toLowerCase() === text.toLowerCase())) {
        next.threads.push({ id: slugId("t"), text: text.slice(0, 120), dormant: 0, status: "open" });
      }
    }
    if (next.threads.length > MAX_THREADS) next.threads = next.threads.slice(-MAX_THREADS);
  }

  if (Array.isArray(delta.resolveThreads)) {
    const keys = delta.resolveThreads.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean);
    for (const th of next.threads) {
      if (keys.some((k) => th.id.toLowerCase() === k || th.text.toLowerCase().includes(k))) {
        th.status = "resolved";
      }
    }
  }

  if (Array.isArray(delta.tickClocks)) {
    for (const tc of delta.tickClocks) {
      const label = typeof tc === "string" ? tc.trim().toLowerCase() : String(tc?.label || "").trim().toLowerCase();
      const by = typeof tc === "object" && Number.isFinite(Number(tc?.by)) ? Number(tc.by) : 1;
      const clock = next.clocks.find((c) => c.label.toLowerCase().includes(label) || c.id.toLowerCase() === label);
      if (clock) {
        clock.current = Math.max(0, Math.min(clock.max, clock.current + by));
      }
    }
  }

  next.phase = computePacingPhase(next.tension, next.turn, next.phase);
  return next;
}

const PHASE_GUIDE = {
  establish: "Establish atmosphere, concrete geography, and each character's immediate want.",
  build: "Develop subtext and move the scene forward one clear beat; keep details grounded.",
  escalate: "Tighten friction or curiosity — let competing motives show through action, not monologue.",
  turn: "Deliver a genuine narrative turn, reveal, or consequence drawn from established world facts or clocks.",
  breathe: "Give a quiet beat of fallout and character texture before the next pressure rises."
};

// Build the concise behind-the-scenes director directive injected into context.
export function buildDirectorBlock(state, { history = [], includeSchema = true } = {}) {
  if (!state || state.enabled === false) return "";
  const lines = ["[STORY ENGINE — CANONICAL WORLD TRUTH]"];
  const sceneBits = [
    state.scene?.location && `Location: ${state.scene.location}`,
    state.scene?.time && `Time: ${state.scene.time}`,
    state.scene?.weather && `Atmosphere: ${state.scene.weather}`
  ].filter(Boolean);
  if (sceneBits.length) lines.push(sceneBits.join(" | "));
  if (state.cast?.length) lines.push(`Physically present: ${state.cast.join(", ")} (off-screen characters cannot react to this scene directly).`);

  if (state.facts?.length) {
    lines.push("Established facts & knowledge boundaries:");
    for (const f of state.facts.slice(-12)) {
      const scope = f.knownBy?.length ? `[known only by: ${f.knownBy.join(", ")}]` : "[common truth]";
      lines.push(`- ${f.fact} ${scope}`);
    }
  }
  if (state.objects?.length) {
    lines.push(`Continuity objects: ${state.objects.slice(-10).map((o) => `${o.item}${o.holder ? ` (${o.holder})` : ""}${o.status && o.status !== "intact" ? ` [${o.status}]` : ""}`).join("; ")}.`);
  }

  const openThreads = (state.threads || []).filter((t) => t.status === "open");
  const mature = openThreads.filter((t) => (Number(t.dormant) || 0) >= 3);
  if (openThreads.length) {
    lines.push(`Open threads: ${openThreads.slice(0, 6).map((t) => `${t.text}${t.dormant >= 3 ? ` (dormant ${t.dormant} turns — ready for a callback)` : ""}`).join("; ")}.`);
  }

  const dueClocks = [];
  if (state.clocks?.length) {
    lines.push(`Off-screen clocks: ${state.clocks.map((c) => `${c.label} ${c.current}/${c.max}${c.onFull ? ` (at full: ${c.onFull})` : ""}`).join("; ")}.`);
    for (const c of state.clocks) {
      if (c.current >= c.max) dueClocks.push(c);
    }
  }

  lines.push(`Pacing beat: ${state.phase.toUpperCase()} (tension ${state.tension}/100) — ${PHASE_GUIDE[state.phase] || PHASE_GUIDE.build}`);
  if (dueClocks.length) {
    lines.push(`DUE EVENT: ${dueClocks.map((c) => `${c.label} has reached ${c.max}/${c.max}${c.onFull ? ` → ${c.onFull}` : ""}`).join("; ")}. Weave this naturally into the scene.`);
  } else if (mature.length && state.phase !== "breathe") {
    lines.push(`SUBTLE CALLBACK: consider brushing against "${mature[0].text}" if it fits naturally.`);
  }

  if (state.nextDirective) {
    const preset = {
      complication: "This turn: introduce a grounded, believable complication tied to existing scene facts or open threads.",
      breathe: "This turn: slow the pace slightly — let subtext, physical detail, and quiet aftermath breathe.",
      timeskip: "This turn: smoothly transition forward in time/space to the next meaningful dramatic beat."
    }[state.nextDirective];
    lines.push(`Director cue: ${preset || state.nextDirective}`);
  }

  const craft = analyzeCraft(history);
  if (craft.warnings.length) {
    lines.push("Craft notes:");
    for (const w of craft.warnings) lines.push(`- ${w}`);
  }

  if (includeSchema) {
    lines.push(
      'After your prose reply, append ONE compact hidden tag updating ONLY changed world facts (never mention this tag in prose): ' +
      '<world>{"location":"","time":"","weather":"","mood":"quiet|warm|rain|dawn|tension","tensionDelta":0,"cast":[],"addFacts":[{"fact":"","knownBy":[]}],"addObjects":[{"item":"","holder":"","status":""}],"addThreads":[""],"resolveThreads":[""],"tickClocks":[{"label":"","by":1}]}</world>'
    );
  }
  return lines.join("\n");
}

// --- Branch-synced persistence (localStorage under STORAGE.world) ----------

function readAll() {
  try {
    const raw = localStorage.getItem(STORAGE.world);
    const parsed = JSON.parse(raw || "{}");
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(all) {
  try {
    localStorage.setItem(STORAGE.world, JSON.stringify(all));
  } catch { /* quota / private mode */ }
}

function ensureBucket(all, chatId) {
  const key = String(chatId);
  if (!all[key] || typeof all[key] !== "object") {
    all[key] = { base: createInitialWorldState(), byMsg: {} };
  }
  if (!all[key].byMsg || typeof all[key].byMsg !== "object") all[key].byMsg = {};
  return all[key];
}

// Resolve world state at the active leaf by walking backward up the chain to
// the nearest stored snapshot (falling back to the chat's base state).
export function getWorldState(chatId, chain = []) {
  if (chatId == null) return createInitialWorldState();
  const all = readAll();
  const bucket = all[String(chatId)];
  if (!bucket) return createInitialWorldState();
  const list = Array.isArray(chain) ? chain : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const mid = list[i]?.id;
    if (mid != null && bucket.byMsg?.[String(mid)]) {
      return cloneState(bucket.byMsg[String(mid)]);
    }
  }
  return cloneState(bucket.base || createInitialWorldState());
}

export function saveWorldBase(chatId, state) {
  if (chatId == null) return;
  const all = readAll();
  const bucket = ensureBucket(all, chatId);
  bucket.base = cloneState(state);
  writeAll(all);
}

export function saveWorldSnapshot(chatId, msgId, state) {
  if (chatId == null) return;
  const all = readAll();
  const bucket = ensureBucket(all, chatId);
  const cloned = cloneState(state);
  if (msgId != null) {
    bucket.byMsg[String(msgId)] = cloned;
    const keys = Object.keys(bucket.byMsg);
    if (keys.length > MAX_SNAPSHOTS_PER_CHAT) {
      for (const oldKey of keys.slice(0, keys.length - MAX_SNAPSHOTS_PER_CHAT)) {
        delete bucket.byMsg[oldKey];
      }
    }
  }
  bucket.base = cloned;
  writeAll(all);
}

// Export/import helpers so per-chat JSON exports carry Story Brain state &
// branch snapshots seamlessly across phones (zero v1 incompatibility).
export function exportChatWorld(chatId) {
  if (chatId == null) return null;
  const all = readAll();
  const bucket = all[String(chatId)];
  if (!bucket || typeof bucket !== "object") return null;
  return {
    base: cloneState(bucket.base || createInitialWorldState()),
    byMsg: Object.fromEntries(
      Object.entries(bucket.byMsg || {}).map(([k, v]) => [k, cloneState(v)])
    )
  };
}

export function importChatWorld(chatId, worldData, idMap = new Map()) {
  if (chatId == null || !worldData || typeof worldData !== "object") return;
  const all = readAll();
  const bucket = ensureBucket(all, chatId);
  if (worldData.base && typeof worldData.base === "object") {
    bucket.base = cloneState(worldData.base);
  }
  if (worldData.byMsg && typeof worldData.byMsg === "object") {
    const remapped = {};
    for (const [oldKey, snap] of Object.entries(worldData.byMsg)) {
      const mapped = idMap.get(Number(oldKey)) ?? idMap.get(oldKey);
      if (mapped != null) remapped[String(mapped)] = cloneState(snap);
    }
    bucket.byMsg = remapped;
  }
  writeAll(all);
}
