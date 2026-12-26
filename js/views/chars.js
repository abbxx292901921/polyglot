// Characters: editorial 2-up cover shelf with search, sort and favorites.
// New characters appear through a sheet prompt (the full card editor lands
// with M2); tapping a card opens the pushed Detail page.

import { el, icon, clear } from "../dom.js";
import { pageHeader, bindScrolled } from "../components/header.js";
import { searchField } from "../components/search-field.js";
import { segmented } from "../components/segmented.js";
import { createCover } from "../components/avatar.js";
import { emptyState, hintRow } from "../components/empty-state.js";
import { openCardEditor } from "../components/card-editor.js";
import { openPersonaSheet } from "../components/persona-sheet.js";
import { CARD_ACCEPT, importCharacterFiles } from "../services/card-import.js";
import { warn as logWarn } from "../diagnostics.js";

const SORT_OPTIONS = [
  { value: "recent", label: "Recent" },
  { value: "name", label: "A–Z" },
  { value: "fav", label: "Favorites" }
];

function sortCharacters(list, mode) {
  const rows = [...list];
  const byRecent = (a, b) => (Number(b.updated_at) || 0) - (Number(a.updated_at) || 0)
    || String(a.name || "").localeCompare(String(b.name || ""));
  if (mode === "name") {
    return rows.sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")) || byRecent(a, b));
  }
  if (mode === "fav") {
    return rows.sort((a, b) => (b.favorite ? 1 : 0) - (a.favorite ? 1 : 0) || byRecent(a, b));
  }
  return rows.sort(byRecent);
}

export function mount(root, ctx) {
  const { store, repo, router, dialogs, palette } = ctx;
  let alive = true;
  let seq = 0;
  let tables = null;
  let error = null;
  let query = "";
  let sortMode = "recent";
  let favOnly = false;
  const busyFav = new Set();

  clear(root);
  const head = pageHeader({
    title: "Characters",
    eyebrow: "Your shelf",
    large: true,
    actions: [
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Personas",
        "data-action": "open-personas",
        onclick: () => { openPersonaSheet({ repo, store, dialogs }); }
      }, icon("person")),
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Import character card",
        "data-action": "import-card",
        onclick: () => { importCards(); }
      }, icon("upload")),
      el("button", {
        class: "icon-btn glass accent",
        type: "button",
        "aria-label": "New character",
        "data-action": "new-character",
        onclick: () => { addCharacter(); }
      }, icon("plus")),
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Settings",
        "data-action": "open-settings",
        onclick: () => router.openSettings()
      }, icon("settings"))
    ]
  });
  const content = el("div", { class: "view-narrow chars-content" });
  const search = searchField({
    placeholder: "Search characters…",
    label: "Search characters",
    delay: 160,
    onInput: (text) => {
      query = String(text || "");
      paint();
    }
  });
  const sortSeg = segmented({
    label: "Sort characters",
    options: SORT_OPTIONS,
    value: sortMode,
    onChange: (value) => {
      sortMode = value;
      paint();
    }
  });
  const favChip = el("button", {
    class: "chip fav-chip",
    type: "button",
    "aria-pressed": "false",
    onclick: () => {
      favOnly = !favOnly;
      paint();
    }
  }, icon("heart", "icon icon-sm"), el("span", { text: "Favorites only" }));
  const toolbar = el("div", { class: "chars-toolbar" },
    el("div", { class: "chars-sort" }, sortSeg.el),
    favChip
  );
  const countLine = el("p", { class: "chars-count", "aria-live": "polite" });
  const grid = el("div", { class: "chars-grid" });
  content.append(search.el, toolbar, countLine, grid);
  root.append(head.el, content);
  const stopScroll = bindScrolled(root, head.el);

  async function addCharacter() {
    const id = await openCardEditor({ character: null, repo, dialogs });
    if (id != null && alive && Number.isFinite(Number(id))) {
      router.pushDetail(Number(id));
    }
  }

  function importCards() {
    const input = el("input", { class: "sr-only", type: "file", accept: CARD_ACCEPT, multiple: true });
    document.body.appendChild(input);
    input.addEventListener("change", async () => {
      const files = input.files;
      input.remove();
      if (!files || !files.length) return;
      const report = await importCharacterFiles(files, { repo, dialogs });
      if (!alive) return;
      const details = [
        ...report.imported.map((r) => {
          const bits = [];
          if (r.hasDesc) bits.push("desc");
          if (r.hasFirstMes) bits.push("greeting");
          if (r.altCount) bits.push(`${r.altCount} alt`);
          if (r.loreCount) bits.push(`+${r.loreCount} lore`);
          return `Imported: ${r.name}${bits.length ? ` (${bits.join(", ")})` : ""}`;
        }),
        ...report.skipped.map((s) => `Skipped: ${s}`),
        ...report.errors.map((e) => `Error: ${e}`)
      ];
      if (report.imported.length === 1 && !report.errors.length && !report.skipped.length) {
        dialogs.toast(`Imported ${report.imported[0].name}`, { kind: "success" });
        router.pushDetail(report.imported[0].id);
      } else {
        await dialogs.sheetConfirm({
          title: "Card import report",
          message: `Imported ${report.imported.length}, skipped ${report.skipped.length}, errors ${report.errors.length}.`,
          details: details.slice(0, 12),
          confirmLabel: "Done",
          cancelLabel: "Close"
        });
      }
    });
    input.click();
  }

  async function toggleFavorite(character) {
    if (busyFav.has(character.id)) return;
    busyFav.add(character.id);
    const next = character.favorite ? 0 : 1;
    try {
      await repo.saveCharacter({ ...character, favorite: next });
      if (alive) dialogs.toast(next ? `${character.name || "Character"} added to favorites` : `${character.name || "Character"} removed from favorites`);
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not update favorite", message: e?.message || "Unknown error." });
    } finally {
      busyFav.delete(character.id);
    }
  }

  function clearFilters() {
    query = "";
    favOnly = false;
    search.setValue("", { silent: true });
    paint();
  }

  function paint() {
    favChip.classList.toggle("chip-accent", favOnly);
    favChip.setAttribute("aria-pressed", favOnly ? "true" : "false");
    clear(grid);
    if (error) {
      toolbar.hidden = true;
      countLine.hidden = true;
      grid.appendChild(emptyState({
        kind: "offline",
        title: "Could not load characters",
        message: error?.message || "The library is unavailable right now.",
        action: { label: "Try again", icon: "reload", onClick: () => { load(); } }
      }));
      return;
    }
    if (!tables) {
      toolbar.hidden = true;
      countLine.hidden = true;
      grid.appendChild(hintRow("Opening your shelf…", { iconName: "info" }));
      return;
    }
    const all = tables.characters || [];
    if (!all.length) {
      toolbar.hidden = true;
      countLine.hidden = true;
      grid.appendChild(emptyState({
        kind: "character",
        title: "No characters yet",
        message: "Create your first character to see them on the cover shelf. Card artwork, tags and greetings live on their page.",
        action: { label: "New character", icon: "plus", onClick: () => { addCharacter(); } }
      }));
      return;
    }
    toolbar.hidden = false;
    countLine.hidden = false;
    const chatCounts = new Map();
    for (const chat of (tables.chats || [])) {
      chatCounts.set(chat.character_id, (chatCounts.get(chat.character_id) || 0) + 1);
    }
    const q = query.trim().toLowerCase();
    const filtered = all.filter((c) => {
      if (favOnly && !c.favorite) return false;
      if (!q) return true;
      return `${c.name || ""} ${c.description || ""} ${c.personality || ""} ${c.scenario || ""}`.toLowerCase().includes(q);
    });
    const sorted = sortCharacters(filtered, sortMode);
    countLine.textContent = (q || favOnly)
      ? `${sorted.length} of ${all.length} character${all.length === 1 ? "" : "s"}`
      : `${all.length} character${all.length === 1 ? "" : "s"}`;
    if (!sorted.length) {
      grid.appendChild(emptyState({
        kind: "search",
        title: "No characters match",
        message: favOnly && !q
          ? "No favorite characters yet. Tap the heart on a cover to add one."
          : `Nothing on your shelf matches ${q ? `“${query.trim()}”` : "those filters"}.`,
        action: { label: "Clear search & filters", icon: "close", onClick: clearFilters }
      }));
      return;
    }
    for (const c of sorted) {
      const cover = createCover(palette);
      cover.setCharacter(c);
      const chats = chatCounts.get(c.id) || 0;
      const isFav = !!c.favorite;
      const name = c.name || "Character";
      const card = el("article", { class: "char-card", dataset: { charId: String(c.id) } },
        el("button", {
          class: "char-card-open",
          type: "button",
          "aria-label": `Open ${name}`,
          onclick: () => router.pushDetail(c.id)
        },
          el("span", { class: "char-card-art" }, cover.el),
          el("span", { class: "char-card-meta" },
            el("span", { class: "char-card-name", text: name }),
            el("span", { class: "char-card-sub", text: `${chats} chat${chats === 1 ? "" : "s"}` })
          )
        ),
        el("button", {
          class: `icon-btn glass char-card-fav${isFav ? " accent" : ""}`,
          type: "button",
          "aria-label": isFav ? `Remove ${name} from favorites` : `Add ${name} to favorites`,
          "aria-pressed": isFav ? "true" : "false",
          onclick: () => { toggleFavorite(c); }
        }, icon("heart"))
      );
      grid.appendChild(card);
    }
  }

  async function load() {
    const my = ++seq;
    try {
      await repo.whenReady();
      const next = await repo.tables();
      if (!alive || my !== seq) return;
      tables = { characters: next.characters, chats: next.chats, personas: next.personas };
      error = null;
      paint();
    } catch (e) {
      if (!alive || my !== seq) return;
      logWarn("E_UI_CHARS", `characters load failed: ${e?.message || e}`);
      error = e;
      paint();
    }
  }

  paint();
  const unsubRepo = repo.subscribe(["characters", "chats"], () => { load(); });
  load();

  return () => {
    alive = false;
    seq++;
    stopScroll();
    unsubRepo();
    try { search.dispose(); } catch { /* noop */ }
    try { sortSeg.dispose(); } catch { /* noop */ }
  };
}
