// Message presentation + the single rendered-HTML sink for v2.
//
// All untrusted text goes through rich-render.js (escape-first). Display
// regex rules run on the raw text BEFORE renderRich, matching v1's order.
// setBubbleHtml() is the only place v2 assigns HTML, and it only ever
// receives the string produced by renderMessageHtml().

import { el, icon, timeAgo } from "../dom.js";
import { applyRules } from "../../../js/regex-engine.js";
import { renderRich } from "../../../js/rich-render.js";
import { estimateTokens } from "../../../js/prompt-engine.js";
import { avatarNode } from "./avatar.js";

export function renderMessageHtml(raw, { rules = null, characterId = null } = {}) {
  let text = String(raw ?? "");
  if (Array.isArray(rules) && rules.length) {
    try {
      text = applyRules(text, rules, { place: "display", characterId }).text;
    } catch {
      // A skipped/broken rule must never block the message from rendering.
    }
  }
  return renderRich(text);
}

// Single DOM sink for rendered message HTML. `html` must come from
// renderMessageHtml() / the live renderer; nothing else calls this.
export function setBubbleHtml(contentNode, html) {
  if (contentNode) contentNode.innerHTML = String(html ?? "");
}

// Collapsible thought chip. While streaming it can stay expanded and grow;
// finish() auto-collapses it to the pill. Clicking toggles open state.
export function createThoughtChip({
  text: initialText = "",
  tokens: initialTokens = null,
  seconds: initialSeconds = null,
  open = false,
  streaming = false
} = {}) {
  let bodyText = String(initialText ?? "");
  let tokens = initialTokens == null ? estimateTokens(bodyText) : initialTokens;
  let seconds = initialSeconds;
  let isStreaming = !!streaming;
  let isOpen = !!open;

  const labelNode = el("span", { class: "thought-label" });
  const chip = el("button", {
    class: "thought-chip",
    type: "button",
    "aria-expanded": "false",
    onclick: () => setOpen(!isOpen)
  },
    labelNode,
    icon("chevron-down", "icon icon-sm thought-caret")
  );
  const textNode = el("div", { class: "thought-text", text: bodyText });
  const body = el("div", { class: "thought-body", hidden: true }, textNode);
  const node = el("div", { class: "thought" }, chip, body);

  function label() {
    if (isStreaming) {
      if (tokens > 0) return `Thinking · ~${tokens} tok`;
      return "Thinking…";
    }
    if (seconds != null && seconds > 0) {
      return `Thinking · ${Number(seconds).toFixed(1)}s · ~${tokens} tok`;
    }
    return `Thought · ~${tokens} tok`;
  }

  function paint() {
    labelNode.textContent = label();
    chip.setAttribute("aria-expanded", isOpen ? "true" : "false");
    body.hidden = !isOpen;
    node.classList.toggle("open", isOpen);
    node.classList.toggle("streaming", isStreaming);
    node.classList.toggle("empty", !bodyText.trim());
  }

  function setOpen(next) {
    isOpen = !!next;
    paint();
  }

  function setText(next) {
    bodyText = String(next ?? "");
    textNode.textContent = bodyText;
    tokens = estimateTokens(bodyText);
    if (isOpen) body.scrollTop = body.scrollHeight || 0;
    paint();
  }

  function appendText(chunk) {
    setText(bodyText + String(chunk ?? ""));
  }

  function setStats(stats = {}) {
    if (stats.tokens != null) tokens = Number(stats.tokens) || 0;
    if (stats.seconds != null) seconds = Number(stats.seconds) || 0;
    paint();
  }

  function finish(stats = null) {
    if (stats) setStats(stats);
    isStreaming = false;
    isOpen = false;
    paint();
  }

  paint();
  return {
    el: node,
    chip,
    body,
    setOpen,
    toggle: () => setOpen(!isOpen),
    setText,
    appendText,
    setStats,
    finish,
    setStreaming(next) { isStreaming = !!next; paint(); },
    isOpen: () => isOpen,
    getText: () => bodyText
  };
}

// Variant pager pill: ◀ 2/4 ▶. Used by the Style Lab demo now and by real
// swipe groups in M1; onChange fires with the new zero-based index.
export function variantPager({ index = 0, total = 1, onChange = null, label = "Reply variants" } = {}) {
  let count = Math.max(1, Number(total) || 1);
  let idx = Math.max(0, Math.min(count - 1, Number(index) || 0));
  const labelNode = el("span", { class: "pager-label", "aria-live": "off" });
  const prev = el("button", {
    class: "pager-btn", type: "button", "aria-label": "Previous variant",
    onclick: () => move(-1)
  }, icon("chevron-left", "icon icon-sm"));
  const next = el("button", {
    class: "pager-btn", type: "button", "aria-label": "Next variant",
    onclick: () => move(1)
  }, icon("chevron-right", "icon icon-sm"));
  const node = el("div", { class: "variant-pager", role: "group", "aria-label": label }, prev, labelNode, next);

  function paint() {
    labelNode.textContent = `${idx + 1}/${count}`;
    prev.disabled = idx <= 0;
    next.disabled = idx >= count - 1;
  }
  function setIndex(nextIdx, { silent = true } = {}) {
    const clamped = Math.max(0, Math.min(count - 1, Number(nextIdx) || 0));
    if (clamped === idx) return;
    idx = clamped;
    paint();
    if (!silent) {
      try { onChange?.(idx); } catch { /* listener errors stay local */ }
    }
  }
  function move(delta) {
    const target = idx + delta;
    if (target < 0 || target >= count) return;
    idx = target;
    paint();
    try { onChange?.(idx); } catch { /* listener errors stay local */ }
  }
  function setTotal(nextTotal) {
    count = Math.max(1, Number(nextTotal) || 1);
    if (idx >= count) idx = count - 1;
    paint();
  }
  paint();
  return { el: node, setIndex, setTotal, getIndex: () => idx, prev, next };
}

// One message row (read-only). Grouping flags control name/avatar/tail.
export function messageRow({
  role = "assistant",
  content = "",
  reasoning = "",
  msg = null,
  character = null,
  persona = null,
  characterId = null,
  rules = null,
  avatarMode = "header",
  showThought = true,
  showName = true,
  time = null,
  grouped = false,
  tail = true,
  streaming = false,
  palette = null,
  className = ""
} = {}) {
  const isUser = role === "user";
  const showAvatarArt = avatarMode === "header" || avatarMode === "both";
  const artActor = isUser ? (persona || { name: "You" }) : character;
  const showAvatar = showAvatarArt && artActor && !(grouped && !isUser);
  const avatar = showAvatar
    ? avatarNode(artActor, palette, { size: "sm", className: "msg-avatar" })
    : null;
  const name = isUser ? (persona?.name || "You") : (character?.name || "Assistant");
  const meta = !isUser && (showName || time)
    ? el("div", { class: "msg-meta" },
        showName ? el("span", { class: "msg-name", text: name }) : null,
        time ? el("span", { class: "msg-time", text: timeAgo(time) }) : null
      )
    : null;

  let thoughtEl = null;
  if (!isUser && showThought && reasoning && String(reasoning).trim()) {
    const chip = createThoughtChip({ text: reasoning, streaming: false, open: false });
    thoughtEl = chip.el;
  }

  const contentNode = el("div", { class: "bubble-content" });
  setBubbleHtml(contentNode, renderMessageHtml(content, { rules, characterId: characterId ?? character?.id ?? null }));
  const bubble = el("div", { class: "bubble" }, contentNode);
  const main = el("div", { class: "msg-main" }, meta, thoughtEl, bubble);
  const classes = ["msg", isUser ? "msg-user" : "msg-assistant"];
  if (grouped) classes.push("grouped");
  if (tail) classes.push("tail");
  if (streaming) classes.push("streaming");
  if (className) classes.push(className);
  const row = el("article", {
    class: classes.join(" "),
    dataset: msg?.id != null ? { msgId: String(msg.id) } : null
  }, avatar, main);
  return row;
}
