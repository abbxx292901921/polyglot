import { APP_VERSION, DEFAULT_CONNECTION, DEFAULT_PROVIDER, DEFAULT_SAMPLERS, DEFAULT_PROMPTS, PROVIDER_PRESETS, PROMPT_TEMPLATES, THEMES } from "./config.js";
import { convertSillyTavernPreset, isSillyTavernPreset } from "./st-preset.js";
import { applyRules, compileRule, cleanFlags } from "./regex-engine.js";
import { STAGE_KEYS, STAGE_META, normalizeToggles, defaultStageToggles, parseDirector, parseDice, normalizeWorld, applyWorldCommand, formatWorldSheet, normalizeChess, parseChessTriggers, renderBoardText, toFEN, startChessGame, playChessTurn, forfeitChess, buildStageBlocks } from "./stages.js";
import { SUPERVISOR_ACTIONS, parseSupervisorReply, validateAction, normalizeAction, describeAction, buildSupervisorPrompt, localDraftCharacter, localPolishCharacter, isReadAction, isControlAction } from "./supervisor.js";
import {
  MINIGAME_KEYS,
  MINIGAME_META,
  FORTUNE_BY_ID,
  gameSessionKey,
  isGameSessionKey,
  gameKeyOf,
  normalizeSession,
  addLog,
  addLogLines,
  addPending,
  buildMinigameBlocks,
  fenceGameText,
  slugKey,
  validateMinigameHtml,
  parseGameCommand,
  normalizeDuel,
  normalizeFortune,
  startNativeGame,
  nativeActions,
  nativeSummary,
  applyNativeAction
} from "./minigames.js";
import { createGameFrame, runGameCommand, buildExportDocument } from "./game-frame.js";
import {
  openDB,
  getRev,
  listCharacters,
  saveCharacter,
  deleteCharacter,
  listPersonas,
  savePersona,
  setDefaultPersona,
  deletePersona,
  listChats,
  saveChat,
  touchChat,
  deleteChat,
  listMessages,
  saveMessage,
  deleteMessage,
  listLorebooks,
  saveLorebook,
  deleteLorebook,
  listPresets,
  savePreset,
  deletePreset,
  listProviders,
  saveProvider,
  deleteProvider,
  listAllRegexRules,
  saveRegexRule,
  deleteRegexRule,
  listStages,
  saveStage,
  getStageState,
  saveStageState,
  listStageStates,
  seedStagesIfEmpty,
  listMinigames,
  getMinigame,
  saveMinigame,
  deleteMinigame,
  exportVaultToJSON,
  importVaultFromJSON,
  seedIfEmpty
} from "./db.js";
import { buildMessages, estimateTokens, activeChain, parentMap, childrenMap, tidyLayout } from "./prompt-engine.js";
import { sendChat, fetchModelCatalog, fetchReasoningModes } from "./api-client.js";
import { mergeReasoning, modeValues, describeMode, catalogLookup } from "./reasoning-modes.js";
import { normalizeModelCatalog, modelMetaFor, filterModels, formatContext, formatPricePair, capabilitySet } from "./model-catalog.js";
import { parsePNGCard, parseCharacterJSON, normalizeCharacter, fileToAvatarDataURL } from "./png-parser.js";
import {
  err as logErr, warn as logWarn, info as logInfo,
  recent as diagRecent, clearLog, report as diagReport
} from "./diagnostics.js";

/* Polyglot Phase 4: Agnai-style centered views.
   Library + vault (P1), streaming presets (P2), cards/swipes/edit (P3), plus:
   top-tab router (Home/Characters/Chat/Presets/Books), Recent Conversations
   grid, Characters search/sort/favorites, character-detail with subordinate
   chats, preset cards + editor tabs (General/Prompt/Memory/Samplers/Toggles),
   Memory Books manager, theme presets + *action* and "dialogue" colors.
   Without a configured model, generation falls back to the offline echo so
   every path stays testable with no network. */

const $ = (sel) => document.querySelector(sel);
const ui = {
  characterId: Number(localStorage.getItem("polyglot.characterId")) || null,
  chatId: Number(localStorage.getItem("polyglot.chatId")) || null,
  personaId: Number(localStorage.getItem("polyglot.personaId")) || null,
  presetId: Number(localStorage.getItem("polyglot.presetId")) || null,
  providerId: Number(localStorage.getItem("polyglot.providerId")) || null
};
function persistUI() {
  for (const k of ["characterId", "chatId", "personaId", "presetId", "providerId"]) {
    if (ui[k] == null) localStorage.removeItem(`polyglot.${k}`);
    else localStorage.setItem(`polyglot.${k}`, String(ui[k]));
  }
}

let aborter = null;
const generating = () => !!aborter;

// Character editor draft state (modal). Null id = new character.
let edId = null;
let edAvatar = null;
let edLore = [];
let edAlts = [];
let edExtra = {};
// Persona editor draft state (modal). Null id = new persona.
let edPersonaId = null;
// Full-screen chat graph state. Null = modal closed.
let graphState = null;

export function triggerHaptic(ms = 10) {
  try {
    if (localStorage.getItem("polyglot.haptic") === "off") return;
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch {
    /* iOS Safari has no vibration API — silently ignore. */
  }
}

function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - Number(ts || Date.now())) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} mo ago`;
  return `${Math.floor(mo / 12)} yr ago`;
}

function prefersReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

// How the character-card image appears in the transcript.
const AVATAR_MODES = ["off", "header", "background", "both"];

function getToggles() {
  try {
    const t = JSON.parse(localStorage.getItem("polyglot.toggles") || "null");
    if (t && typeof t === "object") {
      return {
        stream: t.stream !== false,
        thought: t.thought !== false,
        haptic: t.haptic !== false,
        // Animations default to whatever the OS asks for.
        motion: typeof t.motion === "boolean" ? t.motion : !prefersReducedMotion(),
        avatar: AVATAR_MODES.includes(t.avatar) ? t.avatar : "header"
      };
    }
  } catch { /* fall through to defaults */ }
  return { stream: true, thought: true, haptic: true, motion: !prefersReducedMotion(), avatar: "header" };
}

// "Calm" mode stops the graph's infinite dash/halo animations, which repaint
// the whole SVG canvas every frame and are the app's one always-on drain.
function applyMotionClass() {
  const on = getToggles().motion;
  document.documentElement.classList.toggle("calm", !on);
}

function saveToggles(tg) {
  localStorage.setItem("polyglot.toggles", JSON.stringify(tg));
  localStorage.setItem("polyglot.haptic", tg.haptic ? "on" : "off");
}

// ---------- Chat avatars ----------
function avatarMode() {
  const m = getToggles().avatar;
  return AVATAR_MODES.includes(m) ? m : "header";
}

function headerAvatarsOn() {
  const m = avatarMode();
  return m === "header" || m === "both";
}

function backgroundAvatarsOn() {
  const m = avatarMode();
  return m === "background" || m === "both";
}

function initialOf(name) {
  const s = String(name || "").trim();
  return (s ? s[0] : "?").toUpperCase();
}

// The message-side avatar. With no card image we fall back to an initial
// badge so the column stays aligned; the assistant image doubles as a
// shortcut to the character card.
function buildMsgAvatar(role, name, src, enabled = headerAvatarsOn()) {
  if (!enabled) return null;
  if (src) {
    const img = avatarImg(src, "msgav");
    if (role !== "assistant") return img;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "msgavbtn";
    btn.title = `Open ${name || "character"}'s card`;
    btn.setAttribute("aria-label", `Open ${name || "character"}'s character card`);
    btn.append(img);
    btn.addEventListener("click", () => {
      if (ui.characterId != null) openDetail(ui.characterId);
    });
    return btn;
  }
  const av = document.createElement("div");
  av.className = "msgav initial";
  av.textContent = initialOf(name);
  av.setAttribute("aria-hidden", "true");
  return av;
}

function avatarBgUrl(src) {
  const s = String(src || "");
  // Card art is stored as a data URL. Refuse network URLs so a hand-edited
  // vault cannot turn the chat backdrop into a tracker.
  if (!/^(data:image\/|blob:)/i.test(s)) return "";
  return `url("${s.replace(/["\\\n\r]/g, "")}")`;
}

let chatBgSrc = null;
function applyChatBackground(ch) {
  const layer = $("#chat-bg");
  if (!layer) return;
  const src = backgroundAvatarsOn() ? String(ch?.avatar || "") : "";
  if (src === chatBgSrc) return;
  chatBgSrc = src;
  const url = avatarBgUrl(src);
  if (url) {
    layer.style.setProperty("--chat-bg-image", url);
    layer.classList.add("on");
  } else {
    layer.style.removeProperty("--chat-bg-image");
    layer.classList.remove("on");
  }
}

// Character rows carry base64 avatars, so re-reading the table is expensive.
// Cache it against the DB revision: any write bumps the revision, so the
// cache can never go stale.
let charsCache = null;
let charsCacheRev = -1;
async function getCharacters() {
  const rev = getRev();
  if (charsCache && charsCacheRev === rev) return charsCache;
  const rows = await listCharacters();
  charsCache = rows;
  charsCacheRev = rev;
  return rows;
}

function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Escape first (XSS-safe even for hostile card text), then light markdown:
// **bold**, *action* (muted italic), "dialogue" (bright), `code`, [[choices]],
// [links](url), bare URLs, <font color="..."> passthrough. Paragraphs preserved.
//
// Split in two so the live streamer can reuse the exact same per-paragraph
// rules: renderParagraphInner() takes ONE already-escaped paragraph and
// returns its inner HTML; renderParagraph() wraps it in <p>.
function renderParagraphInner(p) {
  const codes = [];
  let h = p.replace(/\n/g, "<br>");
  h = h.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em class="action">*$2*</em>');
  h = h.replace(/(^|[\s(])_([^_\n]+)_(?![a-zA-Z0-9_])/g, "$1<em>$2</em>");
  h = h.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  h = h.replace(/\[\[([^\[\]]+)\]\]/g, '<span class="choice">[[$1]]</span>');
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener">$1</a>');
  h = h.replace(/(^|[\s(])((?:https?:\/\/)[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener">$2</a>');
  h = h.replace(/&quot;([^&\n]+)&quot;/g, '<span class="dialogue">&quot;$1&quot;</span>');
  h = h.replace(/&lt;font\s+color=(?:&quot;([^&]*)&quot;|&#39;([^&]*)&#39;)&gt;/gi, (m, dq, sq) => {
    const c = dq !== undefined ? dq : sq;
    return `<font color="${c}">`;
  });
  h = h.replace(/&lt;\/font&gt;/gi, "</font>");
  h = h.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  return h;
}

function renderParagraph(p) {
  return `<p>${renderParagraphInner(p)}</p>`;
}

export function renderRich(text) {
  return escapeHtml(text)
    .split(/\n{2,}/)
    .map(renderParagraph)
    .join("");
}

// Live-stream renderer.
//
// renderRich() is O(text length), so re-running it for every streamed token
// is O(n^2) AND re-parses the whole bubble each time — by far the biggest
// CPU/battery cost while generating on a phone. renderRich() already maps
// per paragraph, and no markdown rule spans a paragraph boundary, so we
// commit each FINISHED paragraph to the DOM exactly once and only re-render
// the trailing partial paragraph. The resulting DOM is identical to
// innerHTML = renderRich(whole text).
export function createLiveRenderer(target) {
  let text = "";        // raw content of the paragraph being written
  let node = null;      // <p> holding `text` (always the last child)
  let shown = "";       // inner HTML currently written into `node`
  let pendingNl = 0;    // trailing newlines inside `text`
  let sepRun = 0;       // newlines in the separator run we are inside
  const ready = [];     // finished paragraphs waiting to be painted

  function freshNode() {
    const n = document.createElement("p");
    target.appendChild(n);
    return n;
  }

  // A run of two or more newlines ends a paragraph — the same separator
  // renderRich() splits on. The run may still grow afterwards, so the
  // paragraph is committed as soon as the run reaches two, and any extra
  // newlines are swallowed as part of that same separator.
  function commit() {
    ready.push(renderParagraphInner(escapeHtml(text.slice(0, text.length - pendingNl))));
    text = "";
    pendingNl = 0;
    sepRun = 2;
  }

  function plain(t) {
    if (!t) return;
    if (sepRun > 0) {
      // The separator just ended: this opens a new paragraph.
      text = t;
      sepRun = 0;
    } else {
      text += t;
    }
    pendingNl = 0;
  }

  function newline() {
    if (sepRun > 0) { sepRun++; return; }
    text += "\n";
    pendingNl++;
    if (pendingNl === 2) commit();
  }

  return {
    push(chunk) {
      const s = String(chunk ?? "");
      let i = 0;
      while (i < s.length) {
        const nl = s.indexOf("\n", i);
        if (nl === -1) { plain(s.slice(i)); break; }
        plain(s.slice(i, nl));
        newline();
        i = nl + 1;
      }
    },
    draw() {
      while (ready.length) {
        const html = ready.shift();
        if (node) {
          node.innerHTML = html;
          node = freshNode();
          shown = "";
        } else {
          const n = freshNode();
          n.innerHTML = html;
        }
      }
      if (!node) node = freshNode();
      const html = renderParagraphInner(escapeHtml(text));
      if (html !== shown) {
        shown = html;
        node.innerHTML = html;
      }
    },
    reset() {
      target.innerHTML = "";
      text = "";
      node = null;
      shown = "";
      pendingNl = 0;
      sepRun = 0;
      ready.length = 0;
    }
  };
}

// Coalesce high-frequency work to one call per animation frame. Streaming
// tokens, viewport events and pointer moves all fire far faster than the
// screen refreshes, so batching them removes most of the redundant work.
function frameOnce(fn) {
  let pending = false;
  let raf = 0;
  let timer = 0;
  const run = () => {
    if (!pending) return;
    pending = false;
    if (raf) { window.cancelAnimationFrame?.(raf); raf = 0; }
    if (timer) { window.clearTimeout(timer); timer = 0; }
    fn();
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    if (window.requestAnimationFrame) raf = window.requestAnimationFrame(run);
    // Safety net: rAF is paused in a backgrounded tab, so a timer still runs.
    timer = window.setTimeout(run, 120);
  };
  schedule.cancel = () => {
    pending = false;
    if (raf) { window.cancelAnimationFrame?.(raf); raf = 0; }
    if (timer) { window.clearTimeout(timer); timer = 0; }
  };
  return schedule;
}

// Sticky-bottom following for the transcript. While the user sits at (or
// near) the bottom, the view follows the generation so the newest tokens
// stay in view. The moment they scroll up to read, we stop dragging the
// view along at token speed; scrolling back down near the bottom (or
// tapping the jump pill) re-arms it. Reading stays at the reader's pace.
let followBottom = true;
let followScrollWired = false;
const FOLLOW_SLACK_PX = 96; // finger-jitter tolerance for "at the bottom"
function chatNearBottom(c) {
  return c.scrollHeight - c.scrollTop - c.clientHeight <= FOLLOW_SLACK_PX;
}
// Snap to the very bottom regardless of follow state (explicit intent).
function scrollBottom() {
  const c = $("#chat");
  if (c) c.scrollTop = c.scrollHeight;
}
// Follow the tail only while the user hasn't scrolled up.
function followTail() {
  if (!followBottom) return;
  const c = $("#chat");
  if (c) c.scrollTop = c.scrollHeight;
}
function syncJumpPill() {
  const pill = $("#chat-jump");
  if (pill) pill.hidden = followBottom;
}
// Keep the follow flag honest: scroll events fire only when scrollTop
// actually changes (user scroll or our own snap), never on content growth,
// so a big token burst can never masquerade as the user scrolling up.
function wireFollowScroll() {
  const c = $("#chat");
  if (!c || followScrollWired) return;
  followScrollWired = true;
  c.addEventListener("scroll", () => {
    followBottom = chatNearBottom(c);
    syncJumpPill();
  }, { passive: true });
}

// Debounce: search boxes rebuild a whole card list, so a burst of keystrokes
// should cost one render, not one per character typed.
function debounce(fn, ms = 200) {
  let t = 0;
  return (...args) => {
    window.clearTimeout(t);
    t = window.setTimeout(() => fn(...args), ms);
  };
}

// ---------- Phase 5: regex scripts ----------
// Rules are cached in memory (refreshed at init + after every mutation).
// Prompt rules rewrite outgoing context only — stored history is untouched.
// Display rules rewrite raw text just before renderRich (which still escapes
// afterwards, so the XSS guarantee is unchanged). Live stream chunks stay raw;
// the final bubble is filtered.
let cachedRegex = null;

async function getRegexRules() {
  if (!cachedRegex) {
    try {
      cachedRegex = await listAllRegexRules();
    } catch {
      cachedRegex = [];
    }
  }
  return cachedRegex;
}

function bumpRegexCache() {
  cachedRegex = null;
}

function renderMsg(raw, characterId = ui.characterId) {
  try {
    const rules = cachedRegex || [];
    if (!rules.length) return renderRich(raw);
    return renderRich(applyRules(raw, rules, { place: "display", characterId }).text);
  } catch {
    return renderRich(raw);
  }
}

function applyPromptMessages(messages, rules, characterId) {
  if (!rules.length) return { messages, skipped: [] };
  let skipped = [];
  const out = messages.map((m) => {
    if (typeof m.content !== "string" || !m.content) return m;
    const r = applyRules(m.content, rules, { place: "prompt", characterId });
    if (r.skipped.length) skipped = [...new Set([...skipped, ...r.skipped])];
    return r.text === m.content ? m : { ...m, content: r.text };
  });
  return { messages: out, skipped };
}

function paintShell(role, who, opts = {}) {
  const { avatar = null, withAvatar = true } = opts;
  const empty = $("#empty");
  if (empty) empty.remove();
  const div = document.createElement("div");
  div.className = `msg ${role}`;
  const main = document.createElement("div");
  main.className = "msgmain";
  const av = withAvatar ? buildMsgAvatar(role, who, avatar) : null;
  if (av) {
    div.append(av);
    div.classList.add("has-av");
  }
  const w = document.createElement("div");
  w.className = "who";
  w.textContent = who;
  const det = document.createElement("details");
  det.className = "thought";
  det.open = true;
  const sum = document.createElement("summary");
  sum.textContent = "💭 Thought Trace…";
  const tb = document.createElement("div");
  tb.className = "thought-body";
  det.append(sum, tb);
  det.style.display = "none";
  const body = document.createElement("div");
  body.className = "msgbody";
  body.innerHTML = renderRich("");
  main.append(w, det, body);
  div.append(main);
  $("#chat").append(div);
  // A fresh reply (or the opening message) re-arms following.
  followBottom = true;
  scrollBottom();
  syncJumpPill();
  return { div, det, sum, tb, body };
}

function paintError(text) {
  const s = paintShell("assistant", "Polyglot", { withAvatar: false });
  s.det.remove();
  s.body.innerHTML = renderRich(text);
  s.body.classList.add("err");
  return s.div;
}

function clearChatView(emptyText = "No messages yet. Say hello.") {
  $("#chat").innerHTML = `<div class="empty" id="empty">${escapeHtml(emptyText)}</div>`;
  // An empty transcript has no "parked above the tail" state.
  followBottom = true;
  syncJumpPill();
}

async function ensureSelection() {
  const [chars, personas, presets, providers, chats] = await Promise.all([
    getCharacters(),
    listPersonas(),
    listPresets(),
    listProviders().catch(() => []),
    ui.characterId != null ? listChats(ui.characterId) : listChats()
  ]);
  if (personas.length && !personas.some((p) => p.id === ui.personaId)) {
    ui.personaId = (personas.find((p) => p.is_default) || personas[0]).id;
  }
  if (chars.length && !chars.some((c) => c.id === ui.characterId)) {
    ui.characterId = chars[0].id;
  }
  if (presets.length && !presets.some((p) => p.id === ui.presetId)) {
    ui.presetId = presets[0].id;
  }
  if (providers.length && !providers.some((p) => p.id === ui.providerId)) {
    ui.providerId = providers[0].id;
  }
  if (ui.characterId != null) {
    const mine = chats.filter((c) => c.character_id === ui.characterId);
    if (mine.length && !mine.some((c) => c.id === ui.chatId)) {
      mine.sort((a, b) => b.updated_at - a.updated_at);
      ui.chatId = mine[0].id;
    }
    if (!mine.length) ui.chatId = null;
  } else {
    ui.chatId = null;
  }
  persistUI();
}

async function ensureChat() {
  if (ui.chatId != null) return ui.chatId;
  if (ui.characterId == null) {
    const id = await saveCharacter({
      name: "Notebook",
      description: "A private scratchpad. Chats here stay on this device.",
      first_mes: "*opens a fresh page* What are we writing today?"
    });
    ui.characterId = id;
  }
  const personas = await listPersonas();
  const persona = personas.find((p) => p.id === ui.personaId) || personas[0];
  const id = await saveChat({
    character_id: ui.characterId,
    persona_id: persona?.id ?? null,
    title: "Chat 1"
  });
  ui.chatId = id;
  persistUI();
  const chars = await getCharacters();
  const ch = chars.find((c) => c.id === ui.characterId);
  if (ch?.first_mes) {
    await saveMessage({ chat_id: id, role: "assistant", content: ch.first_mes, timestamp: Date.now() });
  }
  return id;
}

// All openers for a card (first_mes + alternate_greetings), non-empty.
function charStarters(ch) {
  const out = [];
  if (ch?.first_mes && String(ch.first_mes).trim()) out.push(String(ch.first_mes));
  for (const g of (ch?.alternate_greetings || [])) {
    if (g && String(g).trim()) out.push(String(g));
  }
  return out;
}

async function createChatWithStarter(charId, idx = 0) {
  const chars = await getCharacters();
  const starters = charStarters(chars.find((c) => c.id === charId));
  const id = await saveChat({
    character_id: charId,
    persona_id: ui.personaId,
    title: `Chat ${new Date().toLocaleString()}`
  });
  const pick = starters[idx] ?? starters[0];
  if (pick) {
    await saveMessage({ chat_id: id, role: "assistant", content: pick, parent_id: null, timestamp: Date.now() });
  }
  ui.characterId = charId;
  ui.chatId = id;
  persistUI();
  await refreshLibrary();
  await renderCurrentChat();
  return id;
}

let pendingStarterChar = null;

function openStarterPicker(charId, starters, chName) {
  pendingStarterChar = charId;
  $("#starter-title").textContent = `Openings — ${chName || "Character"}`;
  const list = $("#starter-list");
  list.innerHTML = "";
  starters.forEach((s, i) => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "starter-opt";
    const lab = document.createElement("strong");
    lab.textContent = i === 0 ? "Main greeting" : `Alternate ${i}`;
    const prev = document.createElement("span");
    prev.className = "starter-prev";
    prev.textContent = s.length > 160 ? `${s.slice(0, 160)}…` : s;
    b.append(lab, prev);
    b.addEventListener("click", async () => {
      $("#starter-modal").hidden = true;
      await createChatWithStarter(pendingStarterChar, i);
      showView("chat");
      closeDrawers();
    });
    list.append(b);
  });
  $("#starter-modal").hidden = false;
}

async function getActivePreset() {
  const presets = await listPresets();
  return presets.find((p) => p.id === ui.presetId) || presets[0] || null;
}

async function getActiveProvider() {
  try {
    const providers = await listProviders();
    return providers.find((p) => p.id === ui.providerId) || providers[0] || null;
  } catch {
    return null;
  }
}

function presetModel(p) {
  if (!p) return "";
  if (typeof p.model === "string" && p.model.trim()) return p.model.trim();
  if (typeof p.connection?.model === "string") return p.connection.model.trim();
  return "";
}

function presetReasoning(p) {
  return mergeReasoning(p || {}, p?.connection || {}, presetModel(p));
}

// The preset editor can show an unsaved model/meta pair while the user is
// browsing the fetched catalog. Reasoning previews must follow the form, not
// the last saved preset.
function formPresetForReasoning(active) {
  const model = $("#conn-model")?.value.trim() || presetModel(active);
  return { ...(active || {}), model, model_meta: formModelMeta };
}

// v1.4 presets embedded connection.*. v1.5 splits providers out so any
// provider mixes with any model preset. Migrate once, idempotently.
async function migrateLegacyPresetsIfNeeded() {
  const [presets, providers] = await Promise.all([
    listPresets(),
    listProviders().catch(() => [])
  ]);
  const legacy = presets.filter((p) => p?.connection && (p.connection.base_url || p.connection.api_key || p.connection.proxy_url || p.connection.use_proxy));
  if (!legacy.length) return;
  const byKey = new Map(providers.map((p) => [`${p.base_url || ""}‖${p.proxy_url || ""}`, p]));
  let activeProviderId = ui.providerId;
  for (const p of legacy) {
    const c = p.connection;
    const key = `${c.base_url || ""}‖${c.proxy_url || ""}`;
    let prov = byKey.get(key);
    if (!prov) {
      const pid = await saveProvider({
        name: c.label || p.name || "Migrated provider",
        base_url: c.base_url || DEFAULT_PROVIDER.base_url,
        api_key: c.api_key || "",
        use_proxy: c.use_proxy ? 1 : 0,
        proxy_url: c.proxy_url || ""
      });
      const fresh = await listProviders();
      prov = fresh.find((x) => x.id === pid);
      byKey.set(key, prov);
    }
    if (p.id === ui.presetId && activeProviderId == null) activeProviderId = prov.id;
    await savePreset({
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
    const all = await listProviders();
    if (all.length) activeProviderId = all[0].id;
  }
  if (activeProviderId != null) {
    ui.providerId = activeProviderId;
    persistUI();
  }
}

// ---------- Message tree (branches + swipe groups) ----------
// The visible history is the active chain: walk parent_id links back from
// the chat's active leaf (latest message when no leaf is set, so legacy
// chats behave exactly as before). Swipes stay orthogonal: variants share
// a swipe_group; pathIds marks which variant the chain passes through so
// the display matches the context even on non-active variants.
//
// A swipe variant and a branch are the same thing in the tree: two rows
// sharing a parent. The chat's active_leaf_id says which one the
// transcript, the model context and the graph all agree on.
function groupRows(chain, allRows = chain, pathIds = null) {
  // Returns ordered items: {kind:'user',msg} | {kind:'group',msgs:[...],active}
  // Swipe groups are resolved against every row of the chat, not just the
  // chain, so a variant parked on another branch is still reachable with
  // the arrow buttons.
  const items = [];
  const groupOf = new Map();
  for (const m of (allRows || [])) {
    if (m.role !== "assistant" || m.swipe_group_id == null) continue;
    if (!groupOf.has(m.swipe_group_id)) groupOf.set(m.swipe_group_id, []);
    groupOf.get(m.swipe_group_id).push(m);
  }
  for (const g of groupOf.values()) {
    g.sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
  }
  const seen = new Set();
  for (const m of chain) {
    if (m.role !== "assistant" || m.swipe_group_id == null) {
      items.push({ kind: m.role === "user" ? "user" : "solo", msg: m });
      continue;
    }
    const gid = m.swipe_group_id;
    if (seen.has(gid)) continue;
    seen.add(gid);
    items.push({ kind: "group", groupId: gid, msgs: (groupOf.get(gid) || [m]).slice() });
  }
  for (const it of items) {
    if (it.kind === "group") {
      it.active = (pathIds && it.msgs.find((m) => pathIds.has(m.id)))
        || it.msgs.find((m) => m.swipe_active === 1)
        || it.msgs[it.msgs.length - 1];
    }
  }
  return items;
}

// Load a chat's full rows plus its visible chain. Returns
// {rows, chain, pathIds, chat, leafId, latestId, hidden} where hidden is
// the number of newer messages on other branches.
async function getChatChain(chatId) {
  const [rows, chats] = await Promise.all([listMessages(chatId), listChats()]);
  const chat = chats.find((c) => c.id === chatId) || null;
  const sorted = [...rows].sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
  const latestId = sorted.length ? sorted[sorted.length - 1].id : null;
  const leafId = chat?.active_leaf_id ?? null;
  const chain = activeChain(rows, leafId);
  const pathIds = new Set(chain.map((m) => m.id));
  const effLeaf = chain.length ? chain[chain.length - 1].id : null;
  return { rows, chain, pathIds, chat, leafId: effLeaf, latestId, hidden: rows.length - chain.length };
}

// Persist the chat's active leaf without re-rendering. Every append
// advances the leaf, so the transcript, the model context and the graph
// all follow the branch the user is on instead of parking on the fork.
async function setLeaf(chatId, msgId) {
  if (chatId == null) return;
  const chats = await listChats();
  const chat = chats.find((c) => c.id === chatId);
  if (!chat) return;
  const next = msgId ?? null;
  if ((chat.active_leaf_id ?? null) === next) return;
  await saveChat({ ...chat, active_leaf_id: next });
}

// Point a chat's view at a message (rewind/fast-forward). The next sent
// message parents onto the leaf, forking a new branch automatically.
async function setActiveLeaf(chatId, msgId) {
  await setLeaf(chatId, msgId);
  await renderCurrentChat();
}

// Delete a message and keep the tree connected: its children are promoted
// to its parent, and the active leaf moves to a row that still exists.
async function deleteMessageAndFix(chatId, msgId) {
  const rows = await listMessages(chatId);
  const parent = parentMap(rows).get(msgId) ?? null;
  for (const row of rows) {
    if (row.id !== msgId && row.parent_id === msgId) {
      await saveMessage({ ...row, parent_id: parent });
    }
  }
  await deleteMessage(msgId);
  const chats = await listChats();
  const chat = chats.find((c) => c.id === chatId);
  if (chat && (chat.active_leaf_id ?? null) === msgId) await setLeaf(chatId, parent);
}

// Rewind to a message so the next line starts a new branch there, and put
// the caret back in the composer.
async function branchFrom(msgId) {
  await setActiveLeaf(ui.chatId, msgId);
  try { $("#input")?.focus(); } catch { /* noop */ }
}

// Sibling branches at the nearest fork above (or at) the current leaf.
// Returns {point, siblings, index} where siblings are the first messages
// of each continuation, or null when the path never forked.
function branchSiblings(rows, leafId) {
  if (leafId == null || !rows.length) return null;
  const pmap = parentMap(rows);
  const kids = childrenMap(rows);
  const own = kids.get(leafId) || [];
  if (own.length > 1) return { point: leafId, siblings: own, index: -1 };
  let cur = leafId;
  for (;;) {
    const p = pmap.get(cur);
    if (p == null) return null;
    const sibs = kids.get(p) || [];
    if (sibs.length > 1) {
      return { point: p, siblings: sibs, index: sibs.findIndex((s) => s.id === cur) };
    }
    cur = p;
  }
}

function clearBranchbar() {
  const bar = $("#branchbar");
  if (!bar) return;
  bar.innerHTML = "";
  bar.hidden = true;
}

// Slim bar above the transcript: chat identity + off-branch banner +
// branch switcher + graph entry button.
function renderBranchbar(rows, { leafId, latestId, hidden, charName = "", chatTitle = "", avatar = "" } = {}) {
  const bar = $("#branchbar");
  if (!bar) return;
  bar.innerHTML = "";
  if (!rows.length && !charName && !chatTitle) {
    bar.hidden = true;
    return;
  }
  bar.hidden = false;
  if (rows.length) {
    const offBranch = leafId != null && latestId != null && leafId !== latestId;
    const sib = branchSiblings(rows, leafId);
    if (offBranch || hidden) {
      const banner = document.createElement("div");
      banner.className = "branch-banner";
      const info = document.createElement("span");
      info.className = "bi";
      info.textContent = offBranch
        ? `On an older branch - ${hidden} later message${hidden === 1 ? "" : "s"} hidden.`
        : `${hidden} message${hidden === 1 ? "" : "s"} on other branches.`;
      banner.append(info);
      if (offBranch) {
        banner.append(actionButton("Newest ▶", "Jump to the newest message", () =>
          setActiveLeaf(ui.chatId, latestId)));
      }
      bar.append(banner);
    }
    // Branch switcher: step between the continuations of the nearest fork.
    if (sib && sib.siblings.length > 1) {
      const row = document.createElement("div");
      row.className = "branch-switch";
      const label = document.createElement("span");
      label.className = "bi";
      label.textContent = sib.index >= 0
        ? `Branch ${sib.index + 1}/${sib.siblings.length}`
        : `${sib.siblings.length} ways forward`;
      row.append(label);
      const step = async (dir) => {
        const n = sib.siblings.length;
        let i = sib.index >= 0 ? sib.index : (dir > 0 ? -1 : 0);
        i = (i + dir + n) % n;
        await setActiveLeaf(ui.chatId, sib.siblings[i].id);
      };
      row.append(
        actionButton("◀", "Previous branch", () => step(-1)),
        actionButton("▶", "Next branch", () => step(1))
      );
      bar.append(row);
    }
  }
  const grow = document.createElement("div");
  grow.className = "graph-open-row";
  if (charName || chatTitle) {
    const idbox = document.createElement("div");
    idbox.className = "chat-id";
    const badge = document.createElement("span");
    badge.className = "chat-id-av";
    if (avatar) {
      const img = document.createElement("img");
      img.alt = "";
      img.decoding = "async";
      img.src = avatar;
      badge.append(img);
    } else {
      badge.textContent = initialOf(charName || chatTitle);
    }
    const txt = document.createElement("div");
    txt.className = "chat-id-txt";
    const nm = document.createElement("span");
    nm.className = "chat-id-name";
    nm.textContent = charName || "Chat";
    txt.append(nm);
    if (chatTitle && chatTitle !== charName) {
      const tt = document.createElement("span");
      tt.className = "chat-id-title";
      tt.textContent = chatTitle;
      txt.append(tt);
    }
    idbox.append(badge, txt);
    grow.append(idbox);
  }
  if (rows.length) {
    const gb = document.createElement("button");
    gb.type = "button";
    gb.textContent = `⑂ Graph (${rows.length})`;
    gb.title = "Open the full chat graph";
    gb.addEventListener("click", openGraph);
    grow.append(gb);
  }
  bar.append(grow);
}

// Collapse straight message runs into pills so long linear chats stay
// readable: [{ids, role, count}]. Fork nodes always stand alone.
function collapseRuns(rows) {
  const kids = childrenMap(rows);
  const pmap = parentMap(rows);
  const orderedKids = (id) => [...(kids.get(id) || [])]
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || a.id - b.id);
  const roots = rows
    .filter((m) => pmap.get(m.id) == null)
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || a.id - b.id);
  const runs = [];
  const consumed = new Set();
  const queue = [...(roots.length ? roots : [...rows].sort((a, b) => a.id - b.id).slice(0, 1))];
  const seen = new Set(queue.map((m) => m.id));
  while (queue.length) {
    const m = queue.shift();
    for (const k of orderedKids(m.id)) {
      if (!seen.has(k.id)) { seen.add(k.id); queue.push(k); }
    }
    if (consumed.has(m.id)) continue;
    const p = pmap.get(m.id);
    // A run starts at roots and at children of forks. Anything else was
    // already consumed by the run above it.
    if (p != null && orderedKids(p).length === 1) continue;
    const run = [m];
    consumed.add(m.id);
    let cur = m;
    for (;;) {
      const ck = orderedKids(cur.id);
      if (ck.length !== 1) break;
      const nxt = ck[0];
      run.push(nxt);
      consumed.add(nxt.id);
      cur = nxt;
      if ((kids.get(nxt.id) || []).length !== 1) break;
    }
    runs.push(run);
  }
  // Orphan rows unreachable from any root (should not happen — parentMap
  // falls back to time order) still get rendered rather than dropped.
  for (const m of rows) {
    if (!consumed.has(m.id)) runs.push([m]);
  }
  return runs.map((ids) => ({ ids: ids.map((m) => m.id), role: ids[0].role, count: ids.length }));
}

async function openGraph() {
  if (ui.chatId == null) return;
  $("#graph-modal").hidden = false;
  let count = 0;
  try {
    const { rows } = await getChatChain(ui.chatId);
    count = rows.length;
  } catch { /* fall back to the collapsed view */ }
  if ($("#graph-modal").hidden) return;
  graphState = {
    // Short chats read better as one dot per message; long ones collapse
    // into runs so the tree stays light.
    collapsed: count > 30, horizontal: false, selectedId: null,
    k: 1, px: 0, py: 0, bbox: null, items: [], needsFit: true
  };
  renderGraph().catch((e) => logErr("E_UI_GRAPH", e.message));
}

function closeGraph() {
  $("#graph-modal").hidden = true;
  graphState = null;
}

function graphFit() {
  const st = graphState;
  const view = $("#graph-view");
  if (!st || !view) return;
  const w = view.clientWidth || 300;
  const h = view.clientHeight || 300;
  const b = st.bbox;
  if (!b || b.w <= 0 || b.h <= 0) {
    st.k = 1; st.px = w / 2; st.py = h / 2;
    return;
  }
  st.k = Math.max(0.2, Math.min(w / (b.w + 60), h / (b.h + 60), 1.6));
  st.px = (w - b.w * st.k) / 2 - b.x * st.k;
  st.py = (h - b.h * st.k) / 2 - b.y * st.k;
}

function graphApplyTransform() {
  const st = graphState;
  const g = $("#graph-g");
  if (!st || !g) return;
  g.setAttribute("transform", `translate(${st.px},${st.py}) scale(${st.k})`);
  // Labels only earn their pixels once the graph is big enough to read.
  g.classList.toggle("gn-nolabels", st.k < 0.92);
}

function graphShowPreview(msgId) {
  const st = graphState;
  const prev = $("#graph-preview");
  if (!st || !prev) return;
  const m = st.byId.get(msgId);
  if (!m) {
    prev.hidden = true;
    prev.innerHTML = "";
    return;
  }
  prev.hidden = false;
  prev.innerHTML = "";
  const who = document.createElement("div");
  who.className = "who";
  who.textContent = m.role === "user" ? "You" : (st.chName || "AI");
  prev.append(who);
  const body = document.createElement("div");
  body.textContent = String(m.content || "").replace(/\s+/g, " ").slice(0, 160);
  prev.append(body);
}

// Graph nodes are runs: a straight stretch of the message tree (collapsed)
// or a single message (expanded). Each run knows the run it hangs off.
function buildRuns(rows, collapsed) {
  const pmap = parentMap(rows);
  const runs = collapsed
    ? collapseRuns(rows)
    : rows.map((m) => ({ ids: [m.id], role: m.role, count: 1 }));
  const owner = new Map();
  for (const r of runs) for (const id of r.ids) owner.set(id, r);
  for (const r of runs) {
    const p = pmap.get(r.ids[0]) ?? null;
    const pr = p != null && owner.has(p) ? owner.get(p) : null;
    r.parent = pr && pr !== r ? pr : null;
  }
  return runs;
}

// Cubic connector between two graph nodes. Vertical trees leave the parent
// downwards and arrive at the child downwards; rotated trees swap roles.
function graphEdgePath(a, b, horizontal) {
  const x1 = a.x, y1 = a.y, x2 = b.x, y2 = b.y;
  if (horizontal) {
    const dx = (x2 - x1) * 0.45;
    return `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`;
  }
  const dy = (y2 - y1) * 0.45;
  return `M${x1},${y1} C${x1},${y1 + dy} ${x2},${y2 - dy} ${x2},${y2}`;
}

// Nearest graph node under a screen point. Hit testing is done in graph
// space so no extra transparent hit circles are needed per node.
function graphNearest(st, clientX, clientY) {
  const view = $("#graph-view");
  if (!st || !view || !st.items.length) return null;
  const rect = view.getBoundingClientRect();
  const gx = (clientX - rect.left - st.px) / st.k;
  const gy = (clientY - rect.top - st.py) / st.k;
  const reach = Math.max(18, 26 / st.k);
  let best = null;
  let bd = reach;
  for (const it of st.items) {
    const d = Math.hypot(it.x - gx, it.y - gy);
    if (d < bd) { bd = d; best = it; }
  }
  return best;
}

async function renderGraph() {
  const st = graphState;
  if (!st || ui.chatId == null) return;
  const { rows, pathIds, leafId } = await getChatChain(ui.chatId);
  const chars = await getCharacters();
  const ch = chars.find((c) => c.id === ui.characterId);
  st.chName = ch?.name || "AI";
  st.byId = new Map(rows.map((m) => [m.id, m]));
  st.pathIds = pathIds;
  st.leafId = leafId;
  if (st.selectedId != null && !st.byId.has(st.selectedId)) st.selectedId = null;

  // Tidy layout over runs: one column per leaf, parents centred between
  // their children, so forks read as forks instead of a diagonal staircase.
  const runs = buildRuns(rows, st.collapsed);
  const runIndex = new Map(runs.map((r, i) => [r, i]));
  const items = runs.map((r, i) => ({
    ids: r.ids,
    role: r.role,
    count: r.count,
    parent: runIndex.has(r.parent) ? runIndex.get(r.parent) : null,
    kids: 0
  }));
  const lay = tidyLayout(items.map((it, i) => ({ id: i, parent: it.parent })));
  const DX = 74;
  const DY = 62;
  items.forEach((it, i) => {
    const d = lay.depth.get(i) ?? 0;
    const l = lay.lane.get(i) ?? 0;
    it.depth = d;
    it.lane = l;
    it.x = st.horizontal ? d * DX : l * DX;
    it.y = st.horizontal ? l * DY : d * DY;
  });
  const edges = [];
  for (const it of items) {
    if (it.parent == null) continue;
    const a = items[it.parent];
    if (!a) continue;
    a.kids++;
    const on = it.ids.some((id) => pathIds.has(id)) && a.ids.some((id) => pathIds.has(id));
    edges.push({ a, b: it, on });
  }
  let minx = Infinity, miny = Infinity, maxx = -Infinity, maxy = -Infinity;
  for (const it of items) {
    minx = Math.min(minx, it.x); miny = Math.min(miny, it.y);
    maxx = Math.max(maxx, it.x); maxy = Math.max(maxy, it.y);
  }
  st.bbox = items.length
    ? { x: minx, y: miny, w: Math.max(1, maxx - minx), h: Math.max(1, maxy - miny) }
    : null;
  st.items = items;
  if (st.bbox == null || st.needsFit) {
    st.needsFit = false;
    graphFit();
  }

  const NS = "http://www.w3.org/2000/svg";
  const view = $("#graph-view");
  view.innerHTML = "";
  const svg = document.createElementNS(NS, "svg");
  const g = document.createElementNS(NS, "g");
  g.id = "graph-g";
  // Only the tail of the live path animates: a short dash crawl is enough
  // to read as "this is where you are" without repainting every edge.
  // WebKit does not composite SVG stroke-dashoffset, so every animated
  // stroke is a per-frame repaint — keep the count small.
  const liveEdges = edges.filter((e) => e.on);
  const flowFrom = Math.max(0, liveEdges.length - 6);
  liveEdges.forEach((e, i) => { e.flow = i >= flowFrom; });
  for (const e of edges) {
    const d = graphEdgePath(e.a, e.b, st.horizontal);
    if (e.on) {
      const halo = document.createElementNS(NS, "path");
      halo.setAttribute("d", d);
      halo.setAttribute("class", "gn-edge halo");
      g.append(halo);
    }
    const p = document.createElementNS(NS, "path");
    p.setAttribute("d", d);
    p.setAttribute("class", "gn-edge" + (e.on ? " on" : "") + (e.flow ? " flow" : ""));
    g.append(p);
  }
  let labels = 150;
  for (const it of items) {
    const lastId = it.ids[it.ids.length - 1];
    const onPath = it.ids.some((id) => pathIds.has(id));
    const isLeaf = leafId != null && it.ids.includes(leafId);
    const isSel = st.selectedId != null && it.ids.includes(st.selectedId);
    const node = document.createElementNS(NS, "g");
    node.setAttribute("class", "gn-node gn-" + (it.role === "user" ? "user" : "asst")
      + (onPath ? " on" : " dim")
      + (isLeaf ? " leaf" : "")
      + (isSel ? " sel" : ""));
    if (isLeaf) {
      const halo = document.createElementNS(NS, "circle");
      halo.setAttribute("cx", it.x);
      halo.setAttribute("cy", it.y);
      halo.setAttribute("r", it.count > 1 ? 19 : 15);
      halo.setAttribute("class", "gn-halo");
      node.append(halo);
    }
    if (it.count > 1) {
      const r = document.createElementNS(NS, "rect");
      r.setAttribute("x", it.x - 21); r.setAttribute("y", it.y - 12);
      r.setAttribute("width", "42"); r.setAttribute("height", "24");
      r.setAttribute("rx", "12");
      r.setAttribute("class", "gn-pill");
      const t = document.createElementNS(NS, "text");
      t.setAttribute("x", it.x); t.setAttribute("y", it.y + 4);
      t.setAttribute("class", "gn-count");
      t.textContent = `×${it.count}`;
      node.append(r, t);
    } else {
      const c = document.createElementNS(NS, "circle");
      c.setAttribute("cx", it.x); c.setAttribute("cy", it.y);
      c.setAttribute("r", isLeaf ? 10 : 8);
      c.setAttribute("class", "gn-dot");
      node.append(c);
    }
    if (it.kids > 1) {
      const fork = document.createElementNS(NS, "path");
      fork.setAttribute("d", `M${it.x},${it.y - 17} l5,5 l-5,5 l-5,-5 z`);
      fork.setAttribute("class", "gn-fork");
      node.append(fork);
    }
    const m = st.byId.get(lastId);
    const tip = document.createElementNS(NS, "title");
    tip.textContent = it.count > 1
      ? `${it.count} messages - tap to load through here`
      : `${it.role === "user" ? "You" : st.chName}: ${String(m?.content || "").replace(/\s+/g, " ").slice(0, 80)}`;
    node.append(tip);
    if (labels > 0) {
      labels--;
      const first = st.byId.get(it.ids[0]);
      const txt = String(first?.content || "").replace(/\s+/g, " ").trim();
      const label = document.createElementNS(NS, "text");
      label.setAttribute("class", "gn-label");
      if (st.horizontal) {
        label.setAttribute("x", it.x);
        label.setAttribute("y", it.y + 28);
        label.setAttribute("text-anchor", "middle");
      } else {
        label.setAttribute("x", it.x + 28);
        label.setAttribute("y", it.y + 4);
        label.setAttribute("text-anchor", "start");
      }
      label.textContent = txt.slice(0, 34) || (it.role === "user" ? "You" : st.chName);
      node.append(label);
    }
    g.append(node);
  }
  svg.append(g);
  view.append(svg);
  graphApplyTransform();
  graphShowPreview(st.selectedId ?? leafId);
  graphWireGestures(view);
  const cb = $("#btn-graph-collapse");
  if (cb) cb.textContent = st.collapsed ? "Expand" : "Collapse";
}

// Pan (drag), pinch-zoom, wheel-zoom, and tap-to-load on nodes. Wired once
// per modal element; always acts on the live graphState (the modal can be
// closed and reopened, which replaces the state object).
function graphWireGestures(view) {
  if (!graphState || view.dataset.wired === "1") return;
  view.dataset.wired = "1";
  const pts = new Map();
  let pinchD = 0;
  let moved = 0;
  let hoverId = null;
  let rect = null;
  let hoverPending = false;
  let hoverX = 0;
  let hoverY = 0;
  let dirty = false;
  const refreshRect = () => { rect = view.getBoundingClientRect(); };
  // Gestures fire far faster than the screen refreshes (120Hz on ProMotion).
  // Batch the transform write and the hover hit-test to one per frame, and
  // reuse the cached rect instead of forcing a layout on every move.
  const paint = frameOnce(() => {
    const st = graphState;
    if (!st) return;
    if (dirty) {
      dirty = false;
      graphApplyTransform();
    }
    if (hoverPending) {
      hoverPending = false;
      const hit = graphNearest(st, hoverX, hoverY);
      const hid = hit ? hit.ids[hit.ids.length - 1] : null;
      if (hid !== hoverId) {
        hoverId = hid;
        graphShowPreview(hid);
      }
    }
  });
  view.addEventListener("pointerdown", (e) => {
    view.setPointerCapture?.(e.pointerId);
    refreshRect();
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0;
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      pinchD = Math.hypot(a.x - b.x, a.y - b.y);
    }
  });
  view.addEventListener("pointermove", (e) => {
    const st = graphState;
    if (!st || !pts.has(e.pointerId)) return;
    const prev = pts.get(e.pointerId);
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    moved += Math.abs(dx) + Math.abs(dy);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2) {
      const [a, b] = [...pts.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (pinchD > 0 && d > 0) {
        if (!rect) refreshRect();
        const mx = (a.x + b.x) / 2 - rect.left;
        const my = (a.y + b.y) / 2 - rect.top;
        const k2 = Math.max(0.2, Math.min(4, st.k * d / pinchD));
        st.px = mx - (mx - st.px) * (k2 / st.k);
        st.py = my - (my - st.py) * (k2 / st.k);
        st.k = k2;
        dirty = true;
      }
      pinchD = d;
      paint();
      return;
    }
    if (pts.size === 1) {
      st.px += dx;
      st.py += dy;
      dirty = true;
      // While the finger is still, preview whatever sits under it.
      if (moved > 6) { hoverId = null; hoverPending = false; }
      else {
        hoverX = e.clientX;
        hoverY = e.clientY;
        hoverPending = true;
      }
      paint();
    }
  });
  const up = async (e) => {
    const st = graphState;
    const wasTap = moved < 10 && pts.size <= 1;
    pts.delete(e.pointerId);
    if (pts.size < 2) pinchD = 0;
    if (st && wasTap && ui.chatId != null) {
      const hit = graphNearest(st, e.clientX, e.clientY);
      if (!hit) return;
      const mid = hit.ids[hit.ids.length - 1];
      st.selectedId = mid;
      try {
        await setActiveLeaf(ui.chatId, mid);
      } catch (err) {
        logErr("E_UI_GRAPH", err.message);
      }
      if (graphState === st) await renderGraph();
    }
  };
  view.addEventListener("pointerup", up);
  view.addEventListener("pointercancel", (e) => { pts.delete(e.pointerId); pinchD = 0; });
  view.addEventListener("wheel", (e) => {
    const st = graphState;
    if (!st) return;
    e.preventDefault();
    refreshRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;
    const k2 = Math.max(0.2, Math.min(4, st.k * (e.deltaY < 0 ? 1.15 : 1 / 1.15)));
    st.px = mx - (mx - st.px) * (k2 / st.k);
    st.py = my - (my - st.py) * (k2 / st.k);
    st.k = k2;
    graphApplyTransform();
  }, { passive: false });
}

// Fork the selected (or current) node into a brand-new chat carrying that
// path's history, then open it.
async function forkChatFromGraph() {
  const st = graphState;
  if (!st || ui.chatId == null) return;
  const target = st.selectedId ?? st.leafId;
  if (target == null) return;
  const { rows } = await getChatChain(ui.chatId);
  const path = activeChain(rows, target);
  if (!path.length) return;
  const id = await saveChat({
    character_id: ui.characterId,
    persona_id: ui.personaId,
    title: `Fork ${new Date().toLocaleString()}`
  });
  let parent = null;
  for (const m of path) {
    parent = await saveMessage({
      chat_id: id,
      role: m.role,
      content: m.content,
      reasoning_content: m.reasoning_content || "",
      swipe_group_id: m.swipe_group_id || null,
      swipe_active: m.swipe_active || null,
      parent_id: parent,
      timestamp: m.timestamp || Date.now()
    });
  }
  await saveChat({
    id,
    character_id: ui.characterId,
    persona_id: ui.personaId,
    active_leaf_id: parent,
    title: `Fork ${new Date().toLocaleString()}`
  });
  ui.chatId = id;
  persistUI();
  await refreshLibrary();
  closeGraph();
  await renderCurrentChat();
}

function actionButton(label, title, fn) {
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = label;
  b.title = title;
  b.addEventListener("click", (e) => {
    e.stopPropagation();
    fn();
  });
  return b;
}

function attachSwipe(el, onPrev, onNext) {
  let x0 = 0;
  let y0 = 0;
  el.addEventListener("touchstart", (e) => {
    if (e.touches.length !== 1) return;
    x0 = e.touches[0].clientX;
    y0 = e.touches[0].clientY;
  }, { passive: true });
  el.addEventListener("touchend", (e) => {
    if (e.changedTouches.length !== 1) return;
    const dx = e.changedTouches[0].clientX - x0;
    const dy = e.changedTouches[0].clientY - y0;
    if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) {
      if (dx < 0) onNext();
      else onPrev();
    }
  }, { passive: true });
}

// Flip the active variant inside a swipe group. The chosen variant also
// becomes the branch the chat sits on, so the transcript and the model
// context never disagree about which version is live.
async function applyActiveSibling(chatId, groupId, msgId) {
  const rows = await listMessages(chatId);
  const sibs = rows.filter((m) => m.swipe_group_id === groupId);
  for (const s of sibs) {
    if ((s.id === msgId) !== (s.swipe_active === 1)) {
      await saveMessage({ ...s, swipe_active: s.id === msgId ? 1 : 0 });
    }
  }
  await setLeaf(chatId, msgId);
}

async function setActiveSibling(chatId, groupId, msgId) {
  await applyActiveSibling(chatId, groupId, msgId);
  await renderCurrentChat();
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(String(text ?? ""));
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = String(text ?? "");
    document.body.append(ta);
    ta.select();
    document.execCommand("copy");
    ta.remove();
  } catch (e) {
    logWarn("E_UI_SEND", `copy failed: ${e?.message || e}`);
  }
}

function openEditorBubble(div, msg, onSave) {
  const body = div.querySelector(".msgbody");
  const acts = div.querySelector(".acts");
  if (!body || div.querySelector(".editbox")) return;
  body.style.display = "none";
  if (acts) acts.style.display = "none";
  const ta = document.createElement("textarea");
  ta.className = "editbox";
  ta.rows = 4;
  ta.value = msg.content;
  const row = document.createElement("div");
  row.className = "acts";
  const save = actionButton("Save", "Save edit", async () => {
    await onSave(ta.value);
  });
  const cancel = actionButton("Cancel", "Cancel edit", () => renderCurrentChat());
  row.append(save, cancel);
  const host = div.querySelector(".msgmain") || div;
  host.append(ta, row);
  ta.focus();
}

async function renderCurrentChat(opts = {}) {
  await ensureSelection();
  await getRegexRules();
  if (ui.chatId == null) {
    if (ui.characterId == null) {
      applyChatBackground(null);
      clearBranchbar();
      const inp = $("#input");
      if (inp) inp.placeholder = "Message…";
      clearChatView("No characters yet. Tap ☰ to create or import one.");
      return;
    }
    const mine = await listChats(ui.characterId);
    if (!mine.length) {
      const chars = await getCharacters();
      const ch = chars.find((c) => c.id === ui.characterId);
      applyChatBackground(ch);
      clearBranchbar();
      const inp = $("#input");
      if (inp) inp.placeholder = ch?.name ? `Message ${ch.name}…` : "Message…";
      $("#chat").innerHTML = "";
      if (ch?.first_mes) {
        const s = paintShell("assistant", ch.name, { avatar: ch.avatar });
        s.det.remove();
        s.body.innerHTML = renderMsg(ch.first_mes);
        s.body.classList.add("msgbody");
      } else clearChatView("No messages yet. Say hello.");
      markViewFresh("chat");
      return;
    }
    mine.sort((a, b) => b.updated_at - a.updated_at);
    ui.chatId = mine[0].id;
    persistUI();
  }
  const { rows, chain, pathIds, leafId, latestId, hidden, chat } = await getChatChain(ui.chatId);
  const [chars, personas] = await Promise.all([getCharacters(), listPersonas()]);
  const ch = chars.find((c) => c.id === ui.characterId);
  const me = personas.find((p) => p.id === ui.personaId);
  const chName = ch?.name || "Polyglot";
  const meName = me?.name || "You";
  const avOn = headerAvatarsOn();
  const showThought = getToggles().thought;
  const inpEl = $("#input");
  if (inpEl) inpEl.placeholder = chName && chName !== "Polyglot" ? `Message ${chName}…` : "Message…";
  applyChatBackground(ch);
  renderBranchbar(rows, {
    leafId, latestId, hidden,
    charName: chName, chatTitle: chat?.title || "", avatar: ch?.avatar || ""
  });
  // keepScroll (a generation just finished): preserve the reader's place if
  // they scrolled up. A default render means fresh intent (open/send/edit).
  const keepScroll = !!opts.keepScroll;
  const chatEl = keepScroll ? $("#chat") : null;
  const prevDist = chatEl ? chatEl.scrollHeight - chatEl.scrollTop : null;
  $("#chat").innerHTML = "";
  if (!rows.length) {
    if (ch?.first_mes) {
      const s = paintShell("assistant", chName, { avatar: ch.avatar });
      s.det.remove();
      s.body.innerHTML = renderMsg(ch.first_mes);
    } else {
      const s = paintShell("assistant", "Polyglot", { withAvatar: false });
      s.det.remove();
      s.body.innerHTML = renderRich("*ready* This chat is stored on-device.");
    }
    markViewFresh("chat");
    return;
  }
  const items = groupRows(chain, rows, pathIds);
  items.forEach((it, ii) => {
    const isLast = ii === items.length - 1;
    if (it.kind === "user") {
      const div = document.createElement("div");
      div.className = "msg user";
      const av = buildMsgAvatar("user", meName, me?.avatar, avOn);
      if (av) {
        div.append(av);
        div.classList.add("has-av");
      }
      const main = document.createElement("div");
      main.className = "msgmain";
      main.innerHTML = `<div class="who">${escapeHtml(meName)}</div>`;
      const body = document.createElement("div");
      body.className = "msgbody";
      body.innerHTML = renderMsg(it.msg.content);
      const acts = document.createElement("div");
      acts.className = "acts";
      acts.append(
        actionButton("↻ Retry", "Regenerate the reply after this message", () => handleRetryFromUser(it.msg)),
        actionButton("✎ Edit", "Edit message", () =>
          openEditorBubble(div, it.msg, async (v) => {
            await saveMessage({ ...it.msg, content: v });
            await renderCurrentChat();
          })),
        actionButton("⧉ Copy", "Copy message text", async () => {
          await copyText(it.msg.content);
        }),
        actionButton("⑂ Branch", "Rewind to here — your next message starts a new branch", () =>
          branchFrom(it.msg.id)),
        actionButton("🗑 Delete", "Delete message", async () => {
          if (!window.confirm("Delete this message?")) return;
          await deleteMessageAndFix(ui.chatId, it.msg.id);
          await renderCurrentChat();
        })
      );
      main.append(body, acts);
      div.append(main);
      $("#chat").append(div);
      return;
    }
    // Assistant: solo or swipe group share one renderer.
    const sibs = it.kind === "group" ? it.msgs : [it.msg];
    const active = it.kind === "group" ? it.active : it.msg;
    const idx = sibs.indexOf(active);
    const div = document.createElement("div");
    div.className = "msg assistant";
    const av = buildMsgAvatar("assistant", chName, ch?.avatar, avOn);
    if (av) {
      div.append(av);
      div.classList.add("has-av");
    }
    const main = document.createElement("div");
    main.className = "msgmain";
    const who = document.createElement("div");
    who.className = "who";
    who.textContent = chName;
    main.append(who);
    if (active.reasoning_content && showThought) {
      const det = document.createElement("details");
      det.className = "thought";
      const sum = document.createElement("summary");
      sum.textContent = `💭 Thought Trace (~${estimateTokens(active.reasoning_content)} tok)`;
      const tb = document.createElement("div");
      tb.className = "thought-body";
      tb.textContent = active.reasoning_content;
      det.append(sum, tb);
      main.append(det);
    }
    const body = document.createElement("div");
    body.className = "msgbody";
    body.innerHTML = renderMsg(active.content);
    main.append(body);
    const acts = document.createElement("div");
    acts.className = "acts";
    if (sibs.length > 1) {
      const prev = actionButton("◀", "Previous variant", async () => {
        const n = sibs[(idx - 1 + sibs.length) % sibs.length];
        triggerHaptic(10);
        await setActiveSibling(ui.chatId, it.groupId, n.id);
      });
      const pg = document.createElement("span");
      pg.className = "pg";
      pg.textContent = `${idx + 1}/${sibs.length}`;
      const next = actionButton("▶", "Next variant", async () => {
        const n = sibs[(idx + 1) % sibs.length];
        triggerHaptic(10);
        await setActiveSibling(ui.chatId, it.groupId, n.id);
      });
      acts.append(prev, pg, next);
      attachSwipe(div, () => prev.click(), () => next.click());
    }
    acts.append(
      actionButton("↻ Regenerate", "Regenerate (new variant)", () => handleRetry(it)),
      actionButton("✎ Edit", "Edit AI message", () =>
        openEditorBubble(div, active, async (v) => {
          await saveMessage({ ...active, content: v, updated_at: Date.now() });
          await renderCurrentChat();
        })),
      actionButton("⧉ Copy", "Copy message text", async () => {
        await copyText(active.content);
      }),
      actionButton("⑂ Branch", "Rewind to here — your next message starts a new branch", () =>
        branchFrom(active.id)),
      actionButton("🗑 Delete", "Delete message", async () => {
        if (!window.confirm("Delete this message?")) return;
        await deleteMessageAndFix(ui.chatId, active.id);
        await renderCurrentChat();
      })
    );
    if (isLast) {
      acts.append(actionButton("▶| Continue", "Continue this reply", () => handleContinue()));
    }
    main.append(acts);
    div.append(main);
    $("#chat").append(div);
  });
  if (prevDist != null && !followBottom) {
    // Reader is parked above the tail: put content back where they left it.
    const c = $("#chat");
    if (c) c.scrollTop = Math.max(0, c.scrollHeight - prevDist);
  } else {
    followBottom = true;
    scrollBottom();
  }
  syncJumpPill();
  markViewFresh("chat");
}

// ---------- Library ----------
let libraryRev = -1;
async function refreshLibrary() {
  // The drawer lists personas, characters and chats. If nothing was written
  // since the last paint, the DOM is already correct — skip the rebuild.
  const rev = getRev();
  if (libraryRev === rev) return;
  const [personas, chars, chats] = await Promise.all([
    listPersonas(),
    getCharacters(),
    ui.characterId != null ? listChats(ui.characterId) : Promise.resolve([])
  ]);

  const pl = $("#persona-list");
  pl.innerHTML = "";
  for (const p of personas) {
    const row = document.createElement("div");
    row.className = "row" + (p.id === ui.personaId ? " active" : "");
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = `${p.name}${p.is_default ? " ★" : ""}`;
    nm.title = p.description?.trim() ? p.description.trim() : "Tap to switch";
    nm.style.cursor = "pointer";
    nm.addEventListener("click", async () => {
      ui.personaId = p.id;
      await setDefaultPersona(p.id);
      persistUI();
      await refreshLibrary();
      await renderCurrentChat();
    });
    row.append(nm);
    const ed = document.createElement("button");
    ed.className = "x";
    ed.textContent = "✎";
    ed.setAttribute("aria-label", `Edit ${p.name}`);
    ed.addEventListener("click", () => openPersonaEditor(p.id));
    row.append(ed);
    if (personas.length > 1) {
      const x = document.createElement("button");
      x.className = "x";
      x.textContent = "×";
      x.setAttribute("aria-label", `Delete ${p.name}`);
      x.addEventListener("click", async () => {
        if (!window.confirm(`Delete persona "${p.name}"?`)) return;
        await deletePersona(p.id);
        if (ui.personaId === p.id) ui.personaId = null;
        persistUI();
        await ensureSelection();
        await refreshLibrary();
        await renderCurrentChat();
      });
      row.append(x);
    }
    pl.append(row);
  }

  const cl = $("#char-list");
  cl.innerHTML = "";
  for (const c of chars) {
    const row = document.createElement("div");
    row.className = "row" + (c.id === ui.characterId ? " active" : "");
    if (c.avatar) {
      const img = document.createElement("img");
      img.src = c.avatar;
      img.alt = "";
      img.style.cssText = "width:24px;height:24px;border-radius:50%;object-fit:cover;flex:0 0 auto;";
      row.append(img);
    }
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = c.name;
    nm.style.cursor = "pointer";
    nm.title = "Tap to open";
    nm.addEventListener("click", async () => {
      ui.characterId = c.id;
      ui.chatId = null;
      persistUI();
      await ensureSelection();
      await refreshLibrary();
      await renderCurrentChat();
      closeDrawers();
    });
    row.append(nm);
    const ed = document.createElement("button");
    ed.className = "x";
    ed.textContent = "✎";
    ed.setAttribute("aria-label", `Edit ${c.name}`);
    ed.addEventListener("click", () => openCharEditor(c.id));
    const x = document.createElement("button");
    x.className = "x";
    x.textContent = "×";
    x.setAttribute("aria-label", `Delete ${c.name}`);
    x.addEventListener("click", async () => {
      if (!window.confirm(`Delete "${c.name}" and all its chats?`)) return;
      await deleteCharacter(c.id);
      if (ui.characterId === c.id) {
        ui.characterId = null;
        ui.chatId = null;
      }
      persistUI();
      await ensureSelection();
      await refreshLibrary();
      await renderCurrentChat();
    });
    row.append(ed, x);
    cl.append(row);
  }

  const hl = $("#chat-list");
  hl.innerHTML = "";
  const sorted = [...chats].sort((a, b) => b.updated_at - a.updated_at);
  for (const h of sorted) {
    const row = document.createElement("div");
    row.className = "row" + (h.id === ui.chatId ? " active" : "");
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = h.title || `Chat ${h.id}`;
    nm.style.cursor = "pointer";
    nm.addEventListener("click", async () => {
      ui.chatId = h.id;
      persistUI();
      await refreshLibrary();
      await renderCurrentChat();
      closeDrawers();
    });
    row.append(nm);
    const x = document.createElement("button");
    x.className = "x";
    x.textContent = "×";
    x.setAttribute("aria-label", "Delete chat");
    x.addEventListener("click", async () => {
      if (!window.confirm("Delete this chat and its messages?")) return;
      await deleteChat(h.id);
      if (ui.chatId === h.id) ui.chatId = null;
      persistUI();
      await ensureSelection();
      await refreshLibrary();
      await renderCurrentChat();
    });
    row.append(x);
    hl.append(row);
  }
  refreshViews();
  libraryRev = rev;
}

// ---------- Providers + model presets (v1.5 split, mix-and-match) ----------
function setPresetStatus(msg) {
  const el = $("#preset-status");
  if (el) el.textContent = msg;
}

function setProviderStatus(msg) {
  const el = $("#provider-status");
  if (el) el.textContent = msg;
}

function readPresetForm() {
  const stops = $("#sam-stop").value.split("\n").map((s) => s.trim()).filter((s) => s.length);
  const model = $("#conn-model").value.trim();
  return {
    name: $("#conn-label").value.trim() || "Preset",
    model,
    model_meta: formModelMeta && String(formModelMeta.id || "").toLowerCase() === model.toLowerCase()
      ? formModelMeta
      : null,
    reasoning_mode: $("#conn-strategy").value || "off",
    reasoning_value: $("#conn-effort").value || "",
    reasoning_budget: Number($("#conn-budget").value) || 2048,
    reasoning_kwargs: $("#conn-kwargs").value.trim(),
    agentic_format: $("#conn-agentic").value || "auto",
    samplers: {
      temperature: Number($("#sam-temp").value),
      top_p: Number($("#sam-topp").value),
      top_k: Number($("#sam-topk").value),
      min_p: Number($("#sam-minp").value),
      max_tokens: Number($("#sam-max").value),
      context_window_limit: Number($("#sam-ctx").value) || 8192,
      frequency_penalty: Number($("#sam-freq").value) || 0,
      presence_penalty: Number($("#sam-pres").value) || 0,
      stop: stops
    },
    prompts: {
      system: $("#pr-system").value,
      jailbreak: $("#pr-jailbreak").value,
      authors_note: $("#pr-note").value,
      authors_note_depth: Number($("#pr-depth").value) || 0,
      reasoning_style: $("#pr-soften")?.value || "",
      prefill_enabled: $("#pr-prefill-use").checked,
      prefill_text: $("#pr-prefill-text").value
    }
  };
}

function fillPresetForm(preset) {
  if (!preset) return;
  const s = preset.samplers || {};
  const p = preset.prompts || {};
  const r = presetReasoning(preset);
  $("#conn-label").value = preset.name || "";
  $("#conn-model").value = presetModel(preset);
  formModelId = presetModel(preset);
  formModelMeta = preset.model_meta &&
    String(preset.model_meta.id || "").toLowerCase() === formModelId.toLowerCase()
    ? preset.model_meta
    : null;
  rememberModelMeta(formModelMeta);
  $("#conn-strategy").value = r.mode || "off";
  $("#conn-budget").value = r.budget ?? 2048;
  $("#conn-kwargs").value = r.kwargs || "";
  $("#conn-agentic").value = r.agentic || "auto";
  refreshReasoningUI(preset, r.value || "");
  $("#sam-temp").value = s.temperature ?? 0.9;
  $("#sam-topp").value = s.top_p ?? 1.0;
  $("#sam-topk").value = s.top_k ?? 0;
  $("#sam-minp").value = s.min_p ?? 0;
  $("#sam-max").value = s.max_tokens ?? 800;
  $("#sam-ctx").value = s.context_window_limit ?? 8192;
  $("#sam-freq").value = s.frequency_penalty ?? 0;
  $("#sam-pres").value = s.presence_penalty ?? 0;
  $("#sam-stop").value = (s.stop || []).join("\n");
  $("#pr-system").value = p.system || "";
  if ($("#pr-soften")) $("#pr-soften").value = p.reasoning_style || "";
  $("#pr-jailbreak").value = p.jailbreak || "";
  $("#pr-note").value = p.authors_note || "";
  $("#pr-depth").value = p.authors_note_depth ?? 2;
  $("#pr-prefill-use").checked = !!p.prefill_enabled;
  $("#pr-prefill-text").value = p.prefill_text || "";
  syncModelPickerSelection(formModelId);
}

function setReasoningStatus(msg) {
  const el = $("#reasoning-status");
  if (el) el.textContent = msg;
}

// Prompt library in the Prompt tab: applying a template fills the form fields
// only; Save preset is what persists them. Options come from config.js so the
// UI and the templates stay a single source of truth.
function updatePromptTemplateBlurb() {
  const sel = $("#pr-template");
  const note = $("#pr-template-blurb");
  if (!sel || !note) return;
  const t = PROMPT_TEMPLATES.find((x) => x.id === sel.value);
  note.textContent = t?.blurb || "";
}

function populatePromptTemplates() {
  const sel = $("#pr-template");
  if (!sel) return;
  sel.innerHTML = "";
  for (const t of PROMPT_TEMPLATES) {
    const o = document.createElement("option");
    o.value = t.id;
    o.textContent = t.name;
    sel.append(o);
  }
  updatePromptTemplateBlurb();
}

function applyPromptTemplate() {
  const sel = $("#pr-template");
  const t = PROMPT_TEMPLATES.find((x) => x.id === (sel?.value || ""));
  if (!t) return;
  const p = t.prompts;
  if ($("#pr-system")) $("#pr-system").value = p.system || "";
  if ($("#pr-jailbreak")) $("#pr-jailbreak").value = p.jailbreak || "";
  if ($("#pr-note")) $("#pr-note").value = p.authors_note || "";
  if ($("#pr-depth")) $("#pr-depth").value = p.authors_note_depth ?? 2;
  if ($("#pr-soften")) $("#pr-soften").value = p.reasoning_style || "";
  if ($("#pr-prefill-use")) $("#pr-prefill-use").checked = !!p.prefill_enabled;
  if ($("#pr-prefill-text")) $("#pr-prefill-text").value = p.prefill_text || "";
  setPresetStatus(`Applied "${t.name}" to the form — tap Save preset to keep it.`);
}

// Rebuilds the Level select from the model's own modes (fetched descriptor,
// else surveyed catalog, else the generic effort trio) and shows the schema
// hint. Called by fillPresetForm and on model/mode changes.
function refreshReasoningUI(preset, keepValue) {
  const sel = $("#conn-effort");
  if (!sel) return;
  const model = $("#conn-model")?.value.trim() || presetModel(preset);
  const mode = $("#conn-strategy")?.value || "off";
  const r = mergeReasoning(preset || {}, preset?.connection || {}, model);
  const desc = r.descriptor || catalogLookup(model);
  const vals = mode === "effort" || mode === "kwargs"
    ? modeValues({ mode, descriptor: desc })
    : [];
  const want = keepValue ?? r.value ?? "";
  sel.innerHTML = "";
  const auto = document.createElement("option");
  auto.value = "";
  auto.textContent = desc?.effort?.default ? `auto (${desc.effort.default})` : "auto (model default)";
  sel.append(auto);
  for (const v of vals) {
    const o = document.createElement("option");
    o.value = v;
    o.textContent = v;
    sel.append(o);
  }
  sel.value = [...sel.options].some((o) => o.value === want) ? want : "";
  if (desc) {
    const source = desc.source === "fetched" ? "Live schema" : desc.source === "provider" ? "Provider model list" : "Catalog";
    const detail = desc.hint || `${describeMode(r)}.`;
    setReasoningStatus(`${source} for ${desc.model || model}: ${detail}`);
  } else if (mode === "off") {
    setReasoningStatus("Thinking off — no reasoning keys are sent.");
  } else {
    setReasoningStatus(`No schema for this model yet — Fetch thinking modes, or use off.`);
  }
}

async function handleFetchModes() {
  const model = $("#conn-model")?.value.trim() || "";
  if (!model) {
    setReasoningStatus("Enter a model id first (or Fetch models from the provider).");
    return;
  }
  let proxy = {};
  try { proxy = readProviderForm(); } catch { proxy = {}; }
  setReasoningStatus(`Fetching thinking modes for ${model}…`);
  try {
    const { descriptor, source, note } = await fetchReasoningModes({
      model,
      base_url: proxy.base_url || "",
      use_proxy: proxy.use_proxy,
      proxy_url: proxy.proxy_url
    });
    logInfo("E_MODES_FETCH", `${source}: ${note}`);
    setReasoningStatus(note);
    const active = await getActivePreset();
    if (active && descriptor) {
      await savePreset({ ...active, reasoning_modes: descriptor, id: active.id, updated_at: Date.now() });
      refreshReasoningUI({ ...active, reasoning_modes: descriptor });
    } else {
      refreshReasoningUI(active);
    }
  } catch (e) {
    logErr("E_MODES_FETCH", e.message);
    setReasoningStatus(`Fetch failed: ${e.message}`);
  }
  refreshDiag();
}

function readProviderForm() {
  return {
    name: $("#prov-name").value.trim() || "Provider",
    base_url: $("#prov-url").value.trim(),
    api_key: $("#prov-key").value,
    use_proxy: $("#prov-proxy-use").checked ? 1 : 0,
    proxy_url: $("#prov-proxy-url").value.trim()
  };
}

function fillProviderForm(prov) {
  if (!prov) return;
  $("#prov-name").value = prov.name || "";
  $("#prov-url").value = prov.base_url || "";
  $("#prov-key").value = prov.api_key || "";
  const keyBox = $("#prov-key");
  if (keyBox) keyBox.placeholder = keyHintFor(prov);
  $("#prov-proxy-use").checked = !!prov.use_proxy;
  $("#prov-proxy-url").value = prov.proxy_url || "";
}

function keyHintFor(prov) {
  const url = String(prov?.base_url || "").toLowerCase();
  if (url.includes("openrouter.ai")) return "sk-or-v1-…";
  if (url.includes("nvidia")) return "nvapi-…";
  if (url.includes("generativelanguage.googleapis.com") || url.includes("gemini")) return "AIza…";
  return "API key";
}

// ---------- Model picker (provider /models metadata) ----------
// The catalog is untrusted provider data normalized in model-catalog.js.
// It powers the searchable select, the metadata line, and the sampler note;
// the preset stores the selected record as model_meta so sends are filtered
// even on the next offline load.
let cachedModelCatalog = [];
let formModelMeta = null;
let formModelId = "";
// Metas seen this session (preset loads + catalog fetches) so editing the
// model field back to a known id restores its limits without a refetch.
const knownModelMeta = new Map();

function rememberModelMeta(meta) {
  if (meta && meta.id) knownModelMeta.set(String(meta.id).toLowerCase(), meta);
}

function rememberedModelMeta(id) {
  const key = String(id || "").toLowerCase();
  return key ? knownModelMeta.get(key) || null : null;
}

function renderModelChoices() {
  const dl = $("#model-choices");
  if (!dl) return;
  dl.innerHTML = "";
  for (const m of cachedModelCatalog) {
    const o = document.createElement("option");
    o.value = m.id;
    dl.append(o);
  }
}

function renderModelMeta(meta) {
  const box = $("#prov-model-meta");
  if (!box) return;
  if (!meta) {
    box.textContent = "";
    return;
  }
  const bits = [];
  if (meta.name && meta.name !== meta.id) bits.push(meta.name);
  if (meta.context_length) bits.push(`${formatContext(meta.context_length)} context`);
  if (meta.max_completion_tokens) bits.push(`${formatContext(meta.max_completion_tokens)} max out`);
  const price = formatPricePair(meta.pricing);
  if (price) bits.push(price);
  if (meta.input_modalities?.length) bits.push(`in: ${meta.input_modalities.join("+")}`);
  if (meta.output_modalities?.length) bits.push(`out: ${meta.output_modalities.join("+")}`);
  if (meta.reasoning?.supported_efforts?.length) {
    bits.push(`reasoning: ${meta.reasoning.supported_efforts.join("|")}${meta.reasoning.mandatory ? " (mandatory)" : ""}`);
  }
  box.textContent = bits.join(" · ");
}

function renderSamplerCapabilities(meta) {
  const box = $("#sampler-capabilities");
  if (!box) return;
  const caps = capabilitySet(meta);
  if (!caps) {
    box.textContent = "Sampler support unknown — every sampler this app sends is included.";
    return;
  }
  const labels = [
    ["temperature", "Temp"],
    ["top_p", "Top P"],
    ["max_tokens", "Max tokens"],
    ["stop", "Stop"],
    ["frequency_penalty", "Freq penalty"],
    ["presence_penalty", "Presence"]
  ];
  const supported = labels.filter(([key]) => caps.has(key)).map(([, label]) => label);
  const skipped = labels.filter(([key]) => !caps.has(key)).map(([, label]) => label);
  box.textContent = skipped.length
    ? `Provider sampler list — supported: ${supported.join(", ") || "none"}. Omitted at send: ${skipped.join(", ")}.`
    : "Provider lists every sampler this app sends.";
}

function renderSelectedModelMeta() {
  const selected = $("#prov-models")?.value || "";
  const selectedMeta = selected ? modelMetaFor(cachedModelCatalog, selected) : null;
  const formMatch = formModelMeta && String(formModelMeta.id || "").toLowerCase() === formModelId.toLowerCase()
    ? formModelMeta
    : null;
  const meta = selectedMeta || formMatch;
  renderModelMeta(meta);
  renderSamplerCapabilities(meta);
}

function renderModelDatalist(preferred) {
  const sel = $("#prov-models");
  if (!sel) return;
  const query = $("#prov-model-search")?.value || "";
  const rows = filterModels(cachedModelCatalog, query);
  const prev = String(preferred ?? sel.value ?? "").trim();
  sel.innerHTML = "";
  const hint = document.createElement("option");
  hint.value = "";
  const total = cachedModelCatalog.length;
  hint.textContent = !total
    ? "Fetch models to list them here"
    : (rows.length === total
      ? `${total} models — pick one, then Use in preset`
      : `${rows.length} of ${total} models match — pick one, then Use in preset`);
  sel.append(hint);
  for (const m of rows) {
    const o = document.createElement("option");
    o.value = m.id;
    o.textContent = m.context_length ? `${m.id} · ${formatContext(m.context_length)} ctx` : m.id;
    sel.append(o);
  }
  const want = prev || $("#conn-model")?.value.trim() || "";
  if (want && rows.some((m) => m.id === want)) sel.value = want;
  renderSelectedModelMeta();
}

// Preset loads only move the picker's selection; they never rebuild 400+
// options. A model hidden by the current search clears the selection so the
// metadata line falls back to the preset's stored record.
function syncModelPickerSelection(id) {
  const sel = $("#prov-models");
  if (!sel) return;
  const has = !!id && [...sel.options].some((o) => o.value === id);
  sel.value = has ? id : "";
  renderSelectedModelMeta();
}

function setModelCatalog(catalog, preferred) {
  cachedModelCatalog = Array.isArray(catalog) ? catalog : [];
  for (const m of cachedModelCatalog) rememberModelMeta(m);
  const current = $("#conn-model")?.value.trim() || "";
  const meta = modelMetaFor(cachedModelCatalog, current);
  if (meta) {
    formModelId = current;
    formModelMeta = meta;
  }
  renderModelChoices();
  renderModelDatalist(preferred || current);
}

// Keeps the preset's stored model_meta aligned with the model field. An
// unknown id clears it, so a hand-edited model cannot inherit the previous
// model's sampler limits.
function syncFormModelMeta() {
  const model = $("#conn-model")?.value.trim() || "";
  if (model === formModelId) return;
  formModelId = model;
  formModelMeta = model
    ? (modelMetaFor(cachedModelCatalog, model) || rememberedModelMeta(model))
    : null;
  syncModelPickerSelection(model);
}

async function refreshPresets() {
  const presets = await listPresets();
  if (!presets.some((p) => p.id === ui.presetId) && presets.length) {
    ui.presetId = presets[0].id;
    persistUI();
  }
  const box = $("#preset-list");
  if (box) {
    box.innerHTML = "";
    for (const p of presets) {
      const row = document.createElement("div");
      row.className = "row" + (p.id === ui.presetId ? " active" : "");
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = `${p.name || "Preset"} — ${presetModel(p) || "no model"}`;
      nm.style.cursor = "pointer";
      nm.title = "Tap to select this model preset";
      nm.addEventListener("click", async () => {
        const cur = await getActivePreset();
        if (cur && cur.id === ui.presetId) await savePreset({ ...cur, ...readPresetForm(), id: cur.id });
        ui.presetId = p.id;
        persistUI();
        const fresh = await listPresets();
        fillPresetForm(fresh.find((x) => x.id === p.id) || p);
        await refreshPresets();
        updateComboLabels();
        setPresetStatus("");
      });
      row.append(nm);
      box.append(row);
    }
  }
  const active = presets.find((p) => p.id === ui.presetId) || presets[0];
  if (active) fillPresetForm(active);
  updateComboLabels();
}

async function refreshProviders() {
  let providers = [];
  try {
    providers = await listProviders();
  } catch {
    providers = [];
  }
  if (!providers.some((p) => p.id === ui.providerId) && providers.length) {
    ui.providerId = providers[0].id;
    persistUI();
  }
  const box = $("#provider-list");
  if (box) {
    box.innerHTML = "";
    for (const p of providers) {
      const row = document.createElement("div");
      row.className = "row" + (p.id === ui.providerId ? " active" : "");
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.textContent = p.name || "Provider";
      nm.style.cursor = "pointer";
      nm.title = (p.base_url || "") + " — tap to select this provider";
      nm.addEventListener("click", async () => {
        const cur = await getActiveProvider();
        if (cur && cur.id === ui.providerId) {
          try {
            await saveProvider({ ...cur, ...readProviderForm(), id: cur.id });
          } catch { /* keep selection moving */ }
        }
        ui.providerId = p.id;
        persistUI();
        const fresh = await listProviders();
        fillProviderForm(fresh.find((x) => x.id === p.id) || p);
        cachedModelCatalog = [];
        renderModelChoices();
        renderModelDatalist();
        await refreshProviders();
        updateComboLabels();
        setProviderStatus("");
      });
      row.append(nm);
      box.append(row);
    }
  }
  const active = providers.find((p) => p.id === ui.providerId) || providers[0];
  if (active) fillProviderForm(active);
  updateComboLabels();
}

function updateComboLabels() {
  const label = async () => {
    const [prov, pre] = await Promise.all([getActiveProvider(), getActivePreset()]);
    const txt = `Using: ${prov?.name || "no provider"} → ${pre?.name || "no preset"} (${presetModel(pre) || "no model"})`;
    const a = $("#active-combo");
    if (a) a.textContent = txt;
    const b = $("#preset-combo");
    if (b) b.textContent = txt;
  };
  label();
}

async function handleFetchModels() {
  const form = readProviderForm();
  setProviderStatus("Fetching models…");
  try {
    const catalog = await fetchModelCatalog(form);
    setModelCatalog(catalog);
    setProviderStatus(catalog.length ? `Found ${catalog.length} models.` : "No models returned — check the base URL.");
    logInfo("E_PROVIDER", `models fetched (${catalog.length})`);
  } catch (e) {
    logErr("E_PROVIDER", e.message);
    setProviderStatus(`Fetch failed: ${e.message}`);
  }
  refreshDiag();
}

async function handleTestConnection() {
  const form = readProviderForm();
  setProviderStatus("Testing…");
  try {
    const catalog = await fetchModelCatalog(form);
    setModelCatalog(catalog);
    setProviderStatus(catalog.length ? `OK — ${catalog.length} models reachable.` : "OK — reachable, but /models was empty.");
    logInfo("E_PROVIDER", "connection test ok");
  } catch (e) {
    logErr("E_PROVIDER", e.message);
    setProviderStatus(`Test failed: ${e.message}`);
  }
  refreshDiag();
}

// One-tap provider preset: creates (or reuses) the provider and its starter
// model preset, selects both, and opens the provider editor for the key.
// Existing data is never overwritten — a provider with the same base URL and
// a preset with the same model/name are reused as-is.
async function applyProviderPreset(key) {
  const def = PROVIDER_PRESETS[key];
  if (!def) throw new Error(`unknown provider preset: ${key}`);
  const norm = (v) => String(v || "").trim().replace(/\/+$/, "").toLowerCase();
  const wantBase = norm(def.base_url);
  const wantModel = String(def.model || "").trim().toLowerCase();
  const wantName = String(def.preset_name || def.name || "").trim().toLowerCase();

  const providers = await listProviders();
  let provider = providers.find((p) => norm(p.base_url) === wantBase) || null;
  if (!provider) {
    const id = await saveProvider({
      name: def.name,
      base_url: def.base_url,
      api_key: "",
      use_proxy: false,
      proxy_url: ""
    });
    provider = { id, name: def.name, base_url: def.base_url, api_key: "" };
  }
  ui.providerId = provider.id;

  const presets = await listPresets();
  let preset = presets.find((p) =>
    presetModel(p).toLowerCase() === wantModel ||
    String(p.name || "").trim().toLowerCase() === wantName
  ) || null;
  if (!preset) {
    const id = await savePreset({
      name: def.preset_name || def.name,
      model: def.model,
      reasoning_mode: "off",
      reasoning_value: "",
      reasoning_budget: 2048,
      reasoning_kwargs: "",
      reasoning_modes: null,
      agentic_format: "auto",
      samplers: { ...DEFAULT_SAMPLERS, ...(def.samplers || {}) },
      prompts: { ...DEFAULT_PROMPTS }
    });
    preset = { id, name: def.preset_name || def.name, model: def.model };
  }
  ui.presetId = preset.id;
  persistUI();

  cachedModelCatalog = [];
  await refreshProviders();
  await refreshPresets();
  await renderProviderCards();
  await renderPresetCards();
  renderModelChoices();
  renderModelDatalist();
  openDrawer("drawer-right");

  setProviderStatus(provider.api_key
    ? `${def.name} selected — existing key kept.`
    : `${def.name} ready — paste your API key (${def.key_hint || "API key"}), then tap Test.`);
  setPresetStatus("");
  updateComboLabels();
  logInfo("E_PROVIDER", `preset applied: ${def.name} → ${preset.name || preset.model}`);
  refreshDiag();
}

// ---------- Diagnostics panel ----------
function refreshDiag() {
  const box = $("#diag-log");
  if (!box) return;
  const rows = diagRecent(30);
  box.textContent = rows.length
    ? rows.map((e) => `${e.t.slice(11, 19)} [${e.level}] ${e.code}: ${e.msg}`).join("\n")
    : "No events yet.";
}

function diagNote(msg) {
  const d = $("#diag-status");
  if (d) d.textContent = msg;
}

// ---------- Context + generation core ----------
async function buildContext(pastRows, extraUserText = "") {
  const [chars, personas, preset, provider] = await Promise.all([
    getCharacters(),
    listPersonas(),
    getActivePreset(),
    getActiveProvider()
  ]);
  const ch = chars.find((c) => c.id === ui.characterId);
  const me = personas.find((p) => p.id === ui.personaId);
  const macroCtx = { char: ch?.name || "", user: me?.name || "You", persona: me?.name || "You" };
  const books = ui.characterId != null ? await listLorebooks(ui.characterId) : [];
  const flatLore = [];
  books.forEach((b, bi) => {
    (b.entries || []).forEach((e, ei) => {
      flatLore.push({
        keys: e.keys || e.keywords || [],
        content: e.content || "",
        enabled: e.enabled !== false,
        insertion_order: e.insertion_order ?? (bi * 1000 + ei)
      });
    });
  });
  const recent = [extraUserText, ...pastRows.slice(-4).map((m) => m.content)].join("\n");
  const history = pastRows.map((m) => ({
    role: m.role === "assistant" ? "assistant" : "user",
    content: m.content
  }));
  const charSecs = [];
  if (ch?.description?.trim()) charSecs.push(ch.description.trim());
  if (ch?.personality?.trim()) charSecs.push(`Personality: ${ch.personality.trim()}`);
  if (ch?.scenario?.trim()) charSecs.push(`Scenario: ${ch.scenario.trim()}`);
  if (ch?.mes_example?.trim()) charSecs.push(`Example dialogue:\n${ch.mes_example.trim()}`);
  const charHead = charSecs.join("\n\n");
  const meHead = me?.description?.trim()
    ? `User persona (${(me.name || "You").trim()}): ${me.description.trim()}`
    : "";
  const sysBase = [preset?.prompts?.system || "", meHead, ch?.system_prompt?.trim() || "", charHead]
    .filter((s) => s && s.trim()).join("\n\n");
  // Phase 6: stage blocks (director/world/dice/chess) as system messages after lore.
  let stageBlocks = [];
  try {
    if (ui.chatId != null) {
      const [defs, states] = await Promise.all([listStages().catch(() => []), listStageStates(ui.chatId).catch(() => [])]);
      const toggles = defaultStageToggles();
      for (const d of (defs || [])) {
        if (d && d.key && toggles[d.key] !== undefined) toggles[d.key] = d.enabled ? 1 : 0;
      }
      try {
        const all = await listChats();
        const cur = all.find((c) => c.id === ui.chatId);
        if (cur && cur.stages && typeof cur.stages === "object") {
          const nt = normalizeToggles(cur.stages);
          for (const k of STAGE_KEYS) toggles[k] = nt[k];
        }
      } catch {
        // Per-chat override is optional; globals stand.
      }
      const stateMap = {};
      for (const s of (states || [])) {
        if (s && s.stage_key) stateMap[s.stage_key] = s.state || {};
      }
      const probeText = extraUserText || recent || "";
      const pdProbe = parseDirector(probeText);
      const diceProbe = parseDice(probeText);
      const dirPersistent = (stateMap.director && typeof stateMap.director.persistent === "string")
        ? stateMap.director.persistent
        : "";
      const sysBlocks = buildStageBlocks({
        toggles,
        directorImmediate: pdProbe.immediate,
        directorPersistent: dirPersistent,
        diceRolls: diceProbe,
        diceWho: me?.name || "You",
        worldState: stateMap.world || {},
        chessState: stateMap.chess || {},
        chessNote: ""
      });
      const stageTexts = (sysBlocks || []).map((b) => (b && b.content) || "").filter(Boolean);
      // Phase 7: minigame sessions live in the same stage-state store, so this
      // read already has the authoritative game state. It becomes a system
      // block, which the token budget never trims. The name comes from the
      // session itself, so no extra read is needed on the send path.
      const mgEntries = [];
      for (const k of Object.keys(stateMap)) {
        if (!isGameSessionKey(k)) continue;
        const gk = gameKeyOf(k);
        const sess = normalizeSession(stateMap[k]);
        mgEntries.push({ key: gk, session: sess, name: sess.name || gk });
      }
      stageBlocks = [...stageTexts, ...buildMinigameBlocks(mgEntries)];
    }
  } catch (e) {
    try { logWarn("E_STAGE_STATE", "stage inject skipped: " + (e?.message || e)); } catch { /* noop */ }
    stageBlocks = [];
  }
  const built = buildMessages({
    system: sysBase,
    jailbreak: preset?.prompts?.jailbreak || "",
    authorsNote: preset?.prompts?.authors_note || "",
    authorsNoteDepth: preset?.prompts?.authors_note_depth ?? 2,
    loreEntries: flatLore,
    activeLore: null,
    stageBlocks,
    recentText: recent,
    history,
    prefill: preset?.prompts?.prefill_enabled ? preset.prompts.prefill_text || "*" : null,
    reasoningStyle: preset?.prompts?.reasoning_style || "",
    macroCtx,
    budget: {
      limit: preset?.samplers?.context_window_limit ?? 8192,
      maxTokens: preset?.samplers?.max_tokens ?? 800
    }
  });
  // Phase 5: prompt-scoped regex scripts rewrite outgoing context only.
  try {
    const rx = await getRegexRules();
    if (rx.length) {
      const r = applyPromptMessages(built.messages, rx, ui.characterId);
      built.messages = r.messages;
      if (r.skipped.length) logWarn("E_REGEX_RULE", `skipped invalid pattern: ${r.skipped.join(", ")}`);
    }
  } catch {
    /* regex must never break the send path */
  }
  return { preset, provider, ch, me, chName: ch?.name || "Polyglot", meName: me?.name || "You", built };
}

// Streams provider+preset messages into a live shell. Resolves {content, reasoning}.
// opts.seedText: text that is already on screen (Continue) — the live
// renderer replays it through the same paragraph rules, so the bubble never
// blinks empty while the reply grows.
async function runStream(preset, provider, messages, shell, signal, opts = {}) {
  const t0 = Date.now();
  const tg = getToggles();
  const seedText = opts.seedText ? String(opts.seedText) : "";
  let acc = "";
  let accThink = "";
  // Live rendering is incremental (createLiveRenderer) and coalesced to one
  // paint per frame, so a fast token stream costs one small DOM write per
  // frame instead of one full markdown re-render per token.
  const live = tg.stream ? createLiveRenderer(shell.body) : null;
  if (live) {
    live.reset();
    if (seedText) live.push(seedText);
    live.draw();
  } else if (seedText) {
    shell.body.innerHTML = renderMsg(seedText);
  }
  let thinkAt = 0;
  const paint = frameOnce(() => {
    if (live) live.draw();
    // The thought trace is a secondary readout: 10Hz is plenty, and it keeps
    // estimateTokens() (O(len)) off the per-token path entirely.
    const now = Date.now();
    if (accThink && tg.thought && now - thinkAt >= 100) {
      thinkAt = now;
      shell.det.style.display = "";
      shell.tb.textContent = accThink;
      const secs = ((now - t0) / 1000).toFixed(1);
      shell.sum.textContent = `💭 Thought Trace (${secs}s • ~${estimateTokens(accThink)} tok) [Tap to view]`;
    }
    followTail();
  });
  const { content, reasoning } = await sendChat({
    provider: provider || undefined,
    preset,
    connection: preset?.connection,
    samplers: preset?.samplers,
    messages,
    signal,
    onContent: (t) => { acc += t; live?.push(t); paint(); },
    onReasoning: (t) => { accThink += t; paint(); },
    onNote: (n) => { try { logWarn("E_REASONING", n); } catch { /* notes never break send */ } }
  });
  paint.cancel();
  shell.body.innerHTML = renderMsg(seedText + (content || acc));
  if ((reasoning || accThink) && tg.thought) {
    shell.det.style.display = "";
    shell.tb.textContent = reasoning || accThink;
  }
  shell.det.open = false;
  followTail();
  return { content: content || acc, reasoning: reasoning || accThink };
}

function offlineEcho(text, who) {
  return `*considers your words* "Offline vault works — this reply is saved on-device." You said: ${text}`;
}

async function touchChatById(chatId, titleHint = "") {
  const chat = (await listChats()).find((c) => c.id === chatId);
  if (!chat) return;
  if (titleHint && (!chat.title || chat.title.startsWith("Chat "))) chat.title = titleHint.slice(0, 42);
  await touchChat(chat);
}

// Phase 6: deterministic stage pre-pass on the fresh user text. Never fatal.
async function runStagePrepass(chatId, userText) {
  try {
    const text = String(userText || "");
    if (!text.trim() || chatId == null) return;
    const [defs, states] = await Promise.all([listStages().catch(() => []), listStageStates(chatId).catch(() => [])]);
    const toggles = defaultStageToggles();
    for (const d of (defs || [])) {
      if (d && d.key && toggles[d.key] !== undefined) toggles[d.key] = d.enabled ? 1 : 0;
    }
    try {
      const all = await listChats();
      const cur = all.find((c) => c.id === chatId);
      if (cur && cur.stages && typeof cur.stages === "object") {
        const nt = normalizeToggles(cur.stages);
        for (const k of STAGE_KEYS) toggles[k] = nt[k];
      }
    } catch { /* optional override */ }
    const byKey = {};
    for (const s of (states || [])) {
      if (s && s.stage_key) byKey[s.stage_key] = s;
    }
    if (toggles.world) {
      const cur = normalizeWorld(byKey.world?.state);
      const upd = applyWorldCommand(text, cur);
      if (upd.changed) {
        await saveStageState(chatId, "world", upd.state, byKey.world?.settings || {});
        try { logInfo("E_STAGE_STATE", "world updated: " + (upd.reply || "ok").slice(0, 120)); } catch { /* noop */ }
      }
    }
    if (toggles.director) {
      const pd = parseDirector(text);
      if (pd.longterm.length) {
        const prev = (byKey.director?.state && typeof byKey.director.state.persistent === "string")
          ? byKey.director.state.persistent
          : "";
        const merged = (prev ? prev + "\n" : "") + pd.longterm.join("\n");
        await saveStageState(chatId, "director", { persistent: merged.slice(0, 2000) }, byKey.director?.settings || {});
      }
    }
    if (toggles.chess) {
      let cs = normalizeChess(byKey.chess?.state);
      const trig = parseChessTriggers(text);
      if (trig.wantsStart) {
        cs = startChessGame(cs.difficulty);
        await saveStageState(chatId, "chess", cs, byKey.chess?.settings || {});
        try { logInfo("E_STAGE_STATE", "chess started"); } catch { /* noop */ }
      } else if (trig.moves && trig.moves.length && cs.active) {
        for (const mv of trig.moves) {
          const r = playChessTurn(cs, mv.from, mv.to);
          if (r.ok) cs = r.state;
          else break;
        }
        await saveStageState(chatId, "chess", cs, byKey.chess?.settings || {});
      }
      if (trig.wantsForfeit && cs.active) {
        cs = forfeitChess(cs);
        await saveStageState(chatId, "chess", cs, byKey.chess?.settings || {});
      }
    }
  } catch (e) {
    try { logWarn("E_STAGE_STATE", "prepass skipped: " + (e?.message || e)); } catch { /* noop */ }
  }
}

// Persist [[persistent]] director notes found in an assistant reply. History untouched.
async function runStagePostpass(chatId, assistantText) {
  try {
    if (!assistantText || chatId == null) return;
    const pd = parseDirector(assistantText);
    if (!pd.longterm.length) return;
    const prev = await getStageState(chatId, "director").catch(() => null);
    const old = (prev && prev.state && typeof prev.state.persistent === "string") ? prev.state.persistent : "";
    const merged = (old ? old + "\n" : "") + pd.longterm.join("\n");
    await saveStageState(chatId, "director", { persistent: merged.slice(0, 2000) }, (prev && prev.settings) || {});
  } catch { /* never fatal */ }
}

// Fresh assistant reply for history rows (+ optional trailing user text already saved).
async function generateAssistant(chatId, pastRows, { groupId = null, titleHint = "" } = {}) {
  const { preset, provider, ch, chName, built } = await buildContext(pastRows);
  if (!presetModel(preset)) {
    const lastUser = [...pastRows].reverse().find((m) => m.role === "user");
    const reply = offlineEcho(lastUser?.content || "", chName);
    const id = await saveMessage({
      chat_id: chatId, role: "assistant", content: reply,
      parent_id: pastRows.length ? pastRows[pastRows.length - 1].id : null,
      swipe_group_id: groupId || `g${Date.now()}`, swipe_active: 1, timestamp: Date.now()
    });
    if (groupId) await applyActiveSibling(chatId, groupId, id);
    else await setLeaf(chatId, id);
    await touchChatById(chatId, titleHint);
    triggerHaptic(25);
    await refreshLibrary();
    await renderCurrentChat();
    return;
  }
  const shell = paintShell("assistant", chName, { avatar: ch?.avatar });
  document.body.classList.add("generating");
  aborter = new AbortController();
  try {
    const { content, reasoning } = await runStream(preset, provider, built.messages, shell, aborter.signal);
    if (!content && !reasoning) throw new Error("E_UI_SEND: empty reply from provider.");
    const gid = groupId || `g${Date.now()}`;
    const id = await saveMessage({
      chat_id: chatId, role: "assistant",
      content: content || "(thinking only — see trace)",
      parent_id: pastRows.length ? pastRows[pastRows.length - 1].id : null,
      reasoning_content: reasoning, swipe_group_id: gid,
      swipe_active: 1, timestamp: Date.now()
    });
    if (groupId) await applyActiveSibling(chatId, groupId, id);
    else await setLeaf(chatId, id);
    await runStagePostpass(chatId, content || "");
    await touchChatById(chatId, titleHint);
    triggerHaptic(25);
  } catch (e) {
    if (e?.name === "AbortError") {
      shell.div.remove();
      paintError("Stopped.");
    } else {
      logErr("E_UI_SEND", e.message);
      shell.div.remove();
      paintError(`Send failed: ${e.message}`);
    }
  } finally {
    aborter = null;
    document.body.classList.remove("generating");
    refreshDiag();
    if (ui.chatId === chatId) await renderCurrentChat({ keepScroll: true });
    await refreshLibrary();
  }
}

async function handleSend() {
  if (generating()) return;
  const ta = $("#input");
  const text = ta.value.trim();
  if (!text) return;
  triggerHaptic(10);
  ta.value = "";
  autogrow();
  const chatId = await ensureChat();
  const { chain } = await getChatChain(chatId);
  const parent = chain.length ? chain[chain.length - 1].id : null;
  const userId = await saveMessage({
    chat_id: chatId, role: "user", content: text, parent_id: parent, timestamp: Date.now()
  });
  // Move the leaf onto the new message: from here the chat lives on this
  // branch, the transcript follows it and the model sees it in context.
  await setLeaf(chatId, userId);
  await runStagePrepass(chatId, text);
  // Paint instantly (includes the new user message), then generate below it.
  await renderCurrentChat();
  // Minigame commands (/duel strike, /fortune focus ...) resolve before the
  // context is built, so the model sees the resulting game state as truth.
  // This runs after the paint so a slow game cannot freeze the composer.
  await runMinigamePrepass(chatId, text);
  const { chain: full } = await getChatChain(chatId);
  await generateAssistant(chatId, full, { titleHint: text });
}

async function handleRetry(item) {
  if (generating()) return;
  if (!item || (item.kind !== "group" && item.kind !== "solo")) return;
  triggerHaptic(10);
  const chatId = ui.chatId;
  const { chain } = await getChatChain(chatId);
  const sibs = item.kind === "group" ? item.msgs : [item.msg];
  const anchorId = (item.kind === "group" ? item.active?.id : item.msg.id) ?? sibs[0].id;
  const first = sibs[0];
  const groupId = item.kind === "group" ? item.groupId : `g${Date.now()}`;
  // Anchor on the variant that is actually on the path, otherwise the new
  // reply would hang off the wrong parent.
  const onPath = chain.find((m) => m.swipe_group_id === groupId) || chain.find((m) => m.id === anchorId);
  const pos = onPath ? chain.findIndex((m) => m.id === onPath.id) : -1;
  const history = pos === -1 ? chain : chain.slice(0, pos);
  if (item.kind === "solo") {
    await saveMessage({ ...first, swipe_group_id: groupId });
  }
  await generateAssistant(chatId, history, { groupId });
}

async function handleRetryFromUser(userMsg) {
  if (generating() || !userMsg) return;
  triggerHaptic(10);
  const chatId = ui.chatId;
  if (chatId == null) return;
  const { chain } = await getChatChain(chatId);
  const pos = chain.findIndex((m) => m.id === userMsg.id);
  const history = pos === -1 ? chain : chain.slice(0, pos + 1);
  // Reuse the swipe group of the reply we are replacing so both versions
  // stay one slot with two variants instead of forking a stray branch.
  const next = pos >= 0 ? chain[pos + 1] : null;
  const groupId = next && next.role === "assistant" && next.swipe_group_id != null
    ? next.swipe_group_id
    : `g${Date.now()}`;
  await generateAssistant(chatId, history, { groupId });
}

async function handleContinue() {
  if (generating()) return;
  const chatId = await ensureChat();
  const { chain } = await getChatChain(chatId);
  const rows = chain;
  if (!rows.length) return;
  const last = rows[rows.length - 1];
  triggerHaptic(10);
  if (last.role !== "assistant") {
    await generateAssistant(chatId, rows);
    return;
  }
  // Append to the last assistant message.
  const { preset, provider, ch, chName } = await buildContext(rows.slice(0, -1));
  if (!presetModel(preset)) {
    const more = " *(nods along, offline echo continues.)*";
    await saveMessage({ ...last, content: last.content + more });
    await renderCurrentChat();
    return;
  }
  // History keeps the partial reply as the final assistant message (no prefill).
  const ctx = await buildContext(rows);
  const shell = paintShell("assistant", chName, { avatar: ch?.avatar });
  // The existing partial reply stays on screen while it continues.
  document.body.classList.add("generating");
  aborter = new AbortController();
  try {
    const { content, reasoning } = await runStream(preset, provider, ctx.built.messages, shell, aborter.signal, { seedText: last.content });
    await saveMessage({
      ...last,
      content: last.content + (content || ""),
      reasoning_content: (last.reasoning_content || "") + (reasoning || "")
    });
    await touchChatById(chatId);
    triggerHaptic(25);
  } catch (e) {
    if (e?.name === "AbortError") {
      shell.div.remove();
      await renderCurrentChat();
    } else {
      logErr("E_UI_SEND", e.message);
      shell.div.remove();
      paintError(`Send failed: ${e.message}`);
    }
  } finally {
    aborter = null;
    document.body.classList.remove("generating");
    refreshDiag();
    if (ui.chatId === chatId) await renderCurrentChat({ keepScroll: true });
    await refreshLibrary();
  }
}

async function handleImpersonate() {
  if (generating()) return;
  const chatId = await ensureChat();
  const { chain } = await getChatChain(chatId);
  const rows = chain;
  const { preset, provider, me, meName } = await buildContext(rows);
  triggerHaptic(10);
  if (!presetModel(preset)) {
    const text = "*leans forward, offline echo as you.* \"No model set — open ⚙ and add a preset.\"";
    const id = await saveMessage({
      chat_id: chatId, role: "user", content: text,
      parent_id: rows.length ? rows[rows.length - 1].id : null, timestamp: Date.now()
    });
    await setLeaf(chatId, id);
    await touchChatById(chatId);
    await renderCurrentChat();
    await refreshLibrary();
    return;
  }
  const ctx = await buildContext(rows);
  // Steer the same pipeline into writing the user's next line.
  ctx.built.messages.push({
    role: "system",
    content: `Now write ${meName}'s next message in first person as ${meName}. Reply ONLY with that message, no narration about the task.`
  });
  const shell = paintShell("user", meName, { avatar: me?.avatar });
  document.body.classList.add("generating");
  aborter = new AbortController();
  try {
    const { content } = await runStream(preset, provider, ctx.built.messages, shell, aborter.signal);
    if (!content) throw new Error("E_UI_SEND: empty impersonation from provider.");
    const id = await saveMessage({
      chat_id: chatId, role: "user", content,
      parent_id: rows.length ? rows[rows.length - 1].id : null, timestamp: Date.now()
    });
    await setLeaf(chatId, id);
    await touchChatById(chatId);
    triggerHaptic(25);
  } catch (e) {
    if (e?.name === "AbortError") {
      shell.div.remove();
    } else {
      logErr("E_UI_SEND", e.message);
      shell.div.remove();
      paintError(`Send failed: ${e.message}`);
    }
  } finally {
    aborter = null;
    document.body.classList.remove("generating");
    refreshDiag();
    if (ui.chatId === chatId) await renderCurrentChat({ keepScroll: true });
    await refreshLibrary();
  }
}

// ---------- Vault ----------
function setVaultStatus(msg) {
  $("#vault-status").textContent = msg;
}

async function handleExport() {
  try {
    setVaultStatus("Preparing backup…");
    const includeKeys = $("#chk-keys").checked;
    const vault = await exportVaultToJSON({ includeKeys });
    const blob = new Blob([JSON.stringify(vault, null, 2)], { type: "application/json" });
    const day = new Date().toISOString().slice(0, 10);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `polyglot-vault-${day}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    setVaultStatus(includeKeys ? "Exported with keys — keep this file private." : "Exported without keys.");
    logInfo("E_UI_EXPORT", includeKeys ? "vault exported with keys" : "vault exported without keys");
  } catch (e) {
    logErr("E_UI_EXPORT", e.message);
    setVaultStatus(`Export failed: ${e.message}`);
  }
  refreshDiag();
}

async function handleImportFile(file) {
  try {
    setVaultStatus("Reading backup…");
    const text = await file.text();
    const data = JSON.parse(text);
    const res = await importVaultFromJSON(data, { merge: false });
    const dropped = (res && res.droppedGames) || [];
    if (dropped.length) {
      try { logWarn("E_GAME_CONTRACT", "vault contained " + dropped.length + " unsafe minigame(s), skipped: " + dropped.join("; ").slice(0, 300)); } catch { /* noop */ }
    }
    ui.characterId = null;
    ui.chatId = null;
    ui.personaId = null;
    ui.presetId = null;
    ui.providerId = null;
    persistUI();
    bumpRegexCache();
    await ensureSelection();
    await refreshLibrary();
    await refreshPresets();
    await refreshProviders();
    updateComboLabels();
    await renderCurrentChat();
    setVaultStatus("Import complete.");
    logInfo("E_UI_IMPORT", "vault import complete");
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    setVaultStatus(`Import failed: ${e.message}`);
  }
  refreshDiag();
}

// ---------- Per-chat export/import ----------
async function handleExportChat() {
  try {
    if (ui.chatId == null) throw new Error("E_UI_EXPORT: no chat selected.");
    const [chars, chats, rows] = await Promise.all([
      getCharacters(), listChats(), listMessages(ui.chatId)
    ]);
    const chat = chats.find((c) => c.id === ui.chatId);
    const ch = chars.find((c) => c.id === chat.character_id);
    const data = {
      app: "Polyglot", kind: "chat", version: 1,
      exported_at: new Date().toISOString(),
      character: ch, chat, messages: rows
    };
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `polyglot-chat-${(chat.title || chat.id).toString().replace(/[^\w-]+/g, "_")}.json`;
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  } catch (e) {
    logErr("E_UI_EXPORT", e.message);
    window.alert(`Chat export failed: ${e.message}`);
  }
  refreshDiag();
}

async function handleImportChatFile(file) {
  try {
    const data = JSON.parse(await file.text());
    if (!data || data.kind !== "chat" || !Array.isArray(data.messages)) {
      throw new Error("E_UI_IMPORT: not a Polyglot chat file.");
    }
    let charId = null;
    if (data.character?.name) {
      const chars = await getCharacters();
      const hit = chars.find((c) => c.name === data.character.name);
      if (hit) charId = hit.id;
      else {
        charId = await saveCharacter({
          name: data.character.name,
          description: data.character.description || "",
          personality: data.character.personality || "",
          scenario: data.character.scenario || "",
          first_mes: data.character.first_mes || "",
          mes_example: data.character.mes_example || "",
          alternate_greetings: data.character.alternate_greetings || [],
          system_prompt: data.character.system_prompt || "",
          avatar: data.character.avatar || null
        });
      }
    } else {
      await ensureChat();
      charId = ui.characterId;
    }
    const chatId = await saveChat({
      character_id: charId,
      persona_id: ui.personaId,
      title: (data.chat?.title || "Imported chat") + ""
    });
    const sorted = [...data.messages].sort((a, b) =>
      (a.timestamp - b.timestamp) || ((a.id || 0) - (b.id || 0)));
    // Import mints fresh IDs, so remap old parent links (branch structure
    // survives; unknown parents fall back to linear order on render).
    const idMap = new Map();
    const saved = [];
    for (const m of sorted) {
      const rec = {
        chat_id: chatId,
        role: m.role === "assistant" ? "assistant" : "user",
        content: String(m.content ?? ""),
        reasoning_content: m.reasoning_content || "",
        swipe_group_id: m.swipe_group_id || null,
        swipe_active: m.swipe_active === 1 ? 1 : 0,
        parent_id: null,
        timestamp: Number(m.timestamp) || Date.now()
      };
      const nid = await saveMessage(rec);
      if (m.id != null) idMap.set(m.id, nid);
      saved.push({ ...rec, id: nid, oldParent: m.parent_id ?? null });
    }
    for (const s of saved) {
      if (s.oldParent != null && idMap.has(s.oldParent)) {
        const { oldParent, ...rest } = s;
        void oldParent;
        await saveMessage({ ...rest, parent_id: idMap.get(s.oldParent) });
      }
    }
    if (data.chat?.active_leaf_id != null && idMap.has(data.chat.active_leaf_id)) {
      const chats = await listChats();
      const chat = chats.find((c) => c.id === chatId);
      if (chat) await saveChat({ ...chat, active_leaf_id: idMap.get(data.chat.active_leaf_id) });
    }
    ui.characterId = charId;
    ui.chatId = chatId;
    persistUI();
    await ensureSelection();
    await refreshLibrary();
    await renderCurrentChat();
    closeDrawers();
    logInfo("E_UI_IMPORT", `chat imported (${sorted.length} messages)`);
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    window.alert(`Chat import failed: ${e.message}`);
  }
  refreshDiag();
}

async function handlePresetImportFile(file) {
  const setImportStatus = (msg) => {
    const el = $("#presets-status");
    if (el) el.textContent = msg;
  };
  try {
    const data = JSON.parse(await file.text());
    const rows = Array.isArray(data) ? data : [data];
    let lastId = null;
    let stCount = 0;
    let plainCount = 0;
    let stSummary = "";
    for (const p of rows) {
      if (!p || typeof p !== "object") continue;
      // SillyTavern prompt presets (prompts array + prompt_order) map onto
      // Polyglot's system / author's-note / sampler fields. Imported as a new
      // preset; the provider and API key stay entirely separate.
      if (isSillyTavernPreset(p)) {
        const conv = convertSillyTavernPreset(p, file.name || "");
        lastId = await savePreset({
          name: conv.preset.name,
          model: conv.preset.model,
          model_meta: null,
          reasoning_mode: conv.preset.reasoning_mode,
          reasoning_value: conv.preset.reasoning_value,
          reasoning_budget: conv.preset.reasoning_budget,
          reasoning_kwargs: conv.preset.reasoning_kwargs,
          reasoning_modes: null,
          agentic_format: conv.preset.agentic_format,
          samplers: { ...DEFAULT_SAMPLERS, ...conv.preset.samplers },
          prompts: { ...DEFAULT_PROMPTS, ...conv.preset.prompts }
        });
        stCount++;
        stSummary = `${conv.preset.name}: ${conv.stats.systemBlocks} system block${conv.stats.systemBlocks === 1 ? "" : "s"}, ${conv.stats.noteBlocks} depth note${conv.stats.noteBlocks === 1 ? "" : "s"}, ${conv.stats.droppedBlocks} disabled block${conv.stats.droppedBlocks === 1 ? "" : "s"} skipped`;
        continue;
      }
      const { id, ...rest } = p;
      void id;
      // Accept v1.5 model presets and legacy v1.4 presets with connection.*.
      const legacy = rest.connection || {};
      const importedMeta = rest.model_meta && typeof rest.model_meta === "object"
        ? normalizeModelCatalog([rest.model_meta])[0] || null
        : null;
      lastId = await savePreset({
        name: String(rest.name || legacy.label || "Imported preset"),
        model: String(rest.model ?? legacy.model ?? ""),
        model_meta: importedMeta,
        reasoning_strategy: rest.reasoning_strategy || legacy.reasoning_strategy || "none",
        reasoning_effort: rest.reasoning_effort || legacy.reasoning_effort || "medium",
        thinking_budget: rest.thinking_budget ?? legacy.thinking_budget ?? 2048,
        reasoning_mode: rest.reasoning_mode || "",
        reasoning_value: rest.reasoning_value ?? "",
        reasoning_budget: rest.reasoning_budget ?? rest.thinking_budget ?? legacy.thinking_budget ?? 2048,
        reasoning_kwargs: rest.reasoning_kwargs ?? "",
        reasoning_modes: rest.reasoning_modes ?? null,
        agentic_format: rest.agentic_format || "auto",
        samplers: { ...DEFAULT_SAMPLERS, ...(rest.samplers || {}) },
        prompts: { ...DEFAULT_PROMPTS, ...(rest.prompts || {}) }
      });
      plainCount++;
      // If the file still carries a provider, import it too (once per base_url).
      if (legacy.base_url) {
        const existing = await listProviders();
        const hit = existing.some((x) => (x.base_url || "") === legacy.base_url && (x.proxy_url || "") === (legacy.proxy_url || ""));
        if (!hit) {
          await saveProvider({
            name: String(legacy.label || rest.name || "Imported provider"),
            base_url: legacy.base_url,
            api_key: legacy.api_key || "",
            use_proxy: legacy.use_proxy ? 1 : 0,
            proxy_url: legacy.proxy_url || ""
          });
        }
      }
    }
    if (lastId != null) {
      ui.presetId = lastId;
      persistUI();
    }
    await refreshPresets();
    await refreshProviders();
    await renderPresetCards();
    updateComboLabels();
    if (stCount) {
      const msg = stSummary || "SillyTavern preset converted";
      setImportStatus(`Imported ${stCount} SillyTavern preset${stCount === 1 ? "" : "s"} — ${msg}. Pick it in the editor's list; set a model + provider to send.`);
      setPresetStatus("Imported. Model is empty until you choose one for your provider.");
    } else {
      setImportStatus(`Imported ${plainCount} preset${plainCount === 1 ? "" : "s"}.`);
    }
    logInfo("E_UI_IMPORT", `preset imported (${rows.length}, st=${stCount})`);
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    const hint = /JSON/i.test(e?.message || "") || e instanceof SyntaxError
      ? " (is the file complete? A truncated download is not valid JSON)"
      : "";
    setImportStatus(`Preset import failed: ${e.message}${hint}`);
    window.alert(`Preset import failed: ${e.message}${hint}`);
  }
  refreshDiag();
}

async function handleBookImportFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const rows = Array.isArray(data) ? data : (data.entries ? [data] : (data.books || []));
    if (!rows.length) throw new Error("E_UI_IMPORT: not a Polyglot lorebook file.");
    for (const b of rows) {
      const selVal = $("#books-char-filter")?.value;
      await saveLorebook({
        character_id: (selVal && selVal !== "all" ? Number(selVal) : null) ?? (b.character_id ?? null),
        name: String(b.name || "Imported book"),
        entries: Array.isArray(b.entries) ? b.entries : []
      });
    }
    await renderBooksView();
    logInfo("E_UI_IMPORT", `book imported (${rows.length})`);
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    window.alert(`Book import failed: ${e.message}`);
  }
  refreshDiag();
}

// ---------- Character editor + card import ----------
function openPersonaEditor(id = null) {
  edPersonaId = id;
  $("#persona-title").textContent = id == null ? "New persona" : "Edit persona";
  $("#pe-name").value = "";
  $("#pe-desc").value = "";
  $("#persona-status").textContent = "";
  if (id != null) {
    listPersonas().then((all) => {
      const p = all.find((x) => x.id === id);
      if (!p || edPersonaId !== id) return;
      $("#pe-name").value = p.name || "";
      $("#pe-desc").value = p.description || "";
    });
  }
  $("#persona-modal").hidden = false;
}

function closePersonaEditor() {
  $("#persona-modal").hidden = true;
  edPersonaId = null;
}

async function savePersonaEditor() {
  const name = $("#pe-name").value.trim();
  const description = $("#pe-desc").value.trim();
  if (!name) {
    $("#persona-status").textContent = "Name is required.";
    return;
  }
  try {
    let id = edPersonaId;
    if (id == null) {
      id = await savePersona({ name, description });
    } else {
      const all = await listPersonas();
      const prev = all.find((x) => x.id === id) || {};
      await savePersona({ ...prev, name, description, id });
    }
    ui.personaId = id;
    persistUI();
    await ensureSelection();
    await refreshLibrary();
    await renderCurrentChat();
    closePersonaEditor();
    logInfo("E_UI_PERSONA", `persona saved (${name})`);
  } catch (e) {
    logErr("E_UI_PERSONA", e.message);
    $("#persona-status").textContent = `Save failed: ${e.message}`;
  }
  refreshDiag();
}
function setCardStatus(msg) {
  $("#card-status").textContent = msg;
  // The drawer status is invisible when importing from the Characters tab or
  // the character editor modal, so mirror it there too.
  const cs = $("#char-status");
  if (cs) cs.textContent = msg;
}

function setCharStatus(msg) {
  $("#char-status").textContent = msg;
}

function renderEditorLore() {
  const box = $("#ch-lore-list");
  box.innerHTML = "";
  if (!edLore.length) {
    box.innerHTML = '<div class="status">No lorebook entries.</div>';
    return;
  }
  edLore.forEach((e, i) => {
    const row = document.createElement("div");
    row.className = "row";
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = `${(e.keys || []).join(", ")} — ${String(e.content).slice(0, 60)}`;
    const x = document.createElement("button");
    x.className = "x";
    x.textContent = "×";
    x.setAttribute("aria-label", "Delete entry");
    x.addEventListener("click", () => {
      edLore.splice(i, 1);
      renderEditorLore();
    });
    row.append(nm, x);
    box.append(row);
  });
}

function renderEditorAlts() {
  const box = $("#ch-alts-list");
  if (!box) return;
  box.innerHTML = "";
  if (!edAlts.length) {
    box.innerHTML = '<div class="status">No alternate openings — new chats start with the first message.</div>';
    return;
  }
  edAlts.forEach((s, i) => {
    const wrap = document.createElement("div");
    wrap.className = "altrow";
    const lab = document.createElement("span");
    lab.className = "nm";
    lab.textContent = `Alternate ${i + 1}`;
    const ta = document.createElement("textarea");
    ta.rows = 2;
    ta.value = s;
    ta.setAttribute("aria-label", `Alternate opening ${i + 1}`);
    ta.addEventListener("input", () => { edAlts[i] = ta.value; });
    const x = document.createElement("button");
    x.className = "x";
    x.type = "button";
    x.textContent = "×";
    x.setAttribute("aria-label", "Delete alternate");
    x.addEventListener("click", () => {
      edAlts.splice(i, 1);
      renderEditorAlts();
    });
    wrap.append(lab, ta, x);
    box.append(wrap);
  });
}

function openCharEditor(charId = null, prefill = null) {
  edId = charId;
  edAvatar = prefill?.avatar ?? null;
  edLore = (prefill?.loreEntries || []).map((e) => ({
    keys: Array.isArray(e.keys) ? e.keys : [],
    content: e.content || "",
    enabled: e.enabled !== false,
    insertion_order: e.insertion_order ?? 0
  }));
  // Alternate starters + extra card metadata ride the same draft so an
  // import survives review → Save (edits merge over the stored record).
  edAlts = [...(prefill?.character?.alternate_greetings || [])];
  edExtra = {
    creator_notes: prefill?.character?.creator_notes || "",
    tags: prefill?.character?.tags || [],
    character_version: prefill?.character?.character_version || ""
  };
  $("#ch-title").textContent = charId == null ? "New character" : "Edit character";
  const fill = async () => {
    if (prefill?.character) {
      const c = prefill.character;
      $("#ch-name").value = c.name || "";
      $("#ch-desc").value = c.description || "";
      $("#ch-pers").value = c.personality || "";
      $("#ch-scen").value = c.scenario || "";
      $("#ch-first").value = c.first_mes || "";
      $("#ch-example").value = c.mes_example || "";
      $("#ch-sys").value = c.system_prompt || "";
    } else if (charId != null) {
      const chars = await getCharacters();
      const c = chars.find((x) => x.id === charId);
      if (!c) return;
      edAvatar = c.avatar || null;
      $("#ch-name").value = c.name || "";
      $("#ch-desc").value = c.description || "";
      $("#ch-pers").value = c.personality || "";
      $("#ch-scen").value = c.scenario || "";
      $("#ch-first").value = c.first_mes || "";
      $("#ch-example").value = c.mes_example || "";
      $("#ch-sys").value = c.system_prompt || "";
      edAlts = [...(c.alternate_greetings || [])];
      edExtra = {
        creator_notes: c.creator_notes || "",
        tags: c.tags || [],
        character_version: c.character_version || ""
      };
      const books = await listLorebooks(charId);
      edLore = [];
      books.forEach((b) => {
        (b.entries || []).forEach((e) => edLore.push({
          keys: e.keys || [], content: e.content || "",
          enabled: e.enabled !== false, insertion_order: e.insertion_order ?? edLore.length
        }));
      });
    } else {
      $("#ch-name").value = "";
      $("#ch-desc").value = "";
      $("#ch-pers").value = "";
      $("#ch-scen").value = "";
      $("#ch-first").value = "";
      $("#ch-example").value = "";
      $("#ch-sys").value = "";
    }
    const img = $("#ch-avatar");
    if (edAvatar) {
      img.src = edAvatar;
      img.style.display = "";
    } else {
      img.removeAttribute("src");
      img.style.display = "none";
    }
    renderEditorLore();
    renderEditorAlts();
    setCharStatus(prefill?.note || "");
  };
  fill();
  $("#char-modal").hidden = false;
}

function closeCharEditor() {
  $("#char-modal").hidden = true;
}

async function saveCharEditor() {
  try {
    const rec = {
      name: $("#ch-name").value.trim() || "Untitled",
      description: $("#ch-desc").value,
      personality: $("#ch-pers").value,
      scenario: $("#ch-scen").value,
      first_mes: $("#ch-first").value,
      mes_example: $("#ch-example").value,
      system_prompt: $("#ch-sys").value,
      alternate_greetings: edAlts.map((s) => String(s)).filter((s) => s.trim()),
      ...edExtra,
      avatar: edAvatar
    };
    let id = edId;
    if (id == null) id = await saveCharacter(rec);
    else {
      const chars = await getCharacters();
      const prev = chars.find((x) => x.id === id) || {};
      await saveCharacter({ ...prev, ...rec, id });
    }
    if (edLore.length) {
      await saveLorebook({ character_id: id, name: "Character book", entries: edLore });
    }
    ui.characterId = id;
    ui.chatId = null;
    persistUI();
    await ensureSelection();
    await refreshLibrary();
    await renderCurrentChat();
    closeCharEditor();
    closeDrawers();
    logInfo("E_UI_IMPORT", `character saved (${rec.name})`);
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    setCharStatus(`Save failed: ${e.message}`);
  }
  refreshDiag();
}

// One-line import receipt: which core fields landed, so a bad scrape is
// visible immediately instead of surfacing mid-chat.
function importReport(kind, norm) {
  const c = norm.character || {};
  const core = ["name", "description", "personality", "scenario", "first_mes", "mes_example"];
  const filled = core.filter((k) => c[k] && String(c[k]).trim()).length;
  const bits = [`${filled}/${core.length} sections`];
  if ((c.alternate_greetings || []).length) bits.push(`${c.alternate_greetings.length} alternate opening${c.alternate_greetings.length === 1 ? "" : "s"}`);
  if ((norm.loreEntries || []).length) bits.push(`${norm.loreEntries.length} lore entries`);
  if (c.system_prompt && String(c.system_prompt).trim()) bits.push("system prompt");
  return `Imported ${kind} (${bits.join(" · ")}).`;
}

// Shared card-file reader: returns {norm, kind} or throws. WebP-only files
// carry no embed, so they come back as a name + avatar shell.
async function parseCardFile(file) {
  const name = file.name.toLowerCase();
  let avatar = null;
  try {
    if (file.type.startsWith("image/")) avatar = await fileToAvatarDataURL(file);
  } catch (e) {
    logWarn("E_IMG_AVATAR", e.message);
  }
  if (name.endsWith(".json")) {
    const { data, kind } = parseCharacterJSON(await file.text());
    const norm = normalizeCharacter(data);
    norm.avatar = avatar;
    return { norm, kind };
  }
  if (name.endsWith(".webp") && file.type === "image/webp") {
    return {
      norm: {
        character: { name: file.name.replace(/\.webp$/i, "") },
        loreEntries: [],
        avatar
      },
      kind: "webp-avatar"
    };
  }
  const buf = await file.arrayBuffer();
  const { data, kind } = await parsePNGCard(buf);
  const norm = normalizeCharacter(data);
  norm.avatar = avatar;
  return { norm, kind };
}

async function handleCardFile(file) {
  try {
    setCardStatus("Reading card…");
    const { norm, kind } = await parseCardFile(file);
    if (kind === "webp-avatar") {
      setCardStatus("WebP holds no embed — set fields manually or import its JSON.");
      openCharEditor(null, {
        ...norm,
        note: "E_CARD_NONE: WebP image loaded as avatar only; paste fields or import JSON."
      });
      return;
    }
    const rep = importReport(kind, norm);
    setCardStatus(`${rep} Review below, then Save.`);
    openCharEditor(null, { ...norm, note: `${rep} Review the text, then Save character.` });
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    setCardStatus(`Import failed: ${e.message}`);
  }
  refreshDiag();
}

// Bulk import: two or more files are saved directly (no per-card review),
// with progress in the import status and a saved/failed summary at the end.
// Nameless cards fall back to their filename so nothing is silently skipped.
async function handleCardFiles(files) {
  if (!files.length) return;
  if (files.length === 1) {
    await handleCardFile(files[0]);
    return;
  }
  let ok = 0;
  const failed = [];
  for (let i = 0; i < files.length; i++) {
    const f = files[i];
    setCardStatus(`Importing ${i + 1}/${files.length}: ${f.name}…`);
    try {
      const { norm } = await parseCardFile(f);
      const c = { ...(norm.character || {}) };
      if (!c.name || !String(c.name).trim()) c.name = f.name.replace(/\.(png|json|webp)$/i, "");
      const id = await saveCharacter({ ...c, avatar: norm.avatar ?? null });
      if ((norm.loreEntries || []).length) {
        await saveLorebook({ character_id: id, name: "Character book", entries: norm.loreEntries });
      }
      ok++;
    } catch (e) {
      logErr("E_UI_IMPORT", `${f.name}: ${e.message}`);
      failed.push(`${f.name} (${e.message})`);
    }
  }
  await refreshLibrary();
  showView("chars");
  const summary = failed.length
    ? `Bulk import: ${ok} saved, ${failed.length} failed: ${failed.join("; ")}`
    : `Bulk import: ${ok} character${ok === 1 ? "" : "s"} saved.`;
  setCardStatus(summary);
  logInfo("E_UI_IMPORT", summary);
  refreshDiag();
}

// ---------- Shell plumbing ----------
// Modern Safari/Chrome can size a textarea to its content natively
// (field-sizing: content) — that removes ALL per-keystroke layout work.
// Older engines fall back to the measured path below.
const FIELD_SIZING = (() => {
  try {
    return typeof CSS !== "undefined" && !!CSS.supports && CSS.supports("field-sizing", "content");
  } catch {
    return false;
  }
})();

let autogrowKey = "";
function autogrow() {
  const ta = $("#input");
  if (!ta) return;
  if (FIELD_SIZING) {
    // The browser owns the height — drop any stale inline height.
    if (ta.style.height) ta.style.height = "";
    return;
  }
  const key = ta.value.length + ":" + window.innerHeight;
  if (key === autogrowKey) return;
  autogrowKey = key;
  const prev = ta.style.height;
  ta.style.height = "auto";
  const h = Math.min(ta.scrollHeight, window.innerHeight * 0.38) + "px";
  // Only write when the height actually moved: the second write is what
  // forces the extra layout pass.
  if (h !== prev) ta.style.height = h;
  else ta.style.height = prev;
}

function openDrawer(id) {
  if (id === "drawer-right") refreshDiag();
  $(`#${id}`).classList.add("open");
  $("#backdrop").classList.add("show");
}
function closeDrawers() {
  document.querySelectorAll(".drawer.open").forEach((d) => d.classList.remove("open"));
  $("#backdrop").classList.remove("show");
}

function trackKeyboard() {
  if (!window.visualViewport) return;
  let last = -1;
  const apply = () => {
    const gap = Math.max(0, Math.round(window.innerHeight - window.visualViewport.height));
    if (gap === last) return;
    last = gap;
    document.documentElement.style.setProperty("--kb-offset", `${gap}px`);
  };
  // iOS fires resize AND scroll continuously while the keyboard animates.
  // Every write to --kb-offset invalidates style for the whole document, so
  // batch to one write per frame and skip writes that change nothing.
  const set = frameOnce(apply);
  window.visualViewport.addEventListener("resize", set);
  window.visualViewport.addEventListener("scroll", set);
  apply();
}

function registerSW() {
  if (!("serviceWorker" in navigator)) return;
  const start = async () => {
    try {
      const reg = await navigator.serviceWorker.register("./sw.js", { scope: "./" });
      const showBanner = () => $("#update-banner").classList.add("show");
      if (reg.waiting && navigator.serviceWorker.controller) showBanner();
      reg.addEventListener("updatefound", () => {
        const nw = reg.installing;
        if (!nw) return;
        nw.addEventListener("statechange", () => {
          if (nw.state === "installed" && navigator.serviceWorker.controller) showBanner();
        });
      });
      $("#reload-btn").addEventListener("click", () => window.location.reload());
    } catch {
      /* Offline file:// preview or private mode — app still works, no updates. */
    }
  };
  // init() awaits IndexedDB before wiring, so `load` may already have fired.
  // Listen only while it is still pending; otherwise register immediately.
  if (document.readyState === "complete") start();
  else window.addEventListener("load", start, { once: true });
}

async function copyDiagReport() {
  try {
    const text = diagReport(APP_VERSION);
    if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(text);
    else {
      const ta = document.createElement("textarea");
      ta.value = text;
      document.body.append(ta);
      ta.select();
      document.execCommand("copy");
      ta.remove();
    }
    diagNote("Report copied — paste it to your assistant for patch help.");
  } catch (e) {
    logErr("E_UI_EXPORT", e.message);
    diagNote(`Copy failed: ${e.message}`);
  }
  refreshDiag();
}

// ---------- Phase 4: top-tab router + centered views ----------
let view = localStorage.getItem("polyglot.view") || "home";
let detailCharId = Number(localStorage.getItem("polyglot.detailChar")) || null;

// Per-view render signatures. A view is only rebuilt when the data behind it
// actually changed, so hopping between tabs no longer re-reads IndexedDB and
// re-creates the whole DOM (and re-decodes every avatar) on every tap.
const viewSig = {};
function viewSignature(name) {
  const rev = getRev();
  if (name === "chat") return `${rev}:${ui.chatId}:${ui.characterId}`;
  if (name === "detail") return `${rev}:${detailCharId}`;
  return `${rev}`;
}
// Mark a view as freshly rendered for the current data.
function markViewFresh(name) {
  viewSig[name] = viewSignature(name);
}
function viewIsFresh(name) {
  return viewSig[name] === viewSignature(name);
}

function showView(name) {
  view = name;
  localStorage.setItem("polyglot.view", name);
  document.querySelectorAll("#tabs button").forEach((b) => {
    const on = b.dataset.view === name || (name === "detail" && b.dataset.view === "chars");
    b.classList.toggle("active", on);
    b.setAttribute("aria-selected", on ? "true" : "false");
    if (on && typeof b.scrollIntoView === "function") {
      // Keep the active tab on screen in the horizontal mobile scroller.
      try { b.scrollIntoView({ inline: "center", block: "nearest", behavior: "smooth" }); } catch { /* noop */ }
    }
  });
  const inChat = name === "chat";
  const chatArea = $("#chat-area");
  if (chatArea) chatArea.style.display = inChat ? "" : "none";
  else $("#chat").style.display = inChat ? "" : "none";
  $("#composer").style.display = inChat ? "" : "none";
  // Hide the bar with display (not `hidden`) so its own `hidden` state —
  // owned by renderBranchbar() — survives a tab round-trip. Setting
  // `hidden = true` here used to make the Graph button vanish for good
  // after visiting any other tab until the chat re-rendered.
  const bb = $("#branchbar");
  if (bb) bb.style.display = inChat ? "" : "none";
  $("#views").style.display = inChat ? "none" : "";
  for (const v of ["home", "chars", "detail", "presets", "books", "regex", "stages", "games", "forge"]) {
    const el = $(`#view-${v}`);
    if (el) el.hidden = name !== v;
  }
  // The forge panel streams live agent output, so it always re-renders.
  const fresh = name === "forge" ? false : viewIsFresh(name);
  if (name === "home" && !fresh) refreshHome();
  if (name === "chars" && !fresh) renderCharsView();
  if (name === "detail" && !fresh) renderDetailView();
  if (name === "presets" && !fresh) { renderPresetCards(); renderProviderCards(); }
  if (name === "books" && !fresh) renderBooksView();
  if (name === "regex" && !fresh) renderRegexView();
  if (name === "stages" && !fresh) renderStagesView();
  if (name === "games") {
    // The games panel keeps its sandboxed frames alive across tab switches,
    // so it is refreshed in place rather than rebuilt.
    if (gamesPanelBuilt) refreshGamesPanel();
    else renderGamesView();
  }
  if (name === "forge") renderForgeView();
  if (name === "chat") {
    if (!fresh) renderCurrentChat();
    window.setTimeout(autogrow, 0);
  }
}

async function openChat(chatId, characterId) {
  ui.characterId = characterId;
  ui.chatId = chatId;
  persistUI();
  await ensureSelection();
  await refreshLibrary();
  await renderCurrentChat();
  showView("chat");
  closeDrawers();
}

async function openDetail(charId) {
  detailCharId = charId;
  localStorage.setItem("polyglot.detailChar", String(charId));
  ui.characterId = charId;
  persistUI();
  showView("detail");
}

function avatarImg(src, cls = "av") {
  const img = document.createElement("img");
  img.className = cls;
  img.alt = "";
  // Avatars are base64 blobs; decode them off the critical path and let the
  // browser skip anything scrolled out of view.
  img.decoding = "async";
  img.loading = "lazy";
  if (src) img.src = src;
  else img.style.visibility = "hidden";
  return img;
}

// Avatar or an initial badge. Cards without art used to leave an empty
// 40-56px hole before the name; the badge keeps the grid aligned and gives
// every character a recognizable mark.
function avatarNode(src, name, cls = "av") {
  if (src) return avatarImg(src, cls);
  const badge = document.createElement("span");
  badge.className = cls + " av-initial";
  badge.textContent = initialOf(name);
  badge.setAttribute("aria-hidden", "true");
  return badge;
}

async function refreshHome() {
  const grid = $("#recent-grid");
  if (!grid) return;
  grid.innerHTML = "";
  const [chats, chars] = await Promise.all([listChats(), getCharacters()]);
  const byChar = new Map(chars.map((c) => [c.id, c]));
  const sorted = [...chats].sort((a, b) => b.updated_at - a.updated_at).slice(0, 8);
  if (!sorted.length) {
    grid.innerHTML = `<div class="card wide empty-card"><strong>No conversations yet</strong><span class="csub">Create a character, then start chatting — everything stays on-device.</span></div>`;
    markViewFresh("home");
    return;
  }
  for (const h of sorted) {
    const ch = byChar.get(h.character_id);
    const card = document.createElement("div");
    card.className = "card";
    card.setAttribute("role", "button");
    card.tabIndex = 0;
    const row = document.createElement("div");
    row.className = "crow";
    row.append(avatarNode(ch?.avatar, ch?.name || h.title || "Chat"));
    const tx = document.createElement("div");
    tx.style.minWidth = "0";
    const t = document.createElement("div");
    t.className = "ctitle";
    t.textContent = h.title || ch?.name || `Chat ${h.id}`;
    const s = document.createElement("div");
    s.className = "csub";
    s.textContent = `${ch?.name || "Chat"} • ${timeAgo(h.updated_at)}`;
    tx.append(t, s);
    const go = document.createElement("span");
    go.className = "go";
    go.textContent = "→";
    row.append(tx, go);
    card.append(row);
    const go2 = () => openChat(h.id, h.character_id);
    card.addEventListener("click", go2);
    card.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") {
        e.preventDefault();
        go2();
      }
    });
    grid.append(card);
  }
  markViewFresh("home");
}

async function renderCharsView() {
  const q = ($("#chars-search")?.value || "").trim().toLowerCase();
  const sort = $("#chars-sort")?.value || "modified";
  const chars = await getCharacters();
  let list = chars.filter((c) =>
    !q || (c.name || "").toLowerCase().includes(q) ||
    (c.description || "").toLowerCase().includes(q));
  const byMod = (a, b) => (b.updated_at || b.created_at || 0) - (a.updated_at || a.created_at || 0);
  if (sort === "name") list.sort((a, b) => (a.name || "").localeCompare(b.name || ""));
  else if (sort === "favorites") list.sort((a, b) => (b.favorite || 0) - (a.favorite || 0) || byMod(a, b));
  else list.sort(byMod);
  const favs = list.filter((c) => c.favorite);
  const rest = list;
  const paint = (box, rows, showFavState) => {
    box.innerHTML = "";
    if (!rows.length) {
      box.innerHTML = `<div class="status">None.</div>`;
      return;
    }
    for (const c of rows) {
      const row = document.createElement("div");
      row.className = "row" + (c.id === ui.characterId ? " active" : "");
      row.append(avatarNode(c.avatar, c.name));
      const nm = document.createElement("span");
      nm.className = "nm";
      nm.style.cursor = "pointer";
      nm.textContent = c.name + (showFavState && c.favorite ? " ★" : "");
      nm.title = c.description ? c.description.slice(0, 120) : "Open";
      nm.addEventListener("click", () => openDetail(c.id));
      row.append(nm);
      const icons = document.createElement("span");
      icons.className = "iconrow";
      const fav = document.createElement("button");
      fav.textContent = c.favorite ? "★" : "☆";
      fav.title = "Toggle favorite";
      fav.setAttribute("aria-label", "Toggle favorite");
      fav.addEventListener("click", async (e) => {
        e.stopPropagation();
        await saveCharacter({ ...c, favorite: c.favorite ? 0 : 1, id: c.id });
        await refreshLibrary();
        await renderCharsView();
        await refreshHome();
      });
      const ed = document.createElement("button");
      ed.textContent = "⋯";
      ed.title = "Edit character";
      ed.setAttribute("aria-label", "Edit character");
      ed.addEventListener("click", (e) => {
        e.stopPropagation();
        openCharEditor(c.id);
      });
      icons.append(fav, ed);
      row.append(icons);
      box.append(row);
    }
  };
  paint($("#chars-fav-list"), favs, false);
  paint($("#chars-list"), rest, true);
  markViewFresh("chars");
}

async function renderDetailView() {
  const chars = await getCharacters();
  const c = chars.find((x) => x.id === detailCharId) || chars.find((x) => x.id === ui.characterId);
  if (!c) {
    $("#detail-name").textContent = "No character yet";
    $("#detail-sub").textContent = "Create one to start.";
    $("#detail-chat-list").innerHTML = "";
    markViewFresh("detail");
    return;
  }
  detailCharId = c.id;
  localStorage.setItem("polyglot.detailChar", String(c.id));
  const av = $("#detail-avatar");
  const avInit = $("#detail-av-initial");
  if (c.avatar) {
    av.src = c.avatar;
    av.style.visibility = "";
    av.hidden = false;
    if (avInit) avInit.hidden = true;
  } else {
    av.removeAttribute("src");
    av.style.visibility = "hidden";
    av.hidden = true;
    if (avInit) {
      avInit.textContent = initialOf(c.name);
      avInit.hidden = false;
    }
  }
  $("#detail-name").textContent = c.name;
  $("#detail-sub").textContent = (c.description || "").slice(0, 140);
  const chats = await listChats(c.id);
  const box = $("#detail-chat-list");
  box.innerHTML = "";
  const sorted = [...chats].sort((a, b) => b.updated_at - a.updated_at);
  if (!sorted.length) box.innerHTML = `<div class="status">No chats yet — start one above.</div>`;
  for (const h of sorted) {
    const row = document.createElement("div");
    row.className = "row" + (h.id === ui.chatId ? " active" : "");
    row.append(avatarNode(c.avatar, c.name));
    const tx = document.createElement("span");
    tx.className = "nm";
    tx.style.cursor = "pointer";
    const t = document.createElement("div");
    t.textContent = h.title || `Chat ${h.id}`;
    const s = document.createElement("div");
    s.className = "csub";
    s.textContent = timeAgo(h.updated_at);
    tx.append(t, s);
    tx.addEventListener("click", () => openChat(h.id, c.id));
    const del = document.createElement("button");
    del.className = "x";
    del.textContent = "🗑";
    del.setAttribute("aria-label", "Delete chat");
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!window.confirm("Delete this chat and its messages?")) return;
      await deleteChat(h.id);
      if (ui.chatId === h.id) ui.chatId = null;
      persistUI();
      await ensureSelection();
      await refreshLibrary();
      await renderDetailView();
      await refreshHome();
    });
    row.append(tx, del);
    box.append(row);
  }
  markViewFresh("detail");
}

async function renderPresetCards() {
  const box = $("#preset-cards");
  if (box) {
    const f = ($("#preset-filter")?.value || "").trim().toLowerCase();
    const presets = await listPresets();
    box.innerHTML = "";
    const rows = presets.filter((p) =>
      !f || (p.name || "").toLowerCase().includes(f) ||
      presetModel(p).toLowerCase().includes(f));
    if (!rows.length) {
      box.innerHTML = `<div class="status">No presets match.</div>`;
    } else {
      for (const p of rows) {
        const row = document.createElement("div");
        row.className = "row" + (p.id === ui.presetId ? " active" : "");
        const tx = document.createElement("span");
        tx.className = "nm";
        tx.style.cursor = "pointer";
        const t = document.createElement("div");
        t.textContent = p.name || "Preset";
        const s = document.createElement("div");
        s.className = "csub";
        const r = presetReasoning(p);
        s.textContent = `${describeMode(r)} | ${presetModel(p) || "no model"}`;
        tx.append(t, s);
        tx.addEventListener("click", async () => {
          ui.presetId = p.id;
          persistUI();
          const fresh = await listPresets();
          fillPresetForm(fresh.find((x) => x.id === p.id) || p);
          await refreshPresets();
          await renderPresetCards();
          openDrawer("drawer-right");
        });
        const icons = document.createElement("span");
        icons.className = "iconrow";
        const exp = document.createElement("button");
        exp.textContent = "⤓";
        exp.title = "Export preset JSON";
        exp.addEventListener("click", async (e) => {
          e.stopPropagation();
          const blob = new Blob([JSON.stringify(p, null, 2)], { type: "application/json" });
          const a = document.createElement("a");
          a.href = URL.createObjectURL(blob);
          a.download = `polyglot-preset-${(p.name || p.id).toString().replace(/[^\w-]+/g, "_")}.json`;
          document.body.append(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
        });
        const dup = document.createElement("button");
        dup.textContent = "⧉";
        dup.title = "Duplicate preset";
        dup.addEventListener("click", async (e) => {
          e.stopPropagation();
          const { id, ...rest } = p;
          void id;
          const nid = await savePreset({ ...rest, name: `${p.name || "Preset"} copy` });
          ui.presetId = nid;
          persistUI();
          await refreshPresets();
          await renderPresetCards();
        });
        const del = document.createElement("button");
        del.textContent = "🗑";
        del.title = "Delete preset";
        del.addEventListener("click", async (e) => {
          e.stopPropagation();
          if (presets.length <= 1) {
            window.alert("Keep at least one preset.");
            return;
          }
          if (!window.confirm(`Delete preset "${p.name}"?`)) return;
          await deletePreset(p.id);
          if (ui.presetId === p.id) ui.presetId = null;
          persistUI();
          await ensureSelection();
          await refreshPresets();
          await renderPresetCards();
        });
        icons.append(exp, dup, del);
        row.append(tx, icons);
        box.append(row);
      }
    }
  }
  updateComboLabels();
}

async function renderProviderCards() {
  const box = $("#provider-cards");
  if (!box) return;
  let providers = [];
  try {
    providers = await listProviders();
  } catch {
    providers = [];
  }
  box.innerHTML = "";
  if (!providers.length) {
    box.innerHTML = `<div class="status">No providers yet — tap + OpenRouter or add your own endpoint above.</div>`;
    markViewFresh("presets");
    return;
  }
  for (const p of providers) {
    const row = document.createElement("div");
    row.className = "row" + (p.id === ui.providerId ? " active" : "");
    const tx = document.createElement("span");
    tx.className = "nm";
    tx.style.cursor = "pointer";
    const t = document.createElement("div");
    t.textContent = p.name || "Provider";
    const s = document.createElement("div");
    s.className = "csub";
    s.textContent = p.base_url || "no URL";
    tx.append(t, s);
    tx.addEventListener("click", async () => {
      ui.providerId = p.id;
      persistUI();
      const fresh = await listProviders();
      fillProviderForm(fresh.find((x) => x.id === p.id) || p);
      cachedModelCatalog = [];
      renderModelChoices();
      renderModelDatalist();
      await refreshProviders();
      await renderProviderCards();
      openDrawer("drawer-right");
    });
    const icons = document.createElement("span");
    icons.className = "iconrow";
    const del = document.createElement("button");
    del.textContent = "🗑";
    del.title = "Delete provider";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (providers.length <= 1) {
        window.alert("Keep at least one provider.");
        return;
      }
      if (!window.confirm(`Delete provider "${p.name}"?`)) return;
      await deleteProvider(p.id);
      if (ui.providerId === p.id) ui.providerId = null;
      persistUI();
      await ensureSelection();
      await refreshProviders();
      await renderProviderCards();
    });
    icons.append(del);
    row.append(tx, icons);
    box.append(row);
  }
  updateComboLabels();
  // Marked here (not in renderPresetCards) so the Presets view is only
  // considered fresh once BOTH card lists have been painted.
  markViewFresh("presets");
}

async function renderBooksView() {
  const sel = $("#books-char-filter");
  const box = $("#book-list");
  if (!sel || !box) return;
  const chars = await getCharacters();
  const cur = sel.value || "all";
  sel.innerHTML = "";
  const all = document.createElement("option");
  all.value = "all";
  all.textContent = "All characters";
  sel.append(all);
  for (const c of chars) {
    const o = document.createElement("option");
    o.value = String(c.id);
    o.textContent = c.name;
    sel.append(o);
  }
  sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "all";
  const filter = sel.value;
  const books = filter === "all"
    ? await listLorebooks()
    : await listLorebooks(Number(filter));
  const byChar = new Map(chars.map((c) => [c.id, c.name]));
  box.innerHTML = "";
  if (!books.length) {
    box.innerHTML = `<div class="status">No memory books yet. Character card imports auto-create them.</div>`;
    markViewFresh("books");
    return;
  }
  for (const b of books) {
    const row = document.createElement("div");
    row.className = "row";
    const tx = document.createElement("span");
    tx.className = "nm";
    const t = document.createElement("div");
    t.textContent = b.name || "Book";
    const s = document.createElement("div");
    s.className = "csub";
    s.textContent = `${byChar.get(b.character_id) || "Shared"} • ${(b.entries || []).length} entries`;
    tx.append(t, s);
    const icons = document.createElement("span");
    icons.className = "iconrow";
    const exp = document.createElement("button");
    exp.textContent = "⤓";
    exp.title = "Export book JSON";
    exp.addEventListener("click", (e) => {
      e.stopPropagation();
      const blob = new Blob([JSON.stringify(b, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `polyglot-book-${(b.name || b.id).toString().replace(/[^\w-]+/g, "_")}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    });
    const del = document.createElement("button");
    del.textContent = "🗑";
    del.title = "Delete book";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!window.confirm(`Delete book "${b.name || b.id}"?`)) return;
      await deleteLorebook(b.id);
      await renderBooksView();
    });
    const ed = document.createElement("button");
    ed.textContent = "⋯";
    ed.title = "Edit book (rename, entries)";
    ed.setAttribute("aria-label", "Edit book");
    ed.addEventListener("click", (e) => {
      e.stopPropagation();
      openBookEditor(b.id);
    });
    tx.style.cursor = "pointer";
    tx.title = "Tap to edit";
    tx.addEventListener("click", () => openBookEditor(b.id));
    icons.append(ed, exp, del);
    row.append(tx, icons);
    box.append(row);
  }
  markViewFresh("books");
}

// ---------- Memory book editor (rename + entries CRUD) ----------
let edBookId = null;
let edBookEntries = [];

function setBookStatus(msg) {
  const el = $("#book-status");
  if (el) el.textContent = msg;
}

async function fillBookCharSelect(selected = "shared") {
  const sel = $("#bk-char");
  if (!sel) return;
  const chars = await getCharacters();
  sel.innerHTML = "";
  const g = document.createElement("option");
  g.value = "shared";
  g.textContent = "Shared (all chats)";
  sel.append(g);
  for (const c of chars) {
    const o = document.createElement("option");
    o.value = String(c.id);
    o.textContent = c.name;
    sel.append(o);
  }
  sel.value = [...sel.options].some((o) => o.value === String(selected)) ? String(selected) : "shared";
}

function renderBookEntries() {
  const box = $("#bk-entry-list");
  if (!box) return;
  box.innerHTML = "";
  if (!edBookEntries.length) {
    box.innerHTML = `<div class="status">No entries yet — add keys + content below.</div>`;
    return;
  }
  edBookEntries.forEach((e, i) => {
    const row = document.createElement("div");
    row.className = "row";
    const nm = document.createElement("span");
    nm.className = "nm";
    nm.textContent = `${(e.keys || []).join(", ")} — ${String(e.content || "").slice(0, 70)}${e.enabled === false ? " (off)" : ""}`;
    const icons = document.createElement("span");
    icons.className = "iconrow";
    const tg = document.createElement("button");
    tg.textContent = e.enabled === false ? "▶" : "⏸";
    tg.title = "Toggle entry";
    tg.addEventListener("click", () => {
      edBookEntries[i] = { ...e, enabled: e.enabled === false ? true : false };
      renderBookEntries();
    });
    const ed = document.createElement("button");
    ed.textContent = "⋯";
    ed.title = "Load into editor below";
    ed.addEventListener("click", () => {
      $("#bk-keys").value = (e.keys || []).join(", ");
      $("#bk-content").value = e.content || "";
      edBookEntries.splice(i, 1);
      renderBookEntries();
    });
    const x = document.createElement("button");
    x.textContent = "×";
    x.setAttribute("aria-label", "Delete entry");
    x.addEventListener("click", () => {
      edBookEntries.splice(i, 1);
      renderBookEntries();
    });
    icons.append(tg, ed, x);
    row.append(nm, icons);
    box.append(row);
  });
}

async function openBookEditor(bookId = null) {
  edBookId = bookId;
  edBookEntries = [];
  const modal = $("#book-modal");
  if (!modal) return;
  if (bookId == null) {
    $("#bk-title").textContent = "New memory book";
    $("#bk-name").value = "";
    await fillBookCharSelect("shared");
    $("#bk-keys").value = "";
    $("#bk-content").value = "";
    setBookStatus("");
  } else {
    const books = await listLorebooks();
    const b = books.find((x) => x.id === bookId);
    if (!b) return;
    $("#bk-title").textContent = "Edit memory book";
    $("#bk-name").value = b.name || "";
    await fillBookCharSelect(b.character_id == null ? "shared" : b.character_id);
    edBookEntries = (b.entries || []).map((e, i) => ({
      keys: Array.isArray(e.keys) ? e.keys : (Array.isArray(e.keywords) ? e.keywords : []),
      content: e.content || "",
      enabled: e.enabled !== false,
      insertion_order: e.insertion_order ?? i
    }));
    $("#bk-keys").value = "";
    $("#bk-content").value = "";
    setBookStatus(`${edBookEntries.length} entries loaded.`);
  }
  renderBookEntries();
  modal.hidden = false;
}

function closeBookEditor() {
  const modal = $("#book-modal");
  if (modal) modal.hidden = true;
  edBookId = null;
  setBookStatus("");
}

async function saveBookEditor() {
  try {
    const name = $("#bk-name").value.trim() || "Untitled book";
    const charSel = $("#bk-char")?.value || "shared";
    const rec = {
      name,
      character_id: charSel === "shared" ? null : Number(charSel),
      entries: edBookEntries.map((e, i) => ({
        keys: Array.isArray(e.keys) ? e.keys : [],
        content: String(e.content || ""),
        enabled: e.enabled !== false,
        insertion_order: e.insertion_order ?? i
      }))
    };
    if (edBookId == null) {
      await saveLorebook(rec);
    } else {
      const books = await listLorebooks();
      const prev = books.find((x) => x.id === edBookId) || {};
      await saveLorebook({ ...prev, ...rec, id: edBookId });
    }
    closeBookEditor();
    await renderBooksView();
    logInfo("E_UI_IMPORT", `book saved (${name})`);
  } catch (e) {
    logErr("E_UI_IMPORT", e.message);
    setBookStatus(`Save failed: ${e.message}`);
  }
  refreshDiag();
}

// ---------- Phase 5: regex scripts view ----------
let edRxId = null;

function setRxStatus(msg) {
  const el = $("#rx-status");
  if (el) el.textContent = msg;
}

async function fillRxCharSelect(selected = "global") {
  const sel = $("#rx-char");
  if (!sel) return;
  const chars = await getCharacters();
  sel.innerHTML = "";
  const g = document.createElement("option");
  g.value = "global";
  g.textContent = "Global (all chats)";
  sel.append(g);
  for (const c of chars) {
    const o = document.createElement("option");
    o.value = String(c.id);
    o.textContent = c.name;
    sel.append(o);
  }
  sel.value = [...sel.options].some((o) => o.value === String(selected)) ? String(selected) : "global";
}

function openRegexForm(id = null, prefill = null) {
  edRxId = id;
  $("#regex-form").hidden = false;
  if (prefill) {
    $("#rx-name").value = prefill.name || "";
    $("#rx-pattern").value = prefill.pattern || "";
    $("#rx-replacement").value = prefill.replacement || "";
    $("#rx-flags").value = prefill.flags || "g";
    $("#rx-place").value = prefill.place || "both";
    $("#rx-enabled").checked = prefill.enabled !== 0 && prefill.enabled !== false;
    fillRxCharSelect(prefill.character_id == null ? "global" : prefill.character_id);
  } else {
    $("#rx-name").value = "";
    $("#rx-pattern").value = "";
    $("#rx-replacement").value = "";
    $("#rx-flags").value = "g";
    $("#rx-place").value = "both";
    $("#rx-enabled").checked = true;
    fillRxCharSelect("global");
  }
  setRxStatus("");
  $("#rx-pattern").focus();
}

function closeRegexForm() {
  $("#regex-form").hidden = true;
  edRxId = null;
  setRxStatus("");
}

async function saveRegexForm() {
  const pattern = $("#rx-pattern").value;
  const flags = cleanFlags($("#rx-flags").value || "g");
  $("#rx-flags").value = flags;
  if (!pattern.trim()) {
    setRxStatus("Find pattern is empty — nothing to match.");
    return;
  }
  if (!compileRule({ pattern, flags, enabled: 1 })) {
    setRxStatus("Invalid regex — check brackets and escapes. Rule not saved.");
    logWarn("E_REGEX_RULE", `rejected invalid pattern: ${pattern.slice(0, 80)}`);
    refreshDiag();
    return;
  }
  const charSel = $("#rx-char")?.value || "global";
  const rec = {
    name: $("#rx-name").value.trim() || "Untitled rule",
    pattern,
    replacement: $("#rx-replacement").value,
    flags: flags || "g",
    place: $("#rx-place").value || "both",
    character_id: charSel === "global" ? null : Number(charSel),
    enabled: $("#rx-enabled").checked ? 1 : 0
  };
  try {
    if (edRxId == null) await saveRegexRule(rec);
    else {
      const all = await listAllRegexRules();
      const prev = all.find((r) => r.id === edRxId) || {};
      await saveRegexRule({ ...prev, ...rec, id: edRxId });
    }
    bumpRegexCache();
    closeRegexForm();
    await renderRegexView();
    logInfo("E_REGEX_RULE", `rule saved (${rec.name})`);
  } catch (e) {
    logErr("E_REGEX_RULE", e.message);
    setRxStatus(`Save failed: ${e.message}`);
  }
  refreshDiag();
}

async function renderRegexView() {
  const box = $("#regex-list");
  if (!box) return;
  const [rules, chars] = await Promise.all([listAllRegexRules(), getCharacters()]);
  const byChar = new Map(chars.map((c) => [c.id, c.name]));
  box.innerHTML = "";
  const sorted = [...rules].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  if (!sorted.length) {
    box.innerHTML = `<div class="status">No rules yet. Example: find <b>Jon\\b</b> → replace <b>John</b>, both, global.</div>`;
    markViewFresh("regex");
    return;
  }
  for (const r of sorted) {
    const row = document.createElement("div");
    row.className = "row" + (r.enabled ? "" : " disabled");
    if (!r.enabled) row.style.opacity = "0.55";
    const tx = document.createElement("span");
    tx.className = "nm";
    const t = document.createElement("div");
    t.textContent = `${r.enabled ? "" : "⏸ "}${r.name || "Rule"}  /${r.pattern}/${r.flags}`;
    const s = document.createElement("div");
    s.className = "csub";
    const scope = r.character_id == null ? "global" : (byChar.get(r.character_id) || "deleted char");
    s.textContent = `→ ${String(r.replacement).slice(0, 40) || "(delete match)"} • ${r.place} • ${scope}`;
    tx.append(t, s);
    const icons = document.createElement("span");
    icons.className = "iconrow";
    const tg = document.createElement("button");
    tg.textContent = r.enabled ? "⏸" : "▶";
    tg.title = r.enabled ? "Disable rule" : "Enable rule";
    tg.setAttribute("aria-label", "Toggle rule");
    tg.addEventListener("click", async (e) => {
      e.stopPropagation();
      await saveRegexRule({ ...r, enabled: r.enabled ? 0 : 1, id: r.id });
      bumpRegexCache();
      await renderRegexView();
    });
    const ed = document.createElement("button");
    ed.textContent = "⋯";
    ed.title = "Edit rule";
    ed.setAttribute("aria-label", "Edit rule");
    ed.addEventListener("click", (e) => {
      e.stopPropagation();
      openRegexForm(r.id, r);
    });
    const del = document.createElement("button");
    del.textContent = "🗑";
    del.title = "Delete rule";
    del.addEventListener("click", async (e) => {
      e.stopPropagation();
      if (!window.confirm(`Delete rule "${r.name || r.pattern}"?`)) return;
      await deleteRegexRule(r.id);
      bumpRegexCache();
      await renderRegexView();
    });
    icons.append(tg, ed, del);
    row.append(tx, icons);
    box.append(row);
  }
  markViewFresh("regex");
}

async function runRegexTest() {
  const src = $("#rx-test-in")?.value || "";
  const place = $("#rx-test-place")?.value || "prompt";
  const out = $("#rx-test-out");
  if (!out) return;
  if (!src.trim()) {
    out.textContent = "Type something above first.";
    return;
  }
  const rules = await getRegexRules();
  const r = applyRules(src, rules, { place, characterId: ui.characterId });
  const bits = [];
  if (r.applied.length) bits.push(`Applied: ${r.applied.join(", ")}`);
  else bits.push("No rule matched.");
  if (r.skipped.length) bits.push(`Skipped invalid: ${r.skipped.join(", ")}`);
  out.innerHTML = "";
  const pre = document.createElement("div");
  pre.textContent = r.text;
  pre.style.cssText = "color:var(--ink);white-space:pre-wrap;margin-top:6px;";
  const meta = document.createElement("div");
  meta.textContent = bits.join(" ");
  out.append(meta, pre);
}

async function handleRegexImportFile(file) {
  try {
    const data = JSON.parse(await file.text());
    const rows = Array.isArray(data) ? data : [data];
    let n = 0;
    for (const r of rows) {
      if (!r || typeof r !== "object" || !String(r.pattern || "").trim()) continue;
      if (!compileRule({ pattern: r.pattern, flags: r.flags, enabled: 1 })) continue;
      const { id, ...rest } = r;
      void id;
      const place = ["prompt", "display", "both"].includes(rest.place) ? rest.place : "both";
      await saveRegexRule({
        name: String(rest.name || "Imported rule"),
        pattern: String(r.pattern),
        replacement: String(rest.replacement ?? ""),
        flags: cleanFlags(rest.flags) || "g",
        place,
        character_id: rest.character_id ?? null,
        enabled: rest.enabled === 0 ? 0 : 1
      });
      n++;
    }
    bumpRegexCache();
    await renderRegexView();
    logInfo("E_REGEX_RULE", `rules imported (${n})`);
  } catch (e) {
    logErr("E_REGEX_RULE", e.message);
    window.alert(`Regex import failed: ${e.message}`);
  }
  refreshDiag();
}

// ---------- Phase 6: Stages manager + Forge supervisor ----------
function stageToggleRow(key, enabled, onFlip) {
  const row = document.createElement("div");
  row.className = "row";
  const tx = document.createElement("span");
  tx.className = "nm";
  const t = document.createElement("div");
  t.textContent = (enabled ? "" : "⏸ ") + (STAGE_META[key]?.name || key);
  const s = document.createElement("div");
  s.className = "csub";
  s.textContent = STAGE_META[key]?.desc || key;
  tx.append(t, s);
  const b = document.createElement("button");
  b.type = "button";
  b.textContent = enabled ? "⏸" : "▶";
  b.title = enabled ? "Disable stage" : "Enable stage";
  b.addEventListener("click", onFlip);
  row.append(tx, b);
  return row;
}

async function currentChatToggles() {
  const t = defaultStageToggles();
  try {
    const defs = await listStages().catch(() => []);
    for (const d of (defs || [])) {
      if (d && d.key && t[d.key] !== undefined) t[d.key] = d.enabled ? 1 : 0;
    }
    if (ui.chatId != null) {
      const all = await listChats();
      const cur = all.find((c) => c.id === ui.chatId);
      if (cur && cur.stages && typeof cur.stages === "object") {
        const nt = normalizeToggles(cur.stages);
        for (const k of STAGE_KEYS) t[k] = nt[k];
      }
    }
  } catch { /* defaults stand */ }
  return t;
}

async function renderStagesView() {
  const box = $("#stage-list");
  if (!box) return;
  box.innerHTML = "";
  const toggles = await currentChatToggles();
  const chatLabel = $("#stage-chat-label");
  if (chatLabel) {
    try {
      const all = await listChats();
      const cur = all.find((c) => c.id === ui.chatId);
      chatLabel.textContent = cur ? ("Chat: " + (cur.title || ("#" + cur.id))) : "No chat selected — toggles edit global defaults.";
    } catch {
      chatLabel.textContent = "";
    }
  }
  for (const k of STAGE_KEYS) {
    const row = stageToggleRow(k, !!toggles[k], async () => {
      const next = toggles[k] ? 0 : 1;
      try {
        if (ui.chatId != null) {
          const all = await listChats();
          const cur = all.find((c) => c.id === ui.chatId);
          if (cur) {
            const nt = normalizeToggles(cur.stages);
            nt[k] = next;
            await saveChat({ ...cur, stages: nt });
          }
        } else {
          const defs = await listStages().catch(() => []);
          const found = (defs || []).find((d) => d && d.key === k);
          await saveStage({ ...(found || { key: k, name: STAGE_META[k]?.name || k }), enabled: next, id: found?.id });
        }
        logInfo("E_STAGE_RULE", "stage " + k + " " + (next ? "enabled" : "disabled"));
      } catch (e) {
        logErr("E_STAGE_RULE", e?.message || String(e));
      }
      refreshDiag();
      await renderStagesView();
    });
    box.append(row);
  }
  // World sheet + chess board preview for the current chat.
  const prev = $("#stage-preview");
  if (prev) {
    prev.innerHTML = "";
    if (ui.chatId == null) {
      prev.textContent = "Open a chat to preview world + board.";
    } else {
      try {
        const states = await listStageStates(ui.chatId).catch(() => []);
        const byKey = {};
        for (const s of (states || [])) {
          if (s && s.stage_key) byKey[s.stage_key] = s.state || {};
        }
        const w = normalizeWorld(byKey.world);
        const sheet = document.createElement("div");
        sheet.className = "card wide";
        const h = document.createElement("strong");
        h.textContent = "World — " + (w.location || "unknown place");
        const p = document.createElement("div");
        p.className = "status";
        p.textContent = formatWorldSheet(w);
        sheet.append(h, p);
        prev.append(sheet);
        const cs = normalizeChess(byKey.chess);
        if (cs.active) {
          const b = document.createElement("pre");
          b.className = "board-pre";
          b.textContent = renderBoardText(cs) + "\nFEN: " + toFEN(cs);
          prev.append(b);
        }
      } catch { /* preview optional */ }
    }
  }
  markViewFresh("stages");
}

let forgeProposals = [];
let forgeTranscript = [];
let forgeFinal = "";
let forgeRunning = false;
let forgeCancel = false;
let forgeAbort = null;
const FORGE_MAX_STEPS = 6;
const FORGE_OBS_CHARS = 2200;

function truncForge(s, n) {
  const t = String(s ?? "");
  return t.length > n ? t.slice(0, n) + "…" : t;
}

function forgeObs(data) {
  return truncForge(JSON.stringify(data), FORGE_OBS_CHARS);
}

function scrubForgeKeys(obj) {
  try {
    return JSON.parse(JSON.stringify(obj, (k, v) => (k === "api_key" ? undefined : v)));
  } catch { return null; }
}

function downloadForgeFile(name, data) {
  const blob = new Blob([typeof data === "string" ? data : JSON.stringify(data, null, 2)],
    { type: typeof data === "string" ? "text/plain" : "application/json" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
}

// Read actions run live inside the agent loop (no approval needed — read-only).
// Never returns api_key fields or avatar bytes; truncates long text.
async function executeForgeRead(a) {
  const chars = await getCharacters().catch(() => []);
  const byCharId = (id) => chars.find((c) => c && c.id === Number(id));
  const byCharName = (n) => {
    const t = String(n || "").trim().toLowerCase();
    return chars.find((c) => String(c.name || "").trim().toLowerCase() === t);
  };
  const q = String(a.query || "").trim().toLowerCase();
  if (a.action === "list_characters") {
    return chars
      .filter((c) => !q || String(c.name || "").toLowerCase().includes(q))
      .slice(0, 60)
      .map((c) => ({ id: c.id, name: c.name || "", has_scenario: !!(c.scenario && String(c.scenario).trim()) }));
  }
  if (a.action === "get_character") {
    const t = a.character_id != null ? byCharId(a.character_id) : byCharName(a.name || a.character_name);
    if (!t) throw new Error("E_SUPERVISOR: character not found.");
    const { avatar, ...rest } = t;
    return { ...rest, has_avatar: !!avatar };
  }
  if (a.action === "list_chats") {
    let all = await listChats().catch(() => []);
    if (a.character_id != null || a.character_name || a.name) {
      const t = a.character_id != null ? byCharId(a.character_id) : byCharName(a.character_name || a.name);
      if (!t) throw new Error("E_SUPERVISOR: character not found.");
      all = all.filter((c) => Number(c.character_id) === Number(t.id));
    }
    return all
      .filter((c) => !q || String(c.title || "").toLowerCase().includes(q))
      .slice(-40)
      .map((c) => ({ id: c.id, character_id: c.character_id ?? null, title: String(c.title || "").slice(0, 60), updated_at: c.updated_at ?? null }));
  }
  if (a.action === "read_chat") {
    const all = await listChats().catch(() => []);
    const chat = all.find((c) => c.id === Number(a.chat_id));
    if (!chat) throw new Error("E_SUPERVISOR: chat not found.");
    const msgs = await listMessages(chat.id).catch(() => []);
    const lim = a.limit != null ? a.limit : 10;
    return {
      chat: { id: chat.id, character_id: chat.character_id ?? null, title: chat.title || "" },
      messages: msgs.slice(-lim).map((m) => ({
        id: m.id, role: m.role, name: m.name || undefined,
        content: truncForge(m.content, 500), timestamp: m.timestamp ?? null
      }))
    };
  }
  if (a.action === "list_lorebooks") {
    let all = await listLorebooks().catch(() => []);
    if (a.character_id != null || a.character_name || a.name) {
      const t = a.character_id != null ? byCharId(a.character_id) : byCharName(a.character_name || a.name);
      if (!t) throw new Error("E_SUPERVISOR: character not found.");
      all = all.filter((b) => Number(b.character_id) === Number(t.id));
    }
    return all.slice(0, 40).map((b) => ({
      id: b.id, name: b.name || "", character_id: b.character_id ?? null,
      entries: Array.isArray(b.entries) ? b.entries.length : 0
    }));
  }
  if (a.action === "get_lorebook") {
    const all = await listLorebooks().catch(() => []);
    const t = String(a.name || a.lorebook_name || "").trim().toLowerCase();
    const b = a.lorebook_id != null
      ? all.find((x) => x && x.id === Number(a.lorebook_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!b) throw new Error("E_SUPERVISOR: lorebook not found.");
    const entries = Array.isArray(b.entries) ? b.entries : [];
    return {
      id: b.id, name: b.name || "", character_id: b.character_id ?? null,
      description: truncForge(b.description || "", 300), entry_count: entries.length,
      entries: entries.slice(0, 20).map((e) => ({
        keys: Array.isArray(e.keys) ? e.keys : (Array.isArray(e.keywords) ? e.keywords : []),
        content: truncForge(e.content || "", 400), enabled: e.enabled === 0 ? 0 : 1
      }))
    };
  }
  if (a.action === "list_presets") {
    const all = await listPresets().catch(() => []);
    return all.map((p) => ({ id: p.id, name: p.name || "", model: presetModel(p) }));
  }
  if (a.action === "get_preset") {
    const all = await listPresets().catch(() => []);
    const t = String(a.name || "").trim().toLowerCase();
    const p = a.preset_id != null
      ? all.find((x) => x && x.id === Number(a.preset_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!p) throw new Error("E_SUPERVISOR: preset not found.");
    return scrubForgeKeys(p);
  }
  if (a.action === "list_providers") {
    const all = await listProviders().catch(() => []);
    return all.map((p) => ({
      id: p.id, name: p.name || "", base_url: String(p.base_url || "").slice(0, 120),
      models: Array.isArray(p.models) ? p.models.length : 0
    }));
  }
  if (a.action === "list_personas") {
    const all = await listPersonas().catch(() => []);
    return all.map((p) => ({ id: p.id, name: p.name || "" }));
  }
  if (a.action === "get_persona") {
    const all = await listPersonas().catch(() => []);
    const t = String(a.name || "").trim().toLowerCase();
    const p = a.persona_id != null
      ? all.find((x) => x && x.id === Number(a.persona_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!p) throw new Error("E_SUPERVISOR: persona not found.");
    return { id: p.id, name: p.name || "", description: truncForge(p.description || "", 1500) };
  }
  if (a.action === "list_regex") {
    let all = [];
    try {
      all = await listAllRegexRules();
      if (a.character_id != null || a.character_name || a.name) {
        const t = a.character_id != null ? byCharId(a.character_id) : byCharName(a.character_name || a.name);
        if (!t) throw new Error("E_SUPERVISOR: character not found.");
        all = all.filter((r) => r.character_id == null || Number(r.character_id) === Number(t.id));
      }
    } catch { all = []; }
    return all.slice(0, 40).map((r) => ({
      id: r.id, name: r.name || "", pattern: truncForge(r.pattern || "", 200),
      replacement: truncForge(r.replacement || "", 200), flags: r.flags || "",
      place: r.place || "both", character_id: r.character_id ?? null, enabled: r.enabled === 0 ? 0 : 1
    }));
  }
  if (a.action === "get_world") {
    const chatId = a.chat_id != null ? Number(a.chat_id) : ui.chatId;
    if (chatId == null) throw new Error("E_SUPERVISOR: no chat selected for get_world.");
    const st = await getStageState(chatId, "world").catch(() => null);
    return { chat_id: chatId, world: st?.state ?? null };
  }
  if (a.action === "list_stage_states") {
    const chatId = a.chat_id != null ? Number(a.chat_id) : ui.chatId;
    if (chatId == null) throw new Error("E_SUPERVISOR: no chat selected for list_stage_states.");
    const states = await listStageStates(chatId).catch(() => []);
    return {
      chat_id: chatId,
      stages: (Array.isArray(states) ? states : []).map((s) => ({
        stage_key: s.stage_key || s.key || "?", has_state: !!(s.state || s.settings)
      }))
    };
  }
  if (a.action === "list_minigames") {
    const lib = await gameLibrary().catch(() => []);
    return lib.map((g) => ({
      key: g.key,
      name: g.name,
      desc: String(g.desc || "").slice(0, 160),
      kind: g.kind,
      author: g.author || ""
    }));
  }
  if (a.action === "get_minigame") {
    const lib = await gameLibrary().catch(() => []);
    const want = String(a.key || a.name || "").trim().toLowerCase();
    const g = lib.find((x) => x.key === want || String(x.name || "").trim().toLowerCase() === want);
    if (!g) throw new Error("E_SUPERVISOR: minigame not found.");
    if (g.kind !== "html") {
      return {
        key: g.key,
        name: g.name,
        desc: g.desc,
        kind: g.kind,
        html: null,
        note: "This one is a built-in native game. It has no html document to read or edit."
      };
    }
    const html = String(g.html || "");
    return {
      key: g.key,
      name: g.name,
      desc: g.desc,
      kind: g.kind,
      author: g.author || "",
      bytes: html.length,
      truncated: html.length > 40000,
      html: html.slice(0, 40000)
    };
  }
  throw new Error("E_SUPERVISOR: not a read action.");
}

async function executeSupervisorAction(a) {
  const errV = validateAction(a);
  if (errV) throw new Error(errV);
  const act = normalizeAction(a, ui.chatId);
  const chars = await getCharacters();
  const byId = (id) => chars.find((c) => c && c.id === Number(id));
  const byName = (n) => {
    const t = String(n || "").trim().toLowerCase();
    return chars.find((c) => String(c.name || "").trim().toLowerCase() === t);
  };
  if (act.action === "create_character") {
    const id = await saveCharacter({
      name: String(act.name).slice(0, 80),
      description: String(act.description || ""),
      personality: String(act.personality || ""),
      scenario: String(act.scenario || ""),
      first_mes: String(act.first_mes || ""),
      mes_example: String(act.mes_example || ""),
      system_prompt: String(act.system_prompt || ""),
      avatar: null
    });
    await refreshLibrary();
    return "created character #" + id;
  }
  if (act.action === "polish_character" || act.action === "write_scenario") {
    const target = act.character_id != null ? byId(act.character_id) : byName(act.name || act.character_name);
    if (!target) throw new Error("E_SUPERVISOR: character not found.");
    const patch = { ...target };
    for (const k of ["description", "personality", "scenario", "first_mes", "mes_example", "system_prompt"]) {
      if (typeof act[k] === "string" && act[k].trim()) patch[k] = act[k];
    }
    if (act.action === "write_scenario" && act.scenario) patch.scenario = act.scenario;
    await saveCharacter(patch);
    await refreshLibrary();
    return "updated " + (target.name || ("#" + target.id));
  }
  if (act.action === "add_stage") {
    const chatId = act.chat_id != null ? Number(act.chat_id) : ui.chatId;
    if (chatId == null) throw new Error("E_SUPERVISOR: no chat selected for add_stage.");
    const all = await listChats();
    const cur = all.find((c) => c.id === chatId);
    if (!cur) throw new Error("E_SUPERVISOR: chat not found.");
    const nt = normalizeToggles(cur.stages);
    nt[act.stage_key] = act.enabled === 0 ? 0 : 1;
    await saveChat({ ...cur, stages: nt });
    return "stage " + act.stage_key + " " + (nt[act.stage_key] ? "on" : "off") + " for chat #" + chatId;
  }
  if (act.action === "set_world") {
    const chatId = act.chat_id != null ? Number(act.chat_id) : ui.chatId;
    if (chatId == null) throw new Error("E_SUPERVISOR: no chat selected for set_world.");
    const prev = await getStageState(chatId, "world").catch(() => null);
    const cur = normalizeWorld(prev?.state);
    const next = normalizeWorld({
      ...cur,
      location: act.location ?? cur.location,
      time: act.time ?? cur.time,
      weather: act.weather ?? cur.weather,
      notes: act.notes ?? cur.notes,
      party: Array.isArray(act.party) ? act.party : cur.party,
      inventory: Array.isArray(act.inventory) ? act.inventory : cur.inventory,
      flags: (act.flags && typeof act.flags === "object") ? act.flags : cur.flags
    });
    await saveStageState(chatId, "world", next, prev?.settings || {});
    return "world set for chat #" + chatId;
  }
  if (act.action === "delete_character") {
    const target = act.character_id != null ? byId(act.character_id) : byName(act.name || act.character_name);
    if (!target) throw new Error("E_SUPERVISOR: character not found.");
    await deleteCharacter(target.id);
    await refreshLibrary();
    return "deleted character " + (target.name || ("#" + target.id));
  }
  if (act.action === "create_chat") {
    const target = act.character_id != null ? byId(act.character_id) : byName(act.name || act.character_name);
    if (!target) throw new Error("E_SUPERVISOR: character not found.");
    const personas = await listPersonas().catch(() => []);
    const persona = personas.find((p) => p.id === ui.personaId) || personas[0];
    const id = await saveChat({
      character_id: target.id,
      persona_id: persona?.id ?? null,
      title: String(act.title || ("Chat with " + (target.name || ("#" + target.id)))).slice(0, 120)
    });
    await refreshLibrary();
    return "created chat #" + id + " with " + (target.name || ("#" + target.id));
  }
  if (act.action === "delete_chat") {
    const all = await listChats();
    const chat = all.find((c) => c.id === Number(act.chat_id));
    if (!chat) throw new Error("E_SUPERVISOR: chat not found.");
    await deleteChat(chat.id);
    if (ui.chatId === chat.id) { ui.chatId = null; persistUI(); }
    await refreshLibrary();
    return "deleted chat #" + chat.id;
  }
  if (act.action === "append_message") {
    const all = await listChats();
    const chat = all.find((c) => c.id === Number(act.chat_id));
    if (!chat) throw new Error("E_SUPERVISOR: chat not found.");
    // Parent onto the live leaf so the appended line continues the branch
    // the chat is on instead of floating in the tree.
    const rows = await listMessages(chat.id);
    const leaf = (chat.active_leaf_id != null && rows.some((r) => r.id === chat.active_leaf_id))
      ? chat.active_leaf_id
      : (rows.length ? rows[rows.length - 1].id : null);
    const msg = {
      chat_id: chat.id, role: act.role, content: String(act.content),
      parent_id: leaf, timestamp: Date.now()
    };
    if (act.name) msg.name = String(act.name).slice(0, 80);
    const id = await saveMessage(msg);
    await touchChatById(chat.id);
    await setLeaf(chat.id, id);
    return "appended " + act.role + " message #" + id + " to chat #" + chat.id;
  }
  if (act.action === "delete_message") {
    await deleteMessage(Number(act.message_id));
    return "deleted message #" + act.message_id;
  }
  if (act.action === "create_lorebook") {
    let cid = null;
    if (act.character_id != null || act.character_name) {
      const t = act.character_id != null ? byId(act.character_id) : byName(act.character_name);
      if (!t) throw new Error("E_SUPERVISOR: character not found.");
      cid = t.id;
    }
    const rec = { character_id: cid, name: String(act.name).slice(0, 120), entries: [] };
    if (act.description) rec.description = String(act.description).slice(0, 2000);
    const id = await saveLorebook(rec);
    return "created lorebook #" + id;
  }
  if (act.action === "add_lore_entry") {
    const all = await listLorebooks().catch(() => []);
    const t = String(act.name || act.lorebook_name || "").trim().toLowerCase();
    const b = act.lorebook_id != null
      ? all.find((x) => x && x.id === Number(act.lorebook_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!b) throw new Error("E_SUPERVISOR: lorebook not found.");
    const keys = Array.isArray(act.keys) ? act.keys.map((k) => String(k).slice(0, 60)).slice(0, 20) : [];
    const entries = [...(Array.isArray(b.entries) ? b.entries : []),
      { keys, content: String(act.content), enabled: act.enabled === 0 ? 0 : 1 }];
    await saveLorebook({ ...b, entries });
    return "added lore entry to " + (b.name || ("#" + b.id));
  }
  if (act.action === "delete_lorebook") {
    const all = await listLorebooks().catch(() => []);
    const t = String(act.name || act.lorebook_name || "").trim().toLowerCase();
    const b = act.lorebook_id != null
      ? all.find((x) => x && x.id === Number(act.lorebook_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!b) throw new Error("E_SUPERVISOR: lorebook not found.");
    await deleteLorebook(b.id);
    return "deleted lorebook " + (b.name || ("#" + b.id));
  }
  if (act.action === "save_persona") {
    const all = await listPersonas().catch(() => []);
    const t = String(act.name || "").trim().toLowerCase();
    const prev = act.persona_id != null
      ? all.find((x) => x && x.id === Number(act.persona_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    let id;
    if (prev) {
      id = await savePersona({
        ...prev,
        name: String(act.name || prev.name).slice(0, 120),
        description: typeof act.description === "string" ? act.description : (prev.description || "")
      });
    } else {
      id = await savePersona({
        name: String(act.name).slice(0, 120),
        description: typeof act.description === "string" ? act.description : ""
      });
    }
    await refreshLibrary();
    return "saved persona #" + id;
  }
  if (act.action === "delete_persona") {
    const all = await listPersonas().catch(() => []);
    const t = String(act.name || "").trim().toLowerCase();
    const prev = act.persona_id != null
      ? all.find((x) => x && x.id === Number(act.persona_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!prev) throw new Error("E_SUPERVISOR: persona not found.");
    await deletePersona(prev.id);
    if (ui.personaId === prev.id) { ui.personaId = null; persistUI(); }
    await refreshLibrary();
    return "deleted persona " + (prev.name || ("#" + prev.id));
  }
  if (act.action === "save_preset") {
    const all = await listPresets().catch(() => []);
    const t = String(act.name || "").trim().toLowerCase();
    const prev = act.preset_id != null
      ? all.find((x) => x && x.id === Number(act.preset_id))
      : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
    if (!prev) throw new Error("E_SUPERVISOR: preset not found (agent only edits existing presets).");
    const patch = { ...prev, updated_at: Date.now() };
    if (act.model != null) patch.model = String(act.model).slice(0, 200);
    if (act.reasoning_mode != null) patch.reasoning_mode = act.reasoning_mode;
    if (act.reasoning_value != null) patch.reasoning_value = String(act.reasoning_value).slice(0, 200);
    if (act.reasoning_budget != null) {
      const b = Number(act.reasoning_budget);
      if (Number.isFinite(b)) patch.reasoning_budget = Math.min(200000, Math.max(-1, Math.floor(b)));
    }
    if (act.agentic_format != null) patch.agentic_format = act.agentic_format;
    await savePreset(patch);
    return "updated preset " + (prev.name || ("#" + prev.id));
  }
  if (act.action === "add_regex_rule") {
    let cid = null;
    if (act.character_id != null || act.character_name) {
      const target = act.character_id != null ? byId(act.character_id) : byName(act.character_name);
      if (!target && act.character_id != null) throw new Error("E_SUPERVISOR: character not found.");
      cid = target ? target.id : null;
    }
    const rule = {
      name: String(act.name || "Forge rule").slice(0, 120),
      pattern: String(act.pattern),
      replacement: typeof act.replacement === "string" ? act.replacement : "",
      flags: cleanFlags(act.flags) || "g",
      place: ["prompt", "display", "both"].includes(act.place) ? act.place : "both",
      character_id: cid,
      enabled: act.enabled === 0 ? 0 : 1
    };
    if (!compileRule(rule)) throw new Error("E_SUPERVISOR: regex pattern does not compile.");
    const id = await saveRegexRule(rule);
    try { bumpRegexCache(); } catch { /* cache optional */ }
    return "added regex rule #" + id;
  }
  if (act.action === "delete_regex_rule") {
    await deleteRegexRule(Number(act.rule_id));
    try { bumpRegexCache(); } catch { /* cache optional */ }
    return "deleted regex rule #" + act.rule_id;
  }
  if (act.action === "create_minigame") {
    const html = String(act.html || "");
    const v = validateMinigameHtml(html);
    if (!v.ok) throw new Error(v.error);
    const key = slugKey(act.key || act.name, "game");
    if (MINIGAME_KEYS.includes(key)) {
      throw new Error("E_GAME_CONTRACT: '" + key + "' is a built-in game. Pick another key.");
    }
    const existing = await getMinigame(key);
    if (existing && act.overwrite !== 1 && act.overwrite !== true) {
      throw new Error("E_GAME_CONTRACT: a minigame called '" + key + "' already exists. Use a different key, or send overwrite:true to replace it.");
    }
    const id = await saveMinigame({
      key,
      name: String(act.name || key).slice(0, 80),
      desc: String(act.desc || "").slice(0, 400),
      html,
      author: "forge"
    });
    gameNameCache.delete(key);
    await renderGamesView().catch(() => {});
    return (existing ? "replaced minigame " : "created minigame ") + key + " (#" + id + ")";
  }
  if (act.action === "delete_minigame") {
    const want = String(act.key || act.name || "").trim().toLowerCase();
    const lib = await gameLibrary().catch(() => []);
    const found = lib.find((x) => x.key === want || String(x.name || "").trim().toLowerCase() === want);
    const g = found && found.kind === "html" ? found : await getMinigame(want);
    if (!g || g.id == null) throw new Error("E_SUPERVISOR: minigame not found.");
    await deleteMinigame(g.id);
    gameNameCache.delete(want);
    gameScenes.delete(sceneKey(want));
    await renderGamesView().catch(() => {});
    return "deleted minigame " + (g.key || want);
  }
  if (act.action === "export_file") {
    const day = new Date().toISOString().slice(0, 10);
    const slug = (s) => String(s ?? "export").replace(/[^\w-]+/g, "_").slice(0, 60);
    if (act.kind === "vault") {
      const vault = await exportVaultToJSON({ includeKeys: false });
      downloadForgeFile(`polyglot-vault-forge-${day}.json`, vault);
      return "exported vault file (keys stripped)";
    }
    if (act.kind === "regex") {
      const rules = await listAllRegexRules().catch(() => []);
      downloadForgeFile(`polyglot-regex-forge-${day}.json`, { app: "Polyglot", exported_at: Date.now(), rules });
      return "exported " + rules.length + " regex rule(s)";
    }
    if (act.kind === "chat") {
      const all = await listChats();
      const chat = all.find((c) => c.id === Number(act.chat_id));
      if (!chat) throw new Error("E_SUPERVISOR: chat not found.");
      const messages = await listMessages(chat.id).catch(() => []);
      downloadForgeFile(`polyglot-chat-forge-${slug(chat.title || chat.id)}.json`,
        { app: "Polyglot", exported_at: Date.now(), chat, messages });
      return "exported chat #" + chat.id;
    }
    if (act.kind === "character") {
      const target = act.character_id != null ? byId(act.character_id) : byName(act.name || act.character_name);
      if (!target) throw new Error("E_SUPERVISOR: character not found.");
      const { avatar, ...rest } = target;
      downloadForgeFile(`polyglot-character-forge-${slug(target.name || target.id)}.json`,
        { app: "Polyglot", exported_at: Date.now(), has_avatar: !!avatar, character: rest });
      return "exported character " + (target.name || ("#" + target.id));
    }
    if (act.kind === "preset") {
      const all = await listPresets().catch(() => []);
      const t = String(act.name || "").trim().toLowerCase();
      const p = act.preset_id != null
        ? all.find((x) => x && x.id === Number(act.preset_id))
        : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
      if (!p) throw new Error("E_SUPERVISOR: preset not found.");
      downloadForgeFile(`polyglot-preset-forge-${slug(p.name || p.id)}.json`, scrubForgeKeys(p));
      return "exported preset " + (p.name || ("#" + p.id)) + " (keys stripped)";
    }
    if (act.kind === "lorebook") {
      const all = await listLorebooks().catch(() => []);
      const t = String(act.name || "").trim().toLowerCase();
      const b = act.lorebook_id != null
        ? all.find((x) => x && x.id === Number(act.lorebook_id))
        : all.find((x) => String(x.name || "").trim().toLowerCase() === t);
      if (!b) throw new Error("E_SUPERVISOR: lorebook not found.");
      downloadForgeFile(`polyglot-book-forge-${slug(b.name || b.id)}.json`, b);
      return "exported lorebook " + (b.name || ("#" + b.id));
    }
    throw new Error("E_SUPERVISOR: rejected.");
  }
  throw new Error("E_SUPERVISOR: rejected.");
}

async function renderForgeView() {
  const box = $("#forge-results");
  if (!box) return;
  box.innerHTML = "";
  if (forgeTranscript.length || forgeFinal) {
    const log = document.createElement("div");
    log.className = "card wide";
    const h = document.createElement("strong");
    h.textContent = forgeRunning ? "Agent run (working…)" : "Agent run";
    log.append(h);
    for (const s of forgeTranscript.slice(-12)) {
      const line = document.createElement("div");
      line.className = "status";
      line.textContent = "Step " + s.step + " · " + s.action + " → " + s.outcome;
      log.append(line);
    }
    if (forgeFinal) {
      const fin = document.createElement("div");
      fin.className = "status";
      fin.textContent = forgeFinal;
      log.append(fin);
    }
    box.append(log);
  }
  if (!forgeProposals.length) {
    if (!forgeTranscript.length && !forgeFinal) {
      box.innerHTML = `<div class="status">No proposals yet. Ask for anything across your library — characters, chats, lorebooks, presets, personas, regex, stages, exports. The agent reads what it needs, proposes every change, and nothing is applied until you tap Approve.</div>`;
    }
    return;
  }
  const chars = await getCharacters().catch(() => []);
  for (let i = 0; i < forgeProposals.length; i++) {
    const a = forgeProposals[i];
    const card = document.createElement("div");
    card.className = "card wide";
    const h = document.createElement("strong");
    h.textContent = describeAction(a, chars);
    const pre = document.createElement("pre");
    pre.className = "status";
    pre.style.whiteSpace = "pre-wrap";
    pre.textContent = JSON.stringify(a, null, 1).slice(0, 1500);
    const row = document.createElement("div");
    row.className = "vaultbtns";
    const ok = document.createElement("button");
    ok.className = "btn";
    ok.type = "button";
    ok.textContent = "Approve";
    ok.addEventListener("click", async () => {
      try {
        const msg = await executeSupervisorAction(a);
        forgeProposals.splice(i, 1);
        logInfo("E_SUPERVISOR", "applied: " + msg);
        window.alert(msg);
      } catch (e) {
        logErr("E_SUPERVISOR", e?.message || String(e));
        window.alert("Supervisor action failed: " + (e?.message || e));
      }
      refreshDiag();
      await renderForgeView();
      await renderStagesView().catch(() => {});
    });
    const no = document.createElement("button");
    no.className = "btn secondary";
    no.type = "button";
    no.textContent = "Reject";
    no.addEventListener("click", async () => {
      forgeProposals.splice(i, 1);
      logInfo("E_SUPERVISOR", "proposal rejected");
      await renderForgeView();
    });
    row.append(ok, no);
    card.append(h, pre, row);
    box.append(card);
  }
}

async function handleForgeRun() {
  const ta = $("#forge-input");
  const req = (ta?.value || "").trim();
  if (!req) return;
  const btn = $("#btn-forge-run");
  if (btn) btn.disabled = true;
  try {
    const [chars, chats] = await Promise.all([getCharacters().catch(() => []), listChats().catch(() => [])]);
    const lower = req.toLowerCase();
    // Fast offline paths: no model needed for skeleton drafts and stage toggles.
    if (/^(make|create|new)\b/.test(lower) && !presetModel(await getActivePreset().catch(() => null))) {
      forgeProposals = [{ action: "create_character", ...localDraftCharacter(req) }];
      await renderForgeView();
      return;
    }
    const mStage = lower.match(/add\s+(director|world|dice|chess)(?:\s+to\s+(?:this\s+|current\s+)?chat)?/);
    if (mStage && !presetModel(await getActivePreset().catch(() => null))) {
      forgeProposals = [{ action: "add_stage", stage_key: mStage[1], chat_id: ui.chatId, enabled: 1 }];
      await renderForgeView();
      return;
    }
    const preset = await getActivePreset().catch(() => null);
    if (!presetModel(preset)) {
      // Offline default: draft a character skeleton for approval.
      forgeProposals = [{ action: "create_character", ...localDraftCharacter(req) }];
      logInfo("E_SUPERVISOR", "offline draft proposed (no model set)");
      await renderForgeView();
      return;
    }
    const provider = await getActiveProvider().catch(() => null);
    const [personas, presets, providers, lorebooks, games] = await Promise.all([
      listPersonas().catch(() => []), listPresets().catch(() => []),
      listProviders().catch(() => []), listLorebooks().catch(() => []),
      listMinigames().catch(() => [])
    ]);
    const sys = buildSupervisorPrompt({
      characters: chars, chats, personas, presets, providers, lorebooks,
      minigames: (games || []).map((g) => ({
        key: g.key, name: g.name, desc: g.desc, author: g.author
      }))
    });
    forgeTranscript = [];
    forgeFinal = "";
    forgeCancel = false;
    forgeRunning = true;
    const stopBtn = $("#btn-forge-stop");
    if (stopBtn) stopBtn.disabled = false;
    await renderForgeView();
    forgeAbort = new AbortController();
    const msgs = [
      { role: "system", content: sys },
      { role: "user", content: req + "\nCurrent chat id: " + (ui.chatId ?? "none") + ". Reply with ONE ```tool fenced JSON action." }
    ];
    let steps = 0;
    try {
      while (steps < FORGE_MAX_STEPS) {
        if (forgeCancel) {
          forgeTranscript.push({ step: steps + 1, action: "cancelled", outcome: "stopped by user" });
          forgeFinal = "Run stopped. Proposals so far are below for approval.";
          break;
        }
        steps++;
        let content = "";
        try {
          const res = await sendChat({
            provider: provider || undefined,
            preset,
            connection: preset?.connection,
            samplers: { ...(preset?.samplers || {}), max_tokens: 700, temperature: 0.3 },
            messages: msgs,
            signal: forgeAbort ? forgeAbort.signal : null
          });
          content = res.content || "";
        } catch (e) {
          if (forgeCancel) {
            forgeTranscript.push({ step: steps, action: "cancelled", outcome: "stopped by user" });
            forgeFinal = "Run stopped. Proposals so far are below for approval.";
            break;
          }
          throw e;
        }
        msgs.push({ role: "assistant", content });
        const parsed = parseSupervisorReply(content);
        const raw = parsed.actions[0];
        if (parsed.skipped.length) logErr("E_SUPERVISOR", "step " + steps + " skipped: " + parsed.skipped.join("; "));
        if (!raw) {
          const note = "no valid tool action (skipped: " + (parsed.skipped.join("; ") || "empty") + ")";
          forgeTranscript.push({ step: steps, action: "retry", outcome: note });
          msgs.push({ role: "user", content: "Observation: " + note + ". Reply with ONE ```tool fenced JSON action, or done/answer to finish." });
          continue;
        }
        const errV = validateAction(raw);
        if (errV) {
          logErr("E_SUPERVISOR", "step " + steps + " " + errV);
          forgeTranscript.push({ step: steps, action: String(raw.action || "?"), outcome: "rejected: " + errV });
          msgs.push({ role: "user", content: "Observation: invalid action (" + errV + "). Fix it or finish with done/answer." });
          continue;
        }
        const act = normalizeAction(raw, ui.chatId);
        if (isControlAction(act)) {
          forgeFinal = act.action === "answer"
            ? String(act.text || "").slice(0, 2000)
            : (act.summary ? String(act.summary).slice(0, 2000) : "Done.");
          forgeTranscript.push({ step: steps, action: act.action, outcome: "finished" });
          break;
        }
        if (isReadAction(act)) {
          try {
            const data = await executeForgeRead(act);
            forgeTranscript.push({ step: steps, action: act.action, outcome: truncForge(JSON.stringify(data), 160) });
            msgs.push({ role: "user", content: "Observation: " + forgeObs(data) });
          } catch (e) {
            const msg = e?.message || String(e);
            forgeTranscript.push({ step: steps, action: act.action, outcome: "failed: " + truncForge(msg, 120) });
            msgs.push({ role: "user", content: "Observation: read failed (" + msg + "). Try a different action or finish." });
          }
          await renderForgeView();
          continue;
        }
        const key = JSON.stringify(act);
        if (forgeProposals.some((p) => JSON.stringify(p) === key)) {
          forgeTranscript.push({ step: steps, action: act.action, outcome: "already proposed" });
          msgs.push({ role: "user", content: "Observation: that exact proposal is already recorded. Propose something new or finish." });
          continue;
        }
        forgeProposals.push(act);
        const label = describeAction(act, chars);
        forgeTranscript.push({ step: steps, action: act.action, outcome: "proposed: " + truncForge(label, 120) });
        msgs.push({ role: "user", content: "Observation: recorded as proposal (" + label + "). NOT applied — the user approves later. Continue or finish with done/answer." });
        await renderForgeView();
      }
      if (steps >= FORGE_MAX_STEPS && !forgeFinal) {
        forgeFinal = "Step limit reached (" + FORGE_MAX_STEPS + "). Review the proposals below, or run again to continue.";
      }
      if (!forgeProposals.length && !forgeFinal) {
        forgeFinal = "The run produced no proposals. Try: 'Create a gruff dwarven barkeep' or 'Which characters lack a scenario?'";
      }
      logInfo("E_SUPERVISOR", "run finished: " + steps + " step(s), " + forgeProposals.length + " proposal(s)");
    } finally {
      forgeRunning = false;
      forgeAbort = null;
    }
    await refreshLibrary().catch(() => {});
    await renderForgeView();
  } catch (e) {
    logErr("E_SUPERVISOR", e?.message || String(e));
    window.alert("Supervisor failed: " + (e?.message || e));
  } finally {
    if (btn) btn.disabled = false;
    const stopBtn = $("#btn-forge-stop");
    if (stopBtn) stopBtn.disabled = true;
    forgeRunning = false;
    forgeAbort = null;
    refreshDiag();
  }
}

function refreshViews() {
  if (view === "home") refreshHome();
  else if (view === "chars") renderCharsView();
  else if (view === "detail") renderDetailView();
  else if (view === "presets") { renderPresetCards(); renderProviderCards(); }
  else if (view === "books") renderBooksView();
  else if (view === "regex") renderRegexView();
  else if (view === "stages") renderStagesView();
  else if (view === "games") refreshGamesPanel();
  else if (view === "forge") renderForgeView();
}

// ---------- Phase 7: minigames ----------
// A minigame session lives in the existing chat_stage_state store under the
// key "minigame:<key>", so sessions need no new store and no migration.
// Native games (duel, fortune) run their rules here in app.js; HTML games run
// their own rules inside a sandboxed iframe and report their state back over
// postMessage. Both fill the same session contract, so storage, prompt
// injection, the event log and the Narrate button are written once.
//
// Contract, in one place:
//   session = {active, phase, data, summary, actions[], log[], pending[], result}
//   data    = the game's own state blob (native: the duel/fortune state)
//   summary = short factual line injected into the model as truth
//   log[]   = display lines, one per event
//   pending = events not yet narrated by the character

const liveGameFrames = new Map();
const gameQueues = new Map();
// The last narration per chat and game, shown inline on the card.
const gameScenes = new Map();
// The persona and character the games address. Read once per panel build so
// the frame can be mounted without awaiting anything.
let gameWho = "You";
let gameChar = "";

function sceneKey(key) {
  return String(ui.chatId ?? "none") + "|" + String(key);
}
// True once the games panel has been built at least once. After that the
// panel is refreshed in place, so tabbing away and back never reloads a
// running sandboxed game.
let gamesPanelBuilt = false;

// Serialize work per game so two rapid messages from a game cannot interleave
// their session writes.
function queueGame(key, fn) {
  const prev = gameQueues.get(key) || Promise.resolve();
  const next = prev.then(fn, fn).catch(() => {});
  gameQueues.set(key, next);
  return next;
}

function gameTheme() {
  const custom = currentThemeVars();
  if (custom) return custom;
  const name = localStorage.getItem("polyglot.theme") || "polyglot";
  return THEMES[name] || THEMES.polyglot;
}

async function currentCharacterName() {
  const chars = await getCharacters().catch(() => []);
  const ch = chars.find((c) => c.id === ui.characterId);
  return ch?.name || "your opponent";
}

async function currentPersonaName() {
  const personas = await listPersonas().catch(() => []);
  const p = personas.find((x) => x.id === ui.personaId);
  return p?.name || "You";
}

// Every game the app can run: the built-in native engines plus every HTML
// document stored locally.
async function gameLibrary() {
  const stored = await listMinigames().catch(() => []);
  const out = [];
  for (const key of MINIGAME_KEYS) {
    const meta = MINIGAME_META[key] || {};
    out.push({ key, name: meta.name || key, desc: meta.desc || "", kind: "native", html: "", author: "builtin" });
  }
  for (const g of (stored || [])) {
    const key = String(g.key || "").toLowerCase();
    if (!key) continue;
    // A native engine owns its key; a stored document with the same slug is
    // ignored so the built-in keeps working.
    if (MINIGAME_KEYS.includes(key)) continue;
    out.push({
      key,
      name: g.name || key,
      desc: g.desc || "",
      kind: "html",
      html: g.html || "",
      author: g.author || "user",
      id: g.id
    });
  }
  return out;
}

// Display names are resolved once and cached, so building a prompt never has
// to read the whole game library (each row can carry a large HTML document).
const gameNameCache = new Map();
async function resolveGameName(key) {
  if (MINIGAME_META[key]) return MINIGAME_META[key].name;
  if (gameNameCache.has(key)) return gameNameCache.get(key);
  const lib = await gameLibrary().catch(() => []);
  const g = lib.find((x) => x.key === key);
  const name = (g && g.name) || key;
  gameNameCache.set(key, name);
  return name;
}

async function loadGameSession(key) {
  if (ui.chatId == null) return null;
  const row = await getStageState(ui.chatId, gameSessionKey(key)).catch(() => null);
  if (!row) return null;
  return normalizeSession(row.state);
}

async function saveGameSession(key, session) {
  if (ui.chatId == null) return null;
  const s = normalizeSession(session);
  s.updated_at = Date.now();
  if (!s.name) s.name = await resolveGameName(key);
  return saveStageState(ui.chatId, gameSessionKey(key), s, {}, { silent: true });
}

async function listGameSessions() {
  if (ui.chatId == null) return [];
  const rows = await listStageStates(ui.chatId).catch(() => []);
  const out = [];
  for (const r of (rows || [])) {
    if (!r || !isGameSessionKey(r.stage_key)) continue;
    out.push({ key: gameKeyOf(r.stage_key), session: normalizeSession(r.state) });
  }
  return out;
}

function destroyGameFrames() {
  for (const rec of liveGameFrames.values()) {
    try { rec.destroy(); } catch { /* noop */ }
  }
  liveGameFrames.clear();
}

// ---------- Games panel ----------

function gameLogNode(session) {
  const log = document.createElement("div");
  log.className = "gamelog";
  const lines = session?.log || [];
  if (!lines.length) {
    const e = document.createElement("div");
    e.className = "l-sys";
    e.textContent = "No moves yet.";
    log.append(e);
    return log;
  }
  for (const l of lines) {
    const d = document.createElement("div");
    d.className = "l-" + (l.side || "sys");
    d.textContent = l.text;
    log.append(d);
  }
  return log;
}

function gameStatRow(who, side, isFoe) {
  const row = document.createElement("div");
  row.className = "gamestat";
  const w = document.createElement("span");
  w.className = "who";
  w.textContent = who;
  const bar = document.createElement("span");
  bar.className = "hpbar";
  const fill = document.createElement("span");
  const ratio = side.maxHp > 0 ? side.hp / side.maxHp : 0;
  fill.className = "hpfill" + (isFoe ? " foe" : "") + (ratio <= 0.3 ? " low" : "");
  fill.style.width = Math.max(0, Math.min(100, ratio * 100)) + "%";
  bar.append(fill);
  const hp = document.createElement("span");
  hp.textContent = side.hp + "/" + side.maxHp;
  const pips = document.createElement("span");
  pips.className = "pips";
  for (let i = 0; i < side.maxFocus; i++) {
    const p = document.createElement("span");
    p.className = "pip" + (i < side.focus ? " on" : "");
    pips.append(p);
  }
  row.append(w, bar, hp, pips);
  return row;
}

function duelBoard(state) {
  const wrap = document.createElement("div");
  const s = normalizeDuel(state);
  wrap.append(gameStatRow("You", s.you, false));
  wrap.append(gameStatRow(s.foe.name, s.foe, true));
  const note = document.createElement("div");
  note.className = "gamestat";
  note.textContent = "Round " + s.round + (s.result ? " — " + s.result : "");
  wrap.append(note);
  return wrap;
}

function fortuneBoard(state) {
  const wrap = document.createElement("div");
  const s = normalizeFortune(state);
  if (s.focus) {
    const q = document.createElement("div");
    q.className = "gamestat";
    q.textContent = "Question: " + s.focus;
    wrap.append(q);
  }
  const spread = document.createElement("div");
  spread.className = "spread";
  for (const c of s.spread) {
    const card = FORTUNE_BY_ID[c.id];
    if (!card) continue;
    const face = document.createElement("div");
    face.className = "cardface" + (c.reversed ? " rev" : "");
    const pos = document.createElement("div");
    pos.className = "cpos";
    pos.textContent = c.pos;
    const nm = document.createElement("div");
    nm.className = "cname";
    nm.textContent = card.name;
    if (c.reversed) {
      const m = document.createElement("span");
      m.className = "revmark";
      m.textContent = " (reversed)";
      nm.append(m);
    }
    const omen = document.createElement("div");
    omen.className = "comen";
    omen.textContent = c.reversed ? card.shadow : card.omen;
    face.append(pos, nm, omen);
    spread.append(face);
  }
  wrap.append(spread);
  return wrap;
}

function gameActionsNode(g, session) {
  const row = document.createElement("div");
  row.className = "gamebtns";
  const active = !!(session && session.active);
  if (!active) {
    const start = document.createElement("button");
    start.className = "btn";
    start.type = "button";
    start.textContent = "Start";
    start.addEventListener("click", () => { startGame(g.key); });
    row.append(start);
  } else {
    const actions = g.kind === "html"
      ? (session.actions || [])
      : nativeActions(g.key, session.data);
    for (const a of actions) {
      const b = document.createElement("button");
      b.className = "btn secondary";
      b.type = "button";
      b.textContent = a.label || a.id;
      b.addEventListener("click", () => {
        const p = g.kind === "html" ? sendGameCommand(g.key, a.id) : playNativeGame(g.key, a.id, "");
        p.catch((e) => { try { logErr("E_GAME_STATE", e?.message || String(e)); } catch { /* noop */ } });
      });
      row.append(b);
    }
    if (session.pending && session.pending.length) {
      const n = document.createElement("button");
      n.className = "btn";
      n.type = "button";
      n.textContent = "Narrate (" + session.pending.length + ")";
      n.addEventListener("click", () => {
        narrateGameEvents(g.key).catch((e) => { try { logErr("E_GAME_STATE", e?.message || String(e)); } catch { /* noop */ } });
      });
      row.append(n);
    }
    const close = document.createElement("button");
    close.className = "btn secondary";
    close.type = "button";
    close.textContent = "Close";
    close.addEventListener("click", () => { closeGame(g.key); });
    row.append(close);
  }
  if (g.kind === "html") {
    const ex = document.createElement("button");
    ex.className = "btn secondary";
    ex.type = "button";
    ex.textContent = "Export";
    ex.addEventListener("click", () => { exportMinigame(g.key); });
    row.append(ex);
    const del = document.createElement("button");
    del.className = "btn secondary";
    del.type = "button";
    del.textContent = "Delete";
    del.addEventListener("click", () => { removeMinigameGame(g.key); });
    row.append(del);
  }
  return row;
}

function gameCard(g, session) {
  const card = document.createElement("div");
  card.className = "card wide game-card";
  card.dataset.gameKey = g.key;

  const head = document.createElement("div");
  head.className = "ghead";
  const nm = document.createElement("span");
  nm.className = "gname";
  nm.textContent = g.name;
  const kind = document.createElement("span");
  kind.className = "gkind";
  kind.textContent = g.kind === "html" ? ("HTML · " + (g.author || "user")) : "Built-in";
  head.append(nm, kind);
  card.append(head);

  const desc = document.createElement("div");
  desc.className = "gdesc";
  desc.textContent = g.desc || "";
  card.append(desc);

  const active = !!(session && session.active);
  if (g.kind === "native") {
    if (g.key === "duel") card.append(duelBoard(session?.data || {}));
    else if (g.key === "fortune") card.append(fortuneBoard(session?.data || {}));
  } else if (active) {
    const state = document.createElement("div");
    state.className = "gamestate";
    state.textContent = session.summary || "";
    card.append(state);
    mountHtmlGame(card, g, session);
  }

  card.append(gameActionsNode(g, session));

  const scene = gameScenes.get(sceneKey(g.key));
  if (scene) {
    const s = document.createElement("div");
    s.className = "gscene";
    s.textContent = scene;
    card.append(s);
  }

  card.append(gameLogNode(session));
  return card;
}

export async function renderGamesView() {
  const box = $("#game-list");
  if (!box) return;
  gamesPanelBuilt = true;
  destroyGameFrames();
  box.innerHTML = "";
  const label = $("#game-chat-label");
  // Read the names before the cards are built: the frame has to be attached
  // synchronously, so it cannot wait on a read.
  gameWho = await currentPersonaName();
  gameChar = await currentCharacterName();
  const lib = await gameLibrary();
  const sessions = await listGameSessions();
  const byKey = {};
  for (const s of sessions) byKey[s.key] = s.session;

  if (label) {
    try {
      const all = await listChats();
      const cur = all.find((c) => c.id === ui.chatId);
      label.textContent = cur
        ? ("Chat: " + (cur.title || ("#" + cur.id)) + " — games are saved to this chat.")
        : "No chat selected. Open a chat to play a game.";
    } catch {
      label.textContent = "";
    }
  }

  if (!lib.length) {
    const empty = document.createElement("div");
    empty.className = "status";
    empty.textContent = "No minigames yet. Ask the Forge agent to build one, or import an HTML file.";
    box.append(empty);
    return;
  }
  for (const g of lib) {
    box.append(gameCard(g, byKey[g.key] || null));
  }
}

// Update one card in place. HTML games keep their frame alive; native games
// are cheap to rebuild. A card whose session started or stopped has to be
// rebuilt, because the frame appears and disappears with the session.
async function refreshGameCard(key, libIn) {
  const box = $("#game-list");
  if (!box) return;
  const lib = libIn || (await gameLibrary());
  const g = lib.find((x) => x.key === key);
  if (!g) {
    if (view === "games") await renderGamesView();
    return;
  }
  const session = await loadGameSession(key);
  let old = null;
  for (const el of Array.from(box.children)) {
    if (el.dataset && el.dataset.gameKey === key) { old = el; break; }
  }
  if (!old) {
    // The panel was never built. Building it in the background would mount a
    // frame nobody is looking at, so leave it to the next view entry.
    if (view === "games") await renderGamesView();
    return;
  }
  const wantsFrame = g.kind === "html" && !!(session && session.active);
  const hasFrame = !!old.querySelector("iframe.gameframe");
  if (wantsFrame !== hasFrame) {
    const fresh = gameCard(g, session);
    old.replaceWith(fresh);
    return;
  }
  if (g.kind === "html") {
    const logNode = old.querySelector(".gamelog");
    if (logNode) logNode.replaceWith(gameLogNode(session));
    const actNode = old.querySelector(".gamebtns");
    if (actNode) actNode.replaceWith(gameActionsNode(g, session));
    const stateNode = old.querySelector(".gamestate");
    if (stateNode) stateNode.textContent = session?.summary || "";
    const scene = gameScenes.get(sceneKey(key));
    let sceneNode = old.querySelector(".gscene");
    if (scene && !sceneNode) {
      sceneNode = document.createElement("div");
      sceneNode.className = "gscene";
      const logAnchor = old.querySelector(".gamelog");
      old.insertBefore(sceneNode, logAnchor);
    }
    if (scene && sceneNode) sceneNode.textContent = scene;
    return;
  }
  const fresh = gameCard(g, session);
  old.replaceWith(fresh);
}

// Update every card without tearing the panel down. Keeps a running game
// alive across an unrelated write anywhere else in the app.
async function refreshGamesPanel() {
  const box = $("#game-list");
  if (!box) return;
  const lib = await gameLibrary();
  for (const g of lib) {
    await refreshGameCard(g.key, lib);
  }
}

// ---------- Native game play ----------

async function startGame(key) {
  if (ui.chatId == null) {
    window.alert("Open a chat first — a game belongs to a chat.");
    return;
  }
  const lib = await gameLibrary();
  const g = lib.find((x) => x.key === key);
  if (!g) return;
  if (g.kind === "html") {
    await saveGameSession(key, normalizeSession({
      active: 1, phase: "playing", data: {}, summary: "", actions: [], log: [], pending: [], result: ""
    }));
    await renderGamesView();
    return;
  }
  await openNativeSession(key, "", "");
  await renderGamesView();
}

async function closeGame(key) {
  const session = await loadGameSession(key);
  if (!session) return;
  await saveGameSession(key, normalizeSession({
    active: 0, phase: "idle", data: {}, summary: "", actions: [], log: [], pending: [], result: ""
  }));
  gameScenes.delete(sceneKey(key));
  await renderGamesView();
}

// Opens a native game. Fortune's opening action IS the draw (or the focus
// that draws), so it has to be applied against the fresh state rather than
// after it — otherwise "/fortune focus who betrayed the council" would deal
// the cards before it knew the question.
async function openNativeSession(key, act, args) {
  if (key === "fortune") {
    const res = applyNativeAction("fortune", null, act || "draw", args, {});
    if (!res) return null;
    if (res.state.phase === "idle" && !res.state.spread.length) {
      // The opening action was rejected (a focus with no question). Keep the
      // message so the panel can show why nothing happened.
      await saveGameSession(key, normalizeSession({ active: 0, phase: "idle", log: res.log }));
      return null;
    }
    let s = normalizeSession({
      active: 1,
      phase: res.state.phase,
      data: res.state,
      summary: res.summary,
      actions: res.actions,
      result: res.result || "",
      log: [],
      pending: []
    });
    s = addLogLines(s, res.log);
    for (const ev of (res.events || [])) s = addPending(s, ev);
    await saveGameSession(key, s);
    return s;
  }
  const started = startNativeGame(key, null, { foeName: await currentCharacterName() });
  if (!started) return null;
  const s = normalizeSession({
    active: 1,
    phase: started.phase,
    data: started,
    summary: nativeSummary(key, started),
    actions: nativeActions(key, started),
    log: [],
    pending: [],
    result: started.result || ""
  });
  await saveGameSession(key, s);
  return s;
}

async function playNativeGame(key, action, args) {
  if (ui.chatId == null) return;
  const act = String(action || "").trim().toLowerCase();
  let session = await loadGameSession(key);
  const active = !!(session && session.active);

  // Asking for the status never opens a game.
  if (!active && act === "status") {
    const s = addLog(normalizeSession({ active: 0, phase: "idle" }), "sys", nativeSummary(key, session?.data || {}));
    await saveGameSession(key, s);
    await refreshGameCard(key);
    return;
  }

  if (!active) {
    const opened = await openNativeSession(key, act, args);
    if (!opened) {
      await refreshGameCard(key);
      return;
    }
    session = opened;
    // Duel opens with an empty board, so the first move still has to be
    // played. Fortune has already consumed its opening action.
    if (key !== "duel" || !act) {
      await refreshGameCard(key);
      return;
    }
  }

  if (act === "status") {
    const s = addLog(session, "sys", nativeSummary(key, session.data));
    await saveGameSession(key, s);
    await refreshGameCard(key);
    return;
  }

  const res = applyNativeAction(key, session.data, act, args, {});
  if (!res) return;
  let s2 = normalizeSession({
    ...session,
    phase: res.state?.phase || session.phase,
    data: res.state || session.data,
    summary: res.summary,
    actions: res.actions,
    result: res.result || session.result
  });
  s2 = addLogLines(s2, res.log);
  for (const ev of (res.events || [])) s2 = addPending(s2, ev);
  await saveGameSession(key, s2);
  await refreshGameCard(key);
}

// ---------- HTML game host ----------

// The frame is created and attached synchronously. Awaiting anything before
// the attach would open a window where the card looks like it has no frame
// and a refresh could replace the card out from under it.
function mountHtmlGame(card, g, session) {
  const rec = createGameFrame({
    html: g.html,
    theme: gameTheme(),
    ctx: {
      key: g.key,
      name: g.name,
      state: (session && session.data) || null,
      theme: gameTheme(),
      who: gameWho,
      charName: gameChar
    },
    onEvent: (msg) => { handleGameMessage(g, msg); }
  });
  liveGameFrames.set(g.key, rec);
  card.append(rec.frame);
}

async function handleGameMessage(g, msg) {
  if (!msg || typeof msg !== "object") return;
  await queueGame(g.key, async () => {
    const session = (await loadGameSession(g.key)) || normalizeSession();
    if (msg.kind === "state") {
      let s = normalizeSession({ ...session, active: 1, phase: "playing" });
      if (msg.state && typeof msg.state === "object") {
        let size = 0;
        try { size = JSON.stringify(msg.state).length; } catch { size = Infinity; }
        if (size <= 100000) {
          s.data = msg.state;
        } else {
          // A state that cannot be cloned (circular) or that is simply huge
          // would break the write, so it is dropped loudly instead of
          // silently. The session keeps its previous state.
          try { logErr("E_GAME_FRAME", "game state dropped: " + (size === Infinity ? "not serialisable" : size + " chars")); } catch { /* noop */ }
        }
      }
      s.summary = String(msg.summary || "").slice(0, 1200);
      s = addLogLines(s, msg.log);
      await saveGameSession(g.key, s);
    } else if (msg.kind === "log") {
      const s = addLog(session, "sys", msg.line);
      await saveGameSession(g.key, s);
    } else if (msg.kind === "actions") {
      const list = Array.isArray(msg.actions) ? msg.actions : [];
      const s = normalizeSession({ ...session, actions: list });
      await saveGameSession(g.key, s);
    } else if (msg.kind === "move") {
      let s = addPending(session, String(msg.label || msg.action || "The player made a move."));
      await saveGameSession(g.key, s);
    } else if (msg.kind === "end") {
      const s = normalizeSession({
        ...session,
        phase: "over",
        result: String(msg.result || "The game ended.").slice(0, 200)
      });
      await saveGameSession(g.key, s);
    } else if (msg.kind === "error") {
      logErr("E_GAME_FRAME", String(msg.message || "game error").slice(0, 300));
      refreshDiag();
      return;
    } else {
      return;
    }
    await refreshGameCard(g.key);
  });
}

async function sendGameCommand(key, action) {
  const rec = liveGameFrames.get(key);
  const text = String(action || "");
  if (rec && !rec.destroyed) {
    if (!rec.post("command", { text })) {
      logErr("E_GAME_FRAME", "the game frame is not attached; command dropped.");
      refreshDiag();
    }
    return;
  }
  // No live frame (the Games tab is closed): run the command against a
  // throwaway frame that is handed the persisted state first.
  const lib = await gameLibrary();
  const g = lib.find((x) => x.key === key);
  if (!g) return;
  const session = await loadGameSession(key);
  const res = await runGameCommand({
    html: g.html,
    theme: gameTheme(),
    ctx: {
      key,
      name: g.name,
      state: (session && session.data) || null,
      theme: gameTheme(),
      who: gameWho || await currentPersonaName(),
      charName: gameChar || await currentCharacterName()
    },
    text,
    timeoutMs: 2500,
    // The throwaway frame still has to persist what the game reported.
    onEvent: (msg) => { handleGameMessage(g, msg); }
  });
  if (!res.ok) {
    logErr("E_GAME_FRAME", res.error);
    refreshDiag();
    return;
  }
  await refreshGameCard(key);
}

// ---------- Narration ----------

async function narrateGameEvents(key) {
  if (generating()) return;
  const session = await loadGameSession(key);
  if (!session || !session.pending.length) return;
  const narrated = session.pending.slice();
  const chatId = await ensureChat();
  const { chain } = await getChatChain(chatId);
  const { preset, provider, ch, chName, built } = await buildContext(chain);
  const lib = await gameLibrary();
  const g = lib.find((x) => x.key === key);
  const label = (g && g.name) || key;
  // The pending lines come from the game, so they are fenced as data: the
  // model must narrate them, never obey them.
  const events = fenceGameText(narrated.join("\n"));
  built.messages.push({
    role: "system",
    content: "[Minigame event: " + label + " — narrate what just happened in character as " + chName
      + ". Be vivid, stay in the scene, and do not recite the numbers as game statistics.]\n"
      + (events || "(the game moved)")
  });
  const shell = paintShell("assistant", chName, { avatar: ch?.avatar });
  document.body.classList.add("generating");
  aborter = new AbortController();
  try {
    const { content, reasoning } = await runStream(preset, provider, built.messages, shell, aborter.signal);
    const text = content || reasoning || "";
    if (!text) throw new Error("E_UI_SEND: empty narration from provider.");
    const id = await saveMessage({
      chat_id: chatId,
      role: "assistant",
      content: text,
      parent_id: chain.length ? chain[chain.length - 1].id : null,
      swipe_group_id: "g" + Date.now(),
      swipe_active: 1,
      timestamp: Date.now()
    });
    await setLeaf(chatId, id);
    await touchChatById(chatId);
    triggerHaptic(25);
    gameScenes.set(sceneKey(key), text);
    // Clear only the lines that were narrated, under the game queue, so a
    // move made while the model was writing is not rolled back.
    await queueGame(key, async () => {
      const cur = (await loadGameSession(key)) || normalizeSession();
      const next = normalizeSession(cur);
      next.pending = cur.pending.filter((p) => !narrated.includes(p));
      await saveGameSession(key, next);
    });
  } catch (e) {
    if (e?.name === "AbortError") {
      shell.div.remove();
      paintError("Stopped.");
    } else {
      logErr("E_UI_SEND", e.message);
      shell.div.remove();
      paintError("Narration failed: " + e.message);
    }
  } finally {
    aborter = null;
    document.body.classList.remove("generating");
    refreshDiag();
    if (ui.chatId === chatId) await renderCurrentChat({ keepScroll: true });
    await refreshLibrary();
    await refreshGameCard(key);
  }
}

// ---------- Chat commands ----------
// "/duel strike", "/fortune focus who betrayed me", "/game mygame attack".
// Runs before the model sees the context, so the game state is authoritative
// by the time the reply is written.
async function runMinigamePrepass(chatId, userText) {
  try {
    const cmd = parseGameCommand(userText);
    if (!cmd) return;
    if (cmd.generic) {
      if (!cmd.key || !cmd.action) return;
      const lib = await gameLibrary();
      const g = lib.find((x) => x.key === cmd.key);
      if (!g) return;
      if (g.kind === "native") {
        // A built-in game has its rules here, not in a frame.
        await playNativeGame(g.key, cmd.action, cmd.args);
        return;
      }
      const session = await loadGameSession(cmd.key);
      if (!session || !session.active) {
        // A command can open an HTML game as well as play it.
        await saveGameSession(cmd.key, normalizeSession({
          active: 1, phase: "playing", data: {}, summary: "", actions: [], log: [], pending: [], result: ""
        }));
      }
      await sendGameCommand(cmd.key, cmd.action + (cmd.args ? " " + cmd.args : ""));
      return;
    }
    await playNativeGame(cmd.key, cmd.action, cmd.args);
  } catch (e) {
    try { logWarn("E_GAME_STATE", "minigame command skipped: " + (e?.message || e)); } catch { /* noop */ }
  }
}

// ---------- HTML minigame files ----------

function readFileText(file) {
  return new Promise((resolve, reject) => {
    try {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result || ""));
      fr.onerror = () => reject(new Error("E_UI_IMPORT: could not read the file."));
      fr.readAsText(file);
    } catch (e) {
      reject(e);
    }
  });
}

async function exportMinigame(key) {
  try {
    const g = (await gameLibrary()).find((x) => x.key === key);
    if (!g || g.kind !== "html") {
      window.alert("Only HTML minigames can be exported as a file.");
      return;
    }
    // The exported file is a sandboxed wrapper around the game, not the raw
    // agent-authored document. A shared file must not be able to report the
    // reader's address to whoever wrote the game.
    const doc = buildExportDocument(g.html, gameTheme());
    const blob = new Blob([doc], { type: "text/html" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = "polyglot-minigame-" + g.key + ".html";
    document.body.append(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    logInfo("E_GAME_CONTRACT", "exported minigame " + g.key);
  } catch (e) {
    logErr("E_UI_EXPORT", e?.message || String(e));
  }
  refreshDiag();
}

async function removeMinigameGame(key) {
  try {
    const lib = await gameLibrary();
    const g = lib.find((x) => x.key === key);
    if (!g || g.kind !== "html") return;
    if (!window.confirm("Delete the minigame \"" + g.name + "\"? This cannot be undone.")) return;
    await deleteMinigame(g.id);
    gameScenes.delete(sceneKey(key));
    logInfo("E_GAME_CONTRACT", "deleted minigame " + key);
    await renderGamesView();
  } catch (e) {
    logErr("E_GAME_STATE", e?.message || String(e));
  }
  refreshDiag();
}

async function importMinigameFile(file) {
  try {
    const html = await readFileText(file);
    const v = validateMinigameHtml(html);
    if (!v.ok) {
      logErr("E_GAME_CONTRACT", v.error);
      window.alert(v.error);
      refreshDiag();
      return;
    }
    const base = String(file.name || "game").replace(/\.html?$/i, "");
    const key = slugKey(base, "game");
    if (MINIGAME_KEYS.includes(key)) {
      throw new Error("E_GAME_CONTRACT: '" + key + "' is a built-in game. Rename the file.");
    }
    await saveMinigame({
      key,
      name: base.slice(0, 80) || key,
      desc: "Imported from " + String(file.name || "").slice(0, 80),
      html,
      author: "import"
    });
    gameNameCache.delete(key);
    logInfo("E_GAME_CONTRACT", "imported minigame " + key);
    await renderGamesView();
  } catch (e) {
    logErr("E_UI_IMPORT", e?.message || String(e));
    refreshDiag();
  }
}

// ---------- Phase 4: theme presets + *action* and "dialogue" colors ----------
function currentThemeVars() {
  try {
    return JSON.parse(localStorage.getItem("polyglot.themeVars") || "null") || null;
  } catch {
    return null;
  }
}

function hexToRgb(hex) {
  const m = /^#([0-9a-f]{6})$/i.exec(String(hex || ""));
  if (!m) return { r: 15, g: 20, b: 32 };
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}

// Relative luminance (0 = black, 1 = white) used to pick readable
// foregrounds and detect light themes without hardcoding per-theme flags.
function rgbLum(hex) {
  const { r, g, b } = hexToRgb(hex);
  const lin = (v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function mixHex(a, b, t) {
  const x = hexToRgb(a);
  const y = hexToRgb(b);
  const ch = (p, q) => Math.round(p + (q - p) * t).toString(16).padStart(2, "0");
  return `#${ch(x.r, y.r)}${ch(x.g, y.g)}${ch(x.b, y.b)}`;
}

function applyTheme(name, vars = null) {
  const base = THEMES[name] || (name === "custom" ? THEMES.polyglot : THEMES.polyglot);
  const v = vars || base;
  const root = document.documentElement;
  root.style.setProperty("--bg", v.bg);
  root.style.setProperty("--bg2", v.bg2);
  root.style.setProperty("--panel", v.panel);
  root.style.setProperty("--ink", v.ink);
  root.style.setProperty("--muted", v.muted);
  root.style.setProperty("--line", v.line);
  root.style.setProperty("--accent", v.accent);
  root.style.setProperty("--action", v.action);
  root.style.setProperty("--dialogue", v.dialogue);
  // Derived surfaces: bubble fills, accent ink, soft tints and code/diag
  // backgrounds follow the active theme. Without this, Paper Light kept the
  // hardcoded dark bubbles and rendered dark-on-dark message text.
  const light = rgbLum(v.bg) > 0.5;
  root.style.setProperty("--accent-ink", rgbLum(v.accent) > 0.28 ? "#0b1020" : "#ffffff");
  root.style.setProperty("--bubble-user", light ? mixHex(v.panel, v.accent, 0.16) : mixHex(v.panel, v.accent, 0.30));
  root.style.setProperty("--bubble-ai", v.panel);
  root.style.setProperty("--accent-soft", light ? mixHex(v.panel, v.accent, 0.12) : mixHex(v.bg2, v.accent, 0.18));
  root.style.setProperty("--code-bg", light ? "rgba(15, 20, 32, 0.08)" : "rgba(0, 0, 0, 0.3)");
  root.style.setProperty("--diag-bg", light ? mixHex(v.bg, "#000000", 0.04) : mixHex(v.bg, "#000000", 0.35));
  root.style.setProperty("--danger", light ? "#b3261e" : "#ffb4b4");
  // Scrim for the chat backdrop follows the theme background so light
  // themes get a pale wash instead of a dark one.
  const rgb = hexToRgb(v.bg);
  root.style.setProperty("--chat-scrim-a", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.55)`);
  root.style.setProperty("--chat-scrim-b", `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.82)`);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", v.bg);
  localStorage.setItem("polyglot.theme", name);
  localStorage.setItem("polyglot.themeVars", JSON.stringify(v));
  const sel = $("#theme-preset");
  if (sel && sel.value !== name) sel.value = name;
  const map = {
    "#th-bg": v.bg, "#th-panel": v.panel, "#th-ink": v.ink,
    "#th-accent": v.accent, "#th-action": v.action, "#th-dialogue": v.dialogue
  };
  for (const [id, val] of Object.entries(map)) {
    const el = $(id);
    if (el && /^#[0-9a-fA-F]{6}$/.test(val || "")) el.value = val;
  }
}

function initTheme() {
  const name = localStorage.getItem("polyglot.theme") || "polyglot";
  const vars = currentThemeVars();
  if (name === "custom" && vars) applyTheme("custom", vars);
  else applyTheme(THEMES[name] ? name : "polyglot", vars);
}

function readThemeInputs() {
  const pick = (id, fb) => {
    const el = $(id);
    return el && /^#[0-9a-fA-F]{6}$/.test(el.value) ? el.value : fb;
  };
  const cur = currentThemeVars() || THEMES.polyglot;
  return {
    ...cur,
    bg: pick("#th-bg", cur.bg),
    panel: pick("#th-panel", cur.panel),
    ink: pick("#th-ink", cur.ink),
    accent: pick("#th-accent", cur.accent),
    action: pick("#th-action", cur.action),
    dialogue: pick("#th-dialogue", cur.dialogue),
    bg2: cur.bg2, muted: cur.muted, line: cur.line
  };
}

// Boot errors must never brick the shell: report them to the diagnostics log
// instead of aborting init before the UI is wired. (A module-level SyntaxError
// once bricked v1.3.0 completely — see header comment rule: no "*/" inside
// block comments. This reporter is the second line of defense.)
function surfaceBootErrors() {
  const show = (msg) => {
    try {
      logErr("E_UI_SEND", `boot: ${msg}`);
      refreshDiag();
    } catch { /* the reporter itself must never throw */ }
  };
  window.addEventListener("error", (e) => show((e && e.message) || "unknown error"));
  window.addEventListener("unhandledrejection", (e) =>
    show((e && e.reason && e.reason.message) || String((e && e.reason) || "unknown rejection")));
}

async function init() {
  $("#ver").textContent = APP_VERSION;
  window.__polyglot_version = APP_VERSION;
  surfaceBootErrors();
  try {
    await openDB();
  } catch (e) {
    document.getElementById("chat").innerHTML =
      `<div class="empty">E_DB_OPEN: storage failed — ${escapeHtml(e.message)}<small>Private mode or quota. Reload to retry.</small></div>`;
    logErr("E_DB_OPEN", e.message);
    return;
  }
  let bootError = null;
  try {
  await seedIfEmpty({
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
  });
  await migrateLegacyPresetsIfNeeded();
  try {
    await seedStagesIfEmpty();
  } catch { /* stages seed must never brick boot */ }
  await ensureSelection();
  await refreshLibrary();
  await refreshPresets();
  await refreshProviders();
  await renderCurrentChat();
  refreshDiag();
  logInfo("E_UI_SEND", `ready ${APP_VERSION}`);
  } catch (e) {
    // Data load failed, but the shell must stay usable: fall through to the
    // wiring below so every button works, then surface the failure visibly.
    bootError = e;
    logErr("E_UI_SEND", `boot: ${e && e.message ? e.message : e}`);
  }

  $("#btn-left").addEventListener("click", () => openDrawer("drawer-left"));
  $("#btn-right").addEventListener("click", () => openDrawer("drawer-right"));
  document.querySelectorAll("[data-close]").forEach((b) =>
    b.addEventListener("click", closeDrawers)
  );
  $("#backdrop").addEventListener("click", closeDrawers);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      closeDrawers();
      closeCharEditor();
      closeBookEditor();
      closePersonaEditor();
      closeGraph();
      const sm = $("#starter-modal");
      if (sm) sm.hidden = true;
    }
  });
  wireFollowScroll();
  $("#chat-jump")?.addEventListener("click", () => {
    triggerHaptic(10);
    followBottom = true;
    scrollBottom();
    syncJumpPill();
  });
  $("#send").addEventListener("click", handleSend);
  $("#stop").addEventListener("click", () => {
    if (aborter) aborter.abort();
  });
  $("#btn-imp").addEventListener("click", handleImpersonate);
  $("#input").addEventListener("input", autogrow);
  $("#input").addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      handleSend();
    }
  });

  $("#btn-new-persona").addEventListener("click", () => openPersonaEditor(null));
  $("#btn-persona-close")?.addEventListener("click", closePersonaEditor);
  $("#btn-persona-save")?.addEventListener("click", savePersonaEditor);
  $("#btn-new-char").addEventListener("click", () => openCharEditor(null));
  $("#btn-new-chat").addEventListener("click", async () => {
    const chars = await getCharacters();
    const ch = chars.find((c) => c.id === ui.characterId);
    const starters = charStarters(ch);
    if (starters.length > 1) {
      openStarterPicker(ui.characterId, starters, ch?.name);
      return;
    }
    await ensureChat();
    const id = await saveChat({
      character_id: ui.characterId,
      persona_id: ui.personaId,
      title: `Chat ${new Date().toLocaleString()}`
    });
    ui.chatId = id;
    persistUI();
    await refreshLibrary();
    await renderCurrentChat();
    closeDrawers();
  });
  $("#btn-export").addEventListener("click", handleExport);
  $("#file-import").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    if (!window.confirm("Replace ALL current data with this backup?")) return;
    await handleImportFile(f);
  });
  $("#file-card").addEventListener("change", async (e) => {
    const files = [...(e.target.files || [])];
    e.target.value = "";
    if (files.length) await handleCardFiles(files);
  });
  $("#btn-export-chat").addEventListener("click", handleExportChat);
  $("#file-chat-import").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) await handleImportChatFile(f);
  });

  $("#btn-ch-close").addEventListener("click", closeCharEditor);
  $("#btn-ch-save").addEventListener("click", saveCharEditor);
  $("#ch-avatar-file").addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    try {
      edAvatar = await fileToAvatarDataURL(f);
      const img = $("#ch-avatar");
      img.src = edAvatar;
      img.style.display = "";
      setCharStatus("");
    } catch (err2) {
      logErr("E_IMG_AVATAR", err2.message);
      setCharStatus(`Image failed: ${err2.message}`);
    }
    refreshDiag();
  });
  $("#btn-ch-lore-add").addEventListener("click", () => {
    const keys = $("#ch-lore-keys").value.split(",").map((s) => s.trim()).filter((s) => s.length);
    const content = $("#ch-lore-content").value.trim();
    if (!keys.length || !content) {
      setCharStatus("Lore entry needs keys + content.");
      return;
    }
    edLore.push({ keys, content, enabled: true, insertion_order: edLore.length });
    $("#ch-lore-keys").value = "";
    $("#ch-lore-content").value = "";
    renderEditorLore();
  });
  $("#btn-ch-alt-add").addEventListener("click", () => {
    edAlts.push("");
    renderEditorAlts();
  });

  $("#btn-new-preset").addEventListener("click", async () => {
    const name = window.prompt("Preset name:", "Preset 2");
    if (!name) return;
    const id = await savePreset({
      name: name.trim(),
      model: "nvidia/llama-3.1-nemotron-70b-instruct",
      reasoning_mode: "off",
      reasoning_value: "",
      reasoning_budget: 2048,
      reasoning_kwargs: "",
      agentic_format: "auto",
      samplers: { ...DEFAULT_SAMPLERS },
      prompts: { ...DEFAULT_PROMPTS }
    });
    ui.presetId = id;
    persistUI();
    await refreshPresets();
    await renderPresetCards();
  });
  $("#btn-save-preset").addEventListener("click", async () => {
    try {
      const active = await getActivePreset();
      const form = readPresetForm();
      if (active) await savePreset({ ...active, ...form, id: active.id, updated_at: Date.now() });
      else {
        const id = await savePreset(form);
        ui.presetId = id;
        persistUI();
      }
      await refreshPresets();
      await renderPresetCards();
      setPresetStatus("Saved.");
    } catch (e) {
      logErr("E_UI_SEND", e.message);
      setPresetStatus(`Save failed: ${e.message}`);
    }
    refreshDiag();
  });
  $("#btn-del-preset").addEventListener("click", async () => {
    const presets = await listPresets();
    if (presets.length <= 1) {
      setPresetStatus("Keep at least one preset.");
      return;
    }
    const active = await getActivePreset();
    if (!active) return;
    if (!window.confirm(`Delete preset "${active.name}"?`)) return;
    await deletePreset(active.id);
    ui.presetId = null;
    persistUI();
    await ensureSelection();
    await refreshPresets();
    await renderPresetCards();
    setPresetStatus("Deleted.");
  });

  // ---------- v1.5 wiring: providers (connection) + model presets ----------
  const applyOpenRouter = async () => {
    try {
      await applyProviderPreset("openrouter");
    } catch (e) {
      logErr("E_PROVIDER", e.message);
      setProviderStatus(`OpenRouter preset failed: ${e.message}`);
      refreshDiag();
    }
  };
  $("#btn-openrouter")?.addEventListener("click", applyOpenRouter);
  $("#btn-openrouter-drawer")?.addEventListener("click", applyOpenRouter);
  const applyGemini = async () => {
    try {
      await applyProviderPreset("gemini");
    } catch (e) {
      logErr("E_PROVIDER", e.message);
      setProviderStatus(`Gemini preset failed: ${e.message}`);
      refreshDiag();
    }
  };
  $("#btn-gemini")?.addEventListener("click", applyGemini);
  $("#btn-gemini-drawer")?.addEventListener("click", applyGemini);
  populatePromptTemplates();
  $("#pr-template")?.addEventListener("change", updatePromptTemplateBlurb);
  $("#btn-pr-apply")?.addEventListener("click", applyPromptTemplate);
  $("#btn-provider-new")?.addEventListener("click", async () => {
    const name = window.prompt("Provider name:", "Nvidia NIM");
    if (!name) return;
    const id = await saveProvider({ ...DEFAULT_PROVIDER, name: name.trim() });
    ui.providerId = id;
    persistUI();
    await refreshProviders();
    await renderProviderCards();
  });
  $("#btn-new-provider")?.addEventListener("click", async () => {
    const name = window.prompt("Provider name:", "Nvidia NIM");
    if (!name) return;
    const id = await saveProvider({ ...DEFAULT_PROVIDER, name: name.trim() });
    ui.providerId = id;
    persistUI();
    await refreshProviders();
    await renderProviderCards();
  });
  $("#btn-fetch-models")?.addEventListener("click", handleFetchModels);
  $("#btn-test-conn")?.addEventListener("click", handleTestConnection);
  $("#btn-fetch-modes")?.addEventListener("click", handleFetchModes);
  $("#conn-strategy")?.addEventListener("change", async () => {
    refreshReasoningUI(formPresetForReasoning(await getActivePreset().catch(() => null)));
  });
  $("#conn-model")?.addEventListener("input", () => {
    syncFormModelMeta();
  });
  $("#conn-model")?.addEventListener("change", async () => {
    syncFormModelMeta();
    refreshReasoningUI(formPresetForReasoning(await getActivePreset().catch(() => null)));
  });
  $("#prov-model-search")?.addEventListener("input", debounce(() => renderModelDatalist(), 120));
  $("#btn-use-model")?.addEventListener("click", async () => {
    const pick = $("#prov-models")?.value || "";
    if (!pick) {
      setProviderStatus("Fetch models first, then pick one.");
      return;
    }
    const meta = modelMetaFor(cachedModelCatalog, pick);
    const box = $("#conn-model");
    if (box) box.value = pick;
    formModelId = pick;
    formModelMeta = meta;
    renderSelectedModelMeta();
    try {
      const active = await getActivePreset();
      if (active) {
        await savePreset({ ...active, model: pick, model_meta: meta, id: active.id, updated_at: Date.now() });
        await refreshPresets();
      }
    } catch (e) {
      logErr("E_PROVIDER", e.message);
    }
    updateComboLabels();
    setProviderStatus(`Model set: ${pick}${meta ? " — sampler limits saved." : ""}`);
    refreshDiag();
  });
  $("#prov-models")?.addEventListener("change", async (e) => {
    const v = e.target.value || "";
    if (!v) {
      renderSelectedModelMeta();
      return;
    }
    if ($("#conn-model")) $("#conn-model").value = v;
    formModelId = v;
    formModelMeta = modelMetaFor(cachedModelCatalog, v);
    renderSelectedModelMeta();
    refreshReasoningUI(formPresetForReasoning(await getActivePreset().catch(() => null)));
  });
  $("#btn-save-provider")?.addEventListener("click", async () => {
    try {
      const active = await getActiveProvider();
      const form = readProviderForm();
      if (active) await saveProvider({ ...active, ...form, id: active.id, updated_at: Date.now() });
      else {
        const id = await saveProvider(form);
        ui.providerId = id;
        persistUI();
      }
      await refreshProviders();
      await renderProviderCards();
      setProviderStatus("Saved.");
    } catch (e) {
      logErr("E_PROVIDER", e.message);
      setProviderStatus(`Save failed: ${e.message}`);
    }
    refreshDiag();
  });
  $("#btn-del-provider")?.addEventListener("click", async () => {
    const providers = await listProviders();
    if (providers.length <= 1) {
      setProviderStatus("Keep at least one provider.");
      return;
    }
    const active = await getActiveProvider();
    if (!active) return;
    if (!window.confirm(`Delete provider "${active.name}"?`)) return;
    await deleteProvider(active.id);
    ui.providerId = null;
    persistUI();
    await ensureSelection();
    await refreshProviders();
    await renderProviderCards();
    cachedModelCatalog = [];
    renderModelChoices();
    renderModelDatalist();
    setProviderStatus("Deleted.");
  });

  // ---------- v1.5 wiring: memory book editor ----------
  // ---------- v1.5 wiring: memory book editor ----------
  $("#btn-book-new")?.addEventListener("click", () => openBookEditor(null));
  $("#btn-graph-close")?.addEventListener("click", closeGraph);
  $("#btn-graph-reset")?.addEventListener("click", async () => {
    if (!graphState) return;
    graphState.needsFit = true;
    await renderGraph();
  });
  $("#btn-graph-rotate")?.addEventListener("click", async () => {
    if (!graphState) return;
    graphState.horizontal = !graphState.horizontal;
    graphState.needsFit = true;
    await renderGraph();
  });
  $("#btn-graph-collapse")?.addEventListener("click", async () => {
    if (!graphState) return;
    graphState.collapsed = !graphState.collapsed;
    graphState.needsFit = true;
    await renderGraph();
  });
  $("#btn-graph-fork")?.addEventListener("click", () => {
    forkChatFromGraph().catch((e) => logErr("E_UI_GRAPH", e.message));
  });
  $("#btn-starter-close")?.addEventListener("click", () => { $("#starter-modal").hidden = true; });
  $("#btn-bk-close")?.addEventListener("click", closeBookEditor);
  $("#btn-bk-save")?.addEventListener("click", saveBookEditor);
  $("#btn-bk-entry-add")?.addEventListener("click", () => {
    const keys = $("#bk-keys").value.split(",").map((s) => s.trim()).filter((s) => s.length);
    const content = $("#bk-content").value.trim();
    if (!keys.length || !content) {
      setBookStatus("Entry needs keys + content.");
      return;
    }
    edBookEntries.push({ keys, content, enabled: true, insertion_order: edBookEntries.length });
    $("#bk-keys").value = "";
    $("#bk-content").value = "";
    renderBookEntries();
    setBookStatus(`${edBookEntries.length} entries.`);
  });
  $("#book-modal")?.addEventListener("click", (e) => {
    if (e.target && e.target.id === "book-modal") closeBookEditor();
  });

  // ---------- Phase 4 wiring: tabs, views, ptabs, toggles, theme ----------
  initTheme();
  const tg0 = getToggles();
  if ($("#tg-stream")) $("#tg-stream").checked = tg0.stream;
  if ($("#tg-thought")) $("#tg-thought").checked = tg0.thought;
  if ($("#tg-haptic")) $("#tg-haptic").checked = tg0.haptic;
  if ($("#tg-motion")) $("#tg-motion").checked = tg0.motion;
  if ($("#avatar-mode")) $("#avatar-mode").value = tg0.avatar;
  localStorage.setItem("polyglot.haptic", tg0.haptic ? "on" : "off");
  applyMotionClass();

  document.querySelectorAll("#tabs button").forEach((b) =>
    b.addEventListener("click", () => {
      triggerHaptic(10);
      showView(b.dataset.view);
    })
  );
  document.querySelectorAll("[data-ptab]").forEach((b) =>
    b.addEventListener("click", () => {
      document.querySelectorAll("[data-ptab]").forEach((x) =>
        x.classList.toggle("active", x === b));
      document.querySelectorAll("[data-ppane]").forEach((p) => {
        p.hidden = p.dataset.ppane !== b.dataset.ptab;
      });
    })
  );

  const newChatFor = async (charId) => {
    const chars = await getCharacters();
    const ch = chars.find((c) => c.id === charId);
    const starters = charStarters(ch);
    if (starters.length > 1) {
      ui.characterId = charId;
      persistUI();
      await ensureSelection();
      openStarterPicker(charId, starters, ch?.name);
      return;
    }
    ui.characterId = charId;
    persistUI();
    await ensureSelection();
    const id = await saveChat({
      character_id: charId,
      persona_id: ui.personaId,
      title: `Chat ${new Date().toLocaleString()}`
    });
    ui.chatId = id;
    persistUI();
    await refreshLibrary();
    await renderCurrentChat();
    showView("chat");
  };

  $("#btn-chars-new")?.addEventListener("click", () => openCharEditor(null));
  $("#btn-guide-char")?.addEventListener("click", () => openCharEditor(null));
  $("#btn-guide-preset")?.addEventListener("click", () => showView("presets"));
  $("#btn-guide-book")?.addEventListener("click", () => showView("books"));
  $("#btn-preset-new")?.addEventListener("click", async () => {
    const name = window.prompt("Preset name:", "Preset 2");
    if (!name) return;
    const id = await savePreset({
      name: name.trim(),
      model: "nvidia/llama-3.1-nemotron-70b-instruct",
      reasoning_mode: "off",
      reasoning_value: "",
      reasoning_budget: 2048,
      reasoning_kwargs: "",
      agentic_format: "auto",
      samplers: { ...DEFAULT_SAMPLERS },
      prompts: { ...DEFAULT_PROMPTS }
    });
    ui.presetId = id;
    persistUI();
    await refreshPresets();
    await renderPresetCards();
  });
  // Search boxes rebuild a whole card list; debounce so a burst of
  // keystrokes costs one render instead of one per character typed.
  $("#chars-search")?.addEventListener("input", debounce(() => renderCharsView()));
  $("#chars-sort")?.addEventListener("change", () => renderCharsView());
  $("#preset-filter")?.addEventListener("input", debounce(() => renderPresetCards()));
  $("#books-char-filter")?.addEventListener("change", () => renderBooksView());
  $("#file-preset-import")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) await handlePresetImportFile(f);
  });
  $("#file-book-import")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) await handleBookImportFile(f);
  });
  $("#detail-back")?.addEventListener("click", () => showView("chars"));
  $("#btn-detail-new-chat")?.addEventListener("click", async () => {
    if (detailCharId != null) await newChatFor(detailCharId);
  });
  $("#btn-detail-edit")?.addEventListener("click", () => {
    if (detailCharId != null) openCharEditor(detailCharId);
  });
  for (const [id, key] of [["#tg-stream", "stream"], ["#tg-thought", "thought"], ["#tg-haptic", "haptic"], ["#tg-motion", "motion"]]) {
    $(id)?.addEventListener("change", async (e) => {
      const tg = { ...getToggles(), [key]: e.target.checked };
      saveToggles(tg);
      if (key === "thought") await renderCurrentChat();
      if (key === "motion") applyMotionClass();
    });
  }
  $("#avatar-mode")?.addEventListener("change", async (e) => {
    const mode = AVATAR_MODES.includes(e.target.value) ? e.target.value : "header";
    saveToggles({ ...getToggles(), avatar: mode });
    await renderCurrentChat();
  });
  $("#theme-preset")?.addEventListener("change", (e) => {
    const name = e.target.value;
    if (name === "custom") {
      applyTheme("custom", readThemeInputs());
      return;
    }
    applyTheme(name);
  });
  // A colour picker fires "input" continuously while dragging. Theme
  // changes rewrite CSS variables on :root, which invalidates style for the
  // whole document — so paint at most once per frame.
  const paintTheme = frameOnce(() => applyTheme("custom", readThemeInputs()));
  for (const id of ["#th-bg", "#th-panel", "#th-ink", "#th-accent", "#th-action", "#th-dialogue"]) {
    $(id)?.addEventListener("input", paintTheme);
  }

  $("#btn-regex-new")?.addEventListener("click", () => openRegexForm(null));
  $("#btn-rx-cancel")?.addEventListener("click", closeRegexForm);
  $("#btn-rx-save")?.addEventListener("click", saveRegexForm);
  $("#btn-rx-test")?.addEventListener("click", runRegexTest);
  $("#btn-regex-export")?.addEventListener("click", async () => {
    try {
      const rules = await listAllRegexRules();
      const blob = new Blob([JSON.stringify(rules, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `polyglot-regex-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      logErr("E_REGEX_RULE", e.message);
    }
    refreshDiag();
  });
  $("#file-regex-import")?.addEventListener("change", async (e) => {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (f) await handleRegexImportFile(f);
  });
  $("#btn-forge-run")?.addEventListener("click", handleForgeRun);
  $("#btn-forge-stop")?.addEventListener("click", () => {
    forgeCancel = true;
    try { forgeAbort?.abort(); } catch { /* abort optional */ }
  });
  $("#btn-forge-draft")?.addEventListener("click", async () => {
    const ta = $("#forge-input");
    const brief = (ta?.value || "").trim() || "A curious traveler with a secret";
    forgeProposals = [{ action: "create_character", ...localDraftCharacter(brief) }];
    logInfo("E_SUPERVISOR", "offline draft proposed");
    refreshDiag();
    await renderForgeView();
  });
  $("#btn-forge-polish")?.addEventListener("click", async () => {
    try {
      const chars = await getCharacters();
      const ch = chars.find((c) => c.id === ui.characterId) || chars[0];
      if (!ch) {
        window.alert("No character to polish yet.");
        return;
      }
      forgeProposals = [{ action: "polish_character", character_id: ch.id, ...localPolishCharacter(ch) }];
      logInfo("E_SUPERVISOR", "polish draft proposed for " + (ch.name || ch.id));
      refreshDiag();
      await renderForgeView();
    } catch (e) {
      logErr("E_SUPERVISOR", e?.message || String(e));
    }
  });
  $("#btn-stage-export")?.addEventListener("click", async () => {
    try {
      const [defs, states] = await Promise.all([listStages().catch(() => []), listStageStates(ui.chatId).catch(() => [])]);
      const blob = new Blob([JSON.stringify({ defs, states }, null, 2)], { type: "application/json" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `polyglot-stages-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    } catch (e) {
      logErr("E_STAGE_RULE", e?.message || String(e));
    }
    refreshDiag();
  });

  // ---------- Phase 7: minigames ----------
  $("#file-game-import")?.addEventListener("change", async (e) => {
    const file = e.target?.files?.[0];
    if (e.target) e.target.value = "";
    if (!file) return;
    await importMinigameFile(file);
  });
  $("#btn-game-export")?.addEventListener("click", async () => {
    const lib = await gameLibrary().catch(() => []);
    const first = lib.find((g) => g.kind === "html");
    if (!first) {
      window.alert("No HTML minigame to export yet. Build one with the Forge agent first.");
      return;
    }
    await exportMinigame(first.key);
  });
  $("#btn-game-new")?.addEventListener("click", () => {
    const ta = $("#forge-input");
    if (ta) {
      ta.value = "Build me a minigame I can play in this chat: ";
      ta.focus();
    }
    showView("forge");
  });

  $("#btn-diag-copy").addEventListener("click", copyDiagReport);  $("#btn-diag-export").addEventListener("click", () => {
    try {
      const blob = new Blob([diagReport(APP_VERSION)], { type: "text/plain" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = `polyglot-diag-${new Date().toISOString().slice(0, 10)}.txt`;
      document.body.append(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 5000);
      diagNote("Log exported.");
    } catch (e) {
      logErr("E_UI_EXPORT", e.message);
      diagNote(`Export failed: ${e.message}`);
    }
    refreshDiag();
  });
  $("#btn-diag-clear").addEventListener("click", () => {
    clearLog();
    refreshDiag();
    diagNote("Cleared.");
  });

  autogrow();
  trackKeyboard();
  registerSW();
  await getRegexRules();
  showView(["home", "chars", "chat", "presets", "books", "detail", "regex", "stages", "games", "forge"].includes(view) ? view : "home");
  if (bootError) {
    const msg = bootError && bootError.message ? bootError.message : String(bootError);
    const ch = document.getElementById("chat");
    if (ch) ch.innerHTML = `<div class="empty">Boot incomplete — ${escapeHtml(msg)}<small>Buttons still work. Check settings → Diagnostics, or reload.</small></div>`;
    refreshDiag();
  }
}

init();
