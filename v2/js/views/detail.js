// Pushed Character Detail page: ambient + crisp cover hero, stats, glass
// action dock, read-only card facts and the character's chat list. Full card
// editing arrives in M2; M0 offers quick rename/description/first-message
// sheets, favorites and a counted cascade delete.

import { el, icon, clear, timeAgo } from "../dom.js";
import { pageHeader } from "../components/header.js";
import { createCover } from "../components/avatar.js";
import { emptyState, hintRow } from "../components/empty-state.js";
import { openCardEditor } from "../components/card-editor.js";
import { updateSelection } from "../store.js";
import { applyTint } from "../services/palette.js";
import { warn as logWarn } from "../../../js/diagnostics.js";

function dateLabel(ts) {
  const n = Number(ts);
  if (!Number.isFinite(n) || n <= 0) return "—";
  try {
    const d = new Date(n);
    if (Number.isNaN(d.getTime())) return "—";
    return d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
  } catch {
    return "—";
  }
}

function countLabel(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

export function mount(root, ctx, params = {}) {
  const id = Number(params?.id);
  const { store, repo, router, dialogs, palette } = ctx;
  let alive = true;
  let seq = 0;
  let deleting = false;
  let current = null;
  let stopWatch = null;

  clear(root);
  const favBtn = el("button", {
    class: "icon-btn glass",
    type: "button",
    hidden: true,
    "aria-label": "Toggle favorite",
    "data-action": "fav-character"
  }, icon("heart"));
  const moreBtn = el("button", {
    class: "icon-btn glass",
    type: "button",
    hidden: true,
    "aria-label": "Character actions",
    "data-action": "character-menu"
  }, icon("more"));
  const head = pageHeader({
    title: "Character",
    eyebrow: "Characters",
    back: () => router.popDetail(),
    backLabel: "Back to characters",
    actions: [favBtn, moreBtn]
  });
  const content = el("div", { class: "view-narrow detail-content" });
  root.append(head.el, content);

  favBtn.addEventListener("click", () => { toggleFavorite(); });
  moreBtn.addEventListener("click", () => { openMenu(); });

  function personaForSelection(tables) {
    const sel = store.get().selection;
    return tables.personas.find((p) => p.id === sel.personaId)
      || tables.personas.find((p) => p.is_default)
      || tables.personas[0]
      || null;
  }

  async function toggleFavorite() {
    const character = current?.character;
    if (!character) return;
    favBtn.disabled = true;
    try {
      const next = character.favorite ? 0 : 1;
      await repo.saveCharacter({ ...character, favorite: next });
      if (!alive) return;
      dialogs.toast(next ? "Added to favorites" : "Removed from favorites");
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not update favorite", message: e?.message || "Unknown error." });
    } finally {
      favBtn.disabled = false;
    }
  }

  let busyChat = false;
  async function startNewChat() {
    const character = current?.character;
    const tables = current?.tables;
    if (!character || busyChat) return;
    busyChat = true;
    try {
      const alts = Array.isArray(character.alternate_greetings)
        ? character.alternate_greetings.filter((s) => typeof s === "string" && s.trim())
        : [];
      let chosenGreeting = null;
      if (alts.length) {
        const items = [];
        if (character.first_mes && character.first_mes.trim()) {
          items.push({ value: "default", label: "Default greeting", sub: character.first_mes.slice(0, 90), icon: "chat" });
        }
        alts.forEach((g, i) => {
          items.push({ value: `alt:${i}`, label: `Alternate ${i + 1}`, sub: g.slice(0, 90), icon: "chat" });
        });
        const pick = await dialogs.sheetPicker({
          title: "Choose opening greeting",
          message: `${character.name} has ${items.length} opening lines.`,
          items,
          value: items[0]?.value
        });
        if (pick == null) return;
        if (pick.startsWith("alt:")) chosenGreeting = alts[Number(pick.slice(4))];
      }
      const persona = tables ? personaForSelection(tables) : null;
      const res = await repo.startChat(character.id, { personaId: persona ? persona.id : null });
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
      updateSelection(store, {
        characterId: character.id,
        chatId: res.chatId,
        ...(persona ? { personaId: persona.id } : {})
      });
      dialogs.toast("New chat started", { kind: "success" });
      router.go("chat");
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not start a chat", message: e?.message || "Unknown error." });
    } finally {
      busyChat = false;
    }
  }

  function openChat(chat) {
    const character = current?.character;
    const tables = current?.tables;
    if (!chat || !character) return;
    const persona = (chat.persona_id != null && tables?.personas.find((p) => p.id === chat.persona_id))
      || personaForSelection(tables || { personas: [] });
    updateSelection(store, {
      characterId: character.id,
      chatId: chat.id,
      ...(persona ? { personaId: persona.id } : {})
    });
    router.go("chat");
  }

  async function deleteChat(chat) {
    const count = current?.msgCounts?.get(chat.id) || 0;
    const ok = await dialogs.sheetConfirm({
      title: "Delete conversation?",
      message: `“${chat.title || "Conversation"}” will be removed from this device together with its ${countLabel(count, "message")}.`,
      confirmLabel: "Delete chat",
      danger: true
    });
    if (!ok || !alive) return;
    try {
      await repo.deleteChat(chat.id);
      if (!alive) return;
      if (store.get().selection.chatId === chat.id) updateSelection(store, { chatId: null });
      dialogs.toast("Conversation deleted");
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not delete chat", message: e?.message || "Unknown error." });
    }
  }

  async function saveField(patch) {
    const character = current?.character;
    if (!character) return false;
    try {
      await repo.saveCharacter({ ...character, ...patch });
      if (alive) dialogs.toast("Character saved", { kind: "success" });
      return true;
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not save character", message: e?.message || "Unknown error." });
      return false;
    }
  }

  async function editName() {
    const character = current?.character;
    if (!character) return;
    const name = await dialogs.sheetPrompt({
      title: "Rename character",
      label: "Name",
      value: character.name || "",
      confirmLabel: "Save",
      validate: (v) => {
        const t = v.trim();
        if (!t) return "Give the character a name.";
        if (t.length > 80) return "Keep the name under 80 characters.";
        return "";
      }
    });
    if (name == null || !alive) return;
    await saveField({ name: name.trim() });
  }

  async function editText(key, title, label, hint = "") {
    const character = current?.character;
    if (!character) return;
    const next = await dialogs.sheetPrompt({
      title,
      label,
      value: character[key] || "",
      placeholder: hint || label,
      hint,
      multiline: true,
      confirmLabel: "Save",
      maxLength: 8000
    });
    if (next == null || !alive) return;
    await saveField({ [key]: next });
  }

  async function deleteCharacter() {
    const state = current;
    if (!state?.character || deleting) return;
    const character = state.character;
    const chats = state.chats || [];
    const msgCount = state.totalMsgs || 0;
    const books = state.books?.length || 0;
    const rules = state.rules?.length || 0;
    const ok = await dialogs.sheetConfirm({
      title: `Delete ${character.name || "this character"}?`,
      message: "This removes the character and everything attached to them from this device. It cannot be undone.",
      details: [
        countLabel(chats.length, "chat"),
        countLabel(msgCount, "message"),
        countLabel(books, "memory book"),
        countLabel(rules, "regex script"),
        "Favorites, card data and greetings"
      ],
      confirmLabel: "Delete character",
      danger: true
    });
    if (!ok || !alive) return;
    deleting = true;
    try {
      const deletedChatIds = new Set(chats.map((c) => c.id));
      await repo.deleteCharacter(character.id);
      const sel = store.get().selection;
      if (sel.characterId === character.id || deletedChatIds.has(sel.chatId)) {
        updateSelection(store, {
          ...(sel.characterId === character.id ? { characterId: null } : {}),
          ...(deletedChatIds.has(sel.chatId) ? { chatId: null } : {})
        });
      }
      if (!alive) return;
      dialogs.toast("Character deleted");
      router.popDetail();
    } catch (e) {
      deleting = false;
      if (alive) dialogs.alertDialog({ title: "Could not delete character", message: e?.message || "Unknown error." });
    }
  }

  async function openEdit() {
    const character = current?.character;
    if (!character) return;
    await openCardEditor({ character, repo, dialogs });
  }

  async function openMenu() {
    const state = current;
    if (!state?.character) return;
    const character = state.character;
    const choice = await dialogs.actionSheet({
      title: character.name || "Character",
      message: `${countLabel(state.chats?.length || 0, "chat")} · ${countLabel(state.totalMsgs || 0, "message")}`,
      actions: [
        { value: "fav", label: character.favorite ? "Remove from favorites" : "Add to favorites", icon: "heart" },
        { value: "edit", label: "Edit character", icon: "edit" },
        { value: "delete", label: "Delete character", icon: "trash", danger: true }
      ]
    });
    if (choice == null || !alive) return;
    if (choice === "fav") await toggleFavorite();
    else if (choice === "edit") await openEdit();
    else if (choice === "delete") await deleteCharacter();
  }

  function paint(state) {
    if (stopWatch) { stopWatch(); stopWatch = null; }
    clear(content);
    if (!state) {
      favBtn.hidden = true;
      moreBtn.hidden = true;
      head.setTitle("Character");
      content.appendChild(hintRow("Opening character…", { iconName: "info" }));
      return;
    }
    if (state.error) {
      favBtn.hidden = true;
      moreBtn.hidden = true;
      head.setTitle("Character");
      content.appendChild(emptyState({
        kind: "offline",
        title: "Could not load this character",
        message: state.error?.message || "The library is unavailable right now.",
        action: { label: "Try again", icon: "reload", onClick: () => { load(); } }
      }));
      return;
    }
    const character = state.character;
    if (!character) {
      favBtn.hidden = true;
      moreBtn.hidden = true;
      head.setTitle("Character");
      content.appendChild(emptyState({
        kind: "character",
        title: "Character not found",
        message: "This character is no longer in your library — it may have been deleted in another tab or replaced by a vault import.",
        action: { label: "Back to Characters", icon: "chevron-left", onClick: () => router.popDetail() }
      }));
      return;
    }

    favBtn.hidden = false;
    moreBtn.hidden = false;
    head.setTitle(character.name || "Character");
    favBtn.classList.toggle("accent", !!character.favorite);
    favBtn.setAttribute("aria-pressed", character.favorite ? "true" : "false");
    favBtn.setAttribute("aria-label", character.favorite ? "Remove from favorites" : "Add to favorites");

    const chats = state.chats || [];
    const totalMsgs = state.totalMsgs || 0;
    const coverAmbient = createCover(palette);
    coverAmbient.setCharacter(character);
    const coverMain = createCover(palette);
    coverMain.setCharacter(character);

    const hero = el("section", { class: "detail-hero" },
      el("div", { class: "detail-hero-ambient", "aria-hidden": "true" }, coverAmbient.el),
      el("div", { class: "detail-hero-art" }, coverMain.el)
    );
    const pal = palette.paletteFor(character);
    applyTint(hero, pal);
    applyTint(content, pal);
    stopWatch = palette.watch(character, (nextPal) => {
      if (!alive) return;
      applyTint(hero, nextPal);
      applyTint(content, nextPal);
    });

    const sheet = el("section", { class: "detail-sheet glass" },
      el("div", { class: "detail-title-row" },
        el("div", { class: "detail-titles" },
          el("h2", { class: "detail-name", text: character.name || "Character" }),
          el("p", { class: "detail-sub", text: character.scenario?.trim() || character.personality?.trim() || "No scenario yet." })
        )
      ),
      el("div", { class: "detail-stats" },
        el("span", { class: "tag", text: countLabel(chats.length, "chat") }),
        el("span", { class: "tag", text: countLabel(totalMsgs, "message") }),
        when(state.books?.length, el("span", { class: "tag", text: countLabel(state.books.length, "book") })),
        when(state.rules?.length, el("span", { class: "tag", text: countLabel(state.rules.length, "regex") })),
        el("span", { class: "tag", text: `Created ${dateLabel(character.created_at || character.updated_at)}` })
      ),
      el("div", { class: "detail-dock" },
        el("button", {
          class: "btn btn-primary detail-dock-main",
          type: "button",
          "data-action": "new-chat",
          onclick: () => { startNewChat(); }
        }, icon("chat", "icon icon-sm"), el("span", { text: "New chat" })),
        el("button", {
          class: "btn btn-secondary",
          type: "button",
          "data-action": "edit-character",
          onclick: () => { openEdit(); }
        }, icon("edit", "icon icon-sm"), el("span", { text: "Edit" }))
      )
    );

    const facts = [];
    if (character.description?.trim()) facts.push(["Description", character.description.trim()]);
    if (character.personality?.trim()) facts.push(["Personality", character.personality.trim()]);
    if (character.system_prompt?.trim()) facts.push(["System prompt", character.system_prompt.trim()]);
    if (character.first_mes?.trim()) facts.push(["First message", character.first_mes.trim()]);
    if (character.mes_example?.trim()) facts.push(["Example dialogue", character.mes_example.trim()]);
    const aboutCard = el("div", { class: "card detail-card" },
      el("h3", { class: "card-title", text: "Card" }),
      facts.length
        ? el("dl", { class: "detail-facts" },
            ...facts.flatMap(([label, value]) => [
              el("dt", { class: "detail-fact-label", text: label }),
              el("dd", { class: "detail-fact-value", text: value })
            ])
          )
        : el("p", { class: "card-sub", text: "No description yet. Use Edit to add a description, scenario, opening message or system prompt." })
    );

    const chatsList = el("div", { class: "list detail-chat-list" });
    if (!chats.length) {
      chatsList.appendChild(el("div", { class: "detail-chats-empty" },
        hintRow("No conversations yet — tap New chat to begin.", { iconName: "chat" })
      ));
    } else {
      for (const chat of chats) {
        const count = state.msgCounts?.get(chat.id) || 0;
        chatsList.appendChild(el("div", { class: "list-row has-icon detail-chat-row" },
          el("button", {
            class: "detail-chat-open",
            type: "button",
            "aria-label": `Open ${chat.title || "conversation"}`,
            onclick: () => openChat(chat)
          },
            el("span", { class: "list-icon" }, icon("chat")),
            el("span", { class: "list-text" },
              el("span", { class: "list-title", text: chat.title || "Conversation" }),
              el("span", {
                class: "list-sub",
                text: `${countLabel(count, "message")} · ${timeAgo(chat.updated_at || chat.created_at || Date.now())}`
              })
            )
          ),
          el("button", {
            class: "icon-btn detail-chat-del",
            type: "button",
            "aria-label": `Delete ${chat.title || "conversation"}`,
            onclick: () => { deleteChat(chat); }
          }, icon("trash"))
        ));
      }
    }

    content.append(
      hero,
      sheet,
      el("section", { class: "detail-section" },
        el("div", { class: "detail-section-head" },
          el("h3", { class: "section-heading", text: "Conversations" }),
          el("span", { class: "home-section-count", text: countLabel(chats.length, "chat") })
        ),
        chatsList
      ),
      el("section", { class: "detail-section detail-card-section" }, aboutCard)
    );
  }

  // Small null helper kept local so facts and stats stay declarative.
  function when(cond, node) {
    return cond ? node : null;
  }

  async function load() {
    const my = ++seq;
    if (deleting) return;
    if (!current) paint(null);
    try {
      await repo.whenReady();
      const tables = await repo.tables();
      const character = tables.characters.find((c) => c.id === id) || null;
      let chats = [];
      let msgCounts = new Map();
      let totalMsgs = 0;
      let books = [];
      let rules = [];
      if (character) {
        chats = tables.chats
          .filter((c) => c.character_id === id)
          .sort((a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0) || (Number(b.id) || 0) - (Number(a.id) || 0));
        const counts = await Promise.all(chats.map(async (chat) => {
          try { return (await repo.getMessages(chat.id)).length; } catch { return 0; }
        }));
        chats.forEach((chat, i) => {
          const n = counts[i] || 0;
          msgCounts.set(chat.id, n);
          totalMsgs += n;
        });
        books = (tables.lorebooks || []).filter((b) => b && b.character_id === id);
        rules = (tables.regex || []).filter((r) => r && r.character_id === id);
      }
      if (!alive || my !== seq || deleting) return;
      current = { character, tables, chats, msgCounts, totalMsgs, books, rules };
      paint(current);
    } catch (e) {
      if (!alive || my !== seq || deleting) return;
      logWarn("E_UI_DETAIL", `detail load failed: ${e?.message || e}`);
      current = { error: e };
      paint(current);
    }
  }

  const unsubRepo = repo.subscribe(
    ["characters", "chats", "messages", "lorebooks", "regex", "personas"],
    () => { load(); }
  );

  load();

  return () => {
    alive = false;
    seq++;
    unsubRepo();
    if (stopWatch) { stopWatch(); stopWatch = null; }
  };
}
