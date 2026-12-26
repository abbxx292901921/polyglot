// Chat pane (persistent, mounted once) — full M1 daily driver.
// Supports live incremental streaming (createLiveRenderer), expanding thought
// chip, pending elapsed indicator, Stop without saving partials, error + Retry,
// offline echo fallback, regenerate, retry from user, continue, impersonate,
// inline edit, delete with tree repair, copy, swipe variants (pager + touch),
// branch bar + sibling switcher, interactive SVG graph sheet, long-chat
// chunking (last 60 + Load earlier), long-press + "..." action sheet, context
// meter ring + breakdown, persona quick-switch sheet, pin, chats sheet,
// alternate greeting picker, and per-chat JSON export/import.

import { el, icon, clear, timeAgo, copyText, triggerHaptic } from "../dom.js";
import { createComposer } from "../components/composer.js";
import { avatarNode, safeAvatarSrc } from "../components/avatar.js";
import { messageRow, createThoughtChip, variantPager, setBubbleHtml, renderMessageHtml } from "../components/message.js";
import { emptyState, hintRow } from "../components/empty-state.js";
import { createContextMeter, showContextBreakdown } from "../components/context-meter.js";
import { openContextVisualizer } from "../components/context-visualizer.js";
import { openGraphSheet } from "../components/graph-sheet.js";
import { openPersonaSheet } from "../components/persona-sheet.js";
import { createWorldPulse, openStoryDrawer } from "../components/story-drawer.js";
import { getWorldState } from "../services/story-brain.js";
import { createGenerationService } from "../services/generation.js";
import { exportChatFile, readChatFile, importChatData } from "../services/chat-io.js";
import { updateSelection, setComposerDraft, togglePin } from "../store.js";
import { applyTint } from "../services/palette.js";
import {
  chainInfo,
  groupRows,
  branchSiblings,
  planSiblingSwitch,
  planDeleteRepair,
  planLeafSwitch
} from "../chat-tree.js";
import { createLiveRenderer, frameOnce } from "../rich-render.js";
import { warn as logWarn } from "../diagnostics.js";

const CHUNK_SIZE = 60;

function sortChats(chats, pins) {
  const pinned = Array.isArray(pins) ? pins : [];
  return [...(chats || [])].sort((a, b) => {
    const pa = pinned.includes(a.id) ? 1 : 0;
    const pb = pinned.includes(b.id) ? 1 : 0;
    return pb - pa
      || (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0)
      || (Number(b.id) || 0) - (Number(a.id) || 0);
  });
}

function personaFor(chat, tables, preferredId = null) {
  const personas = tables?.personas || [];
  return personas.find((p) => p.id === preferredId)
    || (chat ? personas.find((p) => p.id === chat.persona_id) : null)
    || personas.find((p) => p.is_default)
    || personas[0]
    || null;
}

export function mount(root, ctx) {
  const { store, repo, dialogs, router, palette } = ctx;
  const gen = ctx.generation || createGenerationService({ repo, store });
  const bg = root.querySelector("#chat-bg");
  const header = root.querySelector("#chat-header");
  const scroll = root.querySelector("#chat-scroll");
  const chatHost = root.querySelector("#chat");
  const jump = root.querySelector("#chat-jump");
  const dock = root.querySelector("#composer-dock");
  if (!bg || !header || !scroll || !chatHost || !jump || !dock) return () => {};

  let alive = true;
  let loadSeq = 0;
  let current = null; // { tables, chat, character, persona, preset, rows, info, items, rules }
  let composerChatKey = null;
  let lastChatId = null;
  let pinnedBottom = true;
  let stopWatch = null;
  let busyNewChat = false;
  let rafId = 0;
  let timerId = 0;
  let visibleLimit = CHUNK_SIZE;
  let editingMsgId = null;
  let lastError = null; // { chatId, message, retry: fn }
  let noticeText = "";
  let liveStream = null; // { chatId, row, bubble, renderer, thought, pendingEl, role, mode, targetMsgId }

  // Persistent branch bar above the transcript inside chat-pane.
  const branchBar = el("div", { class: "branch-bar", hidden: true });
  header.after?.(branchBar);
  if (!branchBar.parentNode && root.insertBefore) {
    root.insertBefore(branchBar, scroll);
  }

  // Context usage meter ring mounted into header actions when a chat is open.
  const meter = createContextMeter({
    onClick: (usage) => {
      showContextBreakdown(dialogs, usage, { onInspect: () => openContextInspector() });
    }
  });

  async function openContextInspector() {
    const st = current;
    if (!st?.chat) return;
    const sel = store.get().selection;
    const provider = st.tables?.providers?.find((p) => p.id === sel.providerId) || st.tables?.providers?.[0] || null;
    await openContextVisualizer({
      chat: st.chat,
      character: st.character,
      persona: st.persona,
      preset: st.preset,
      provider,
      lorebooks: st.tables?.lorebooks || [],
      regexRules: st.rules || [],
      history: st.info?.chain || [],
      draftText: composer.getValue(),
      dialogs
    });
  }
  const worldPulse = createWorldPulse({
    onClick: () => { openStoryBrain(); }
  });

  function syncWorldAtmosphere() {
    const st = current;
    if (!st?.chat) {
      root.removeAttribute?.("data-mood");
      return;
    }
    const ws = getWorldState(st.chat.id, st.info?.chain || []);
    worldPulse.update(ws);
    if (ws.enabled !== false && ws.scene?.mood) {
      root.setAttribute("data-mood", ws.scene.mood);
    } else {
      root.removeAttribute?.("data-mood");
    }
  }

  async function openStoryBrain() {
    const st = current;
    if (!st?.chat) return;
    const ws = getWorldState(st.chat.id, st.info?.chain || []);
    await openStoryDrawer({
      chatId: st.chat.id,
      leafId: st.info?.leafId ?? null,
      state: ws,
      history: st.info?.chain || [],
      dialogs,
      onUpdate: () => { syncWorldAtmosphere(); }
    });
  }

  // --- composer -------------------------------------------------------------
  const composer = createComposer({
    placeholder: "Message…",
    label: "Message",
    persona: null,
    showPersona: true,
    onInput: (value) => {
      const chatId = current?.chat?.id;
      if (chatId != null) {
        setComposerDraft(store, chatId, value);
        refreshMeter();
      }
    },
    onSend: (text, { clear: clearInput }) => {
      if (!current?.chat) return;
      handleSend(text, clearInput);
    },
    onStop: () => {
      if (!current?.chat) return;
      gen.stop(current.chat.id);
    },
    onPersona: () => { openPersonaPicker(); }
  });
  dock.replaceChildren(composer.el);
  dock.hidden = true;

  function haptic(ms = 10) {
    triggerHaptic(store.get().prefs.toggles.haptic !== false, ms);
  }

  function refreshMeter() {
    const st = current;
    if (!st?.chat) return;
    meter.compute({
      character: st.character,
      persona: st.persona,
      preset: st.preset,
      lorebooks: st.tables?.lorebooks || [],
      history: st.info?.chain || [],
      draftText: composer.getValue()
    });
  }

  function scrollToLatestNow() {
    if (!alive) return;
    try { scroll.scrollTop = scroll.scrollHeight; } catch { /* noop */ }
    pinnedBottom = true;
    jump.hidden = true;
  }

  function scrollToLatestDeferred() {
    if (typeof window.requestAnimationFrame === "function") {
      rafId = window.requestAnimationFrame(() => {
        rafId = 0;
        if (alive) scrollToLatestNow();
      });
    } else {
      timerId = setTimeout(() => {
        timerId = 0;
        if (alive) scrollToLatestNow();
      }, 0);
    }
  }

  function updateJump() {
    const dist = (scroll.scrollHeight || 0) - (scroll.scrollTop || 0) - (scroll.clientHeight || 0);
    pinnedBottom = dist <= 96;
    jump.hidden = pinnedBottom || scroll.classList.contains("is-empty") || !current?.chat;
  }

  const onScroll = () => { updateJump(); };
  const onJump = () => { scrollToLatestNow(); };
  scroll.addEventListener("scroll", onScroll, { passive: true });
  jump.addEventListener("click", onJump);

  // --- data -----------------------------------------------------------------
  async function load() {
    const my = ++loadSeq;
    try {
      await repo.whenReady();
      const tables = await repo.tables();
      const sel = store.get().selection;
      const chat = tables.chats.find((c) => c.id === sel.chatId) || null;
      const character = chat
        ? (tables.characters.find((c) => c.id === chat.character_id) || null)
        : null;
      const persona = personaFor(chat, tables, sel.personaId);
      const preset = tables.presets.find((p) => p.id === sel.presetId) || tables.presets[0] || null;
      let rows = [];
      let info = { chain: [], pathIds: new Set(), leafId: null, latestId: null, hidden: 0 };
      let items = [];
      let rules = [];
      if (chat) {
        const [r, rx] = await Promise.all([
          repo.getMessages(chat.id),
          repo.getRegexRules()
        ]);
        rows = r;
        info = chainInfo(rows, chat);
        items = groupRows(info.chain, rows, info.pathIds);
        rules = rx;
      }
      if (!alive || my !== loadSeq) return;
      if (lastChatId !== (chat?.id ?? null)) {
        visibleLimit = CHUNK_SIZE;
        editingMsgId = null;
        noticeText = "";
        if (lastError && lastError.chatId !== (chat?.id ?? null)) lastError = null;
      }
      current = { tables, chat, character, persona, preset, rows, info, items, rules };
      paint();
    } catch (e) {
      if (!alive || my !== loadSeq) return;
      logWarn("E_UI_CHAT", `chat load failed: ${e?.message || e}`);
      paintError(e);
    }
  }

  // --- generation handlers --------------------------------------------------
  function buildLivePlaceholder(job) {
    const st = current;
    const isUser = job.role === "user";
    const showThought = store.get().prefs.toggles.thought !== false;
    const thought = !isUser && showThought
      ? createThoughtChip({ text: job.reasoning || "", streaming: true, open: true })
      : null;
    if (thought && !job.reasoning) thought.el.hidden = true;
    const contentNode = el("div", { class: "bubble-content" });
    const renderer = createLiveRenderer(contentNode);
    const drawLive = frameOnce(() => {
      try { renderer.draw(); } catch { /* noop */ }
      if (pinnedBottom) scrollToLatestDeferred();
    });
    const pendingEl = el("div", { class: "pending-bar", hidden: !job.pending },
      el("span", { class: "pending-dot", "aria-hidden": "true" }),
      el("span", { class: "pending-text", text: "Waiting for upstream…" })
    );
    const bubble = el("div", { class: "bubble" }, pendingEl, contentNode);
    const artActor = isUser ? (st?.persona || { name: "You" }) : st?.character;
    const avatarMode = store.get().prefs.toggles.avatar;
    const showAv = (avatarMode === "header" || avatarMode === "both") && artActor;
    const av = showAv ? avatarNode(artActor, palette, { size: "sm", className: "msg-avatar" }) : null;
    const main = el("div", { class: "msg-main" },
      !isUser ? el("div", { class: "msg-meta" },
        el("span", { class: "msg-name", text: st?.character?.name || "Assistant" }),
        el("span", { class: "msg-time", text: "streaming…" })
      ) : null,
      thought ? thought.el : null,
      bubble
    );
    const row = el("article", { class: `msg ${isUser ? "msg-user" : "msg-assistant"} tail streaming` }, av, main);
    let pushedLen = 0;
    if (job.content) {
      renderer.push(job.content);
      pushedLen = job.content.length;
      renderer.draw();
    }
    liveStream = {
      chatId: job.chatId,
      row,
      contentNode,
      renderer,
      drawLive,
      pushedLen,
      thought,
      pendingEl,
      pendingText: pendingEl.querySelector(".pending-text"),
      targetMsgId: job.targetMsgId
    };
    return row;
  }

  function updateLiveFromJob(job) {
    if (!current?.chat || job?.chatId !== current.chat.id) return;
    if (!liveStream || liveStream.chatId !== job.chatId) {
      const row = buildLivePlaceholder(job);
      chatHost.appendChild(row);
      if (pinnedBottom) scrollToLatestDeferred();
    }
    if (liveStream.pendingEl) {
      liveStream.pendingEl.hidden = !job.pending || !!(job.content || job.reasoning);
      if (liveStream.pendingText && job.pending) {
        liveStream.pendingText.textContent = job.slowHint
          ? `Waiting for upstream… ${job.elapsedSec}s (slow model or cold relay)`
          : `Waiting for upstream… ${job.elapsedSec}s`;
      }
    }
    if (liveStream.thought && job.reasoning) {
      liveStream.thought.el.hidden = false;
      liveStream.thought.setText(job.reasoning);
    }
    if (job.content && liveStream.renderer) {
      if (job.content.length < liveStream.pushedLen) {
        liveStream.renderer.reset();
        liveStream.pushedLen = 0;
      }
      if (job.content.length > liveStream.pushedLen) {
        liveStream.renderer.push(job.content.slice(liveStream.pushedLen));
        liveStream.pushedLen = job.content.length;
        liveStream.drawLive();
      }
    }
  }

  function clearLivePlaceholder() {
    if (!liveStream) return;
    try { liveStream.drawLive?.cancel?.(); } catch { /* noop */ }
    try { liveStream.thought?.finish?.(); } catch { /* noop */ }
    try { liveStream.row?.remove?.(); } catch { /* noop */ }
    liveStream = null;
  }

  function handleGenResult(chatId, res, retryFn) {
    clearLivePlaceholder();
    composer.setBusy(false);
    if (!alive) return;
    if (res.status === "stopped") {
      noticeText = "Stopped — partial reply discarded.";
      lastError = null;
      paint();
      dialogs.toast("Stopped");
    } else if (res.status === "error") {
      noticeText = "";
      lastError = { chatId, message: res.error || "Request failed.", retry: retryFn };
      paint();
      dialogs.toast("Reply failed — tap Retry", { kind: "error" });
    } else if (res.status === "ok") {
      noticeText = "";
      lastError = null;
      haptic(12);
      load();
    }
  }

  async function handleSend(text, clearInput) {
    const chat = current?.chat;
    if (!chat || gen.isBusy(chat.id)) return;
    const body = String(text || "").trim();
    if (!body) return;
    haptic(8);
    clearInput();
    setComposerDraft(store, chat.id, "");
    lastError = null;
    noticeText = "";
    composer.setBusy(true, { pending: true });
    pinnedBottom = true;
    const res = await gen.send(chat.id, body);
    handleGenResult(chat.id, res, () => handleRegenerateLastOrRetry());
  }

  async function handleRegenerateLastOrRetry() {
    const st = current;
    if (!st?.chat) return;
    const lastItem = st.items[st.items.length - 1];
    if (!lastItem) return;
    if (lastItem.kind === "user") {
      await handleRetryFromUser(lastItem.msg.id);
    } else {
      await handleRegenerate(lastItem);
    }
  }

  async function handleRegenerate(item) {
    const chat = current?.chat;
    if (!chat || gen.isBusy(chat.id)) return;
    haptic(8);
    lastError = null;
    noticeText = "";
    composer.setBusy(true, { pending: true });
    const res = await gen.regenerate(chat.id, item);
    handleGenResult(chat.id, res, () => handleRegenerate(item));
  }

  async function handleRetryFromUser(userMsgId) {
    const chat = current?.chat;
    if (!chat || gen.isBusy(chat.id)) return;
    haptic(8);
    lastError = null;
    noticeText = "";
    composer.setBusy(true, { pending: true });
    const res = await gen.retryFromUser(chat.id, userMsgId);
    handleGenResult(chat.id, res, () => handleRetryFromUser(userMsgId));
  }

  async function handleContinue() {
    const chat = current?.chat;
    if (!chat || gen.isBusy(chat.id)) return;
    haptic(8);
    lastError = null;
    noticeText = "";
    composer.setBusy(true, { pending: true });
    pinnedBottom = true;
    const res = await gen.continueChat(chat.id);
    handleGenResult(chat.id, res, () => handleContinue());
  }

  async function handleImpersonate() {
    const chat = current?.chat;
    if (!chat || gen.isBusy(chat.id)) return;
    const steering = await dialogs.sheetPrompt({
      title: "Impersonate me",
      label: "Optional direction",
      placeholder: "e.g. ask cautiously about the key",
      hint: "Leave blank to let the model write your next turn naturally.",
      confirmLabel: "Write turn"
    });
    if (steering == null || !alive) return;
    haptic(8);
    lastError = null;
    noticeText = "";
    composer.setBusy(true, { pending: true });
    pinnedBottom = true;
    const res = await gen.impersonate(chat.id, steering);
    handleGenResult(chat.id, res, () => handleImpersonate());
  }

  // --- tree / message actions -----------------------------------------------
  async function switchVariant(groupId, msgId) {
    const st = current;
    if (!st?.chat) return;
    const plan = planSiblingSwitch(st.rows, groupId, msgId);
    for (const u of plan.rowUpdates) await repo.saveMessage(u);
    await repo.saveChat({ ...st.chat, active_leaf_id: plan.activeLeafId, updated_at: Date.now() });
    haptic(6);
  }

  async function jumpToLeaf(msgId) {
    const st = current;
    if (!st?.chat) return;
    const plan = planLeafSwitch(st.rows, msgId);
    await repo.saveChat({ ...st.chat, active_leaf_id: plan.activeLeafId, updated_at: Date.now() });
  }

  async function forkFrom(msgId) {
    await jumpToLeaf(msgId);
    dialogs.toast("Forked — your next send starts a new branch");
    composer.focus();
  }

  async function deleteMessage(msg) {
    const st = current;
    if (!st?.chat || !msg) return;
    const ok = await dialogs.sheetConfirm({
      title: "Delete message?",
      message: "Replies after this message stay connected on the active branch.",
      confirmLabel: "Delete",
      danger: true
    });
    if (!ok || !alive) return;
    const plan = planDeleteRepair(st.rows, msg.id, st.chat.active_leaf_id);
    for (const u of plan.parentUpdates) await repo.saveMessage(u);
    await repo.deleteMessage(st.chat.id, msg.id);
    await repo.saveChat({ ...st.chat, active_leaf_id: plan.activeLeafId, updated_at: Date.now() });
    dialogs.toast("Message deleted");
  }

  async function saveInlineEdit(msg, newText) {
    const st = current;
    if (!st?.chat || !msg) return;
    await repo.saveMessage({ ...msg, content: newText });
    editingMsgId = null;
    dialogs.toast("Message updated", { kind: "success" });
  }

  async function openMessageMenu(item, msg) {
    if (!current?.chat || !msg) return;
    const isUser = msg.role === "user";
    const busy = gen.isBusy(current.chat.id);
    const actions = [
      { value: "copy", label: "Copy text", icon: "copy" },
      { value: "edit", label: "Edit message", icon: "edit" }
    ];
    if (isUser) {
      actions.push({ value: "retry", label: "Retry reply from here", icon: "reload", disabled: busy });
    } else {
      actions.push({ value: "regen", label: "Regenerate variant", icon: "reload", disabled: busy });
      actions.push({ value: "continue", label: "Continue reply", icon: "plus", disabled: busy });
    }
    actions.push({ value: "branch", label: "Branch from here", icon: "branch" });
    actions.push({ value: "delete", label: "Delete message", icon: "trash", danger: true });

    const choice = await dialogs.actionSheet({
      title: isUser ? "Your message" : (current.character?.name || "Assistant"),
      actions
    });
    if (!choice || !alive) return;
    if (choice === "copy") {
      const ok = await copyText(msg.content || "");
      dialogs.toast(ok ? "Copied" : "Copy failed", { kind: ok ? "success" : "error" });
    } else if (choice === "edit") {
      editingMsgId = msg.id;
      paint();
    } else if (choice === "retry") {
      await handleRetryFromUser(msg.id);
    } else if (choice === "regen") {
      await handleRegenerate(item);
    } else if (choice === "continue") {
      await jumpToLeaf(msg.id);
      await handleContinue();
    } else if (choice === "branch") {
      await forkFrom(msg.id);
    } else if (choice === "delete") {
      await deleteMessage(msg);
    }
  }

  async function openGraph() {
    const st = current;
    if (!st?.chat || !st.rows.length) {
      dialogs.toast("No messages to graph yet.");
      return;
    }
    const calm = store.get().prefs.toggles.motion === false;
    await openGraphSheet({
      chat: st.chat,
      rows: st.rows,
      characterName: st.character?.name || "Assistant",
      calm,
      onJump: (id) => { jumpToLeaf(id); },
      onFork: (id) => { forkFrom(id); }
    });
  }

  // --- chats / character / persona actions ----------------------------------
  function selectChat(chat, tables) {
    if (!chat) return;
    const sel = store.get().selection;
    const persona = personaFor(chat, tables, sel.personaId);
    if (sel.chatId !== chat.id) {
      updateSelection(store, {
        characterId: chat.character_id,
        chatId: chat.id,
        personaId: persona ? persona.id : null
      });
    }
    if (router.activeKey() !== "chat") router.go("chat");
  }

  async function openChatsSheet() {
    let tables;
    try {
      await repo.whenReady();
      tables = await repo.tables();
    } catch {
      dialogs.toast("Your library is not ready yet.", { kind: "error" });
      return;
    }
    if (!alive) return;
    const pinned = store.get().prefs.pins;
    const sorted = sortChats(tables.chats, pinned);
    if (!sorted.length) {
      const go = await dialogs.sheetConfirm({
        title: "No chats yet",
        message: "Open a character to start your first conversation.",
        confirmLabel: "Browse characters",
        cancelLabel: "Not now"
      });
      if (go && alive) router.go("chars");
      return;
    }
    const items = sorted.map((c) => {
      const ch = tables.characters.find((x) => x.id === c.character_id);
      return {
        value: c.id,
        label: `${ch?.name || "Character"} — ${c.title || "Chat"}`,
        sub: `${timeAgo(c.updated_at || c.created_at || Date.now())}${pinned.includes(c.id) ? " · pinned" : ""}`,
        icon: "chat"
      };
    });
    const picked = await dialogs.sheetPicker({
      title: "Conversations",
      message: "Search by character or chat title.",
      items,
      value: store.get().selection.chatId,
      emptyLabel: "No conversations match that search.",
      searchable: true
    });
    if (picked == null || !alive) return;
    const chat = tables.chats.find((c) => c.id === picked);
    if (chat) selectChat(chat, tables);
  }

  async function startNewChat(character) {
    if (!character) { router.go("chars"); return; }
    if (busyNewChat) return;
    busyNewChat = true;
    try {
      const alts = Array.isArray(character.alternate_greetings)
        ? character.alternate_greetings.filter((s) => typeof s === "string" && s.trim())
        : [];
      let chosenGreeting = null;
      if (alts.length) {
        const options = [];
        if (character.first_mes && character.first_mes.trim()) {
          options.push({ value: "default", label: "Default greeting", sub: character.first_mes.slice(0, 90), icon: "chat" });
        }
        alts.forEach((g, i) => {
          options.push({ value: `alt:${i}`, label: `Alternate ${i + 1}`, sub: g.slice(0, 90), icon: "chat" });
        });
        const pick = await dialogs.sheetPicker({
          title: "Choose opening greeting",
          message: `${character.name} has ${options.length} greetings.`,
          items: options,
          value: options[0]?.value
        });
        if (pick == null) return;
        if (pick.startsWith("alt:")) chosenGreeting = alts[Number(pick.slice(4))];
      }
      const res = await repo.startChat(character.id, {
        personaId: store.get().selection.personaId
      });
      if (chosenGreeting && res.chatId != null) {
        if (res.firstMessageId != null) {
          const rows = await repo.getMessages(res.chatId);
          const first = rows.find((r) => r.id === res.firstMessageId);
          if (first) await repo.saveMessage({ ...first, content: chosenGreeting });
        } else {
          const mid = await repo.saveMessage({
            chat_id: res.chatId, role: "assistant", content: chosenGreeting, parent_id: null, reasoning_content: ""
          });
          const fresh = (await repo.getChats()).find((c) => c.id === res.chatId);
          if (fresh) await repo.saveChat({ ...fresh, active_leaf_id: mid });
        }
      }
      if (!alive) return;
      updateSelection(store, { characterId: character.id, chatId: res.chatId });
      dialogs.toast("New chat started", { kind: "success" });
      if (router.activeKey() !== "chat") router.go("chat");
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not start a chat", message: e?.message || "Unknown error." });
    } finally {
      busyNewChat = false;
    }
  }

  async function importChatViaPicker() {
    const input = el("input", { class: "sr-only", type: "file", accept: "application/json,.json" });
    document.body.appendChild(input);
    input.addEventListener("change", async () => {
      const f = input.files?.[0];
      input.remove();
      if (!f) return;
      try {
        const data = await readChatFile(f);
        const res = await importChatData(repo, data, {
          fallbackCharacterId: current?.character?.id ?? null,
          personaId: store.get().selection.personaId
        });
        updateSelection(store, { characterId: res.characterId, chatId: res.chatId });
        dialogs.toast(`Imported ${res.count} message${res.count === 1 ? "" : "s"}`, { kind: "success" });
      } catch (e) {
        dialogs.alertDialog({ title: "Chat import failed", message: e?.message || "Invalid chat JSON." });
      }
    });
    input.click();
  }

  async function openChatActions() {
    const state = current;
    if (!state?.chat) return;
    const pinned = store.get().prefs.pins.includes(state.chat.id);
    const busy = gen.isBusy(state.chat.id);
    const charName = state.character?.name || "character";
    const choice = await dialogs.actionSheet({
      title: state.chat.title || "Conversation",
      message: state.character ? `With ${state.character.name}` : "Character unavailable",
      actions: [
        { value: "context", label: "Inspect prompt & export", icon: "eye" },
        { value: "continue", label: "Continue reply", icon: "plus", disabled: busy || !state.info?.chain?.length },
        { value: "impersonate", label: "Impersonate me", icon: "person", disabled: busy },
        { value: "graph", label: "Branch graph", icon: "graph" },
        { value: "rename", label: "Rename chat", icon: "edit" },
        { value: "pin", label: pinned ? "Unpin chat" : "Pin chat", icon: "pin" },
        { value: "export", label: "Export chat JSON", icon: "download" },
        { value: "import", label: "Import chat JSON", icon: "upload" },
        { value: "character", label: "Open character", icon: "person" },
        { value: "new", label: `New chat with ${charName}`, icon: "plus" },
        { value: "chats", label: "All conversations", icon: "chat" }
      ]
    });
    if (!choice || !alive) return;
    if (choice === "context") await openContextInspector();
    else if (choice === "continue") await handleContinue();
    else if (choice === "impersonate") await handleImpersonate();
    else if (choice === "graph") await openGraph();
    else if (choice === "rename") {
      const next = await dialogs.sheetPrompt({
        title: "Rename chat", label: "Title", value: state.chat.title || "", confirmLabel: "Save",
        validate: (v) => (!v.trim() ? "Enter a title." : "")
      });
      if (next && alive) {
        await repo.saveChat({ ...state.chat, title: next.trim().slice(0, 80) });
        dialogs.toast("Chat renamed", { kind: "success" });
      }
    } else if (choice === "pin") {
      togglePin(store, state.chat.id);
      dialogs.toast(pinned ? "Chat unpinned" : "Chat pinned");
    } else if (choice === "export") {
      try {
        const res = await exportChatFile(repo, state.chat.id);
        dialogs.toast(`Exported ${res.count} messages`, { kind: "success" });
      } catch (e) {
        dialogs.alertDialog({ title: "Export failed", message: e?.message || "Unknown error." });
      }
    } else if (choice === "import") {
      await importChatViaPicker();
    } else if (choice === "character") {
      if (state.character) router.pushDetail(state.character.id);
      else router.go("chars");
    } else if (choice === "new") {
      await startNewChat(state.character);
    } else if (choice === "chats") {
      await openChatsSheet();
    }
  }

  async function openPersonaPicker() {
    await openPersonaSheet({ repo, store, dialogs });
  }

  // --- paint ----------------------------------------------------------------
  function paintHeader(state) {
    clear(header);
    const chat = state?.chat || null;
    const character = state?.character || null;
    const actor = character || { id: chat?.character_id ?? "chat", name: chat ? (chat.title || "Chat") : "Chats" };
    const lead = el("button", {
      class: "chat-head-id",
      type: "button",
      "aria-label": chat ? "Switch conversation" : "Choose a conversation",
      onclick: () => { openChatsSheet(); }
    },
      avatarNode(actor, palette, { size: "sm" }),
      el("span", { class: "chat-head-text" },
        el("span", {
          class: "chat-head-name",
          text: character?.name || (chat ? "Character unavailable" : "Chat")
        }),
        el("span", {
          class: "chat-head-sub",
          text: chat ? (chat.title || "Conversation") : "Choose a conversation"
        })
      ),
      icon("chevron-down", "icon icon-sm chat-head-caret")
    );
    const actions = el("div", { class: "chat-head-actions" });
    if (chat) {
      header.appendChild(el("button", {
        class: "icon-btn glass chat-head-back",
        type: "button",
        "aria-label": "Back to Home",
        onclick: () => {
          document.documentElement?.classList?.remove?.("in-active-chat");
          router.go("home");
        }
      }, icon("chevron-left")));
      actions.append(
        worldPulse.el,
        meter.el,
        el("button", {
          class: "icon-btn glass",
          type: "button",
          "aria-label": "Branch graph",
          onclick: () => { openGraph(); }
        }, icon("graph")),
        el("button", {
          class: "icon-btn glass",
          type: "button",
          "aria-label": "Chat actions",
          onclick: () => { openChatActions(); }
        }, icon("more"))
      );
    } else {
      actions.append(el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Browse characters",
        onclick: () => router.go("chars")
      }, icon("characters")));
    }
    header.append(lead, actions);
  }

  function paintBranchBar(state) {
    clear(branchBar);
    if (!state?.chat || !state.rows?.length) {
      branchBar.hidden = true;
      root.classList.remove("has-branch-bar");
      return;
    }
    const sibs = branchSiblings(state.rows, state.info.leafId);
    const hidden = state.info.hidden || 0;
    if (!hidden && !sibs) {
      branchBar.hidden = true;
      root.classList.remove("has-branch-bar");
      return;
    }
    branchBar.hidden = false;
    root.classList.add("has-branch-bar");
    if (hidden > 0) {
      branchBar.appendChild(el("span", {
        class: "branch-pill",
        text: `${hidden} off-branch`
      }));
    }
    if (sibs && sibs.siblings.length > 1) {
      const idx = Math.max(0, sibs.index);
      const count = sibs.siblings.length;
      const move = (delta) => {
        const next = sibs.siblings[(idx + delta + count) % count];
        if (next) jumpToLeaf(next.id);
      };
      branchBar.append(
        el("button", {
          class: "branch-step", type: "button", "aria-label": "Previous branch",
          onclick: () => move(-1)
        }, icon("chevron-left", "icon icon-sm")),
        el("span", { class: "branch-label", text: `Branch ${idx + 1}/${count}` }),
        el("button", {
          class: "branch-step", type: "button", "aria-label": "Next branch",
          onclick: () => move(1)
        }, icon("chevron-right", "icon icon-sm"))
      );
    }
    branchBar.appendChild(el("button", {
      class: "branch-graph-btn", type: "button",
      onclick: () => { openGraph(); }
    }, icon("graph", "icon icon-sm"), el("span", { text: "Graph" })));
  }

  function syncComposer(state) {
    const chatId = state?.chat?.id ?? null;
    if (composerChatKey !== chatId) {
      composerChatKey = chatId;
      const draft = chatId != null ? (store.get().drafts.composer[chatId] || "") : "";
      composer.setValue(draft, { silent: true });
    }
    composer.setPersona(state?.persona || null);
    const charName = state?.character?.name || state?.chat?.title || "";
    composer.setPlaceholder(chatId != null ? `Message ${charName}…` : "Message…");
    composer.setBusy(chatId != null && gen.isBusy(chatId));
    dock.hidden = chatId == null;
  }

  function applyCharacterTint(character) {
    if (stopWatch) { stopWatch(); stopWatch = null; }
    applyTint(root, palette.paletteFor(character || null));
    if (character) {
      stopWatch = palette.watch(character, (pal) => {
        if (alive) applyTint(root, pal);
      });
    }
  }

  function paintBackground(character, avatarMode) {
    const backdropOn = avatarMode === "background" || avatarMode === "both";
    const src = backdropOn && character ? safeAvatarSrc(character.avatar) : "";
    if (src) {
      bg.style.setProperty("background-image", `url("${src}")`);
      bg.classList.add("has-image");
    } else {
      bg.style.removeProperty("background-image");
      bg.classList.remove("has-image");
    }
  }

  function attachTouchBehaviors(row, item, msg) {
    // Long-press opens action sheet (canceled if finger moves > 10px or user selects text).
    let lpTimer = 0;
    let startX = 0;
    let startY = 0;
    let moved = false;
    const isGroup = item.kind === "group" && item.msgs.length > 1;
    const curIdx = isGroup ? item.msgs.findIndex((m) => m.id === msg.id) : 0;

    row.addEventListener("touchstart", (e) => {
      if (e.touches.length !== 1) return;
      const t = e.touches[0];
      startX = t.clientX;
      startY = t.clientY;
      moved = false;
      lpTimer = setTimeout(() => {
        if (moved) return;
        const selText = typeof window.getSelection === "function" ? String(window.getSelection() || "") : "";
        if (selText.trim()) return;
        haptic(14);
        openMessageMenu(item, msg);
      }, 520);
    }, { passive: true });
    row.addEventListener("touchmove", (e) => {
      if (!e.touches.length) return;
      const dx = e.touches[0].clientX - startX;
      const dy = e.touches[0].clientY - startY;
      if (Math.hypot(dx, dy) > 10) {
        moved = true;
        if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
      }
    }, { passive: true });
    row.addEventListener("touchend", (e) => {
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
      if (!isGroup || !e.changedTouches.length) return;
      const dx = e.changedTouches[0].clientX - startX;
      const dy = e.changedTouches[0].clientY - startY;
      if (Math.abs(dx) > 64 && Math.abs(dy) < 38) {
        const nextIdx = dx < 0 ? curIdx + 1 : curIdx - 1;
        if (nextIdx >= 0 && nextIdx < item.msgs.length) {
          switchVariant(item.groupId, item.msgs[nextIdx].id);
        }
      }
    }, { passive: true });
    row.addEventListener("touchcancel", () => {
      if (lpTimer) { clearTimeout(lpTimer); lpTimer = 0; }
    }, { passive: true });
  }

  function paintChooser(state) {
    document.documentElement?.classList?.remove?.("in-active-chat");
    root.classList.remove("has-branch-bar");
    paintHeader({ chat: null, character: null });
    branchBar.hidden = true;
    scroll.classList.add("is-empty");
    dock.hidden = true;
    applyCharacterTint(null);
    paintBackground(null, "off");
    lastChatId = null;
    clear(chatHost);
    jump.hidden = true;

    const pinned = store.get().prefs.pins;
    const sorted = sortChats(state.tables.chats, pinned);
    const recent = sorted.slice(0, 4);
    const chooser = el("div", { class: "chat-chooser" });
    if (recent.length) {
      chooser.appendChild(emptyState({
        kind: "chat",
        title: "Pick up where you left off",
        message: "Resume a recent conversation below, or browse all chats in the sheet.",
        action: { label: "All chats", icon: "chat", onClick: () => { openChatsSheet(); } },
        secondary: { label: "Characters", icon: "characters", onClick: () => router.go("chars") },
        className: "compact"
      }));
      const list = el("div", { class: "list chat-chooser-list" });
      for (const chat of recent) {
        const ch = state.tables.characters.find((c) => c.id === chat.character_id) || null;
        const name = ch?.name || "Character";
        const pinnedChat = pinned.includes(chat.id);
        list.appendChild(el("button", {
          class: "list-row has-icon chat-chooser-row",
          type: "button",
          onclick: () => selectChat(chat, state.tables)
        },
          el("span", { class: "list-icon chat-chooser-icon" }, avatarNode(ch || { name }, palette, { size: "sm" })),
          el("span", { class: "list-text" },
            el("span", { class: "list-title", text: name }),
            el("span", { class: "list-sub", text: `${chat.title || "Conversation"} · ${timeAgo(chat.updated_at || chat.created_at || Date.now())}` })
          ),
          pinnedChat ? el("span", { class: "list-end", "aria-label": "Pinned" }, icon("pin", "icon icon-sm")) : null,
          el("span", { class: "list-chevron" }, icon("chevron-right", "icon icon-sm"))
        ));
      }
      chooser.appendChild(list);
      chooser.appendChild(el("button", {
        class: "btn btn-primary btn-block",
        type: "button",
        onclick: () => router.go("chars")
      }, icon("characters", "icon icon-sm"), el("span", { text: "Browse characters" })));
    } else {
      chooser.appendChild(emptyState({
        kind: "chat",
        title: "No conversations yet",
        message: "Open a character and start a new chat. New chats save an opening line when the card has one.",
        action: { label: "Browse characters", icon: "characters", onClick: () => router.go("chars") }
      }));
    }
    chatHost.appendChild(chooser);
    syncComposer(null);
  }

  function paintError(e) {
    paintHeader({ chat: null, character: null });
    branchBar.hidden = true;
    scroll.classList.remove("is-empty");
    dock.hidden = true;
    jump.hidden = true;
    clear(chatHost);
    chatHost.appendChild(emptyState({
      kind: "offline",
      title: "Could not load this chat",
      message: e?.message || "The library is unavailable right now.",
      action: { label: "Try again", icon: "reload", onClick: () => { load(); } }
    }));
  }

  function paint() {
    const state = current;
    if (!state) {
      paintHeader({ chat: null, character: null });
      branchBar.hidden = true;
      scroll.classList.add("is-empty");
      dock.hidden = true;
      clear(chatHost);
      chatHost.appendChild(hintRow("Loading conversations…", { iconName: "chat" }));
      return;
    }
    if (!state.chat) {
      paintChooser(state);
      return;
    }

    const prefs = store.get().prefs;
    const avatarMode = prefs.toggles.avatar;
    const showThought = prefs.toggles.thought !== false;
    const sel = store.get().selection;
    const persona = personaFor(state.chat, state.tables, sel.personaId);
    state.persona = persona;
    const character = state.character || { id: state.chat.character_id, name: state.chat.title || "Chat" };
    const inChatTab = store.get().nav.tab === "chat" && !store.get().nav.settingsOpen;
    document.documentElement?.classList?.toggle?.("in-active-chat", inChatTab);

    scroll.classList.remove("is-empty");
    paintHeader({ chat: state.chat, character: state.character });
    paintBranchBar(state);
    applyCharacterTint(state.character);
    paintBackground(state.character, avatarMode);
    syncWorldAtmosphere();
    refreshMeter();

    clear(chatHost);
    const allItems = state.items || [];
    const totalCount = allItems.length;
    const hiddenOlder = Math.max(0, totalCount - visibleLimit);
    const items = hiddenOlder > 0 ? allItems.slice(hiddenOlder) : allItems;

    if (hiddenOlder > 0) {
      chatHost.appendChild(el("button", {
        class: "btn btn-secondary btn-sm load-earlier-btn",
        type: "button",
        text: `Load earlier messages (${hiddenOlder})`,
        onclick: () => {
          const prevHeight = scroll.scrollHeight || 0;
          const prevTop = scroll.scrollTop || 0;
          visibleLimit += CHUNK_SIZE;
          paint();
          const newHeight = scroll.scrollHeight || 0;
          try { scroll.scrollTop = prevTop + (newHeight - prevHeight); } catch { /* noop */ }
        }
      }));
    }

    if (!items.length) {
      chatHost.appendChild(emptyState({
        kind: "chat",
        title: "Start the scene",
        message: "Send a message below. Drafts autosave per chat; replies stream live.",
        className: "compact chat-empty-inline"
      }));
    } else {
      const renderable = items.map((item) => {
        const msg = item.kind === "group" ? item.active : item.msg;
        return { item, msg, isUser: msg?.role === "user" };
      }).filter((entry) => entry.msg);

      renderable.forEach((entry, idx) => {
        const { item, msg, isUser } = entry;
        const isAsst = !isUser;
        const prevAsst = idx > 0 && !renderable[idx - 1].isUser;
        const nextAsst = idx < renderable.length - 1 && !renderable[idx + 1].isUser;
        const grouped = isAsst && prevAsst;
        const tail = isUser ? true : !nextAsst;
        const showName = isAsst && !prevAsst;
        const time = isAsst && !prevAsst ? (msg.timestamp || null) : null;

        const row = messageRow({
          role: isUser ? "user" : "assistant",
          content: msg.content || "",
          reasoning: msg.reasoning_content || "",
          msg,
          character,
          persona,
          characterId: state.character?.id ?? state.chat.character_id ?? null,
          rules: state.rules,
          avatarMode,
          showThought,
          showName,
          time,
          grouped,
          tail,
          palette
        });

        const mainEl = row.querySelector(".msg-main");
        const actionsRow = el("div", { class: "msg-actions" });

        if (editingMsgId === msg.id) {
          const editTa = el("textarea", {
            class: "input inline-edit-input",
            rows: Math.max(3, Math.min(10, String(msg.content || "").split("\n").length + 1)),
            value: msg.content || "",
            "aria-label": "Edit message"
          });
          editTa.addEventListener("keydown", (e) => {
            if (e.key === "Escape") { e.preventDefault(); editingMsgId = null; paint(); }
          });
          const editBox = el("div", { class: "inline-edit-box" },
            editTa,
            el("div", { class: "inline-edit-actions" },
              el("button", { class: "btn btn-ghost btn-sm", type: "button", text: "Cancel", onclick: () => { editingMsgId = null; paint(); } }),
              el("button", { class: "btn btn-primary btn-sm", type: "button", text: "Save", onclick: () => saveInlineEdit(msg, editTa.value) })
            )
          );
          const bubbleEl = row.querySelector(".bubble");
          if (bubbleEl) bubbleEl.replaceWith(editBox);
          queueMicrotask(() => editTa.focus?.());
        } else {
          if (item.kind === "group" && item.msgs.length > 1) {
            row.classList.add("has-variants");
            const curIdx = Math.max(0, item.msgs.findIndex((m) => m.id === msg.id));
            const pager = variantPager({
              index: curIdx,
              total: item.msgs.length,
              onChange: (nextIdx) => {
                const target = item.msgs[nextIdx];
                if (target) switchVariant(item.groupId, target.id);
              }
            });
            actionsRow.appendChild(pager.el);
          }
          actionsRow.appendChild(el("button", {
            class: "msg-action-btn",
            type: "button",
            "aria-label": "Message actions",
            onclick: () => openMessageMenu(item, msg)
          }, icon("more", "icon icon-sm")));
          if (mainEl) mainEl.appendChild(actionsRow);
          attachTouchBehaviors(row, item, msg);
        }

        chatHost.appendChild(row);
      });
    }

    // Re-attach live streaming placeholder if a job is currently running.
    const active = gen.activeJob(state.chat.id);
    if (active) {
      liveStream = null;
      const liveRow = buildLivePlaceholder(active);
      chatHost.appendChild(liveRow);
      updateLiveFromJob(active);
    } else {
      liveStream = null;
    }

    if (noticeText) {
      chatHost.appendChild(el("div", { class: "chat-notice" }, el("span", { text: noticeText })));
    }
    if (lastError && lastError.chatId === state.chat.id) {
      chatHost.appendChild(el("div", { class: "chat-error-card", role: "alert" },
        el("p", { class: "chat-error-msg", text: lastError.message }),
        el("div", { class: "chat-error-actions" },
          el("button", {
            class: "btn btn-primary btn-sm",
            type: "button",
            onclick: () => { const fn = lastError?.retry; lastError = null; fn?.(); }
          }, icon("reload", "icon icon-sm"), el("span", { text: "Retry" })),
          el("button", {
            class: "btn btn-ghost btn-sm",
            type: "button",
            text: "Dismiss",
            onclick: () => { lastError = null; paint(); }
          })
        )
      ));
    }

    syncComposer({ ...state, persona });

    const chatChanged = lastChatId !== state.chat.id;
    lastChatId = state.chat.id;
    if (chatChanged) {
      pinnedBottom = true;
      jump.hidden = true;
      scrollToLatestDeferred();
    } else if (pinnedBottom) {
      scrollToLatestDeferred();
    } else {
      updateJump();
    }
  }

  // --- wiring ---------------------------------------------------------------
  const unsubGen = gen.subscribe((chatId, job) => {
    if (!alive || !current?.chat || chatId !== current.chat.id) return;
    if (job) {
      composer.setBusy(true, { pending: job.pending });
      updateLiveFromJob(job);
    } else {
      composer.setBusy(false);
    }
  });
  const unsubRepo = repo.subscribe(["characters", "chats", "messages", "personas", "regex", "lorebooks", "presets"], () => {
    if (current?.chat && gen.isBusy(current.chat.id)) return;
    load();
  });
  const unsubStore = store.subscribe(() => {
    const desired = store.get().selection.chatId;
    const loaded = current?.chat?.id ?? null;
    const nav = store.get().nav;
    const inActiveChat = nav.tab === "chat" && !nav.settingsOpen && !!current?.chat;
    document.documentElement?.classList?.toggle?.("in-active-chat", inActiveChat);
    if (current && desired !== loaded) load();
    else if (current) paint();
    else load();
  }, (s) => [
    s.nav.tab,
    s.nav.settingsOpen,
    s.selection.chatId,
    s.selection.personaId,
    s.selection.characterId,
    s.selection.presetId,
    s.selection.providerId,
    s.prefs.toggles.avatar,
    s.prefs.toggles.thought,
    s.prefs.pins.join(",")
  ].join("|"));

  // Suppress unused import lint warning for render helpers kept consistent with message.js.
  void setBubbleHtml;
  void renderMessageHtml;

  load();

  return () => {
    alive = false;
    loadSeq++;
    unsubGen();
    unsubRepo();
    unsubStore();
    document.documentElement?.classList?.remove?.("in-active-chat");
    root.classList.remove("has-branch-bar");
    clearLivePlaceholder();
    branchBar.remove();
    if (stopWatch) { stopWatch(); stopWatch = null; }
    if (rafId) { try { window.cancelAnimationFrame(rafId); } catch { /* noop */ } rafId = 0; }
    if (timerId) { clearTimeout(timerId); timerId = 0; }
    try { scroll.removeEventListener("scroll", onScroll); } catch { /* noop */ }
    try { jump.removeEventListener("click", onJump); } catch { /* noop */ }
    try { composer.dispose(); } catch { /* noop */ }
  };
}
