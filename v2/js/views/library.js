// Library hub: persisted segments for Presets (active setup + providers +
// presets), Memory Books and Regex scripts. M0 offers working list rows and
// create / rename / switch / delete flows through sheets; full draft editors
// with every sampler, lore entry and regex flag field land in M3. No Forge,
// Stages or minigames anywhere in v2.

import { el, icon, clear, truncate, timeAgo } from "../dom.js";
import { pageHeader, bindScrolled } from "../components/header.js";
import { segmented, switchControl } from "../components/segmented.js";
import { emptyState, hintRow } from "../components/empty-state.js";
import {
  openProviderEditor,
  openPresetEditor,
  openBookEditor,
  openRegexEditor
} from "../components/library-editors.js";
import { updateSelection, setLibraryTab } from "../store.js";
import { applyTint } from "../services/palette.js";
import { DEFAULT_SAMPLERS, DEFAULT_PROMPTS } from "../../../js/config.js";
import { applyRules } from "../../../js/regex-engine.js";
import { warn as logWarn } from "../../../js/diagnostics.js";

const TABS = [
  { value: "presets", label: "Presets" },
  { value: "books", label: "Books" },
  { value: "regex", label: "Regex" }
];

const PLACE_LABELS = {
  both: "Prompt + display",
  prompt: "Prompt only",
  display: "Display only"
};

function isHttpUrl(value) {
  return /^https?:\/\/[^\s]+$/i.test(String(value || "").trim());
}

function cleanPatternFlags(flags) {
  return [...new Set(String(flags || "g").split(""))]
    .filter((f) => "gimsuyd".includes(f))
    .join("") || "g";
}

export function mount(root, ctx) {
  const { store, repo, router, dialogs, palette } = ctx;
  let alive = true;
  let seq = 0;
  let tables = null;
  let error = null;
  let loaded = false;
  let activeTab = store.get().nav.libraryTab;
  let busy = false;

  clear(root);
  const head = pageHeader({
    title: "Library",
    eyebrow: "Setup & tools",
    large: true,
    actions: [
      el("button", {
        class: "icon-btn glass",
        type: "button",
        "aria-label": "Settings",
        "data-action": "open-settings",
        onclick: () => router.openSettings()
      }, icon("settings"))
    ]
  });
  const content = el("div", { class: "view-narrow library-content" });
  const tabs = segmented({
    label: "Library section",
    options: TABS,
    value: activeTab,
    onChange: (value) => {
      if (value === activeTab) return;
      setLibraryTab(store, value);
    }
  });
  const tabWrap = el("div", { class: "library-tabs" }, tabs.el);
  const panel = el("div", { class: "library-panel" });
  content.append(tabWrap, panel);
  root.append(head.el, content);
  const stopScroll = bindScrolled(root, head.el);

  // --- shared helpers -------------------------------------------------------

  function charName(id) {
    const ch = (tables?.characters || []).find((c) => c.id === id);
    return ch?.name || "Character";
  }

  function refreshSelection() {
    return repo.resolveSelection(store.get().selection).then((res) => {
      if (res.changed) updateSelection(store, res.selection);
      return res;
    });
  }

  async function runAction(fn, failTitle) {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: failTitle, message: e?.message || "Unknown error." });
    } finally {
      busy = false;
    }
  }

  // --- Presets tab ----------------------------------------------------------

  function activeSetupCard(currentTables) {
    const sel = store.get().selection;
    const provider = currentTables.providers.find((p) => p.id === sel.providerId)
      || currentTables.providers[0] || null;
    const preset = currentTables.presets.find((p) => p.id === sel.presetId)
      || currentTables.presets[0] || null;
    const character = currentTables.characters.find((c) => c.id === sel.characterId) || null;
    const model = repo.presetModel(preset) || "no model";
    const card = el("div", { class: "card setup-card" },
      el("div", { class: "setup-card-top" },
        el("span", { class: "setup-badge" }, icon("key", "icon icon-sm"), el("span", { text: "Active setup" })),
        el("span", { class: "setup-model", text: model })
      ),
      el("div", { class: "setup-route" },
        el("span", { class: "setup-node" },
          el("span", { class: "setup-node-label", text: "Provider" }),
          el("span", { class: "setup-node-value", text: provider?.name || "None yet" })
        ),
        icon("chevron-right", "icon icon-sm"),
        el("span", { class: "setup-node" },
          el("span", { class: "setup-node-label", text: "Preset" }),
          el("span", { class: "setup-node-value", text: preset?.name || "None yet" })
        )
      ),
      el("div", { class: "card-actions setup-actions" },
        el("button", {
          class: "btn btn-primary btn-sm",
          type: "button",
          "data-action": "setup-new-chat",
          onclick: () => {
            if (character) router.pushDetail(character.id);
            else router.go("chars");
          }
        }, icon("chat", "icon icon-sm"), el("span", { text: character ? `Open ${character.name || "character"}` : "Pick a character" })),
        el("button", {
          class: "btn btn-secondary btn-sm",
          type: "button",
          "data-action": "setup-presets",
          onclick: () => { setLibraryTab(store, "presets"); }
        }, icon("palette", "icon icon-sm"), el("span", { text: "Switch setup" }))
      )
    );
    applyTint(card, palette.paletteFor(character));
    return card;
  }

  function providerRow(p, activeProviderId) {
    const active = p.id === activeProviderId;
    const host = p.use_proxy && p.proxy_url ? "via proxy" : "direct";
    const keyText = p.api_key ? "Key saved" : "No key yet";
    return el("div", { class: `list-row provider-row${active ? " is-active" : ""}` },
      el("span", { class: "list-icon" }, icon("key")),
      el("button", {
        class: "list-row-main",
        type: "button",
        "aria-label": `Provider ${p.name || "Provider"}: ${p.base_url || "no base URL"}`,
        onclick: () => { openProviderMenu(p, active); }
      },
        el("span", { class: "list-text" },
          el("span", { class: "list-title-row" },
            el("span", { class: "list-title", text: p.name || "Provider" }),
            active ? el("span", { class: "tag tag-accent", text: "Active" }) : null
          ),
          el("span", {
            class: "list-sub",
            text: `${truncate(p.base_url || "No base URL yet", 52)} · ${keyText} · ${host}`
          })
        )
      ),
      el("button", {
        class: "icon-btn",
        type: "button",
        "aria-label": `Actions for ${p.name || "provider"}`,
        onclick: () => { openProviderMenu(p, active); }
      }, icon("more"))
    );
  }

  function presetRow(p, activePresetId) {
    const active = p.id === activePresetId;
    const model = repo.presetModel(p) || "No model set";
    const think = p.reasoning_mode && p.reasoning_mode !== "off"
      ? `${p.reasoning_mode}${p.reasoning_value ? ` · ${p.reasoning_value}` : ""}`
      : "";
    return el("div", { class: `list-row preset-row${active ? " is-active" : ""}` },
      el("span", { class: "list-icon" }, icon("palette")),
      el("button", {
        class: "list-row-main",
        type: "button",
        "aria-label": `Preset ${p.name || "Preset"}: ${model}`,
        onclick: () => { openPresetMenu(p, active); }
      },
        el("span", { class: "list-text" },
          el("span", { class: "list-title-row" },
            el("span", { class: "list-title", text: p.name || "Preset" }),
            active ? el("span", { class: "tag tag-accent", text: "Active" }) : null,
            think ? el("span", { class: "tag", text: think }) : null
          ),
          el("span", { class: "list-sub", text: model })
        )
      ),
      el("button", {
        class: "icon-btn",
        type: "button",
        "aria-label": `Actions for ${p.name || "preset"}`,
        onclick: () => { openPresetMenu(p, active); }
      }, icon("more"))
    );
  }

  function buildPresets(currentTables) {
    const sel = store.get().selection;
    const providers = currentTables.providers || [];
    const presets = currentTables.presets || [];
    const activeProvider = providers.find((p) => p.id === sel.providerId) || providers[0] || null;
    const activePreset = presets.find((p) => p.id === sel.presetId) || presets[0] || null;
    const block = el("div", { class: "library-block" });

    if (!providers.length && !presets.length) {
      block.appendChild(emptyState({
        kind: "plug",
        title: "No setup yet",
        message: "Add a provider and a preset to tell Polyglot where replies come from. Your keys stay on this device.",
        action: { label: "Add a provider", icon: "plus", onClick: () => { addProvider(); } },
        secondary: { label: "Add a preset", icon: "plus", onClick: () => { addPreset(); } }
      }));
      return block;
    }

    block.appendChild(activeSetupCard(currentTables));

    block.appendChild(el("div", { class: "library-toolbar" },
      el("span", { class: "section-label", text: `Providers · ${providers.length}` }),
      el("button", {
        class: "btn btn-secondary btn-sm",
        type: "button",
        "data-action": "add-provider",
        onclick: () => { addProvider(); }
      }, icon("plus", "icon icon-sm"), el("span", { text: "Provider" }))
    ));
    if (providers.length) {
      block.appendChild(el("div", { class: "list" },
        ...providers.map((p) => providerRow(p, activeProvider?.id ?? null))
      ));
    } else {
      block.appendChild(hintRow("No providers yet. Add one to store a base URL and API key.", { iconName: "key" }));
    }

    block.appendChild(el("div", { class: "library-toolbar" },
      el("span", { class: "section-label", text: `Presets · ${presets.length}` }),
      el("button", {
        class: "btn btn-secondary btn-sm",
        type: "button",
        "data-action": "add-preset",
        onclick: () => { addPreset(); }
      }, icon("plus", "icon icon-sm"), el("span", { text: "Preset" }))
    ));
    if (presets.length) {
      block.appendChild(el("div", { class: "list" },
        ...presets.map((p) => presetRow(p, activePreset?.id ?? null))
      ));
    } else {
      block.appendChild(hintRow("No presets yet. Add one to choose a model and samplers.", { iconName: "palette" }));
    }
    return block;
  }

  async function addProvider() {
    const activePreset = (tables?.presets || []).find((x) => x.id === store.get().selection.presetId) || tables?.presets?.[0] || null;
    const id = await openProviderEditor({ provider: null, preset: activePreset, repo, dialogs });
    if (id != null && alive && !store.get().selection.providerId) updateSelection(store, { providerId: id });
  }

  async function editProvider(p) {
    const activePreset = (tables?.presets || []).find((x) => x.id === store.get().selection.presetId) || tables?.presets?.[0] || null;
    await openProviderEditor({ provider: p, preset: activePreset, repo, dialogs });
  }

  async function renameProvider(p) {
    const next = await dialogs.sheetPrompt({
      title: "Rename provider",
      label: "Provider name",
      value: p.name || "",
      confirmLabel: "Save",
      validate: (v) => {
        const t = v.trim();
        if (!t) return "Give the provider a name.";
        if (t.length > 60) return "Keep the name under 60 characters.";
        return "";
      }
    });
    if (next == null || !alive) return;
    await runAction(async () => {
      await repo.saveProvider({ ...p, name: next.trim() });
      dialogs.toast("Provider renamed", { kind: "success" });
    }, "Could not rename provider");
  }

  async function editProviderUrl(p) {
    const next = await dialogs.sheetPrompt({
      title: "Base URL",
      label: `${p.name || "Provider"} base URL`,
      value: p.base_url || "",
      placeholder: "https://api.example.com",
      hint: "Leave empty to clear it. The API key is kept and never shown here.",
      confirmLabel: "Save",
      validate: (v) => (v.trim() && !isHttpUrl(v) ? "Use a full http:// or https:// URL, or leave it empty." : "")
    });
    if (next == null || !alive) return;
    await runAction(async () => {
      await repo.saveProvider({ ...p, base_url: next.trim() });
      dialogs.toast("Base URL saved", { kind: "success" });
    }, "Could not save base URL");
  }

  async function deleteProvider(p) {
    if ((tables?.providers || []).length <= 1) {
      dialogs.toast("Keep at least one provider.");
      return;
    }
    const ok = await dialogs.sheetConfirm({
      title: `Delete ${p.name || "provider"}?`,
      message: "The provider and its saved key will be removed from this device. Existing presets are kept.",
      confirmLabel: "Delete provider",
      danger: true
    });
    if (!ok || !alive) return;
    await runAction(async () => {
      await repo.deleteProvider(p.id);
      await refreshSelection();
      dialogs.toast("Provider deleted");
    }, "Could not delete provider");
  }

  async function openProviderMenu(p, active) {
    const choice = await dialogs.actionSheet({
      title: p.name || "Provider",
      message: `${p.base_url || "No base URL yet"} · ${p.api_key ? "key saved" : "no key yet"}`,
      actions: [
        { value: "use", label: active ? "Provider is active" : "Use this provider", icon: "check", disabled: active },
        { value: "edit", label: "Edit provider & models", icon: "edit" },
        { value: "delete", label: "Delete provider", icon: "trash", danger: true }
      ]
    });
    if (choice == null || !alive) return;
    if (choice === "use") {
      updateSelection(store, { providerId: p.id });
      dialogs.toast("Provider selected");
    } else if (choice === "edit") await editProvider(p);
    else if (choice === "delete") await deleteProvider(p);
  }

  async function addPreset() {
    const activeProvider = (tables?.providers || []).find((x) => x.id === store.get().selection.providerId) || tables?.providers?.[0] || null;
    const id = await openPresetEditor({ preset: null, provider: activeProvider, repo, dialogs });
    if (id != null && alive && !store.get().selection.presetId) updateSelection(store, { presetId: id });
  }

  async function editPreset(p) {
    const activeProvider = (tables?.providers || []).find((x) => x.id === store.get().selection.providerId) || tables?.providers?.[0] || null;
    await openPresetEditor({ preset: p, provider: activeProvider, repo, dialogs });
  }

  async function renamePreset(p) {
    const next = await dialogs.sheetPrompt({
      title: "Rename preset",
      label: "Preset name",
      value: p.name || "",
      confirmLabel: "Save",
      validate: (v) => {
        const t = v.trim();
        if (!t) return "Give the preset a name.";
        if (t.length > 60) return "Keep the name under 60 characters.";
        return "";
      }
    });
    if (next == null || !alive) return;
    await runAction(async () => {
      await repo.savePreset({ ...p, name: next.trim() });
      dialogs.toast("Preset renamed", { kind: "success" });
    }, "Could not rename preset");
  }

  async function editPresetModel(p) {
    const next = await dialogs.sheetPrompt({
      title: "Model",
      label: `${p.name || "Preset"} model id`,
      value: repo.presetModel(p) || "",
      placeholder: "e.g. openrouter/auto",
      hint: "Use the exact model id your provider expects. The model picker arrives in M3.",
      confirmLabel: "Save",
      validate: (v) => (/\s/.test(v.trim()) ? "Model ids cannot contain spaces." : "")
    });
    if (next == null || !alive) return;
    await runAction(async () => {
      await repo.savePreset({ ...p, model: next.trim() });
      dialogs.toast("Model saved", { kind: "success" });
    }, "Could not save model");
  }

  async function deletePreset(p) {
    if ((tables?.presets || []).length <= 1) {
      dialogs.toast("Keep at least one preset.");
      return;
    }
    const ok = await dialogs.sheetConfirm({
      title: `Delete ${p.name || "preset"}?`,
      message: "The preset, its samplers and prompts will be removed from this device.",
      confirmLabel: "Delete preset",
      danger: true
    });
    if (!ok || !alive) return;
    await runAction(async () => {
      await repo.deletePreset(p.id);
      await refreshSelection();
      dialogs.toast("Preset deleted");
    }, "Could not delete preset");
  }

  async function openPresetMenu(p, active) {
    const choice = await dialogs.actionSheet({
      title: p.name || "Preset",
      message: `${repo.presetModel(p) || "No model set"}${active ? " · active" : ""}`,
      actions: [
        { value: "use", label: active ? "Preset is active" : "Use this preset", icon: "check", disabled: active },
        { value: "edit", label: "Edit preset", icon: "edit" },
        { value: "delete", label: "Delete preset", icon: "trash", danger: true }
      ]
    });
    if (choice == null || !alive) return;
    if (choice === "use") {
      updateSelection(store, { presetId: p.id });
      dialogs.toast("Preset selected");
    } else if (choice === "edit") await editPreset(p);
    else if (choice === "delete") await deletePreset(p);
  }

  // --- Books tab ------------------------------------------------------------

  function scopeLabel(book) {
    return book.character_id == null ? "Shared" : charName(book.character_id);
  }

  function buildBooks(currentTables) {
    const books = [...(currentTables.lorebooks || [])].sort((a, b) => {
      const sa = a.character_id == null ? 0 : 1;
      const sb = b.character_id == null ? 0 : 1;
      return sa - sb
        || String(a.name || "").localeCompare(String(b.name || ""))
        || (Number(b.id) || 0) - (Number(a.id) || 0);
    });
    const block = el("div", { class: "library-block" });
    block.appendChild(el("div", { class: "library-toolbar" },
      el("span", { class: "section-label", text: `Memory books · ${books.length}` }),
      el("button", {
        class: "btn btn-secondary btn-sm",
        type: "button",
        "data-action": "add-book",
        onclick: () => { addBook(); }
      }, icon("plus", "icon icon-sm"), el("span", { text: "Book" }))
    ));
    if (!books.length) {
      block.appendChild(emptyState({
        kind: "book",
        title: "No memory books yet",
        message: "Memory books hold the lore and facts a character should remember. Create a book here; entry editing and imports arrive in M3.",
        action: { label: "New book", icon: "plus", onClick: () => { addBook(); } }
      }));
      return block;
    }
    const list = el("div", { class: "list" });
    for (const book of books) {
      const count = Array.isArray(book.entries) ? book.entries.length : 0;
      list.appendChild(el("div", { class: "list-row has-icon book-row" },
        el("span", { class: "list-icon" }, icon("book")),
        el("button", {
          class: "list-row-main",
          type: "button",
          "aria-label": `Memory book ${book.name || "Untitled book"}`,
          onclick: () => { openBookMenu(book); }
        },
          el("span", { class: "list-text" },
            el("span", { class: "list-title", text: book.name || "Untitled book" }),
            el("span", {
              class: "list-sub",
              text: `${count} ${count === 1 ? "entry" : "entries"} · ${timeAgo(book.updated_at || Date.now())}`
            })
          )
        ),
        el("span", { class: "list-end" },
          el("span", { class: `tag${book.character_id == null ? "" : " tag-accent"}`, text: scopeLabel(book) })
        ),
        el("button", {
          class: "icon-btn",
          type: "button",
          "aria-label": `Actions for ${book.name || "book"}`,
          onclick: () => { openBookMenu(book); }
        }, icon("more"))
      ));
    }
    block.appendChild(list);
    return block;
  }

  async function pickScope(title, {
    sharedLabel = "Shared",
    sharedSub = "Applies to conversations with any character",
    message = "Shared items work in any chat; character items only apply to that character."
  } = {}) {
    const characters = tables?.characters || [];
    if (!characters.length) return "shared";
    const items = [{ value: "shared", label: sharedLabel, sub: sharedSub, icon: "book" }];
    for (const c of characters) {
      items.push({ value: String(c.id), label: c.name || "Character", sub: "Only for this character", icon: "person" });
    }
    const picked = await dialogs.sheetPicker({
      title,
      message,
      items,
      value: store.get().selection.characterId != null ? String(store.get().selection.characterId) : "shared",
      emptyLabel: "No characters yet."
    });
    return picked;
  }

  async function addBook() {
    await openBookEditor({ book: null, characters: tables?.characters || [], repo, dialogs });
  }

  async function editBook(book) {
    await openBookEditor({ book, characters: tables?.characters || [], repo, dialogs });
  }

  async function renameBook(book) {
    const next = await dialogs.sheetPrompt({
      title: "Rename memory book",
      label: "Book name",
      value: book.name || "",
      confirmLabel: "Save",
      validate: (v) => {
        const t = v.trim();
        if (!t) return "Give the book a name.";
        if (t.length > 80) return "Keep the name under 80 characters.";
        return "";
      }
    });
    if (next == null || !alive) return;
    await runAction(async () => {
      await repo.saveLorebook({ ...book, name: next.trim() });
      dialogs.toast("Book renamed", { kind: "success" });
    }, "Could not rename book");
  }

  async function deleteBook(book) {
    const count = Array.isArray(book.entries) ? book.entries.length : 0;
    const ok = await dialogs.sheetConfirm({
      title: `Delete ${book.name || "memory book"}?`,
      message: "The book and its entries will be removed from this device.",
      details: [
        `${count} ${count === 1 ? "entry" : "entries"}`,
        `Scope: ${scopeLabel(book)}`
      ],
      confirmLabel: "Delete book",
      danger: true
    });
    if (!ok || !alive) return;
    await runAction(async () => {
      await repo.deleteLorebook(book.id);
      dialogs.toast("Memory book deleted");
    }, "Could not delete book");
  }

  async function openBookMenu(book) {
    const count = Array.isArray(book.entries) ? book.entries.length : 0;
    const choice = await dialogs.actionSheet({
      title: book.name || "Memory book",
      message: `${scopeLabel(book)} · ${count} ${count === 1 ? "entry" : "entries"}`,
      actions: [
        { value: "edit", label: "Edit book & entries", icon: "edit" },
        { value: "delete", label: "Delete book", icon: "trash", danger: true }
      ]
    });
    if (choice == null || !alive) return;
    if (choice === "edit") await editBook(book);
    else if (choice === "delete") await deleteBook(book);
  }

  // --- Regex tab ------------------------------------------------------------

  function scopeText(rule) {
    return rule.character_id == null ? "Global" : charName(rule.character_id);
  }

  function regexTestDrive(rule) {
    const activeRule = { ...rule, enabled: 1 };
    const place = rule.place === "prompt" ? "prompt" : "display";
    return (async () => {
      const sample = await dialogs.sheetPrompt({
        title: "Test drive",
        label: `Sample text for ${rule.name || "rule"}`,
        value: "*She smiles.* \"Hello there.\"",
        hint: `Runs /${rule.pattern || ""}/${rule.flags || "g"} as a ${PLACE_LABELS[rule.place] || rule.place || "both"} rule. Nothing is saved.`,
        multiline: true,
        confirmLabel: "Run test",
        maxLength: 4000
      });
      if (sample == null || !alive) return;
      const result = applyRules(sample, [activeRule], {
        place,
        characterId: rule.character_id ?? null
      });
      const lines = [];
      if (result.skipped.length) lines.push("The pattern could not be compiled, so nothing changed.");
      lines.push(result.text.trim() ? result.text : "(empty result)");
      lines.push(`Applied: ${result.applied.length ? result.applied.join(", ") : "none"}`);
      await dialogs.alertDialog({
        title: result.applied.length ? "Test drive result" : "No match",
        message: lines.join("\n\n")
      });
    })();
  }

  function regexRow(rule) {
    const enabled = rule.enabled !== 0 && rule.enabled !== false;
    const sw = switchControl({
      checked: enabled,
      label: `Enable ${rule.name || "regex rule"}`,
      onChange: async (on) => {
        try {
          await repo.saveRegexRule({ ...rule, enabled: on ? 1 : 0 });
          if (alive) dialogs.toast(on ? "Rule enabled" : "Rule disabled");
        } catch (e) {
          if (alive) {
            sw.setChecked(!on);
            dialogs.alertDialog({ title: "Could not update rule", message: e?.message || "Unknown error." });
          }
        }
      }
    });
    const preview = `/${truncate(rule.pattern || "", 34)}/${rule.flags || "g"}`;
    return el("div", { class: `list-row has-icon regex-row${enabled ? "" : " is-off"}` },
      el("span", { class: "list-icon" }, icon("regex")),
      el("span", { class: "list-text" },
        el("span", { class: "list-title-row" },
          el("span", { class: "list-title", text: rule.name || "Untitled rule" }),
          el("span", { class: `tag${rule.character_id == null ? "" : " tag-accent"}`, text: scopeText(rule) }),
          el("span", { class: "tag", text: rule.place === "prompt" ? "Prompt" : rule.place === "display" ? "Display" : "Both" })
        ),
        el("span", { class: "list-sub", text: preview })
      ),
      sw.el,
      el("button", {
        class: "icon-btn",
        type: "button",
        "aria-label": `Actions for ${rule.name || "rule"}`,
        onclick: () => { openRegexMenu(rule); }
      }, icon("more"))
    );
  }

  function buildRegex(currentTables) {
    const rules = [...(currentTables.regex || [])].sort((a, b) => (Number(a.id) || 0) - (Number(b.id) || 0));
    const block = el("div", { class: "library-block" });
    block.appendChild(el("div", { class: "library-toolbar" },
      el("span", { class: "section-label", text: `Regex scripts · ${rules.length}` }),
      el("button", {
        class: "btn btn-secondary btn-sm",
        type: "button",
        "data-action": "add-regex",
        onclick: () => { addRegexRule(); }
      }, icon("plus", "icon icon-sm"), el("span", { text: "Rule" }))
    ));
    if (!rules.length) {
      block.appendChild(emptyState({
        kind: "search",
        title: "No regex scripts yet",
        message: "Regex scripts rewrite prompts before sending or tidy how replies look. Create a rule with a name, pattern and replacement.",
        action: { label: "New rule", icon: "plus", onClick: () => { addRegexRule(); } }
      }));
      return block;
    }
    const list = el("div", { class: "list" });
    for (const rule of rules) list.appendChild(regexRow(rule));
    block.appendChild(list);
    block.appendChild(hintRow("Regex scripts only change text — patterns run on this device and are never sent to a provider.", { iconName: "shield" }));
    return block;
  }

  async function addRegexRule() {
    await openRegexEditor({ rule: null, characters: tables?.characters || [], repo, dialogs });
  }

  async function editRegexRule(rule) {
    await openRegexEditor({ rule, characters: tables?.characters || [], repo, dialogs });
  }

  async function renameRegex(rule) {
    const next = await dialogs.sheetPrompt({
      title: "Rename rule",
      label: "Rule name",
      value: rule.name || "",
      confirmLabel: "Save",
      validate: (v) => {
        const t = v.trim();
        if (!t) return "Give the rule a name.";
        if (t.length > 60) return "Keep the name under 60 characters.";
        return "";
      }
    });
    if (next == null || !alive) return;
    await runAction(async () => {
      await repo.saveRegexRule({ ...rule, name: next.trim() });
      dialogs.toast("Rule renamed", { kind: "success" });
    }, "Could not rename rule");
  }

  async function deleteRegex(rule) {
    const ok = await dialogs.sheetConfirm({
      title: `Delete ${rule.name || "regex rule"}?`,
      message: "The rule is removed from this device. Existing messages are untouched until the next render pass.",
      confirmLabel: "Delete rule",
      danger: true
    });
    if (!ok || !alive) return;
    await runAction(async () => {
      await repo.deleteRegexRule(rule.id);
      dialogs.toast("Rule deleted");
    }, "Could not delete rule");
  }

  async function openRegexMenu(rule) {
    const choice = await dialogs.actionSheet({
      title: rule.name || "Regex rule",
      message: `/${truncate(rule.pattern || "", 40)}/${rule.flags || "g"} · ${PLACE_LABELS[rule.place] || "Both"} · ${scopeText(rule)}`,
      actions: [
        { value: "edit", label: "Edit & test drive", icon: "edit" },
        { value: "test", label: "Quick test drive", icon: "eye" },
        { value: "delete", label: "Delete rule", icon: "trash", danger: true }
      ]
    });
    if (choice == null || !alive) return;
    if (choice === "edit") await editRegexRule(rule);
    else if (choice === "test") await regexTestDrive(rule);
    else if (choice === "delete") await deleteRegex(rule);
  }

  // --- paint ----------------------------------------------------------------

  function paintTab() {
    clear(panel);
    if (error) {
      panel.appendChild(emptyState({
        kind: "offline",
        title: "Could not load your library",
        message: error?.message || "The library is unavailable right now.",
        action: { label: "Try again", icon: "reload", onClick: () => { load(); } }
      }));
      return;
    }
    if (!tables) {
      panel.appendChild(hintRow("Opening your library…", { iconName: "info" }));
      return;
    }
    if (activeTab === "books") panel.appendChild(buildBooks(tables));
    else if (activeTab === "regex") panel.appendChild(buildRegex(tables));
    else panel.appendChild(buildPresets(tables));
  }

  async function load() {
    const my = ++seq;
    if (!loaded) paintTab();
    try {
      await repo.whenReady();
      const next = await repo.tables();
      if (!alive || my !== seq) return;
      loaded = true;
      error = null;
      tables = next;
      paintTab();
    } catch (e) {
      if (!alive || my !== seq) return;
      logWarn("E_UI_LIBRARY", `library load failed: ${e?.message || e}`);
      error = e;
      tables = null;
      paintTab();
    }
  }

  const unsubRepo = repo.subscribe(
    ["presets", "providers", "characters", "lorebooks", "regex"],
    () => { load(); }
  );
  const unsubStore = store.subscribe(
    () => {
      const tab = store.get().nav.libraryTab;
      if (tab !== activeTab) {
        activeTab = ["presets", "books", "regex"].includes(tab) ? tab : "presets";
        tabs.setValue(activeTab, { silent: true });
        paintTab();
      } else if (tables) {
        paintTab();
      }
    },
    (s) => [
      s.nav.libraryTab,
      s.selection.providerId,
      s.selection.presetId,
      s.selection.characterId,
      (s.prefs.pins || []).join(",")
    ].join("|")
  );

  load();

  return () => {
    alive = false;
    seq++;
    stopScroll();
    unsubRepo();
    unsubStore();
    try { tabs.dispose(); } catch { /* noop */ }
  };
}
