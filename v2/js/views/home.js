// Home: time-aware greeting, active setup chip, conversation search entry,
// Continue hero (most recent / pinned chat), Favorites shelf and Recent
// conversations grid. Everything reads through repo caches; pins live in the
// shared UI store.

import { el, icon, clear, timeAgo, truncate } from "../dom.js";
import { pageHeader, bindScrolled } from "../components/header.js";
import { emptyState, hintRow } from "../components/empty-state.js";
import { createCover } from "../components/avatar.js";
import { updateSelection, setLibraryTab } from "../store.js";
import { applyTint } from "../services/palette.js";
import { chainInfo } from "../../../js/chat-tree.js";
import { warn as logWarn } from "../../../js/diagnostics.js";

function greeting(date = new Date()) {
  const h = date.getHours();
  if (h < 5) return "Still up?";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

function plainExcerpt(raw) {
  return truncate(
    String(raw ?? "")
      .replace(/```[\s\S]*?```/g, " … ")
      .replace(/`([^`]*)`/g, "$1")
      .replace(/[*_~]/g, "")
      .replace(/\s+/g, " ")
      .trim(),
    150
  );
}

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

function charNameOf(tables, characterId, fallback = "Character") {
  const c = (tables.characters || []).find((x) => x.id === characterId);
  return c?.name || fallback;
}

export function mount(root, ctx) {
  const { store, repo, router, dialogs, palette } = ctx;
  let alive = true;
  let seq = 0;
  let loaded = false;
  let state = null;
  let stopWatch = null;

  clear(root);
  const head = pageHeader({
    title: greeting(),
    eyebrow: "Home",
    large: true,
    actions: [
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Search conversations",
        "data-action": "home-search",
        onclick: () => { openSearch(); }
      }, icon("search")),
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Settings",
        "data-action": "open-settings",
        onclick: () => router.openSettings()
      }, icon("settings"))
    ]
  });
  const content = el("div", { class: "view-narrow home-content" });
  root.append(head.el, content);
  const stopScroll = bindScrolled(root, head.el);

  function openChat(chat, tables) {
    if (!chat) return;
    const persona = tables.personas.find((p) => p.id === chat.persona_id)
      || tables.personas.find((p) => p.id === store.get().selection.personaId)
      || tables.personas.find((p) => p.is_default)
      || tables.personas[0]
      || null;
    updateSelection(store, {
      characterId: chat.character_id,
      chatId: chat.id,
      ...(persona ? { personaId: persona.id } : {})
    });
    router.go("chat");
  }

  async function openSearch() {
    const query = await dialogs.sheetPrompt({
      title: "Search conversations",
      label: "Words to find",
      placeholder: "Character, chat title or message text",
      confirmLabel: "Search",
      hint: "Looks through chat titles, character names and every message on this device.",
      validate: (v) => (v.trim().length < 2 ? "Type at least 2 characters." : "")
    });
    if (query == null || !alive) return;
    try {
      const hits = await repo.searchConversations(query, { limit: 30 });
      if (!alive) return;
      if (!hits.length) {
        await dialogs.alertDialog({
          title: "No matches",
          message: `Nothing in your conversations matches “${query.trim()}”.`
        });
        return;
      }
      const items = hits.map((h, i) => ({
        value: `${h.chatId}|${i}`,
        label: `${h.characterName} — ${h.chatTitle}`,
        sub: `${h.role === "user" ? "You" : h.role === "assistant" ? h.characterName : "Title"} · ${h.snippet}`,
        icon: "chat"
      }));
      const picked = await dialogs.sheetPicker({
        title: `Matches for “${query.trim()}”`,
        message: `${hits.length} result${hits.length === 1 ? "" : "s"} — pick one to open its chat.`,
        items,
        emptyLabel: "No matches."
      });
      if (picked == null || !alive) return;
      const hit = hits.find((h, i) => `${h.chatId}|${i}` === picked);
      if (!hit) return;
      const tables = await repo.tables();
      if (!alive) return;
      const chat = tables.chats.find((c) => c.id === hit.chatId);
      if (chat) openChat(chat, tables);
      else {
        updateSelection(store, { characterId: hit.characterId, chatId: hit.chatId });
        router.go("chat");
      }
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Search failed", message: e?.message || "Unknown error." });
    }
  }

  async function openAllChats() {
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
      dialogs.toast("No conversations yet.");
      return;
    }
    const items = sorted.map((c) => ({
      value: c.id,
      label: `${charNameOf(tables, c.character_id)} — ${c.title || "Conversation"}`,
      sub: `${timeAgo(c.updated_at || c.created_at || Date.now())}${pinned.includes(c.id) ? " · pinned" : ""}`,
      icon: "chat"
    }));
    const picked = await dialogs.sheetPicker({
      title: "All conversations",
      message: "Recent conversations are listed first; pinned chats sit at the top.",
      items,
      value: store.get().selection.chatId,
      emptyLabel: "No conversations match that search."
    });
    if (picked == null || !alive) return;
    const chat = sorted.find((c) => c.id === picked);
    if (chat) openChat(chat, tables);
  }

  function paintLoading() {
    clear(content);
    content.appendChild(hintRow("Opening your library…", { iconName: "info" }));
  }

  function paintError(e) {
    clear(content);
    content.appendChild(el("div", { class: "home-onboard" }, emptyState({
      kind: "offline",
      title: "Could not load Home",
      message: e?.message || "The library is unavailable right now.",
      action: { label: "Try again", icon: "reload", onClick: () => { load(); } }
    })));
  }

  function paint(snap) {
    if (stopWatch) { stopWatch(); stopWatch = null; }
    clear(content);
    if (!snap) return;
    const { tables, topChat, excerpt } = snap;
    const sel = store.get().selection;
    const pins = store.get().prefs.pins;
    const provider = tables.providers.find((p) => p.id === sel.providerId) || tables.providers[0] || null;
    const preset = tables.presets.find((p) => p.id === sel.presetId) || tables.presets[0] || null;
    const model = repo.presetModel(preset) || "no model";
    const setupLabel = `${provider?.name || "No provider"} → ${preset?.name || "No preset"} · ${model}`;
    const setupChip = el("button", {
      class: "setup-chip",
      type: "button",
      "aria-label": `Active setup: ${setupLabel}. Open Library presets`,
      onclick: () => {
        setLibraryTab(store, "presets");
        router.go("library");
      }
    },
      el("span", { class: "setup-chip-dot", "aria-hidden": "true" }),
      el("span", { class: "setup-chip-text", text: setupLabel })
    );
    content.appendChild(el("div", { class: "home-topbar" }, setupChip));

    content.appendChild(el("button", {
      class: "home-search-entry",
      type: "button",
      "aria-label": "Search conversations and messages",
      onclick: () => { openSearch(); }
    },
      icon("search", "icon icon-sm"),
      el("span", { text: "Search conversations and messages" })
    ));

    const noChars = !tables.characters.length;
    const noChats = !tables.chats.length;

    if (noChars) {
      content.appendChild(el("div", { class: "home-onboard" }, emptyState({
        kind: "character",
        title: "Your library is quiet",
        message: "Create a character or bring a card in from Characters. Everything stays on this device — only AI replies use the network.",
        action: { label: "Open Characters", icon: "characters", onClick: () => router.go("chars") },
        secondary: { label: "Check presets", icon: "palette", onClick: () => { setLibraryTab(store, "presets"); router.go("library"); } }
      })));
    } else if (noChats) {
      content.appendChild(el("div", { class: "home-onboard" }, emptyState({
        kind: "chat",
        title: "No conversations yet",
        message: "Pick a character and start a chat from their page. Your first line opens the story.",
        action: { label: "Choose a character", icon: "characters", onClick: () => router.go("chars") }
      })));
    }

    // --- Continue hero ---------------------------------------------------
    if (topChat) {
      const character = tables.characters.find((c) => c.id === topChat.character_id) || null;
      const pinned = pins.includes(topChat.id);
      const cover = createCover(palette);
      cover.setCharacter(character || { name: topChat.title || "Chat" });
      const hero = el("button", {
        class: "home-hero",
        type: "button",
        "aria-label": `Continue with ${character?.name || "character"}: ${topChat.title || "Conversation"}`,
        onclick: () => openChat(topChat, tables)
      },
        el("span", { class: "home-hero-art" }, cover.el),
        el("span", { class: "home-hero-body" },
          el("span", { class: "home-hero-kicker" },
            pinned ? icon("pin", "icon icon-sm") : null,
            el("span", { text: pinned ? "Pinned · Continue" : "Continue" })
          ),
          el("span", { class: "home-hero-title", text: character?.name || "Character unavailable" }),
          el("span", { class: "home-hero-sub", text: topChat.title || "Conversation" }),
          el("span", {
            class: "home-hero-excerpt",
            text: excerpt || "No messages yet — pick the story up from here."
          }),
          el("span", { class: "home-hero-foot" },
            el("span", { class: "home-hero-time", text: timeAgo(topChat.updated_at || topChat.created_at || Date.now()) }),
            el("span", { class: "btn btn-primary home-hero-resume" },
              icon("chat", "icon icon-sm"),
              el("span", { text: "Resume" })
            )
          )
        )
      );
      applyTint(hero, palette.paletteFor(character));
      if (character) {
        stopWatch = palette.watch(character, (pal) => { if (alive) applyTint(hero, pal); });
      }
      content.appendChild(hero);
    }

    // --- Favorites shelf -------------------------------------------------
    const favorites = tables.characters
      .filter((c) => c.favorite)
      .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
    if (favorites.length) {
      const shelf = el("div", { class: "shelf-scroll" });
      for (const c of favorites) {
        const cover = createCover(palette);
        cover.setCharacter(c);
        shelf.appendChild(el("button", {
          class: "shelf-card",
          type: "button",
          "aria-label": `Open ${c.name || "character"}`,
          onclick: () => router.pushDetail(c.id)
        },
          el("span", { class: "shelf-card-art" }, cover.el),
          el("span", { class: "shelf-card-name", text: c.name || "Character" })
        ));
      }
      content.appendChild(el("section", { class: "home-section" },
        el("div", { class: "home-section-head" },
          el("h2", { class: "section-heading", text: "Favorites" }),
          el("button", {
            class: "text-btn", type: "button", text: "All characters",
            onclick: () => router.go("chars")
          })
        ),
        shelf
      ));
    }

    // --- Recent conversations ---------------------------------------------
    const recent = sortChats(tables.chats, pins).slice(0, 8);
    if (recent.length) {
      const grid = el("div", { class: "recents-grid" });
      for (const chat of recent) {
        const character = tables.characters.find((c) => c.id === chat.character_id) || null;
        const cover = createCover(palette);
        cover.setCharacter(character || { name: chat.title || "Chat" });
        const pinned = pins.includes(chat.id);
        grid.appendChild(el("button", {
          class: "recent-card",
          type: "button",
          "aria-label": `Open chat ${chat.title || "Conversation"} with ${character?.name || "character"}`,
          onclick: () => openChat(chat, tables)
        },
          el("span", { class: "recent-card-art" }, cover.el,
            pinned ? el("span", { class: "recent-card-pin", "aria-hidden": "true" }, icon("pin", "icon icon-sm")) : null
          ),
          el("span", { class: "recent-card-body" },
            el("span", { class: "recent-card-name", text: character?.name || "Character unavailable" }),
            el("span", { class: "recent-card-title", text: chat.title || "Conversation" }),
            el("span", { class: "recent-card-time", text: timeAgo(chat.updated_at || chat.created_at || Date.now()) })
          )
        ));
      }
      content.appendChild(el("section", { class: "home-section" },
        el("div", { class: "home-section-head" },
          el("div", { class: "home-section-titles" },
            el("h2", { class: "section-heading", text: "Recent conversations" }),
            el("span", { class: "home-section-count", text: `${tables.chats.length} total` })
          ),
          el("button", {
            class: "text-btn", type: "button", text: "All chats",
            onclick: () => { openAllChats(); }
          })
        ),
        grid
      ));
    }

    // --- Setup nudge -------------------------------------------------------
    if (tables.characters.length) {
      if (!provider) {
        content.appendChild(hintRow("No provider yet. Open Library → Presets to set up a provider and preset.", { iconName: "key" }));
      } else if (!provider.base_url) {
        content.appendChild(hintRow(`Provider “${provider.name || "Provider"}” has no base URL yet. Open Library → Presets to finish setup.`, { iconName: "key" }));
      } else if (!provider.api_key) {
        content.appendChild(hintRow(`No API key saved for ${provider.name || "your provider"} yet — add one in Library → Presets, or chat with offline echo.`, { iconName: "key" }));
      } else {
        content.appendChild(hintRow(`Chats, characters and keys stay on this device. ${tables.characters.length} character${tables.characters.length === 1 ? "" : "s"} · ${tables.chats.length} chat${tables.chats.length === 1 ? "" : "s"}.`, { iconName: "shield" }));
      }
    }
  }

  async function load() {
    const my = ++seq;
    if (!loaded) paintLoading();
    try {
      await repo.whenReady();
      const tables = await repo.tables();
      const pins = store.get().prefs.pins;
      const sorted = sortChats(tables.chats, pins);
      const topChat = sorted[0] || null;
      let excerpt = "";
      if (topChat) {
        try {
          const rows = await repo.getMessages(topChat.id);
          const chain = chainInfo(rows, topChat).chain || [];
          for (let i = chain.length - 1; i >= 0; i--) {
            const m = chain[i];
            if (!String(m.content || "").trim()) continue;
            const who = m.role === "user" ? "You" : charNameOf(tables, topChat.character_id);
            excerpt = `${who}: ${plainExcerpt(m.content)}`;
            break;
          }
        } catch { /* excerpt is optional */ }
      }
      if (!alive || my !== seq) return;
      loaded = true;
      state = { tables, topChat, excerpt };
      paint(state);
    } catch (e) {
      if (!alive || my !== seq) return;
      logWarn("E_UI_HOME", `home load failed: ${e?.message || e}`);
      paintError(e);
    }
  }

  const unsubRepo = repo.subscribe(
    ["characters", "chats", "messages", "presets", "providers", "personas"],
    () => { load(); }
  );
  const unsubStore = store.subscribe(
    () => { if (state) paint(state); },
    (s) => [
      s.selection.characterId, s.selection.chatId, s.selection.personaId,
      s.selection.presetId, s.selection.providerId,
      s.prefs.pins.join(","), s.prefs.toggles.avatar
    ].join("|")
  );

  load();

  return () => {
    alive = false;
    seq++;
    stopScroll();
    unsubRepo();
    unsubStore();
    if (stopWatch) { stopWatch(); stopWatch = null; }
  };
}
