// Settings: full-screen grouped page + sub-pages (Appearance, Chat, Data &
// Backup, Diagnostics, About). Sub-pages live on the router's settings stack
// so the hardware Back button and the header back button pop them one at a
// time. All controls write through store/repo helpers; nothing here imports
// db.js or touches storage keys directly beyond the shared helpers.

import { el, icon, clear, copyText, downloadText } from "../dom.js";
import { pageHeader } from "../components/header.js";
import { createThemePicker } from "../components/theme-picker.js";
import { segmented, switchControl } from "../components/segmented.js";
import { hintRow } from "../components/empty-state.js";
import {
  STORAGE, setPrivacyShield, setSolid, updateSelection, updateToggles
} from "../store.js";
import * as diagnostics from "../../../js/diagnostics.js";
import { warn as logWarn } from "../../../js/diagnostics.js";
import {
  VAULT_ACCEPT, exportVaultFile, readVaultFile, readLastExport, formatStamp,
  formatBytes, vaultSummary, todayStamp
} from "../services/vault-files.js";
import { readChatFile, importChatData } from "../services/chat-io.js";
import { V2_LABEL, V2_VERSION } from "../version.js";

const AVATAR_OPTIONS = [
  { value: "off", label: "Off" },
  { value: "header", label: "Beside" },
  { value: "background", label: "Backdrop" },
  { value: "both", label: "Both" }
];

function sectionLabel(text) {
  return el("p", { class: "section-label", text });
}

function navRow({ iconName = "info", title = "", sub = "", onClick = null, attrs = null }) {
  return el("button", {
    class: "list-row has-icon",
    type: "button",
    onclick: onClick || undefined,
    ...(attrs || {})
  },
    el("span", { class: "list-icon" }, icon(iconName)),
    el("span", { class: "list-text" },
      el("span", { class: "list-title", text: title }),
      sub ? el("span", { class: "list-sub", text: sub }) : null
    ),
    el("span", { class: "list-chevron" }, icon("chevron-right", "icon icon-sm"))
  );
}

function switchRow(title, sub, controlEl) {
  return el("div", { class: "list-row switch-row" },
    el("span", { class: "list-text" },
      el("span", { class: "list-title", text: title }),
      sub ? el("span", { class: "list-sub", text: sub }) : null
    ),
    controlEl
  );
}

function subFrame(root, ctx, title, eyebrow = "Settings") {
  const head = pageHeader({
    title,
    eyebrow,
    back: () => ctx.router.settingsBack(),
    backLabel: "Back to settings"
  });
  const content = el("div", { class: "view-narrow settings-content" });
  root.append(head.el, content);
  return { head, content };
}

// --- index -----------------------------------------------------------------

function chatSummary(toggles) {
  const parts = [];
  parts.push(toggles.stream ? "Stream on" : "Stream off");
  parts.push(toggles.thought ? "Thought trace on" : "Thought trace off");
  parts.push(toggles.haptic ? "Haptics on" : "Haptics off");
  return parts.join(" · ");
}

function renderIndex(root, ctx) {
  const { store, router, theme } = ctx;
  const head = pageHeader({
    title: "Settings",
    large: true,
    back: () => router.closeSettings(),
    backLabel: "Close settings"
  });
  const prefs = store.get().prefs;
  const resolved = theme.current();
  const wrap = el("div", { class: "view-narrow settings-content" },
    sectionLabel("Preferences"),
    el("div", { class: "list" },
      navRow({
        iconName: "palette",
        title: "Appearance",
        sub: `${resolved.label} · avatar ${prefs.toggles.avatar}${prefs.solid ? " · solid" : ""}${prefs.toggles.motion === false ? " · calm" : ""}`,
        onClick: () => router.settingsSub("appearance"),
        attrs: { "data-action": "open-sub", "data-sub": "appearance" }
      }),
      navRow({
        iconName: "chat",
        title: "Chat & input",
        sub: chatSummary(prefs.toggles),
        onClick: () => router.settingsSub("chat"),
        attrs: { "data-action": "open-sub", "data-sub": "chat" }
      })
    ),
    sectionLabel("Data"),
    el("div", { class: "list" },
      navRow({
        iconName: "download",
        title: "Data & Backup",
        sub: "Vault export & import, storage, API keys",
        onClick: () => router.settingsSub("data"),
        attrs: { "data-action": "open-sub", "data-sub": "data" }
      }),
      navRow({
        iconName: "info",
        title: "Diagnostics",
        sub: "Recent coded log entries — copy, export or clear",
        onClick: () => router.settingsSub("diagnostics"),
        attrs: { "data-action": "open-sub", "data-sub": "diagnostics" }
      })
    ),
    sectionLabel("Preview"),
    el("div", { class: "list" },
      navRow({
        iconName: "palette",
        title: "Style Lab",
        sub: "Live component gallery and theme preview",
        onClick: () => router.openLab(),
        attrs: { "data-action": "open-lab" }
      }),
      navRow({
        iconName: "shield",
        title: "About Polyglot",
        sub: `${V2_LABEL} · ${V2_VERSION}`,
        onClick: () => router.settingsSub("about"),
        attrs: { "data-action": "open-sub", "data-sub": "about" }
      })
    ),
    hintRow("Settings stay on this device. Theme and chat toggles use the same keys as Polyglot v1, so both UIs agree.", { iconName: "shield" })
  );
  root.append(head.el, wrap);
  return null;
}

// --- appearance ------------------------------------------------------------

function renderAppearance(root, ctx) {
  const { store, theme, privacy, dialogs } = ctx;
  const { content } = subFrame(root, ctx, "Appearance");

  const picker = createThemePicker({ store, theme });
  content.append(
    sectionLabel("Theme"),
    el("div", { class: "settings-block" }, picker.el)
  );

  const avatarSeg = segmented({
    label: "Character avatar in chat",
    options: AVATAR_OPTIONS,
    value: store.get().prefs.toggles.avatar,
    onChange: (value) => updateToggles(store, { avatar: value })
  });
  content.append(
    sectionLabel("Chat appearance"),
    el("div", { class: "settings-block" },
      el("span", { class: "field-label", text: "Character art in chat" }),
      avatarSeg.el,
      el("p", {
        class: "field-hint",
        text: "Beside shows the avatar next to each message group. Backdrop paints the card art behind the chat with a theme scrim. Both enables both."
      })
    )
  );

  const solidSwitch = switchControl({
    checked: store.get().prefs.solid,
    label: "Solid surfaces",
    onChange: (on) => setSolid(store, on)
  });
  const calmSwitch = switchControl({
    checked: !store.get().prefs.toggles.motion,
    label: "Calm motion",
    onChange: (on) => updateToggles(store, { motion: !on })
  });
  const privacySwitch = switchControl({
    checked: store.get().prefs.privacyShield,
    label: "Privacy shield",
    onChange: (on) => setPrivacyShield(store, on)
  });

  content.append(
    sectionLabel("Surfaces & motion"),
    el("div", { class: "list" },
      switchRow("Solid surfaces", "Remove blur and make glass bars and sheets opaque", solidSwitch.el),
      switchRow("Calm motion", "Pause transitions, view transitions and animations", calmSwitch.el),
      switchRow("Privacy shield", "Cover the app when it leaves the foreground", privacySwitch.el),
      el("button", {
        class: "list-row has-icon",
        type: "button",
        onclick: () => {
          if (!store.get().prefs.privacyShield) {
            dialogs.toast("Turn on Privacy shield to preview it.");
            return;
          }
          privacy.flash(1100);
        }
      },
        el("span", { class: "list-icon" }, icon("eye")),
        el("span", { class: "list-text" },
          el("span", { class: "list-title", text: "Preview privacy shield" }),
          el("span", { class: "list-sub", text: "Shows the blur cover for a moment" })
        ),
        el("span", { class: "list-chevron" }, icon("chevron-right", "icon icon-sm"))
      )
    )
  );

  const unsubs = [
    store.subscribe(() => avatarSeg.setValue(store.get().prefs.toggles.avatar), (s) => s.prefs.toggles.avatar),
    store.subscribe(() => solidSwitch.setChecked(store.get().prefs.solid), (s) => s.prefs.solid),
    store.subscribe(() => calmSwitch.setChecked(!store.get().prefs.toggles.motion), (s) => s.prefs.toggles.motion),
    store.subscribe(() => privacySwitch.setChecked(store.get().prefs.privacyShield), (s) => s.prefs.privacyShield)
  ];
  return () => {
    picker.dispose();
    avatarSeg.dispose();
    for (const fn of unsubs) fn();
  };
}

// --- chat prefs ------------------------------------------------------------

function renderChatPrefs(root, ctx) {
  const { store } = ctx;
  const { content } = subFrame(root, ctx, "Chat & input");

  const streamSwitch = switchControl({
    checked: store.get().prefs.toggles.stream,
    label: "Stream replies",
    onChange: (on) => updateToggles(store, { stream: on })
  });
  const thoughtSwitch = switchControl({
    checked: store.get().prefs.toggles.thought,
    label: "Thought trace",
    onChange: (on) => updateToggles(store, { thought: on })
  });
  const hapticSwitch = switchControl({
    checked: store.get().prefs.toggles.haptic,
    label: "Haptics",
    onChange: (on) => updateToggles(store, { haptic: on })
  });

  content.append(
    sectionLabel("Replies"),
    el("div", { class: "list" },
      switchRow("Stream replies", "Show tokens as they arrive instead of waiting for the whole reply", streamSwitch.el),
      switchRow("Thought trace", "Show the collapsible thinking chip on assistant messages when the provider sends one", thoughtSwitch.el),
      switchRow("Haptics", "Short vibration ticks on Android — iPhones have no vibration API", hapticSwitch.el)
    ),
    hintRow("Shared with Polyglot v1: these toggles live in polyglot.toggles on this device. Sending arrives in M1 — the preview currently keeps drafts only.", { iconName: "info" })
  );

  const unsubs = [
    store.subscribe(() => streamSwitch.setChecked(store.get().prefs.toggles.stream), (s) => s.prefs.toggles.stream),
    store.subscribe(() => thoughtSwitch.setChecked(store.get().prefs.toggles.thought), (s) => s.prefs.toggles.thought),
    store.subscribe(() => hapticSwitch.setChecked(store.get().prefs.toggles.haptic), (s) => s.prefs.toggles.haptic)
  ];
  return () => { for (const fn of unsubs) fn(); };
}

// --- data & backup ---------------------------------------------------------

function renderData(root, ctx) {
  const { store, repo, dialogs } = ctx;
  const { content } = subFrame(root, ctx, "Data & Backup");
  let alive = true;

  // Vault export ------------------------------------------------------------
  let includeKeys = false;
  const keyNote = el("p", { class: "field-hint", text: "Keys are stripped from the export." });
  const keySwitch = switchControl({
    checked: false,
    label: "Include API keys in export",
    onChange: (on) => {
      includeKeys = on;
      keyNote.textContent = on
        ? "Keys will be written into this file in plain text. Keep it somewhere safe."
        : "Keys are stripped from the export.";
    }
  });
  const exportStatus = el("p", { class: "status-line", role: "status" });
  const lastLine = el("p", { class: "status-line" });
  const paintLast = () => {
    const iso = readLastExport();
    lastLine.textContent = iso ? `Last export: ${formatStamp(iso)}` : "No export from this browser yet.";
  };
  paintLast();

  const exportBtn = el("button", { class: "btn btn-primary", type: "button" },
    icon("download", "icon icon-sm"),
    el("span", { text: "Export vault" })
  );
  exportBtn.addEventListener("click", async () => {
    if (exportBtn.disabled) return;
    exportBtn.disabled = true;
    exportStatus.className = "status-line";
    exportStatus.textContent = "Building vault…";
    try {
      const res = await exportVaultFile(repo, { includeKeys });
      if (!alive) return;
      exportStatus.className = "status-line status-ok";
      exportStatus.textContent = `Saved ${res.filename} (${formatBytes(res.bytes)})${includeKeys ? " with keys" : ", keys stripped"}.`;
      paintLast();
      dialogs.toast("Vault exported", { kind: "success" });
    } catch (e) {
      if (!alive) return;
      const msg = e?.message || "Export failed.";
      exportStatus.className = "status-line status-bad";
      exportStatus.textContent = msg;
      dialogs.alertDialog({ title: "Export failed", message: msg });
    } finally {
      exportBtn.disabled = false;
    }
  });

  const exportCard = el("div", { class: "card data-card" },
    el("h2", { class: "card-title", text: "Export vault" }),
    el("p", {
      class: "card-sub",
      text: "Saves everything on this device as one JSON file: characters, chats, messages, personas, memory books, presets, providers, regex scripts and any legacy stage or game rows already in the database."
    }),
    el("div", { class: "switch-line" },
      el("span", { class: "list-text" },
        el("span", { class: "list-title", text: "Include API keys" }),
        el("span", { class: "list-sub", text: "Off by default — a keys-free backup is safer to store in the cloud." })
      ),
      keySwitch.el
    ),
    keyNote,
    el("div", { class: "card-actions" }, exportBtn),
    exportStatus,
    lastLine
  );

  // Vault import ------------------------------------------------------------
  const importStatus = el("p", { class: "status-line", role: "status" });
  const importBtn = el("button", { class: "btn btn-secondary", type: "button" },
    icon("upload", "icon icon-sm"),
    el("span", { text: "Choose vault file" })
  );
  const importInput = el("input", {
    class: "sr-only",
    type: "file",
    accept: VAULT_ACCEPT,
    tabindex: "-1",
    "aria-hidden": "true"
  });

  const showImportError = (e) => {
    const msg = e?.message || "Import failed.";
    logWarn("E_VAULT_IMPORT", `vault import rejected: ${msg}`);
    importStatus.className = "status-line status-bad";
    importStatus.textContent = msg;
    dialogs.alertDialog({ title: "Import failed", message: msg });
  };

  const importFlow = async (file) => {
    importStatus.className = "status-line";
    importStatus.textContent = "Checking file…";
    let parsed;
    try {
      parsed = await readVaultFile(file);
    } catch (e) {
      if (alive) showImportError(e);
      return;
    }
    if (!alive) return;
    try {
      repo.preflightVault(parsed.data, parsed.byteLength);
    } catch (e) {
      showImportError(e);
      return;
    }
    const summary = vaultSummary(parsed.data);
    const ok = await dialogs.sheetConfirm({
      title: "Replace this library?",
      message: "Importing replaces everything currently on this device with the vault's contents. If the write fails, the previous library is restored.",
      details: summary.length ? summary : ["The vault contains no rows."],
      confirmLabel: "Import vault",
      cancelLabel: "Cancel",
      danger: true
    });
    if (!ok || !alive) return;
    importBtn.disabled = true;
    importStatus.className = "status-line";
    importStatus.textContent = "Importing vault…";
    try {
      const res = await repo.importVault(parsed.data, { byteLength: parsed.byteLength });
      if (!alive) return;
      const sel = await repo.resolveSelection(store.get().selection);
      if (sel.changed) updateSelection(store, sel.selection);
      repo.notifyAll();
      const dropped = res?.droppedGames?.length || 0;
      importStatus.className = "status-line status-ok";
      importStatus.textContent = "Vault imported.";
      dialogs.alertDialog({
        title: "Vault imported",
        message: dropped
          ? `${dropped} invalid game ${dropped === 1 ? "entry was" : "entries were"} skipped. Everything else is now in your library.`
          : "Your library now matches the vault."
      });
      paintStorage();
    } catch (e) {
      if (alive) showImportError(e);
    } finally {
      importBtn.disabled = false;
    }
  };

  importInput.addEventListener("change", () => {
    const f = importInput.files && importInput.files[0];
    if (!f) return;
    importFlow(f).finally(() => {
      try { importInput.value = ""; } catch { /* noop */ }
    });
  });
  importBtn.addEventListener("click", () => importInput.click());

  const chatImportInput = el("input", { class: "sr-only", type: "file", accept: VAULT_ACCEPT });
  const chatImportBtn = el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Import chat JSON" });
  chatImportBtn.addEventListener("click", () => chatImportInput.click());
  chatImportInput.addEventListener("change", async () => {
    const f = chatImportInput.files?.[0];
    chatImportInput.value = "";
    if (!f) return;
    try {
      const data = await readChatFile(f);
      const res = await importChatData(repo, data, { personaId: store.get().selection.personaId });
      updateSelection(store, { characterId: res.characterId, chatId: res.chatId });
      dialogs.toast(`Imported ${res.count} message${res.count === 1 ? "" : "s"}`, { kind: "success" });
    } catch (e) {
      dialogs.alertDialog({ title: "Chat import failed", message: e?.message || "Invalid chat JSON." });
    }
  });

  const importCard = el("div", { class: "card data-card" },
    el("h2", { class: "card-title", text: "Import vault or chat" }),
    el("p", {
      class: "card-sub",
      text: "Vault import replaces this library after size/shape checks and confirmation (rollback on failure). Chat import adds a single conversation without touching your other chats."
    }),
    el("div", { class: "card-actions" }, importBtn, chatImportBtn, importInput, chatImportInput),
    importStatus
  );

  // Storage -----------------------------------------------------------------
  const storageStatus = el("p", { class: "status-line" });
  const persistBtn = el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Persist storage" });
  const paintStorage = async () => {
    let st = null;
    try { st = navigator.storage || null; } catch { st = null; }
    if (!st || typeof st.estimate !== "function") {
      storageStatus.textContent = "Storage estimates are not available in this browser.";
      persistBtn.hidden = true;
      return;
    }
    try {
      const est = (await st.estimate()) || {};
      const persisted = typeof st.persisted === "function" ? await st.persisted() : null;
      if (!alive) return;
      const used = formatBytes(est.usage || 0);
      const quota = formatBytes(est.quota || 0);
      let suffix = "";
      if (persisted === true) suffix = " · persistent storage granted";
      else if (persisted === false) suffix = " · storage is best-effort";
      storageStatus.textContent = `Using about ${used} of ${quota} available${suffix}.`;
      persistBtn.hidden = persisted === true || typeof st.persist !== "function";
    } catch {
      if (alive) storageStatus.textContent = "Could not read the storage estimate.";
    }
  };
  persistBtn.addEventListener("click", async () => {
    persistBtn.disabled = true;
    try {
      const ok = await navigator.storage?.persist?.();
      dialogs.toast(ok ? "Storage marked persistent" : "Browser kept storage best-effort", { kind: ok ? "success" : "info" });
      await paintStorage();
    } catch {
      dialogs.toast("Persist request failed");
    } finally {
      persistBtn.disabled = false;
    }
  });
  paintStorage();

  const storageCard = el("div", { class: "card data-card" },
    el("h2", { class: "card-title", text: "Storage" }),
    el("p", {
      class: "card-sub",
      text: "Your library lives in IndexedDB (PolyglotDB, schema v5) inside this browser. Persistent storage asks iOS to avoid evicting it."
    }),
    el("div", { class: "card-actions" }, persistBtn),
    storageStatus
  );

  // Forget keys -------------------------------------------------------------
  const forgetBtn = el("button", { class: "btn btn-danger", type: "button" },
    icon("key", "icon icon-sm"),
    el("span", { text: "Forget all API keys" })
  );
  forgetBtn.addEventListener("click", async () => {
    const ok = await dialogs.sheetConfirm({
      title: "Forget all API keys?",
      message: "Every provider and preset key saved in this browser will be blanked. Chats, characters and settings stay.",
      confirmLabel: "Forget keys",
      danger: true
    });
    if (!ok || !alive) return;
    forgetBtn.disabled = true;
    try {
      await repo.forgetAllApiKeys();
      if (!alive) return;
      dialogs.toast("API keys cleared", { kind: "success" });
    } catch (e) {
      if (alive) dialogs.alertDialog({ title: "Could not clear keys", message: e?.message || "Unknown error." });
    } finally {
      forgetBtn.disabled = false;
    }
  });

  const dangerCard = el("div", { class: "card data-card" },
    el("h2", { class: "card-title", text: "API keys" }),
    el("p", {
      class: "card-sub",
      text: "Keys are stored only in this browser and are never logged or included in diagnostics. Use this after lending the device or before a reset."
    }),
    el("div", { class: "card-actions" }, forgetBtn)
  );

  content.append(
    sectionLabel("Vault"),
    el("div", { class: "card-stack" }, exportCard, importCard),
    sectionLabel("Storage & keys"),
    el("div", { class: "card-stack" }, storageCard, dangerCard),
    hintRow("This preview shares the live v1 library on this origin. Take a vault export before exploring new builds.", { iconName: "shield" })
  );

  return () => {
    alive = false;
    keySwitch.setChecked(false);
  };
}

// --- diagnostics -----------------------------------------------------------

function formatTime(iso) {
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "--:--:--";
    return d.toLocaleTimeString([], { hour12: false });
  } catch {
    return String(iso || "").slice(11, 19) || "--:--:--";
  }
}

function renderDiagnostics(root, ctx) {
  const { dialogs } = ctx;
  const { content } = subFrame(root, ctx, "Diagnostics");
  const listHost = el("div", { class: "diag-list" });

  const paintList = () => {
    clear(listHost);
    const rows = diagnostics.recent(50);
    if (!rows.length) {
      listHost.appendChild(hintRow("No diagnostics yet.", { iconName: "info" }));
      return;
    }
    for (const e of rows) {
      const level = String(e.level || "info");
      listHost.appendChild(el("div", { class: `diag-row diag-${level}` },
        el("span", { class: "diag-time", text: formatTime(e.t) }),
        el("span", { class: "diag-level", text: level.toUpperCase() }),
        el("span", { class: "diag-code", text: String(e.code || "") }),
        el("span", { class: "diag-msg", text: String(e.msg || "") })
      ));
    }
  };

  const copyBtn = el("button", { class: "btn btn-secondary btn-sm", type: "button" },
    icon("copy", "icon icon-sm"),
    el("span", { text: "Copy report" })
  );
  copyBtn.addEventListener("click", async () => {
    const ok = await copyText(diagnostics.report(V2_VERSION));
    dialogs.toast(ok ? "Diagnostics report copied" : "Copy failed — export the log instead", { kind: ok ? "success" : "error" });
  });

  const exportBtn = el("button", { class: "btn btn-secondary btn-sm", type: "button" },
    icon("download", "icon icon-sm"),
    el("span", { text: "Export log" })
  );
  exportBtn.addEventListener("click", () => {
    const ok = downloadText(
      `polyglot-v2-diagnostics-${todayStamp()}.txt`,
      diagnostics.report(V2_VERSION),
      "text/plain"
    );
    dialogs.toast(ok ? "Diagnostics log exported" : "Download was blocked", { kind: ok ? "success" : "error" });
  });

  const clearBtn = el("button", { class: "btn btn-ghost btn-sm", type: "button" },
    icon("trash", "icon icon-sm"),
    el("span", { text: "Clear" })
  );
  clearBtn.addEventListener("click", async () => {
    const ok = await dialogs.sheetConfirm({
      title: "Clear diagnostics?",
      message: "Removes the in-memory log for this tab. Nothing on disk is touched.",
      confirmLabel: "Clear log",
      danger: true
    });
    if (!ok) return;
    diagnostics.clearLog();
    paintList();
    dialogs.toast("Diagnostics cleared");
  });

  content.append(
    el("div", { class: "card data-card" },
      el("h2", { class: "card-title", text: "Recent events" }),
      el("p", {
        class: "card-sub",
        text: "Coded log kept in memory for this tab (up to 200 entries). API keys and vault contents are never written here."
      }),
      el("div", { class: "card-actions" }, copyBtn, exportBtn, clearBtn)
    ),
    sectionLabel("Log"),
    listHost
  );
  paintList();
  return null;
}

// --- about -----------------------------------------------------------------

function renderAbout(root, ctx) {
  const { router, dialogs } = ctx;
  const { content } = subFrame(root, ctx, "About");

  const mark = el("div", { class: "about-mark" }, icon("chat", "icon icon-lg"));
  const hero = el("div", { class: "about-hero" },
    mark,
    el("h2", { class: "about-name", text: "Polyglot" }),
    el("p", { class: "about-sub", text: V2_LABEL }),
    el("div", { class: "chip-row" },
      el("span", { class: "tag tag-accent", text: V2_VERSION }),
      el("span", { class: "tag", text: "iOS-first preview" })
    )
  );

  const card = (title, body) => el("div", { class: "card data-card" },
    el("h2", { class: "card-title", text: title }),
    el("p", { class: "card-sub", text: body })
  );

  content.append(
    hero,
    sectionLabel("Privacy & network"),
    el("div", { class: "card-stack" },
      card("Local-first", "Characters, chats, personas, memory books, presets and keys stay in this browser's IndexedDB. No account, no analytics, no third-party fonts or scripts."),
      card("Network", "Only AI requests leave this device — sent to the provider or relay you configure. The service worker never caches API traffic."),
      card("Shared with v1", "This preview writes the same records, schema v5 and vault format as Polyglot v1. Switching back to v1 is always safe.")
    ),
    sectionLabel("Preview tools"),
    el("div", { class: "list" },
      navRow({
        iconName: "palette",
        title: "Open Style Lab",
        sub: "Gallery of components, themes and motion",
        onClick: () => router.openLab()
      }),
      navRow({
        iconName: "info",
        title: "Preview a shield flash",
        sub: "Shows the privacy cover for a moment",
        onClick: () => {
          if (!ctx.store.get().prefs.privacyShield) {
            dialogs.toast("Privacy shield is off — enable it in Appearance.");
            return;
          }
          ctx.privacy.flash(1100);
        }
      })
    )
  );

  let ios = false;
  let standalone = false;
  try {
    ios = /iphone|ipad|ipod/i.test(navigator.userAgent || "");
    standalone = navigator.standalone === true
      || !!(window.matchMedia && window.matchMedia("(display-mode: standalone)").matches);
  } catch { ios = false; standalone = false; }
  if (ios && !standalone) {
    content.append(
      sectionLabel("Home Screen"),
      hintRow("Add to Home Screen: tap Share, then Add to Home Screen. Polyglot then opens full-screen and works offline.", { iconName: "upload" })
    );
  }

  content.append(el("p", { class: "section-note", text: `${V2_VERSION} · ${V2_LABEL} · storage key prefix polyglot.v2.` }));
  return null;
}

// --- mount -----------------------------------------------------------------

const PAGES = {
  appearance: renderAppearance,
  chat: renderChatPrefs,
  data: renderData,
  diagnostics: renderDiagnostics,
  about: renderAbout
};

export function mount(root, ctx) {
  let currentKey = null;
  let cleanup = null;

  const paint = () => {
    const nav = ctx.store.get().nav;
    const sub = nav.settingsStack.length ? nav.settingsStack[nav.settingsStack.length - 1] : null;
    const key = sub || "index";
    if (key === currentKey) return;
    if (cleanup) {
      try { cleanup(); } catch { /* noop */ }
      cleanup = null;
    }
    currentKey = key;
    clear(root);
    root.scrollTop = 0;
    const page = sub ? (PAGES[sub] || renderIndex) : renderIndex;
    try {
      const fn = page(root, ctx);
      cleanup = typeof fn === "function" ? fn : null;
    } catch (e) {
      logWarn("E_UI_SETTINGS", `settings page failed: ${e?.message || e}`);
      root.appendChild(hintRow("This settings page could not be shown. Check Diagnostics for details.", { iconName: "info" }));
      cleanup = null;
    }
  };

  paint();
  const unsub = ctx.store.subscribe(paint, (s) => `${s.nav.settingsOpen}|${s.nav.settingsStack.join("/")}`);

  return () => {
    unsub();
    if (cleanup) {
      try { cleanup(); } catch { /* noop */ }
      cleanup = null;
    }
  };
}
