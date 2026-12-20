// Data layer for Polyglot v2. Wraps the shared js/db.js core; views and
// services never import db.js directly. Keeps per-domain caches, invalidates
// narrowly after local writes, mirrors changes to other tabs over a validated
// BroadcastChannel, and wraps vault import in preflight + rollback.

import * as db from "../../js/db.js";
import {
  DEFAULT_PROVIDER, DEFAULT_SAMPLERS, DEFAULT_PROMPTS
} from "../../js/config.js";
import { info, warn, err } from "../../js/diagnostics.js";
import { DOMAIN_NAMES } from "./store.js";

export const MAX_VAULT_BYTES = 64 * 1024 * 1024;
export const MAX_CHAT_BYTES = 10 * 1024 * 1024;
export const VAULT_TABLES = [
  "characters", "personas", "chats", "messages", "lorebooks",
  "presets", "providers", "regex_rules", "stages", "chat_stage_state", "minigames"
];

const cache = new Map();
const messageCache = new Map();
const inflight = new Map();
const subs = new Set();
const VALID = new Set(DOMAIN_NAMES);
const TAB_ID = Math.random().toString(36).slice(2, 10);

let lastRev = -1;
let bootPromise = null;
let channel = null;

function ensureChannel() {
  if (channel || typeof BroadcastChannel !== "function") return channel;
  try {
    channel = new BroadcastChannel("polyglot-sync");
    channel.onmessage = (event) => {
      const msg = event?.data;
      if (!msg || typeof msg !== "object" || msg.type !== "changed") return;
      if (msg.id === TAB_ID) return;
      if (!Array.isArray(msg.domains) || !msg.domains.length) return;
      if (!msg.domains.every((d) => typeof d === "string" && (d === "messages" || VALID.has(d)))) return;
      const tokens = msg.domains.flatMap((d) => (d === "messages" ? ["messages:*"] : [d]));
      invalidate(tokens);
      notify(tokens);
    };
  } catch {
    channel = null;
  }
  return channel;
}

function tokenMatches(want, actual) {
  if (want === "*" || actual === "*") return true;
  if (want === actual) return true;
  if (want === "messages" && actual.startsWith("messages")) return true;
  return false;
}

export function subscribe(tokens, fn) {
  const wanted = (Array.isArray(tokens) ? tokens : [tokens]).filter(Boolean);
  const entry = { tokens: wanted, fn, active: true };
  subs.add(entry);
  return () => {
    entry.active = false;
    subs.delete(entry);
  };
}

function notify(tokens) {
  const list = [...tokens];
  for (const entry of [...subs]) {
    if (!entry.active) continue;
    let hit = list.some((t) => t === "*");
    if (!hit) {
      outer: for (const want of entry.tokens) {
        for (const got of list) {
          if (tokenMatches(want, got)) { hit = true; break outer; }
        }
      }
    }
    if (!hit) continue;
    try {
      entry.fn();
    } catch (e) {
      err("E_UI_UPDATE", `repo subscriber failed: ${e?.message || e}`);
    }
  }
}

function invalidate(tokens) {
  for (const token of tokens) {
    if (token === "*") {
      cache.clear();
      messageCache.clear();
      inflight.clear();
    } else if (token === "messages" || token === "messages:*") {
      messageCache.clear();
      for (const key of [...inflight.keys()]) {
        if (key.startsWith("msg:")) inflight.delete(key);
      }
    } else if (token.startsWith("messages:")) {
      const id = Number(token.slice("messages:".length));
      messageCache.delete(id);
      inflight.delete(`msg:${id}`);
    } else {
      cache.delete(token);
      inflight.delete(`list:${token}`);
    }
  }
}

function baseDomains(domains) {
  if (domains.includes("*")) return [...DOMAIN_NAMES];
  return [...new Set(domains.map((d) => (d.startsWith("messages") ? "messages" : d)).filter((d) => VALID.has(d)))];
}

function broadcast(domains) {
  const ch = ensureChannel();
  if (!ch) return;
  try {
    ch.postMessage({ type: "changed", domains: baseDomains(domains), id: TAB_ID });
  } catch { /* channel closed */ }
}

function ownChange(domains, { broadcastIt = true, all = false } = {}) {
  const tokens = all ? ["*"] : domains;
  invalidate(tokens);
  try { lastRev = db.getRev(); } catch { /* noop */ }
  notify(tokens);
  if (broadcastIt) broadcast(all ? ["*"] : tokens);
}

export function closeSync() {
  try { channel?.close(); } catch { /* noop */ }
  channel = null;
}

// A global rev jump without a repo write (another code path touched db.js)
// means the caches cannot be trusted.
export function syncCheck() {
  let rev = 0;
  try { rev = db.getRev(); } catch { return false; }
  if (rev === lastRev) return false;
  lastRev = rev;
  invalidate(["*"]);
  notify(["*"]);
  return true;
}

// Re-render every subscriber after boot hydration (views mount before the
// first IndexedDB read resolves) or a wholesale data swap. Local only — no
// BroadcastChannel echo, no cache invalidation beyond clearing what is stale.
export function notifyAll() {
  invalidate(["*"]);
  try { lastRev = db.getRev(); } catch { /* noop */ }
  notify(["*"]);
}

// --- reads ---------------------------------------------------------------

// Dedupes concurrent reads for the same key. An in-flight load only populates
// the cache when it is still the current entry (invalidate() drops entries so
// a slow read that started before a write can never poison the cache).
function cachedList(key, loader) {
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  const ik = `list:${key}`;
  if (inflight.has(ik)) return inflight.get(ik).promise;
  let entry;
  const p = Promise.resolve()
    .then(loader)
    .then(
      (rows) => {
        if (inflight.get(ik) === entry) {
          inflight.delete(ik);
          cache.set(key, rows);
        }
        return rows;
      },
      (e) => {
        if (inflight.get(ik) === entry) inflight.delete(ik);
        throw e;
      }
    );
  entry = { promise: p };
  inflight.set(ik, entry);
  return p;
}

export const getCharacters = () => cachedList("characters", () => db.listCharacters());
export const getPersonas = () => cachedList("personas", () => db.listPersonas());
export const getChats = () => cachedList("chats", () => db.listChats());
export const getPresets = () => cachedList("presets", () => db.listPresets());
export const getProviders = () => cachedList("providers", () => db.listProviders());
export const getLorebooks = () => cachedList("lorebooks", () => db.listLorebooks());
export const getRegexRules = () => cachedList("regex", () => db.listAllRegexRules());

export async function getChatsForCharacter(characterId) {
  const all = await getChats();
  return all.filter((c) => c.character_id === characterId);
}

export function getMessages(chatId) {
  if (chatId == null) return Promise.resolve([]);
  const key = Number(chatId);
  if (messageCache.has(key)) return Promise.resolve(messageCache.get(key));
  const ik = `msg:${key}`;
  if (inflight.has(ik)) return inflight.get(ik).promise;
  let entry;
  const p = Promise.resolve()
    .then(() => db.listMessages(key))
    .then(
      (rows) => {
        if (inflight.get(ik) === entry) {
          inflight.delete(ik);
          messageCache.set(key, rows);
        }
        return rows;
      },
      (e) => {
        if (inflight.get(ik) === entry) inflight.delete(ik);
        throw e;
      }
    );
  entry = { promise: p };
  inflight.set(ik, entry);
  return p;
}

export async function tables() {
  const [characters, personas, chats, presets, providers, lorebooks, regex] = await Promise.all([
    getCharacters(), getPersonas(), getChats(), getPresets(), getProviders(), getLorebooks(), getRegexRules()
  ]);
  return { characters, personas, chats, presets, providers, lorebooks, regex };
}

export function pickActive(list, id) {
  const rows = Array.isArray(list) ? list : [];
  return rows.find((x) => x.id === id) || rows[0] || null;
}

export async function activeRecords(selection = {}) {
  const t = await tables();
  return {
    tables: t,
    character: pickActive(t.characters, selection.characterId),
    persona: pickActive(t.personas, selection.personaId),
    preset: pickActive(t.presets, selection.presetId),
    provider: pickActive(t.providers, selection.providerId),
    chat: t.chats.find((c) => c.id === selection.chatId) || null
  };
}

export function presetModel(preset) {
  if (!preset) return "";
  if (typeof preset.model === "string" && preset.model.trim()) return preset.model.trim();
  if (typeof preset.connection?.model === "string") return preset.connection.model.trim();
  return "";
}

// --- writes (each bumps only its own domains) ------------------------------

export async function saveCharacter(c) {
  const id = await db.saveCharacter(c);
  ownChange(["characters", "chats", "messages:*", "lorebooks", "regex"]);
  return id;
}

export async function deleteCharacter(id) {
  await db.deleteCharacter(id);
  ownChange(["characters", "chats", "messages:*", "lorebooks", "regex"]);
}

export async function savePersona(p) {
  const id = await db.savePersona(p);
  ownChange(["personas"]);
  return id;
}

export async function setDefaultPersona(id) {
  await db.setDefaultPersona(id);
  ownChange(["personas"]);
}

export async function deletePersona(id) {
  await db.deletePersona(id);
  ownChange(["personas"]);
}

export async function saveChat(c) {
  const id = await db.saveChat(c);
  ownChange(["chats", `messages:${id ?? c.id}`]);
  return id;
}

export async function touchChat(chat) {
  const id = await db.touchChat(chat);
  ownChange(["chats"]);
  return id;
}

// Start a fresh conversation for a character. Mirrors v1's
// createChatWithStarter: the chat row carries character_id/persona_id/title
// with a null leaf, and a non-empty first_mes is stored as the opening
// assistant message. Returns ids only; the caller selects and opens it.
export async function startChat(characterId, { personaId = null, title = "" } = {}) {
  const chars = await getCharacters();
  const ch = chars.find((c) => c.id === characterId);
  if (!ch) throw new Error("E_CHAT_NO_CHAR: that character is no longer in your library.");
  const now = new Date();
  const chatTitle = typeof title === "string" && title.trim()
    ? title.trim()
    : `Chat ${now.toLocaleDateString()} ${now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`;
  const chatId = await db.saveChat({
    character_id: characterId,
    persona_id: personaId ?? null,
    title: chatTitle,
    active_leaf_id: null
  });
  let firstMessageId = null;
  const first = typeof ch.first_mes === "string" ? ch.first_mes : "";
  if (first.trim()) {
    firstMessageId = await db.saveMessage({
      chat_id: chatId,
      role: "assistant",
      content: first,
      parent_id: null,
      reasoning_content: "",
      swipe_group_id: null
    });
    if (firstMessageId != null) {
      await db.saveChat({
        id: chatId,
        character_id: characterId,
        persona_id: personaId ?? null,
        title: chatTitle,
        active_leaf_id: firstMessageId
      });
    }
  }
  ownChange(["chats", `messages:${chatId}`]);
  return { chatId, firstMessageId, title: chatTitle };
}

export async function deleteChat(id) {
  await db.deleteChat(id);
  ownChange(["chats", `messages:${id}`]);
}

export async function saveMessage(m) {
  const id = await db.saveMessage(m);
  ownChange([`messages:${m.chat_id}`, "chats"]);
  return id;
}

export async function deleteMessage(chatId, msgId) {
  await db.deleteMessage(msgId);
  ownChange([`messages:${chatId}`, "chats"]);
}

export async function saveLorebook(b) {
  const id = await db.saveLorebook(b);
  ownChange(["lorebooks"]);
  return id;
}

export async function deleteLorebook(id) {
  await db.deleteLorebook(id);
  ownChange(["lorebooks"]);
}

export async function savePreset(p) {
  const id = await db.savePreset(p);
  ownChange(["presets"]);
  return id;
}

export async function deletePreset(id) {
  await db.deletePreset(id);
  ownChange(["presets"]);
}

export async function saveProvider(p) {
  const id = await db.saveProvider(p);
  ownChange(["providers"]);
  return id;
}

export async function deleteProvider(id) {
  await db.deleteProvider(id);
  ownChange(["providers"]);
}

export async function saveRegexRule(r) {
  const id = await db.saveRegexRule(r);
  ownChange(["regex"]);
  return id;
}

export async function deleteRegexRule(id) {
  await db.deleteRegexRule(id);
  ownChange(["regex"]);
}

// --- selection -------------------------------------------------------------

export async function resolveSelection(selection = {}) {
  const t = await tables();
  const byId = (list, id) => (list.some((x) => x.id === id) ? id : null);
  const persona = t.personas.find((p) => p.id === selection.personaId)
    || t.personas.find((p) => p.is_default)
    || t.personas[0] || null;
  const next = {
    characterId: byId(t.characters, selection.characterId),
    chatId: byId(t.chats, selection.chatId),
    personaId: persona ? persona.id : null,
    presetId: pickActive(t.presets, selection.presetId)?.id ?? null,
    providerId: pickActive(t.providers, selection.providerId)?.id ?? null
  };
  const changed = Object.keys(next).some((k) => (selection[k] ?? null) !== (next[k] ?? null));
  return { selection: next, changed, tables: t };
}

// --- legacy preset migration (same rule as v1) -----------------------------

export async function migrateLegacyPresetsIfNeeded(activePresetId = null) {
  const [presets, providers] = await Promise.all([
    getPresets(),
    getProviders().catch(() => [])
  ]);
  const legacy = presets.filter((p) => p?.connection && (p.connection.base_url || p.connection.api_key || p.connection.proxy_url || p.connection.use_proxy));
  if (!legacy.length) return null;
  const byKey = new Map(providers.map((p) => [`${p.base_url || ""}‖${p.proxy_url || ""}`, p]));
  let activeProviderId = null;
  for (const p of legacy) {
    const c = p.connection;
    const key = `${c.base_url || ""}‖${c.proxy_url || ""}`;
    let prov = byKey.get(key);
    if (!prov) {
      const pid = await db.saveProvider({
        name: c.label || p.name || "Migrated provider",
        base_url: c.base_url || DEFAULT_PROVIDER.base_url,
        api_key: c.api_key || "",
        use_proxy: c.use_proxy ? 1 : 0,
        proxy_url: c.proxy_url || ""
      });
      const fresh = await db.listProviders();
      prov = fresh.find((x) => x.id === pid);
      if (prov) byKey.set(key, prov);
    }
    if (p.id === activePresetId && activeProviderId == null && prov) activeProviderId = prov.id;
    await db.savePreset({
      ...p,
      id: p.id,
      model: typeof p.model === "string" && p.model ? p.model : (c.model || ""),
      reasoning_strategy: p.reasoning_strategy || c.reasoning_strategy || "none",
      reasoning_effort: p.reasoning_effort || c.reasoning_effort || "medium",
      thinking_budget: p.thinking_budget ?? c.thinking_budget ?? 2048,
      reasoning_mode: p.reasoning_mode || "",
      reasoning_value: p.reasoning_value ?? "",
      reasoning_budget: p.reasoning_budget ?? p.thinking_budget ?? c.thinking_budget ?? 2048,
      reasoning_kwargs: p.reasoning_kwargs ?? "",
      agentic_format: p.agentic_format || "auto",
      connection: undefined,
      updated_at: Date.now()
    });
  }
  if (activeProviderId == null) {
    const all = await db.listProviders();
    if (all.length) activeProviderId = all[0].id;
  }
  cache.clear();
  messageCache.clear();
  inflight.clear();
  return activeProviderId;
}

// --- boot ------------------------------------------------------------------

function defaultSeed() {
  return {
    preset: {
      name: "Default",
      model: "nvidia/llama-3.1-nemotron-70b-instruct",
      reasoning_mode: "off",
      reasoning_value: "",
      reasoning_budget: 2048,
      reasoning_kwargs: "",
      agentic_format: "auto",
      samplers: { ...DEFAULT_SAMPLERS },
      prompts: { ...DEFAULT_PROMPTS }
    },
    provider: { ...DEFAULT_PROVIDER }
  };
}

export function whenReady() {
  return bootPromise || Promise.resolve();
}

export function bootstrap() {
  if (bootPromise) return bootPromise;
  bootPromise = (async () => {
    ensureChannel();
    await db.openDB();
    await db.seedIfEmpty(defaultSeed());
    try {
      await db.seedStagesIfEmpty();
    } catch { /* stages seed must never brick boot */ }
    let activeProviderId = null;
    try {
      const presets = await db.listPresets();
      activeProviderId = await migrateLegacyPresetsIfNeeded(presets[0]?.id ?? null);
    } catch (e) {
      warn("E_UI_BOOT", `legacy preset migration skipped: ${e?.message || e}`);
    }
    cache.clear();
    messageCache.clear();
    inflight.clear();
    try { lastRev = db.getRev(); } catch { /* noop */ }
    info("E_UI_BOOT", "repo ready");
    return { activeProviderId };
  })();
  return bootPromise;
}

// --- conversation search ----------------------------------------------------

export async function searchConversations(query, { limit = 30, signal = null } = {}) {
  const q = String(query || "").trim().toLowerCase();
  if (!q) return [];
  const [chats, characters] = await Promise.all([getChats(), getCharacters()]);
  const charName = new Map(characters.map((c) => [c.id, c.name || "Character"]));
  const sorted = [...chats].sort((a, b) => (b.updated_at || 0) - (a.updated_at || 0));
  const hits = [];
  for (const chat of sorted) {
    if (hits.length >= limit || signal?.aborted) break;
    const title = chat.title || "";
    const cname = charName.get(chat.character_id) || "Character";
    if (title.toLowerCase().includes(q) || cname.toLowerCase().includes(q)) {
      hits.push({
        chatId: chat.id, characterId: chat.character_id, characterName: cname,
        chatTitle: title || cname, msgId: null, role: null, matchedTitle: true,
        snippet: title || cname, date: chat.updated_at || 0
      });
      if (hits.length >= limit) break;
    }
    const rows = await getMessages(chat.id);
    for (let i = rows.length - 1; i >= 0; i--) {
      if (hits.length >= limit || signal?.aborted) break;
      const m = rows[i];
      const text = String(m.content || "");
      const at = text.toLowerCase().indexOf(q);
      if (at === -1) continue;
      const from = Math.max(0, at - 36);
      const to = Math.min(text.length, at + q.length + 60);
      const raw = `${from > 0 ? "…" : ""}${text.slice(from, to).replace(/\s+/g, " ").trim()}${to < text.length ? "…" : ""}`;
      hits.push({
        chatId: chat.id, characterId: chat.character_id, characterName: cname,
        chatTitle: title || cname, msgId: m.id, role: m.role, matchedTitle: false,
        snippet: raw, date: m.timestamp || chat.updated_at || 0
      });
    }
  }
  return hits;
}

// --- vault pipeline ---------------------------------------------------------

export function preflightVault(data, byteLength = 0) {
  if (byteLength > MAX_VAULT_BYTES) {
    throw new Error("E_VAULT_SIZE: vault is larger than 64 MB.");
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("E_VAULT_SHAPE: not a Polyglot vault file.");
  }
  if (data.app !== undefined && data.app !== "Polyglot") {
    throw new Error("E_VAULT_SHAPE: not a Polyglot vault file (wrong app marker).");
  }
  if (!data.tables || typeof data.tables !== "object" || Array.isArray(data.tables)) {
    throw new Error("E_VAULT_SHAPE: not a Polyglot vault file (missing tables).");
  }
  const tablesOut = {};
  for (const name of VAULT_TABLES) {
    const rows = data.tables[name];
    if (rows === undefined) continue;
    if (!Array.isArray(rows)) {
      throw new Error(`E_VAULT_TABLE: vault table "${name}" is corrupt (expected array).`);
    }
    for (const row of rows) {
      if (!row || typeof row !== "object" || Array.isArray(row)) {
        throw new Error(`E_VAULT_TABLE: vault table "${name}" has a non-object row.`);
      }
    }
    tablesOut[name] = rows.length;
  }
  return { counts: tablesOut, byteLength };
}

export async function exportVault(includeKeys = false) {
  return db.exportVaultToJSON({ includeKeys: !!includeKeys });
}

export async function importVault(data, { byteLength = 0 } = {}) {
  preflightVault(data, byteLength);
  // Rollback snapshot lives only in memory for the duration of the import.
  // It may contain keys when the vault carries them, so it is never logged.
  let snapshot = null;
  try {
    snapshot = await db.exportVaultToJSON({ includeKeys: true });
  } catch {
    snapshot = null;
  }
  let result;
  try {
    result = await db.importVaultFromJSON(data, { merge: false });
  } catch (e) {
    if (snapshot) {
      try {
        await db.importVaultFromJSON(snapshot, { merge: false });
        warn("E_VAULT_ROLLBACK", `import failed, previous library restored: ${e?.message || e}`);
      } catch (re) {
        err("E_VAULT_ROLLBACK", `rollback also failed: ${re?.message || re}`);
      }
    }
    throw e;
  }
  ownChange(["*"], { all: true });
  return { droppedGames: result?.droppedGames || [] };
}

export async function forgetAllApiKeys() {
  const [providers, presets] = await Promise.all([getProviders(), getPresets()]);
  for (const p of providers) {
    if (p.api_key) await db.saveProvider({ ...p, api_key: "" });
  }
  for (const p of presets) {
    if (p.connection && (p.connection.api_key || p.connection.key)) {
      await db.savePreset({ ...p, connection: { ...p.connection, api_key: "", key: "" } });
    }
    if (p.api_key) await db.savePreset({ ...p, api_key: "" });
  }
  ownChange(["providers", "presets"]);
  return true;
}

// --- service-worker lifecycle helpers used by main.js -----------------------

export async function reconcileOnResume() {
  syncCheck();
}
