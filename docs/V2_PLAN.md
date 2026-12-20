# Polyglot v2 — iOS-first rewrite: architecture, design & parity plan

Status: **Revision 2 — for review** (no code written yet)
Base: v1.9.7 (`e037baa`)
Scope: base chat, characters, personas, memory books, presets/providers, regex, vault, settings. **Regex scripts and the chat graph stay.**
Out of scope for v2.0: Forge, Stages, Games (data preserved, never loaded by v2 UI).

### What changed in revision 2 (all five areas you flagged)

1. **Visuals — "Afterglow":** character-tinted atmosphere extracted from each avatar, editorial full-bleed character covers with shared-element hero transitions, liquid-glass chrome (floating capsule tab bar with a sliding lens, glass composer), grouped bubbles, a living "thought chip", iPhone-style alerts/action sheets with swipe-dismiss, bespoke empty-state art, first-run welcome. Details in §4.12.
2. **Navigation & layout:** 4 floating tabs (Home / Characters / Chat / Library) with per-tab push stacks; character detail is a pushed page with hero art; Settings is a full-screen grouped inset page (not a cramped sheet); Chat tab is the persistent conversation with a leading chevron that opens the Chats sheet; Library holds Presets / Books / Regex segments with an "active setup" card. Details in §4.5–§4.11.
3. **Feature scope:** keeps everything in rev 1 and adds five high-value, low-risk features: **conversation search**, **pinned chats**, **context meter** (token usage ring + breakdown), **persona quick-switcher chip**, and **privacy shield** (blurred app-switcher snapshot when backgrounded), plus "Forget all API keys". Regex + graph stay. Details in §1.1, §4.8–§4.11.
4. **Milestones & rollout:** M0 now ends in a device-reviewable **Style Lab** (`/polyglot/v2/?lab=1`) before any feature build; Home/Characters/Search is its own milestone; Library + Presets + Data/Settings follow; hardening gets a dedicated M4 with explicit review gates on your iPhone at M0, M1 and M3. Details in §7–§8.
5. **Security & hardening:** explicit threat model, atomic-ish vault import (preflight + in-memory rollback snapshot), key-handling rules with sentinel tests, link/font-color allowlists, CSS split, cross-tab sync validation, zero third-party requests, expanded static guard tests. Details in §5.7 and §11.

The original scope decision stands: **rewrite the shell/state/UI; reuse the tested pure core unchanged; same DB v5 and vault format**.

---

## 0. The short version

- **Rewrite the UI shell, state and rendering layer** as a modular, zero-dependency ES-module app under `v2/`, served beside v1 at `/polyglot/v2/`.
- **Reuse the tested pure core unchanged**: `db.js`, `prompt-engine.js`, `api-client.js`, `sse-streamer.js`, `reasoning-modes.js`, `model-catalog.js`, `st-preset.js`, `png-parser.js`, `regex-engine.js`, `config.js`, `diagnostics.js`. Same `PolyglotDB` v5 (no migration), same vault JSON, same selection/preference localStorage keys.
- **Cut from v2.0**: Forge, Stages (director/world/dice/chess), Games/minigames and game commands. Existing rows stay untouched and still round-trip through vault export/import. `stages.js`, `supervisor.js`, `game-frame.js` are never loaded or precached by v2. (`minigames.js` remains reachable only through `db.js` vault validation.)
- **Kill the v1 quirks**: zero native `prompt/confirm/alert` (33 sites → in-app dialogs), no auto-save when switching editor rows, no full-transcript `innerHTML` rebuilds on completion, no 7,234-line monolith, no dead buttons while IndexedDB boots, no `aria-live` on the transcript.
- **iOS is the primary target**: iOS 17+ baseline with Safari 18/26 enhancements feature-detected; bottom tab bar, `<dialog>` sheets, safe areas, `visualViewport` keyboard tracking, `field-sizing` with JS fallback, keyed transcript rows, chunked long chats, strict CSP.
- **Ship when it beats v1 on a real iPhone**, then promote `/v2/` to the root and archive v1.

---

## 1. Scope

### 1.1 In scope for v2.0

| Area | What ships |
|---|---|
| **Home** | "Continue" hero card for the most recent/pinned chat (character art + last-line excerpt + resume), Favorites shelf, Recent conversations grid, conversation search entry, quick actions, contextual onboarding when library is empty |
| **Chat** | Streaming replies, thought chip/trace, pending/elapsed indicator, stop, regenerate, retry from user message, continue, impersonate, inline edit, delete (confirm + leaf repair), copy, swipe variants (buttons + horizontal swipe + pager), branch from here, branch bar + sibling switcher, graph sheet, follow-bottom + jump pill, chat background/avatars, chat header, title auto-naming, offline echo fallback, **long-press / `⋯` action sheet**, **context meter**, **persona quick-switch chip**, **pinned chats**, **chats sheet** (search + switch + new), starter/alternate greeting picker |
| **Characters** | Art-first cover shelf with search (debounced), sort, favorites; hero detail page; create/edit/delete; card import PNG/JSON single or multi (same `png-parser` pipeline and report); avatars (512px downscale); description/personality/scenario/first message/examples/system prompt; alternates list; lore entries; delete cascade with counts |
| **Personas** | Sheet from Characters header and from the chat persona chip: create/edit/delete, default star, selection persisted; prompt injection identical to v1 |
| **Memory Books** | Library → Books segment: per-character/shared filter, create/edit/delete, entry editor (keys, content, enabled, order), JSON import/export (same record shape), injection identical to v1 |
| **Presets & Providers** | Library → Presets segment: "Active setup" card (`provider → preset (model)`) + Providers / Presets segmented editor. Provider fields (base URL, key show/hide, reverse proxy, proxy URL), fetch models (searchable picker + metadata + capability note), test connection, use-in-model; One-tap OpenRouter and Gemini; preset cards, 5-tab draft editor (General/Prompt/Memory/Samplers/Toggles), thinking modes (model-aware, fetch modes, catalog fallback), prompt library templates, SillyTavern preset + JSON preset import, legacy preset migration, keep-one guards. **All draft-based; switching rows never saves.** |
| **Regex** | Global/per-character rules, prompt/display/both, enabled toggle, compile validation, test drive, import/export, delete confirm; same pipeline order as v1 |
| **Data** | Settings → Data & Backup: vault export (keys off by default + toggle + last-export date), vault import (confirm sheet + preflight + rollback snapshot + dropped-game report), per-chat export/import, **Forget all API keys**, storage persisted/quota status |
| **Settings** | Full-screen grouped page with sub-pages: Appearance (System/Polyglot/Agnai/AMOLED/Paper Light/Custom + 6 color pickers + preview, avatar mode, Solid surfaces, Calm motion, Privacy shield), Chat (stream/thought/haptic toggles), Data & Backup, Diagnostics (log, copy, export, clear), About (version, privacy line, Add-to-Home-Screen hint) |
| **Platform** | PWA manifest + SW under `/v2/`; offline shell; update banner; safe areas; keyboard handling; reduced-motion; `navigator.storage.persist()` |

### 1.2 Explicitly out of scope for v2.0

- **Forge agent** (run loop, proposals, supervisor actions, read/write executors).
- **Stages** (director brackets, world state, dice, chess).
- **Games/minigames** (native duel/fortune, HTML game frame, `/duel`, `/fortune`, `/game`, games panel, minigame UI).
- v2 never reads or writes `stages`, `chat_stage_state`, `minigames`. Those tables stay in the DB and in vault exports/imports through `db.js` (which still validates/sanitizes minigames so old vaults restore safely). No v2 module imports `stages.js`, `supervisor.js`, or `game-frame.js`.
- **Also out of scope (new non-goals):** accounts/cloud sync, push notifications, voice/TTS, image generation, encryption-at-rest (data stays local in IndexedDB; keys included in device backups — documented), native share-target.
- Chat commands: v1's only slash commands were game commands, all cut.

### 1.3 Cut statement

v2's app layer covers the base chat/library product; the three heaviest feature stacks are dropped from the UI and never loaded: `stages.js` (768 lines), `supervisor.js` (497), `game-frame.js` (371) = **1,636 lines of core not loaded by v2**. v1 UI code for those features is roughly a third of `app.js`. The v2 UI budget in §4.2 is sized accordingly.

---

## 2. Why rewrite the shell, keep the core

### 2.1 The numbers (v1.9.7)

| Layer | Files | Lines |
|---|---|---|
| UI monolith | `js/app.js` | **7,234** |
| Shared pure core | 15 modules (`db`, `prompt-engine`, `api-client`, `sse-streamer`, `reasoning-modes`, `model-catalog`, `st-preset`, `png-parser`, `regex-engine`, `config`, `diagnostics`, + excluded `stages`, `supervisor`, `game-frame`, `minigames`) | 5,715 total |
| Core actually needed by v2 | 12 modules (incl. `minigames.js` pulled in by `db.js` for vault validation) | ~4,079 |
| Markup / CSS | `index.html` 571, `style.css` 623 | 1,194 |
| Node tests + tools | 10 tests, 1 probe, 1 bench | 2,760 |

The pure core carries every hard-won edge case in `AGENTS.md`: escape-first markdown, thought-token stripping, Mistral/Gemini wire shapes, streaming equivalence, preset conversion, PNG card parsing, branch chain math, vault sanitization. `app.js` is larger than the entire core and holds the quirks.

### 2.2 Measured v1 quirks this rewrite removes

1. **33 native browser dialogs in `app.js`** (4 `window.prompt`, 14 `window.confirm`, 15 `window.alert`). They interrupt flows, look wrong in a Home Screen PWA, and cannot be styled or undone.
2. **Auto-save on row switch.** Tapping another preset/provider row writes the previous form's unsaved edits (`app.js:2337–2347`, `2379–2396`). "Save" has no consistent meaning.
3. **DOM is the form model.** `readPresetForm`/`readProviderForm` scrape inputs; `formModelMeta`/`formModelId`/`cachedModelCatalog` are parallel module globals that do not track the saved record; "Use in preset" writes the active preset directly, bypassing the form.
4. **One global revision invalidates everything.** Every write bumps `getRev()`; `viewSignature` = `` `${rev}` `` for every non-chat view, so any write rebuilds all views and caches.
5. **Late wiring.** `init()` wires listeners only after awaiting DB open, seeding and initial renders (`6576–7215`). A slow/blocked IDB leaves a visible shell with dead buttons.
6. **Whole-transcript rebuilds.** On completion `generateAssistant` calls `renderCurrentChat({ keepScroll: true })` which runs `$("#chat").innerHTML = ""` and recreates every row (`1652–1793`): avatar re-decodes, open `<details>`/selection/focus lost.
7. **Six duplicated generation flows** (`handleSend`, `handleRetry`, `handleRetryFromUser`, `handleContinue`, `handleImpersonate`, …) each re-implementing AbortController, try/catch, haptics, library refresh, error painting and final re-render.
8. **~60 module-level mutable `let`s** hold drafts, caches, graph state, modals, forge runs, game maps; no inspectable state, no reset, no tests.
9. **`#chat` has `aria-live="polite"`** (`index.html:231`), so screen readers re-announce the transcript on every streamed update.
10. **9 horizontal tabs at the top** — cluttered on a 360px screen and unlike anything iPhone users expect.

### 2.3 What v2 keeps from v1 verbatim

- `js/db.js` (all 11 stores/indices, revision counter, `seedIfEmpty`, vault export/import, cascade deletes, stage-state helpers unused by v2 UI).
- Every pure core module listed in §3.1, including all defaults in `js/config.js`.
- All shared localStorage keys and value shapes (§6.3).
- Vault format v5 and per-chat export format (`{app:"Polyglot", kind:"chat", version:1, ...}`).
- All prompt-assembly order and formats (golden-tested — §11).

---

## 3. Reused core + new shared pure modules

### 3.1 Core reused as-is

| Module | Lines | Used by v2 for |
|---|---:|---|
| `js/config.js` | 191 | `DB_NAME`, `DB_VERSION`, defaults, `PROVIDER_PRESETS`, `PROMPT_TEMPLATES`, `THEMES` |
| `js/db.js` | 581 | All persistence + vault export/import |
| `js/prompt-engine.js` | 338 | `resolveMacros`, `buildMessages`, `estimateTokens`, `stripThoughtTags`, tree helpers |
| `js/api-client.js` | 464 | `buildPayload`, `sendChat`, `fetchModelCatalog`, `fetchReasoningModes`, endpoint rewriting |
| `js/sse-streamer.js` | 186 | SSE decoding, think-splitter |
| `js/reasoning-modes.js` | 550 | `mergeReasoning`, `applyThinking`, catalog, mode UI helpers |
| `js/model-catalog.js` | 154 | Catalog normalization, filtering, formatting |
| `js/st-preset.js` | 197 | SillyTavern preset conversion |
| `js/png-parser.js` | 282 | PNG/JSON card parsing, avatar resize |
| `js/regex-engine.js` | 67 | Rule compilation/application |
| `js/diagnostics.js` | 78 | Coded ring log |
| `js/minigames.js` | 991 | **Not used by UI**; only pulled in by `db.js` for vault validation/sanitization |

### 3.2 New shared pure modules (extraction in M0; v1 keeps working)

1. **`js/rich-render.js`** — moves `escapeHtml`, `renderParagraphInner`, `renderParagraph`, `renderRich`, `createLiveRenderer`, `frameOnce` out of `app.js` (lines 270–450). Pure DOM-only, no app state. v1 imports and re-exports `renderRich`/`createLiveRenderer` so `tools/stream-equiv.test.mjs`, `stream-bench.mjs` and `boot.test.mjs` keep passing. Hardening applied here (affects v2; v1 behavior unchanged for normal text):
   - markdown links get `target="_blank" rel="noopener noreferrer"`;
   - `<font color>` passthrough is restricted to safe values (`#[0-9a-fA-F]{3,8}` or a CSS named color `[a-zA-Z]{3,20}`); anything else is dropped;
   - escape-first ordering is unchanged.
   `renderMsg` stays in the view layer: display regex → `renderRich` in that order.
2. **`js/chat-tree.js`** — pure message-tree logic currently buried in `app.js` (no DB, no DOM):
   - extracted behavior: `groupRows(chain, allRows, pathIds)`, `branchSiblings(rows, leafId)`
   - pure planners applied by the repo: `planLeafSwitch(rows, msgId)`, `planSiblingSwitch(rows, groupId, msgId)` → `{ activeLeafId, rowUpdates }`, `planDeleteRepair(rows, msgId, activeLeafId)` → `{ parentUpdates, activeLeafId }`, `nextSwipeGroupId(rows)`, `planRetryFromUser(rows, userMsgId)` → `{ anchorId, groupId }`.
   - v1 can keep its inline copies until tests agree; v2 uses the module.

---

## 4. Architecture

### 4.1 Layers (dependencies point one way)

```
v2/css/*             design tokens → base → chrome → components → views
v2/js/views/*        UI modules: mount(root, ctx) → { unmount }; subscribe, patch DOM in place
v2/js/components/*   Reusable pieces: tabbar, header, composer, message, sheets, fields, icons
v2/js/services/*     Long-lived services: generation, router, dialogs, theme, palette, privacy, keyboard, sw
v2/js/store.js       Small observable UI store (selection, prefs, nav, generation, drafts)
v2/js/repo.js        All reads/writes: wraps ../js/db.js; per-domain caches + invalidation
        ↘
../js/*.js           Existing pure core (unchanged) + rich-render.js + chat-tree.js
```

Rules:
- Only `repo.js` and services import `db.js`. Views never call `db.js` directly.
- Long-running work (generation, search, palette extraction) lives in a **service**, never a view, so switching tabs cannot cancel or lose it.
- No module-level mutable UI state outside `store.js` and service instances.
- Vanilla ES modules, JSDoc `@typedef` in `v2/js/types.js` (no runtime). No framework, no bundler, no runtime dependencies, no build step.

### 4.2 v2 file layout

```
v2/
  index.html            static shell: app frame, view host, chat pane, composer, tab bar, dialog/toast hosts, SVG sprite, CSP meta
  manifest.json         start_url "./", scope "./", icons ../icons/*, standalone, portrait, theme/background colors
  sw.js                 cache "polyglot-v2-<ver>"; precache list incl. ../js core modules v2 actually imports
  css/
    tokens.css          type/spacing/radii/shadows/motion tokens, theme variables, derived tokens, tint tokens
    base.css            reset, app frame, safe areas, scrollbars, focus, typography, reduced-motion
    chrome.css          tab bar, headers, segmented control, composer, glass layers, keyboard states
    components.css      buttons, cards, bubbles, thought chip, pager, sheets/alerts/action sheets/toasts, fields, chips
    views.css           home, shelf, detail, chat, graph, library, books, regex, settings, style lab
  js/
    version.js          V2_VERSION + V2_CACHE (never edits ../js/config.js)
    types.js            JSDoc-only shapes
    main.js             boot: wire shell synchronously → hydrate → mount API/theme/keyboard → router → palette worker → SW
    dom.js              $, el(), text(), on(), frameOnce, rAF throttle helpers
    store.js            createStore + persistent slices, draft map, selection keys
    repo.js             cached reads, guarded writes, per-domain invalidation, vault preflight/rollback, search feed
                          BroadcastChannel sync
    services/
      router.js         tab nav, per-tab push stack, history state, pane visibility, View Transitions, scroll restoration
      generation.js     single-job state machine; send/regenerate/retryFromUser/continue/impersonate/stop
      context.js        prompt assembly from repo data via prompt-engine + context usage estimate
      dialogs.js        sheetPrompt / sheetConfirm / alertDialog / actionSheet / sheetPicker / toast
      theme.js          built-in themes + System theme, custom vars, derived tokens, meta theme-color
      palette.js        character tint extraction (avatar canvas in idle) + deterministic hash fallback, LRU cache
      privacy.js        snapshot shield on background, persisted pref
      keyboard.js       visualViewport shell sync + composer autogrow fallback
      sw-register.js    SW registration, update banner, online/offline events, install hint detection
    views/
      home.js           Continue hero, Favorites shelf, Recent grid, search trigger
      chars.js          cover shelf (search/sort/favorites)
      detail.js         character hero page (pushed in Characters stack) + chats/card segments
      chat.js           persistent conversation pane, branch bar, graph trigger, chats sheet
      library.js        Library hub: segmented Presets / Books / Regex
      presets.js        Active setup card + Providers | Presets segments, draft editors
      books.js          memory books manager + entry editor + import/export
      regex.js          regex manager + editor + test drive + import/export
      settings.js       full-screen grouped settings page + sub-pages
      lab.js            Style Lab (gallery + live demos) for ?lab=1 review
    components/
      tabbar.js, header.js, composer.js, message.js, variant-pager.js, branch-bar.js,
      graph-sheet.js, sheet.js, action-sheet.js, toast.js, char-form.js, persona-form.js,
      model-picker.js, color-field.js, avatar.js, empty-state.js, segmented.js, search-field.js,
      chats-sheet.js, persona-chip.js, context-meter.js, icons.js
```

`v2/index.html` IDs do not need to match v1; styles are class-based. CSS is split into 5 linked files (precached; no runtime cost offline, no `@import` waterfall).

### 4.3 State: one small store

`store.js` holds **only UI/session state**, never whole tables with base64 avatars:

```js
{
  boot:       { ready: false, error: null },
  nav:        { tab: "home", stacks: { characters: [], library: [] }, chatSheetOpen: false },
  selection:  { characterId, chatId, personaId, presetId, providerId },   // persisted polyglot.* keys
  prefs:      { toggles: { stream, thought, haptic, motion, avatar }, theme: { name, vars },
                solid: false, privacyShield: true },
  generation: { status: "idle", chatId: null, kind: null, startedAt: 0, headersAt: 0, firstTokenAt: 0 },
  pins:       { chatIds: [] },                                            // persisted polyglot.v2.pins
  drafts:     { composer: { [chatId]: "" }, preset: {}, provider: {} }    // session-only; composer persisted
}
```

- `createStore(initial)` → `{ get, set(patch), subscribe(fn) }`; listeners run in a microtask; views select narrow slices.
- Selection changes write the exact v1 localStorage keys (`polyglot.characterId`, …) immediately.
- Tables come from `repo.js` caches + domain subscriptions, not from the store.

### 4.4 Data layer: `repo.js`

- Wraps every `db.js` read/write. Keeps cached arrays per domain (`characters`, `personas`, `chats`, `presets`, `providers`, `lorebooks`, `regex`, `messages:<chatId>`).
- **Per-domain invalidation** instead of one global revision. Writes bump only affected domains and notify subscribers:
  - `saveMessage`/`deleteMessage` → `messages:<chatId>` + `chats` (touch)
  - `saveChat`/`deleteChat` → `chats`, `messages:<chatId>`
  - `saveCharacter`/`deleteCharacter` → `characters`, `chats`, `messages:*`, `lorebooks`, `regex`
  - `savePreset`/`saveProvider` → that domain only
  - `saveLorebook` → `lorebooks` (+ `characters` if auto-created)
- Uses `db.js` `getRev()` as a safety net: if the global rev changed without a repo write (another tab, future migration), invalidate all.
- **Cross-tab sync:** on write, post `{ type: "changed", domains }` on `BroadcastChannel("polyglot-sync")` (Safari 15.4+, Android Chrome). Receivers validate shape, ignore unknown senders, invalidate those domains, and re-render. Also reconcile on `visibilitychange → visible`. No drafts are synced; last write wins per record.
- `repo.activeCharacter()/activePersona()/activePreset()/activeProvider()` resolve selection → record (fallback to first, like v1 `getActive*`).
- Legacy preset migration (`migrateLegacyPresetsIfNeeded`) runs once at boot through repo before first paint.
- **Search feed:** `searchConversations(query, { limit })` scans chat titles + messages lazily per chat with an abort token, debounced; returns plain-data hits `{ chatId, characterId, msgId, snippet, date }`. Query text never enters HTML; highlights are built with DOM nodes. No persistent index.
- **Vault import pipeline (v2-side wrapper around `db.js`):**
  1. size cap (64 MB vault JSON) + JSON parse + `app === "Polyglot"` + table-array checks before anything touches IndexedDB;
  2. row preflight: every row is an object with key fields for its store; unique-key tables (`stages.key`, `chat_stage_state.chat_stage`, `minigames.key`) have duplicates resolved or reported; bad tables reject before the destructive clear;
  3. take an in-memory rollback snapshot via `exportVaultToJSON({ includeKeys: true })` (never logged/exported);
  4. call `importVaultFromJSON(data)`; on a mid-write failure, best-effort restore the snapshot, then surface the error;
  5. report `{ droppedGames }` and the count restored in the UI/status + diagnostics (codes only).
- **Per-chat import** uses the same caps/preflight (10 MB) and remaps as v1.

### 4.5 Rendering & navigation model

- Each view is `{ mount(root, ctx), unmount() }`. `mount` builds skeleton once, subscribes to narrow store/repo slices, returns cleanup (unsubscribe, revoke object URLs, cancel timers).
- Lists patch in place: container + per-item node map keyed by id; diff by ids; update only changed nodes (text/attributes). Never `innerHTML = ""` on a whole view.
- **Chat is a persistent pane**: mounted on first open, hidden with `display:none` when other tabs are active, so scroll position, open thought chips, streaming DOM and the in-flight generation survive tab switches.
- **Keyed transcript rows** by message id / swipe-group id. Appending creates one row; finalizing a stream updates that row only. No transcript wipe on completion, ever.
- Event handling: delegated `click`/`change`/`input` on stable parents via `data-action` + `data-id`; per-row gestures bound once on the row.
- **Navigation — 4 tabs + internal stacks:**
  - Bottom floating capsule **tab bar**: Home · Characters · Chat · Library. Tab bar hides when the keyboard is open; stays visible otherwise in root views.
  - **Per-tab nav stack** in the store: Characters can push `detail`; Library pushes editors as sheets rather than pages; Settings is a full-screen page pushed over the current tab (gear button in Home/Characters/Library headers, and in chat's menu) with its own sub-page stack (Appearance, Chat, Data & Backup, Diagnostics, About).
  - Push/pop mirrored into `history.pushState`/`replaceState` so Android's back button pops a page, not the app; tab switches use `replaceState` and don't pile history. Back buttons are explicit in headers; no fake iOS edge-swipe.
  - `router.js` toggles panes with `hidden`, updates `aria-current="page"`, calls mount/unmount, manages focus and scroll. Uses `document.startViewTransition` for tab switches + character hero morph when Safari 18+ and motion is on. Otherwise plain swap.
  - Each view's async load carries a monotonic token; late responses from a previous mount are dropped.

### 4.6 XSS & HTML boundary

- Only `rich-render.js` returns HTML strings from untrusted text. Policy:
  - Message bodies: `renderMsg(raw)` = `renderRich(applyRules(raw, displayRules, {place:"display", characterId}).text)` — regex on raw text, then escape-first render, same as v1.
  - Live streaming uses `createLiveRenderer`; final bubble gets the display-regex pass once.
  - All other dynamic text: `textContent` or a `text()` helper. Empty states use static DOM builders; icons are inline SVG symbols.
  - No inline `style="…"` in HTML strings; CSS custom properties set via `style.setProperty` (allowed under strict CSP).
  - Links only from the markdown renderer, `target="_blank" rel="noopener noreferrer"`.
- A static guard test enforces: only `rich-render.js` produces rendered-message HTML; no `innerHTML` with interpolated untrusted text anywhere else; no `insertAdjacentHTML`/`outerHTML` on untrusted data.

### 4.7 Dialogs, sheets, drafts (the UX fix)

**Dialog service (`dialogs.js`) built on native `<dialog>` + `showModal()`** (Safari 15.4+): top layer, inert background, built-in focus trap + Escape, return focus to trigger.

| API | Presentation | Replaces |
|---|---|---|
| `sheetPrompt({ title, label, value, placeholder, hint, confirmLabel, validate }) → Promise<string\|null>` | Bottom sheet (or centered card ≥700px) with autofocus input, inline validation, Cancel/Save | 4 `window.prompt` |
| `sheetConfirm({ title, message, confirmLabel, cancelLabel, danger, details }) → Promise<boolean>` | iOS-style centered alert card: stacked buttons, hairline separators, red destructive label; `details` lists consequences ("3 chats · 12 messages · 2 books") | 14 `window.confirm` |
| `actionSheet({ title, message, actions:[{label, icon, danger, value}] }) → Promise<value\|null>` | iOS action sheet: grouped glass capsule rows + separate Cancel; destructive red | new message `⋯`/long-press |
| `alertDialog({ title, message, confirmLabel })` | Centered alert card for blocking explanations (vault errors, import reports) | 15 `window.alert` |
| `sheetPicker({ title, items, value })` | Medium/large sheet list with search | persona/model quick pickers where inline picker isn't better |
| `toast(message, { kind, ms })` | Top-centered glass capsule, single polite `aria-live` region, max 3, auto-dismiss 2.6s | transient feedback |

All dialogs: backdrop tap cancels, Escape cancels, return focus to trigger; bottom-sheet slides up with spring (`cubic-bezier(0.32, 0.72, 0, 1)`), medium/large detents where useful (editor sheets = large; pickers = medium), drag-to-dismiss on the grabber/header only, interactive backdrop dim, reduced-motion = instant.

**Drafts instead of auto-save:**
- Preset and Provider editors hold `{ recordId, draft, baseline, dirty }`.
- Inputs mutate `draft` in store — the DOM is never read as the model.
- Selecting another row **never writes anything**. Drafts stay in memory per id for the session; dirty rows show a dot; editor header shows "Unsaved changes" with Save / Discard. Leaving a dirty editor prompts "Discard changes?" via `sheetConfirm`.
- "Use in preset" updates the preset **draft** (`model`, `model_meta`) and marks it dirty; toast: "Model set — save the preset to apply."
- Model search/meta/reasoning previews read from `draft` + session catalog, so previews always match what Save would persist.
- Character, persona, book and regex editors are draft-based modals/sheets: Save commits, Cancel discards; closing with changes asks "Discard changes?".

### 4.8 Generation service

One module owns every reply flow. Job state machine:

```
idle → pending (request sent, awaiting headers) → streaming (chunks arriving) → done
                 ↘ error / aborted (from any active state ~stopping~)
```

- **Single job** at a time. `state.generation` exposes status/timings; composer's send button morphs to Stop; all send-ish actions disabled while active.
- **Pending UX (the measured NIM queue):**
  - immediately after send: assistant placeholder with a soft breathing glass chip "Contacting provider…";
  - after **700ms** with no headers: "Waiting for upstream… 12s" with elapsed timer (tabular numerals), plus a thin indeterminate shimmer line;
  - after **30s**: add hint "Still queued at the provider. Stop is safe — your message is saved.";
  - on first data: normal thought chip / streaming text; timers tick 1s only while a job is active and the page is visible.
- **Flow parity with v1:**
  - `send`: persist user msg (parent = current leaf) → advance leaf → paint user row → resolve context (no model ⇒ offline echo path) → stream assistant → save assistant msg (reasoning_content, swipe_group_id, swipe_active:1) → `setLeaf`/active sibling → touch chat (auto-title from first user text) → haptic → update row in place.
  - `regenerate` (retry on an assistant row/group): reuse group id, anchor on the active variant's position, generate a new sibling variant; no placeholder race.
  - `retryFromUser`: regenerate the reply after a chosen user message; `chat-tree.planRetryFromUser` decides group reuse (reuse next assistant's group when present, same as v1).
  - `continue`: if last row is assistant, regenerate with `seedText = last.content` (replayed through the live renderer, same as v1); if last is user, behaves like send without adding another user message.
  - `impersonate`: append the steering system message (same text as v1), stream into a **user** placeholder, save as a user message on the active leaf; same offline fallback text.
  - `stop`: `AbortController.abort()`. Remove placeholder, show a transient inline "Stopped" notice (not an error bubble); nothing partial is persisted (matches v1). Stopping `continue` leaves the original message unchanged.
  - `error`: remove placeholder, insert an inline error notice row with the message + "Retry" that re-runs the same intent. Errors never overwrite user rows; diagnostics logged.
- **Backgrounding (iOS):** when `visibilitychange → visible` (or `pageshow` persisted) and a job is still `pending`/`streaming` with no activity, generation treats the stream as failed, shows the inline error with Retry, and resets. User messages are already saved; assistant messages only save on completion — storage stays consistent.
- **Optional additive hook** in `api-client.js`: `onResponse(res)` in `sendChat` so diagnostics can record `nvcf-reqid`, `nvcf-status`, `server-timing` when present. No behavior change; covered by `nonstream.test.mjs` additions. (Still no key, headers, or URL logging beyond a fixed header-name allowlist.)

### 4.9 Context service (`services/context.js`)

Port `buildContext` (`app.js:2531–2656`) minus stage blocks and minigame blocks:

- Inputs from repo: active character, persona, preset, provider, character lorebooks (flattened entries with insertion_order), prompt regex rules, chat history rows.
- Assembly identical to v1 in order/format:
  - `macroCtx = { char, user, persona }`
  - `sysBase = [preset.system, persona head, char.system_prompt, description, "Personality: …", "Scenario: …", "Example dialogue:\n…"]` (non-empty, joined `\n\n`)
  - `recent = [extraUserText, …last 4 history contents].join("\n")`
  - `buildMessages({ system, jailbreak, authorsNote, authorsNoteDepth, loreEntries, activeLore: null, stageBlocks: [], recentText, history, prefill, reasoningStyle, macroCtx, budget: {limit, maxTokens} })`
  - Prompt regex pass via `applyPromptMessages` over `built.messages` (apply `applyRules(..., {place:"prompt"})`, dedupe skipped patterns in diagnostics).
- `history` maps every row to `{role: assistant|user, content}`; `stripThoughtTags` inside `buildMessages`/`buildPayload` keeps doing its job.
- `estimateUsage(chatId)` returns `{ used, limit, breakdown: { system, history, lore, note } }` from the same pipeline (using `estimateTokens`) for the context meter. Cached per chat revision + preset/provider/character/model; recomputed at idle, never per keystroke.

### 4.10 Chat view specifics

- **Branch bar / chat header** (port of `renderBranchbar`): compact glass bar with character avatar + name + chat title (auto-name), off-branch banner ("12 newer messages on other branches"), `◀ ▶` sibling switcher at nearest fork, Graph button, `⋯` chat menu (chats sheet, pin chat, export chat, rename? — title auto; keep menu: Chats, Search in chat → chats sheet, Pin, Export, Character, Context meter). Leading chevron opens the **Chats sheet** (list grouped by character, search, new chat).
- **Chat tab root behavior:** if an active chat exists, Chat tab shows it; if none, shows a chooser (recent chats + Characters shortcut). "New chat" from detail/detail actions opens a chat and switches to the Chat tab. If the character has >1 alternate greeting, a starter picker sheet appears first (plus "Start with first message").
- **Message row anatomy:**
  - optional avatar (modes: off / header / background / both; same `polyglot.toggles.avatar` values). Consecutive assistant rows group visually: avatar only on the group's first row, bubble tail only on its last row.
  - name (assistant) + **thought chip**: collapsed pill "Thinking · 4.2s · ~180 tok" at the top of the assistant group. While streaming it is expanded and live (throttled ~10Hz for text and timers); on finish auto-collapses (user can tap to open; per-message open state remembered in session; reasoning still stored in `reasoning_content`). Toggle off hides chip and content (parity).
  - body rendered by `renderMsg`. Inline `code` chips, styled `*action*`, `"dialogue"`, choices, links per tokens.
  - meta row / overlay: variant pager `◀ 2/4 ▶` in a glass pill when a group has >1; `⋯` opens the action sheet (Copy, Edit, Regenerate / Retry, Branch from here, Continue on last assistant, Impersonate, Delete). On desktop hover/focus a compact action row fades in under the bubble; on touch, `⋯` is always visible and long-press (450ms still hold) opens the same sheet.
  - Horizontal swipe on assistant bubbles switches variants when they exist: pointer lock at |dx|>12px and |dx|>|dy|·1.5, `touch-action: pan-y` on the bubble so vertical scroll always wins; rubber-band + spring snap; `1/4` pager updates optimistically then commits via `chat-tree.planSiblingSwitch`.
- **Inline edit**: replaces bubble body with a textarea (field-sizing/measured growth) + Save/Cancel; Escape cancels; no write until Save.
- **Delete**: confirm via `sheetConfirm`; repo applies `chat-tree.planDeleteRepair` (children re-parent, leaf moves; empty chat shows `first_mes` fallback).
- **Branch from here**: sets `active_leaf_id` to that message, focuses composer; next send parents off it. Off-branch banner appears for hidden newer messages.
- **Graph sheet**: full-screen `<dialog>` with the tidy-tree SVG (port of v1 graph interactions: pan, pinch/wheel zoom, tap node to preview + jump, fork button, collapse, rotate, reset, live-path glow, radar halo on current leaf, fork diamonds, zoom-in labels, dot-grid backdrop). Respects motion toggle ("Calm" = no infinite animations). Pointer events with capture; cached rect per gesture.
- **Long chats**: initial paint renders the last 60 rows; "Load earlier messages" prepends 60 more preserving scroll position. Full rows still feed branch logic/context. Keeps node count bounded on iPhone.
- **Scroll behavior**: port v1's followBottom + passive scroll listener + 96px slack + `#chat-jump` "↓ Latest" pill; scroll writes only when pinned; generation-completion re-renders pass keepScroll so a parked reader is not yanked; swipe/send/edit re-arm following. Pane hides with `display` only, so follow state survives tab switches.
- **Background art**: card avatar behind transcript via `#chat-bg` scrim driven by theme vars + character tint, only `data:`/`blob:` sources (same refusal of remote URLs as v1 `avatarBgUrl`).
- **Context meter**: 20px ring in the chat header (fills by percentage; tap opens a breakdown sheet: System / History / Lore / Memory with token counts and the active context limit; green→amber→red hints). Computed lazily; updates when model/preset/character/chat changes.
- **Persona chip**: small chip near the composer / in chat menu showing the active persona; tap opens a sheet listing personas with default star + "Manage personas…". Selection writes the shared `polyglot.personaId` key.

### 4.11 Home, Characters, Personas, Library & Settings

- **Home**: time-aware greeting + active setup chip (`provider → model`, tap jumps to Library/Presets); **Continue hero card** (most recent or pinned chat: character art cover, chat title, last assistant/user line excerpt, relative time, big Resume tap target); **Favorites shelf** (horizontal art cards of favorite characters); **Recent conversations** grid (first 8, art cover + name + title + relative time; pinned chats first with a pin mark); search field/button opening conversation search (full-screen list with snippets, jumps to chat + message); contextual onboarding (no provider / no characters / no chats → single clear CTA); empty state art. Sort recents by `updated_at`, then pins.
- **Characters**: 2-up editorial cover shelf (3:4 art, scrim, name + chat count, heart glass chip top-right; monogram + gradient cover for avatar-less). Search (debounced), sort (Last Modified / Name A–Z / Favorites first). Header actions: New character, Import card(s), Personas. Tap card → pushed **Detail** page:
  - full-bleed hero cover (blurred ambient fill + crisp 4:5 art), overlapping title + stats pills (chats, messages, created), glass action dock (New chat primary, Edit, `⋯` menu: Favorite, Import alt?, Delete); shared-element View Transition `char-art` from card (Safari 18+; fallback plain push).
  - segmented content: **Chats** (list with title, updated, delete `⋯`; empty state) | **Card** (description/system/lore summary read-only).
  - Delete character confirms with counts (chats/messages/books/regex) then `sheetConfirm`.
- **Character editor** (large sheet): avatar pick/import (PNG/JPEG/WebP → 512px), Name (required), Description, Personality, Scenario, First message, Example dialogue, System prompt, Alternates list (add/edit/remove/reorder), Lore entries list (add/edit/remove; keys + content + enabled + order), Save/Discard. Card import multi-file: same normalization/collision handling/auto-lorebook rule as v1, report dialog listing created/updated/skipped with reasons.
- **Personas**: sheet listing personas (default star, edit, delete with use guard), create/edit form (name + description), set default, select. Prompt injection string identical to v1.
- **Library hub**: large title + glass segmented control **Presets · Books · Regex** (persisted `polyglot.v2.libraryTab`).
  - **Presets**: Active setup summary card (`Using: Provider → Preset (model)` + quick actions Edit setup / New chat) then segments **Providers | Presets** with lists/cards and editors as in §1.1. Provider editor: Name, Base URL, API Key (password field, show/hide eye, `autocomplete="off"`), Use reverse proxy toggle, Proxy URL, Fetch models (searchable picker sheet fed by `/models`; metadata line: context, output cap, pricing, modalities, reasoning; sampler-capability note), Test connection status line, Save/Discard/Delete, "Use in preset" actions. One-tap **+ OpenRouter** and **+ Gemini** reuse `applyProviderPreset` rules (reuse provider by base URL, reuse preset by name/model, merge starter sampler overrides). Preset editor 5 tabs (General / Prompt / Memory / Samplers / Toggles) with all fields + defaults from `config.js`, fetch-thinking-modes button + descriptor status line, prompt library selector + blurb + Use template, ST/JSON preset import with status and truncated-JSON hint.
  - **Books**: character filter, list, create/edit/delete, entry editor (keys comma-separated, content, enabled, order), JSON import/export.
  - **Regex**: list (scope badge, place badge, enable switch), add/edit/delete, pattern/flags validation, test drive (input + Prompt/Display path → output, using `applyRules`), JSON import/export.
- **Settings** (full-screen page over the current tab, grouped inset list, sub-page stack):
  - **Appearance**: Theme (System / Polyglot Dark / Agnai Brown / AMOLED / Paper Light / Custom); 6 color pickers (bg, panel, ink, accent, action, dialogue) + live preview bubble; Avatar mode; Solid surfaces; Calm motion; Privacy shield.
  - **Chat**: Stream replies, Thought trace, Haptics (Android only).
  - **Data & Backup**: Vault export with "Include API keys" checkbox + status; Import vault; Export/Import current chat; **Forget all API keys**; storage persisted/quota estimate; last export date; iOS "Add to Home Screen" instructions when not installed.
  - **Diagnostics**: recent log list, Copy report, Export log, Clear (same `diagnostics.js`).
  - **About**: version, relay/proxy note, privacy line.

### 4.12 Design language — "Afterglow" (ink + liquid glass)

Direction: **art-forward, tactile, quiet chrome, alive with the character you're talking to** — like a first-party iOS creative app, not a web dashboard. Every effect has a static fallback and a switch-off (`Solid surfaces`, `Calm motion`, `prefers-reduced-motion`).

**A. Character-tinted atmosphere ("Afterglow")**
- `services/palette.js` derives two accent hues per character:
  - avatar present: draw the avatar data URL into a 24×24 canvas once (scheduled at idle, never during scroll/stream), average saturated pixels into two complementary tones (cached by `characterId + avatar fingerprint`, LRU ~40);
  - no avatar: deterministic palette from a hash of the character name, matching the monogram cover.
- Applied as `--tint-a` / `--tint-b` CSS variables on the chat pane/detail hero and mixed in at low ratios (`color-mix`) into: chat backdrop mesh (two soft radial glows low in the background, static), header scrim, user-bubble tint, composer focus halo, send-button ring, hero card glow, selection highlight. Text never uses the tint; contrast is guaranteed by computing final surfaces/fills in `theme.js` (carrying over v1's `rgbLum`/`mixHex` derivation) and keeping body text on theme ink. Theme switch re-derives tokens live; tint layers stay decorative.

**B. Editorial art**
- Character covers are tall 3:4 cards, 2-up on phones (3-up ≥700px, 4-up desktop column), artwork full-bleed with a bottom scrim; title and chat count sit on the scrim; favorite is a glass heart chip. Avatar-less characters get a rich multi-stop mesh-gradient cover with a large rounded initial and a faint grain-free pattern (pure CSS).
- Detail hero: ambient blurred copy of the art behind a crisp rounded-top cover; content sheet overlaps the hero bottom with a 28px top radius. View Transitions morphs the cover from card → hero on Safari 18+.
- Monogram / card art is cached; sized `srcset` is unnecessary (single 512px asset).

**C. Liquid-glass chrome (lightweight)**
- Glass surface recipe = translucent panel token + `backdrop-filter: blur(22px) saturate(1.7)` + layered 1px inner highlight (top light line, bottom dark line via inset shadows) + hairline border. Blur is **only** on fixed chrome: tab bar, top compact header, branch bar, sheets, composer. Never on scrolling bubbles or large scrolled areas.
- **Bottom tab bar**: floating capsule docked above `env(safe-area-inset-bottom)`, 4 icons + labels, active tab marked by a sliding glass **lens** (transform translates an accent-tinted pill — no per-frame measuring; equal-width cells) with filled icon variant + accent tint; tab press scales 0.96. Minimizes (slides down and shrinks) while the composer is focused/keyboard is up in Chat; returns on blur. Haptic tick on Android when enabled.
- **Large-title headers** (Home / Characters / Library): 34px rounded display title + trailing actions (search, gear); on scroll it collapses into a compact blurred bar with small centered title (CSS scroll-driven animation where supported, JS class fallback always). Chat/Detail use compact glass bars from the start.
- **Composer**: floating glass capsule with expandable textarea (`field-sizing: content` iOS 26.2+, measured fallback below), leading persona chip, trailing circular accent **send** button that morphs to a square **stop** button while generating (WAAPI scale/radius, 180ms, disabled in Calm). Pending state pulses the ring softly. Focus halo uses character tint. When keyboard opens, tab bar slides away and composer docks flush above the keyboard via `keyboard.js` offsets.
- **Sheets** use the same glass panel over a dimmed, blurred backdrop (blur on backdrop only when Solid off), spring presentation, grabber, swipe-dismiss. Alerts are compact centered glass cards; action sheets are grouped glass capsules with a detached Cancel.
- **First-run welcome**: one dismissible bottom sheet ("Your library is local. Nothing leaves this device." + 3 steps: Add a provider → Bring a character card → Start chatting) with buttons jumping to the right sheet; hidden after completion.

**D. Living chat surfaces**
- Assistant bubbles: panel surface, 20px radius with a 6px tail corner on the group's last bubble; user bubbles: accent-tinted fill with matching tail; generous line-height (1.55), `text-wrap: pretty`.
- Streaming: `createLiveRenderer` commits finished paragraphs once; each committed paragraph plays a 6px rise + fade (140ms, motion on); a 2px tinted caret breathes at the tail while generating. Thought chip streams text in a scrollable capped area (max-height ~160px) and auto-collapses to the pill on completion.
- Variant pager pill is anchored top-right of the bubble, `◀ 2/4 ▶`; swiping the bubble nudges with rubber-band and springs back or advances.
- Inline code = subtle glass chip (`ui-monospace, SF Mono`); `*action*` muted italic; `"dialogue"` bright token; `[[choice]]` chip; links accent underline.
- Long-press action sheet + `⋯`; selected message gets a brief highlight tint. Toasts are compact capsules at top.

**E. Type, color, motion**
- Type: system stack `ui-sans-serif, -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif`; display/hero titles `ui-rounded, "SF Pro Rounded", ui-sans-serif`. Scale 0.75/0.875/1/1.125/1.375/1.75/2.125rem; inputs ≥1rem (16px) so iOS never zooms; `-webkit-text-size-adjust: 100%`; `font-variant-numeric: tabular-nums` for timers/counters; `text-wrap: balance` for titles (fallback okay).
- Themes: **System** (new, follows `prefers-color-scheme` live, maps to Polyglot Dark or Paper Light), Polyglot Dark (deep blue-charcoal, not flat black), Agnai Brown, AMOLED, Paper Light, Custom (6 pickers). All themes derive bubbles, accent ink, danger, code/diag backgrounds via `theme.js` (port of v1 `applyTheme` luminance/mix logic) so light themes stay readable. `theme-color` meta matches `--bg`.
- Motion: one spring family (`--spring: cubic-bezier(0.32, 0.72, 0, 1)`), 120/180/260/320ms; animate only `transform` and `opacity`; no infinite animations except the subtle streaming caret (static when Calm); no animated shadows/filters. Calm/`prefers-reduced-motion` disables transitions, view transitions, graph animation, sheen/springs.
- Icons: inline SVG sprite in `index.html` (~24 hand-authored 24px stroke icons, 1.8px stroke, round caps): home, characters, chat, library, settings, send, stop, branch, graph, copy, edit, trash, plus, search, chevron-left/right/down, star, close, check, more, reload, pin, person, moon/sun? (System theme uses auto icon). No icon font, no CDN.
- Empty states: bespoke line-art SVG compositions (character card, open book, chat bubble, broken plug for offline) + one-sentence copy + one primary CTA. No stock illustration packages.

**F. Accessibility baked in**
- Native `<dialog>` modals, focus restore, labelled controls; icon-only buttons get `aria-label`; active tab `aria-current="page"`.
- `aria-live="polite"` only on the dedicated status region + toast region (send "Generating…", "Reply finished", "Stopped", "Copied"), never on the transcript.
- 44×44pt minimum targets; visible `:focus-visible` rings (accent); no hover-only functionality; long-press has `⋯` equivalent.
- Respect Dynamic Type via rem sizing (text may grow; flex wraps; no fixed-height text containers); pinch zoom never disabled; `touch-action: manipulation` on controls.
- Contrast-checked tokens per theme; tint only decorative; reduced motion honored.

---

## 5. Platform engineering: iOS first

### 5.1 Baseline & progressive enhancement

- **Baseline: iOS/iPadOS 17 Safari & Home Screen web app (Safari 17).** Everything core works there: `dvh`, `:has()`, container queries, `color-mix()`, CSS nesting, `<dialog>`, `BroadcastChannel`, `AbortSignal.timeout`.
- **Enhancements, feature-detected:**
  - Safari 18+: same-document View Transitions (`document.startViewTransition`) for tab switches and hero morph; skipped when Calm/motion off.
  - Safari 26.2+: `field-sizing: content` for composer/inputs (JS measured fallback stays for older).
  - Safari 26+: scroll-driven animation for title collapse (pure decoration; JS class fallback is source of truth).
  - Do **not** rely on `prefers-reduced-transparency` (not supported in Safari through 27.x) — use the in-app **Solid surfaces** toggle.
- Never gate functionality on an enhancement; every effect has a static fallback.

### 5.2 Viewport, keyboard, safe areas

- `viewport` meta: `width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content` (Chromium; iOS ignores).
- App root: fixed `inset: 0; height: 100dvh; overflow: hidden; overscroll-behavior: none` — document never scrolls/rubber-bands; internal scrollers use `overscroll-behavior: contain; -webkit-overflow-scrolling: touch`.
- `keyboard.js` mirrors `visualViewport` batched on rAF: writes `--vvh` (visual height), `--kb-offset` (layout height − visual height), `--vv-top` only when changed; composer/tab bar offsets derive from these + `env(safe-area-inset-bottom)`; tab bar hides when `--kb-offset > 0`/composer focused. Keeps the transcript tail pinned if it was pinned; no jump if scrolled up.
- Safe areas: headers/tab bar/composer/sheets pad top/bottom/left/right insets (portrait + landscape). `theme-color` follows active theme.
- Composer: `enterkeyhint="send"`, `autocapitalize="sentences"`, `autocorrect="on"`, `spellcheck="true"`; Enter sends for hardware keyboards, Shift+Enter newline, IME composing guarded (`isComposing`); all inputs 16px.

### 5.3 Touch ergonomics

- 44pt targets everywhere; padding-based hit areas; pressed states via `:active` (scale 0.96 / brightness, 120ms); hover-only affordances under `@media (hover: hover) and (pointer: fine)`.
- Long-press (450ms hold, cancels on >8px movement/scroll; ignores when a text selection exists) opens the message action sheet; `⋯` always visible as the discoverable/VoiceOver path.
- Swipe-to-switch-variant: pointer events on assistant bubbles, `touch-action: pan-y`, horizontal intent lock, rubber-band, spring snap.
- Sheets dismiss via grabber/header swipe-down (velocity or >35% height) or backdrop tap; body content scroll doesn't trigger dismiss.
- No fake edge-swipe navigation (it fights Safari's own gestures and history). Explicit back buttons in pushed headers.

### 5.4 Scrolling, rendering & performance

- Keyed transcript rows; no full re-render after streaming; new rows animate in via transform/opacity only on insert.
- `createLiveRenderer` + `frameOnce` reused as-is. Thought chip updates ~10Hz; `estimateTokens` only in throttled contexts.
- Passive scroll listener on the transcript; `scrollTop` writes only when following; never read `getBoundingClientRect`/`scrollHeight` inside pointermove/scroll handlers (cache rect per gesture; read scroll metrics only in the scroll/rAF handler).
- Long chats render last 60 and load more in 60-row chunks (DOM bounded to a few hundred nodes).
- GPU discipline: only transform/opacity animations; no animated `box-shadow`/`filter`/`backdrop-filter`; no `content-visibility` on bubbles (rejected for iOS jumpiness in v1); blur limited to fixed chrome and removed by Solid surfaces or Calm motion? (Calm keeps static blur; Solid removes it.)
- Avatars: decoded once into object URLs (LRU ~64) with `revokeObjectURL` on eviction/unmount; explicit width/height; `decoding="async"`, `loading="lazy"` on offscreen shelf art.
- Palette extraction at idle (requestIdleCallback fallback timeout 400ms), 24×24 canvas, cached by `characterId + avatar fingerprint`; never on the streaming/scroll path.
- **Budgets:** shell interactive before IDB resolves; cached first interactive < 1.0s on iPhone; JS ≤ ~120 KB gzip, CSS ≤ ~35 KB gzip; streaming main-thread work ≤ ~1 ms/frame typical; no long task > 50 ms on send/finalize; tab switch < 16 ms script work; char shelf with 200 items scrolls at 60 fps.

### 5.5 Lifecycle & network

- On `visibilitychange → visible` and `pageshow` (bfcache): reconcile SW/`getRev()`, invalidate changed domains, update `visualViewport` metrics, reconcile active generation job (§4.8), recompute context meter if dirty.
- **Privacy shield** (`services/privacy.js`): when `visibilitychange → hidden` (and `pagehide`), show an opaque-blur overlay with the app mark above everything so the iOS app-switcher snapshot never shows chat content; remove with a short fade on resume. Setting default on (`polyglot.v2.privacy`); pure CSS, no capture API.
- `online`/`offline`: slim inline banner ("Offline — messages can't be sent yet" / "Back online"), offline echo fallback when no model configured still works; sends without network show inline error + Retry and keep the user message saved.
- Composer drafts: in-memory per chat + throttled persistence to `polyglot.v2.composerDrafts` (last 20 chats) so a suspended tab reload doesn't lose typed text; cleared on successful send.
- All fetches have an abort path (Stop) and `AbortSignal.timeout` where `api-client.js` already uses it.

### 5.6 PWA & service worker

- `v2/manifest.json`: name Polyglot, `id:"./"`, `start_url:"./"`, `scope:"./"`, `display:"standalone"`, `orientation:"portrait"`, theme/background colors, icons `../icons/icon-180.png`, `../icons/icon-192.png`, `../icons/icon-512.png`, `../icons/icon.svg` (reuse existing assets; manifest paths relative to `/v2/`).
- `v2/sw.js`: literal `CACHE = "polyglot-v2-<ver>"`; `ASSETS` = `./`, index, css files, v2 js (incl. views/components/services), and the shared core URLs v2 imports (`../js/config.js`, `db.js`, `prompt-engine.js`, `api-client.js`, `sse-streamer.js`, `reasoning-modes.js`, `model-catalog.js`, `st-preset.js`, `png-parser.js`, `regex-engine.js`, `diagnostics.js`, `minigames.js`, `rich-render.js`, `chat-tree.js`), icons. Install precaches all (atomic per cache version). Activate deletes old caches + `clients.claim()`. Fetch handler same policy as v1: never cache non-GET, cross-origin, or API-shaped URLs; navigations network-first with timeout + cache fallback only for the `/v2/` scope; same-origin assets cache-first + put. **Never** precaches `stages.js`, `supervisor.js`, `game-frame.js`.
- Update flow: register `./sw.js` with `scope: "./"`; banner when an installed worker is waiting; Reload button reloads. Path-scoped cache so v1's shell is untouched.
- iOS install hint in Settings → Data/About when not standalone (`navigator.standalone !== true` and not `display-mode: standalone`): Share → Add to Home Screen steps.
- `navigator.storage.persist()` requested at boot when available; Settings shows persisted/quota via `navigator.storage.estimate()`; last export date in `polyglot.v2.lastExport`.

### 5.7 Hardening

**Threat model (brief):**

| Asset | Adversary / vector | Mitigation |
|---|---|---|
| API keys | leaked via logs, vault export, URLs, DOM, sync | stored only in IndexedDB; render only into password input; never logged; export strips unless toggle; Forget-all-keys; sentinel test |
| Library & device | hostile character card / preset / regex / book / vault JSON | pure-core normalization; validation & caps before write; escape-first render; CSP; minigame sanitize in `db.js` |
| User / browser | hostile links or `<font>` attributes inside card/message text | markdown link allowlist (`https?://`), `noopener noreferrer`, font color allowlist, no raw HTML from model/card |
| Cross-tab state | malformed BroadcastChannel messages | schema-checked messages only, no code/HTML |
| Network | provider endpoints, MITM on http | keys only in `Authorization` header; `resolveEndpoint` http/https validation; HTTPS default presets; user-chosen http proxies are explicit |
| Offline shell | SW cache poisoning / wrong-scope caching | versioned cache per scope, same-origin GET-only, explicit asset list, v1.9.8 guard + v2 scope `/v2/` |
| Device snapshot | app switcher showing chat | privacy shield overlay when hidden |

**Strict CSP** meta in `v2/index.html`:
```
default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:;
font-src 'self'; connect-src https: http:; object-src 'none'; frame-src 'none';
base-uri 'none'; form-action 'none'; manifest-src 'self'; worker-src 'self'
```
- `connect-src https: http:` is required because providers are arbitrary user-configured endpoints (and http LAN proxies); no `data:`/`blob:`/`filesystem:` connect.
- No `unsafe-inline` for scripts or styles; all dynamic styling via CSSOM (`setProperty`) and classes. `<meta name="referrer" content="no-referrer">`.
- Static test asserts the CSP meta is present and exact; manual M4 audit checks zero CSP violations in console on boot + core flows.

**Other rules:**
- **Fetch boundary:** only `js/api-client.js` (shared core) and `v2/sw.js` call `fetch`. No remote fonts/images/scripts/analytics. No `eval`, `new Function`, `setTimeout("string")`, dynamic import of untrusted strings.
- **Keys:** stored in `providers`/`presets` records exactly like v1; shown only inside `type="password"` inputs on explicit edit; `autocomplete="off"`, `autocapitalize="off"`, `spellcheck="false"`, `data-1p-ignore`, `data-lpignore="true"`; never placed in DOM text, toasts, errors, `document.title`, or diagnostics. Diagnostics logs codes + fixed header names only (`nvcf-reqid`, `nvcf-status`, `server-timing` values allowed — they contain no key). "Forget all API keys" blanks every provider/preset key field after `sheetConfirm` + toast. Sentinel test: inject fake key into provider/preset, exercise test/send/fetch/export/diagnostics paths, assert sentinel absent from diagnostics, toasts, default export, and DOM outside the password input.
- **Import hardening:** file size caps (vault 64 MB, chat 10 MB, card 5 MB, preset/book/regex 2 MB); preflight structure/table/row checks; in-memory rollback snapshot around destructive vault replace (never logged/exported); dropped minigames reported; JSON parse errors shown with filename + truncated detail. `db.js` continues to validate/sanitize minigames and tables.
- **HTML allowlist:** only `rich-render.js` emits message HTML; markdown link regex limited to `https?://` + `rel="noopener noreferrer"`; `<font color>` allowlist regex; `<font>`/`</font>` pairing unchanged. Search results rendered with `textContent`/DOM `<mark>`, never HTML strings.
- **Storage:** all app data in same-origin IndexedDB (`PolyglotDB` v5); keys in shared prefs are non-sensitive. `localStorage` keys namespaced `polyglot.*` / `polyglot.v2.*`; guard test asserts only expected keys are written. No cookies.
- **Cross-tab:** `BroadcastChannel("polyglot-sync")` messages are plain JSON `{ type:"changed", domains:[...] }`; receivers validate against known domain names and ignore anything else. Storage quota/blocked errors surface actionable dialogs.
- **Error handling:** shell wired before awaits; global `error`/`unhandledrejection` → diagnostics + non-blocking banner; every async action wrapped; no blank-screen failures; `onblocked` from `db.js` shown with guidance ("Close other Polyglot tabs").
- **Supply chain:** zero dependencies, no CDN, no third-party code; SW asset list test compares precache list against actual modules imported by v2 plus required shell files.
- **Static guards (tests):** no `window.prompt/confirm/alert` in `v2/`; no `eval`/`new Function`; only allowlisted files return HTML; no `*/` inside JS block comments; every relative import resolves on disk; CSP meta exact; manifest/SW version + cache constants agree; no fetch outside allowlist; no native dialogs in `v2/`.

---

## 6. Data & compatibility contract

### 6.1 IndexedDB — `PolyglotDB` v5, unchanged

| Store | keyPath (auto id) | Indexes | v2 use |
|---|---|---|---|
| characters | id | name, created_at | full |
| personas | id | name, is_default | full |
| chats | id | character_id, updated_at | full (`active_leaf_id`; `stages` field preserved untouched) |
| messages | id | chat_id, chat_time [chat_id,timestamp], swipe_group_id | full (`parent_id`, `swipe_group_id`, `swipe_active`, `reasoning_content`) |
| lorebooks | id | character_id | full |
| presets | id | name | full |
| providers | id | name | full |
| regex_rules | id | character_id | full |
| stages | id | key (unique) | **untouched / not shown** |
| chat_stage_state | id | chat_id, chat_stage [chat_id, stage_key] unique | **untouched / not shown** |
| minigames | id | key (unique), author | **untouched / not shown** |

No DB version bump, no migration, no new object stores, no new fields added to stored rows (chat pins live in localStorage). `deleteChat` still removes its `chat_stage_state` rows (via `db.js`); `deleteCharacter` still cascades chats/messages/lorebooks/regex rules. `seedIfEmpty` + `seedStagesIfEmpty` keep seeding exactly as v1. `openDB` blocked rejects loudly.

### 6.2 Vault — format v5, unchanged

- Export: `{app:"Polyglot", version:5, exported_at, tables:{characters, personas, chats, messages, lorebooks, presets, providers, regex_rules, stages, chat_stage_state, minigames}}`. Provider `api_key` blanked unless Include keys; preset `connection.api_key` blanked if present; minigame HTML sanitized via `sanitizeGameHtml` (existing `db.js` behavior). v2 exports the same 11 tables so a round-trip never drops v1 data.
- Import (replace): preflight + rollback snapshot (§4.4), then shared `importVaultFromJSON`. UI uses an in-app confirm sheet listing scale ("Replace library: 12 characters · 34 chats · 1,204 messages") and whether keys are included; report shows restored counts + `droppedGames`.
- Per-chat export: `{app:"Polyglot", kind:"chat", version:1, exported_at, character, chat, messages}`. Import: match character by name or create, mint new chat/message IDs, remap `parent_id` links, preserve `swipe_group_id`/`active_leaf_id` mapping exactly as v1 (`app.js:3124–3204`).

### 6.3 localStorage keys

| Key | Shape | v2 behavior |
|---|---|---|
| `polyglot.characterId`, `polyglot.chatId`, `polyglot.personaId`, `polyglot.presetId`, `polyglot.providerId` | string number / absent | shared read+write (same as v1) |
| `polyglot.toggles` | JSON `{stream, thought, haptic, motion, avatar}` | shared read+write, same defaults (motion defaults to `!prefers-reduced-motion`) |
| `polyglot.haptic` | `"on"` / `"off"` | legacy mirror kept in sync |
| `polyglot.theme` | `polyglot/agnai/amoled/light/custom` (+ v2 `"system"`) | shared read; v2 may write `system` (v1 maps unknown → polyglot, harmless) |
| `polyglot.themeVars` | JSON `{bg,bg2,panel,ink,muted,line,accent,action,dialogue}` | written on every theme apply like v1 |
| `polyglot.detailChar` | string number | read/written when opening detail (v1 compat) |
| `polyglot.view` | v1 view name | **read-only in v2** (v1 keeps its last tab); v2 stores its own tab below |
| `polyglot.v2.tab` | `home/chars/chat/library/settings` | v2 only |
| `polyglot.v2.libraryTab` | `presets/books/regex` | v2 only |
| `polyglot.v2.pins` | JSON array of chat ids | v2 only |
| `polyglot.v2.solid` | `"1"` / `"0"` | Solid surfaces |
| `polyglot.v2.privacy` | `"1"` / `"0"` (default `"1"`) | privacy shield |
| `polyglot.v2.lastExport` | ISO timestamp | backup reminder |
| `polyglot.v2.composerDrafts` | JSON `{ [chatId]: string }` capped 20 | unsent text recovery |

v2 never deletes unknown keys. Theme names/values and selection keys stay fully interoperable with v1.

---

## 7. Coexistence, preview & promotion

### 7.1 Layout

```
/                    v1.9.8 (live; only sw.js scope guard + version bump)
/v2/                 v2 preview (becomes root at promotion)
docs/V2_PLAN.md      this plan
tools/v2-*.test.mjs  new tests
```

- Preview URL: `https://abbxx292901921.github.io/polyglot/v2/`; Style Lab at `/polyglot/v2/?lab=1`.
- Same origin ⇒ same IndexedDB/localStorage as v1: v2 opens your real library (great for parity testing). Guardrail: take a vault export before first v2 use; v2 writes only v1-shaped records and same schema v5. Rollback is instant: v1.9.8 keeps working on the same data at any time (no migration ever runs).
- First v2 preview load shows a one-time notice bar inside the app: "Experimental v2 preview — using your existing library. Export a vault first." with Export / Dismiss (stored in session only).
- v2 imports shared core via `../js/*.js`; its SW precaches those same-origin URLs under its own cache. v2's version strings live in `v2/js/version.js` so `js/config.js` stays consistent for v1.

### 7.2 Required v1.9.8 guard before v2 preview deploys

Current root `sw.js` caches **every same-origin navigation** under `./index.html` (`sw.js:87–101`). Opening `/polyglot/v2/` would overwrite v1's cached offline shell with v2 HTML, breaking v1 offline. Fix in v1.9.8 (small, tested):
- Only cache navigation responses into `./index.html` when the navigation pathname equals the root scope path (`new URL("./", self.registration.scope).pathname`).
- Skip cache reads/writes entirely for URLs under the v2 preview prefix (`new URL("./v2/", self.registration.scope).pathname`) so v2 assets never enter v1's cache; the network serves them until v2's own SW takes over.
- Bump version in the three required places (`js/config.js` `APP_VERSION` + `CACHE_NAME`, `sw.js` `CACHE`, `index.html` `#ver`) → v1.9.8; run full v1 checklist; verify both offline shells after deploy.

### 7.3 Promotion (M5)

When the parity checklist is green on a real iPhone and v2 has been the daily driver for a few days: move v2 files to root URLs (or swap `index.html`/`sw.js`/`manifest.json` and keep `js/` core paths), bump `APP_VERSION`/`CACHE` to `2.0.0`, update `AGENTS.md` (file map, rules, v2 changelog), tag v1 (`v1.9.8`) and optionally keep a static `/v1/` copy for one release. Verify the SW handoff on Pages: old v1 cache deleted on activate, update banner prompts reload, icon/live URL unchanged. Update this doc's status.

---

## 8. Milestones (each ends with tests green + your review on a real iPhone where noted)

### M0 — Guard, foundation & Style Lab
- Ship **v1.9.8 SW guard** (§7.2) and verify v1 offline shell first.
- Extract `js/rich-render.js` and `js/chat-tree.js` (+ tests); v1 delegates/re-exports; v1 tests stay green.
- Create `v2/` scaffold: `index.html` (CSP, sprite, tab bar, hosts), 5 CSS files (full tokens/themes/derived colors + components chrome), `version.js`, `main.js`, `dom.js`, `store.js`, `repo.js` skeleton, `router.js` (tabs + stacks + history), `theme.js` (incl. System), `palette.js`, `dialogs.js`, `keyboard.js`, `privacy.js`, `sw-register.js`, `manifest.json`, `sw.js`.
- Boot sequence: wire chrome/router/dialog hosts **before** any await; hydrate repo; global error handling; SW registered after load like v1 fix.
- **Style Lab** (`?lab=1`): real tokens + live component gallery — tab bar, glass header, composer (simulated streaming), message groups/bubbles/variants/thought chip, character cover + monogram + palette extraction, buttons/fields/chips, sheet/action sheet/alert/toast, theme switcher (incl. System + custom), Solid/Calm toggles. Also working Settings → toggles/theme writing v1 keys.
- Tests: `tools/v2-boot.test.mjs` (stubs, asserts listeners wired synchronously before IDB resolves, seeds land, zero errors), static guards, `rich-render`/`chat-tree` tests.
- **Review gate:** you open `/polyglot/v2/?lab=1` on your iPhone (Safari + Home Screen) and react to the look/feel before feature work.

### M1 — Chat daily driver
- `repo` message/chat ops via `chat-tree` plans; `context.js` (golden-tested vs v1 assembly); `generation.js` (send/regenerate/retryFromUser/continue/impersonate/stop, pending indicator, background reconcile); `api-client` `onResponse` diagnostics hook.
- Chat view: persistent pane, keyed rows, grouping, avatars/backgrounds, thought chip, streaming, composer + keyboard + drafts, follow-bottom + jump pill, long-chat chunking, inline edit, delete, copy, swipe variants + pager, branch from here, branch bar + sibling switcher, graph sheet, chats sheet, auto-title, starter picker, offline echo, error + Retry, context meter, persona chip, chat pin.
- **Review gate:** hold a real multi-turn conversation on the NVIDIA relay + one other provider on your iPhone in Safari and Home Screen: keyboard, streaming, Stop, branches, reload persistence, background-mid-stream recovery.

### M2 — Home, Characters, Personas & Search
- Home (Continue hero, favorites shelf, recents + pins, search entry, onboarding), Characters cover shelf (search/sort/fav), detail hero page (+View Transition morph), character editor (avatar, fields, alternates, lore), card import single/multi + report, delete cascade, Personas sheet/form, conversation search (debounced, cancellable, snippets).
- **Exit:** import your card, edit it, start chats, search past messages; parity with v1 character/persona behavior.

### M3 — Library, Presets/Providers, Data & Settings
- Books (list/filter/editor/import/export), Regex (CRUD/test/import/export), Presets & Providers (draft editors, active setup card, model picker + metadata + capability note, fetch/test, use-in-preset, thinking modes, prompt templates, ST/JSON preset import, one-tap OpenRouter/Gemini, legacy migration, keep-one guards), Settings full-screen page + all sub-pages, welcome sheet, vault export/import (preflight + rollback), chat export/import, Forget keys, storage/diagnostics, install hint.
- **Review gate:** open your existing v1 profile in v2: presets/providers/models/keys intact; payload parity tests; vault round-trip v1 → v2 → v1 preserves all 11 tables; full parity checklist complete.

### M4 — iOS hardening, polish & sign-off
- Privacy shield, BroadcastChannel sync + lifecycle reconcile, search/generation cancellation, palette/avatar LRU budgets, long-press/swipe touch tuning, VoiceOver + Dynamic Type + contrast audit, zero-console-error/CSP audit, airplane-mode and background tests, performance budget measurements, full static guards, final bug list burn-down.
- **Exit:** all automated tests green, parity checklist 100%, manual iOS matrix (§11.3) signed off, no known P0/P1 on iPhone.

### M5 — Promote
- Root promotion, v2.0.0 version bump across `v2/js/version.js` + `js/config.js` + root `sw.js` + `index.html`, SW cache handoff verified on Pages, `AGENTS.md` updated (file map, rules, changelog), v1 tagged, docs updated.

---

## 9. Parity checklist (v2.0)

### Chat
- [ ] Send: user msg saved before request, placeholder shown, live streaming, final saved with reasoning, leaf advanced
- [ ] Stop: aborts request, placeholder removed, "Stopped" notice, no partial saved
- [ ] Offline echo fallback when no model configured (send/continue/impersonate texts preserved)
- [ ] Error notice with message + Retry; diagnostics logged; user message preserved
- [ ] Pending indicator: "Waiting for upstream… Ns" after 700ms, hint after 30s, clears on first data/finish; silent tab recovery on resume
- [ ] Thought chip: streaming expands, auto-collapses on finish, reopen remembers state; toggle hides; stored `reasoning_content` shown on reopen
- [ ] Regenerate creates variant in same swipe group; anchored on active variant
- [ ] Retry from user message reuses next assistant group when present
- [ ] Continue appends to last assistant (seed visible while streaming) or generates when last is user
- [ ] Impersonate streams as user with steering prompt; saves as user msg; disabled during generation
- [ ] Inline edit user/assistant; persists only on Save; Escape cancels
- [ ] Delete message: confirm sheet; children re-parented; leaf moves; empty chat shows `first_mes` fallback
- [ ] Copy via clipboard API + fallback; toast confirmation
- [ ] Swipe variants: ◀ ▶ buttons, `n/m` pager, horizontal swipe gesture, group resolved against all rows
- [ ] Branch from here: active leaf set, composer focused, next send creates new branch
- [ ] Branch bar: avatar/name/title, off-branch count banner, nearest-fork sibling switcher, Graph button
- [ ] Graph sheet: tidy tree, live path, current leaf, preview, tap-to-jump, fork, collapse, rotate, reset, pan/zoom/pinch, Calm stops animation
- [ ] Follow-bottom: pinned near bottom, releases when scrolled up, jump pill re-arms; completion doesn't yank; parked pane survives tab switches
- [ ] Long chat renders last 60; "Load earlier messages" prepends preserving position
- [ ] Chat header + placeholder + auto-title from first user text (same rule as v1)
- [ ] Starter picker for >1 alternate greeting; new chat default greeting
- [ ] Avatar modes off/header/background/both; background refuses non data/blob URLs; scrim follows theme + tint
- [ ] Auto-select recent chat for a character; chat opens in Chat tab
- [ ] Composer: Enter sends, Shift+Enter newline, IME guarded; autogrow; persona chip; drafts persist across reload; disabled while generating
- [ ] Chats sheet: list/search/switch/new chat; pinned chats marked
- [ ] Context meter fills from estimate; breakdown sheet tokens; updates on model/preset/character change
- [ ] Two-tab sync: message saved in tab A appears in tab B (invalidate + refresh if clean)
- [ ] Long-press and `⋯` action sheet expose all message actions

### Characters, personas & home
- [ ] Home Continue hero picks most recent/pinned chat; resumes correctly
- [ ] Favorites shelf + recent grid (pinned first) + contextual onboarding + empty art
- [ ] Conversation search across titles/messages, snippets with highlight, jump to chat
- [ ] Cover shelf: avatar or monogram mesh art, search debounced, sort modified/name/favorites, favorite toggle
- [ ] Detail hero: stats, chats list with open/delete, New chat, Edit, menu favorite/delete; hero View Transition on Safari 18+ with fallback
- [ ] Character editor: avatar set (512px), name, description, personality, scenario, first message, examples, system prompt
- [ ] Alternates list add/edit/remove/reorder; lore entries add/edit/remove (keys, content, enabled, order)
- [ ] Import single/multiple PNG/JSON cards, name-conflict handling as v1, report sheet, auto lorebook as v1
- [ ] Delete character cascades chats/messages/lorebooks/regex after confirm with counts
- [ ] Personas: list, default star, create/edit, delete guard, selection persisted; prompt injection identical
- [ ] Seeding (`seedIfEmpty`) + legacy preset migration run at boot

### Memory books
- [ ] Character filter (all/shared/as v1), create/edit/delete confirm
- [ ] Entry editor keys/content/enabled/order
- [ ] Book JSON import + export (same shape)
- [ ] Lore scan + injection identical to v1 via prompt-engine
- [ ] Character-linked vs shared book attach behavior same as v1

### Presets & providers
- [ ] Provider CRUD keep-at-least-one guard; draft based — switching rows never writes
- [ ] Provider form: name, base URL, key password + show/hide, reverse proxy toggle + proxy URL; key never logged
- [ ] Fetch models uses unsaved form values; searchable picker; metadata line; sampler capability note; model datalist
- [ ] Test connection status line
- [ ] One-tap OpenRouter + Gemini: reuse rules and sampler overrides preserved
- [ ] "Use in preset" updates preset draft (`model`, `model_meta`) and marks dirty
- [ ] Preset CRUD keep-one guard, filter, cards, dirty dot, Save/Discard, unsaved-changes prompt on leave
- [ ] Editor tabs General/Prompt/Memory/Samplers/Toggles with all fields + `config.js` defaults
- [ ] Thinking mode off/effort/budget/kwargs/custom; options follow model descriptor; bounds; JSON validation; agentic format
- [ ] Fetch thinking modes (proxy/docs → catalog fallback note); descriptor source status
- [ ] Prompt library template selector + blurb + Use template → draft; Save persists
- [ ] Preset JSON import validation + errors; SillyTavern detection/conversion/status incl. truncated JSON hint
- [ ] Active setup label in Library and Home
- [ ] `buildPayload` parity with v1 for same stored records (test)

### Regex
- [ ] List CRUD, enabled toggle, global/per-character scope, prompt/display/both
- [ ] Pattern/flags compile validation; replace behavior via `regex-engine`
- [ ] Test drive prompt/display path live output
- [ ] JSON import/export same shape; delete confirm
- [ ] Prompt rules rewrite outgoing messages after context build; display rules pre-`renderRich` (escape-first order); live stream stays raw until final
- [ ] Rule cache invalidated on every mutation

### Data, vault & chat import/export
- [ ] Vault export `polyglot-vault-YYYY-MM-DD.json`; keys stripped by default + toggle; status; last-export date stored
- [ ] Vault import: confirm sheet with counts; preflight; rollback on failure; clears+writes all tables; dropped-games reported; selection fixed
- [ ] Export includes untouched stages/chat_stage_state/minigames tables (validated/sanitized)
- [ ] Per-chat export/import: character match/create, fresh IDs, parent remap, leaf/active chain per v1
- [ ] Forget all API keys blanks every stored key after confirm; toast
- [ ] Errors shown in-app, never alerts

### Appearance & settings
- [ ] Themes: System (live OS follow), Polyglot Dark, Agnai Brown, AMOLED, Paper Light, Custom
- [ ] Custom 6 pickers + live preview; derived tokens readable in light themes
- [ ] `theme-color` matches active theme
- [ ] Toggles stream/thought/haptic/motion/avatar — same keys/defaults
- [ ] Solid surfaces removes blur; Privacy shield on by default; Calm stops all animation
- [ ] Settings full-screen grouped page + sub-pages with back stack; gear on Home/Characters/Library; Diagnostics list/copy/export/clear
- [ ] Update banner on new SW; reload; offline shell; never caches API/POST
- [ ] First-run welcome sheet dismissible; experimental-preview notice with Export button

### iOS / accessibility
- [ ] Safe areas portrait + landscape on header/tab bar/composer/sheets
- [ ] Keyboard: composer above keyboard in Safari + standalone; tab bar hides; transcript not hidden; no jump when unpinned; rotation while focused
- [ ] 16px inputs (no focus zoom); pinch zoom allowed; `touch-action: manipulation` controls
- [ ] 44pt targets; actions reachable without hover; long-press + `⋯`
- [ ] Momentum scroll contained; no body rubber-band
- [ ] Calm / reduced-motion: no transitions/view transitions/graph animation
- [ ] Dynamic Type/large text: no clipped essential labels/controls; layouts wrap
- [ ] VoiceOver: landmarks, labels, modal dialogs, dedicated status/toast live regions only (not transcript)
- [ ] PWA: manifest/icons, standalone launch, Home Screen update banner, Add-to-Home-Screen hint on iOS Safari
- [ ] Airplane mode: shell + library + history open; helpful inline error on send; offline echo works
- [ ] Background mid-stream: error + Retry, no stuck generating state; privacy shield hides snapshot
- [ ] `storage.persist()` requested; status shown
- [ ] Touch: swipe variants vs vertical scroll; sheet swipe-dismiss only from grabber; cover shelf 60fps

### Security / hardening
- [ ] Only `rich-render.js` returns HTML from untrusted data; escape-first preserved; `noopener noreferrer`; font color allowlist tested
- [ ] Zero `window.prompt/confirm/alert` anywhere in `v2/`
- [ ] Strict CSP meta present; zero violations in console on boot + core flows
- [ ] No inline style attributes; all CSSOM writes allowed
- [ ] Sentinel key test: fake key absent from diagnostics, toasts, default export, DOM outside password input
- [ ] Vault preflight/rollback: bad table rejected before clear; mid-write failure restores snapshot; bad minigame dropped; oversize rejected
- [ ] No eval/new Function/remote scripts/fonts; SW asset list matches actual imports; v1.9.8 + v2 cache scopes guarded
- [ ] IDB blocked/quota errors show actionable messages
- [ ] Shell wired before awaits; global errors surface in diagnostics + banner
- [ ] BroadcastChannel messages validated; storage keys allowlisted in test
- [ ] `stages.js`, `supervisor.js`, `game-frame.js` not imported or precached by v2

---

## 10. v1 → v2 source map (for faithful porting)

| Feature to port | v1 location (`js/app.js` unless noted) |
|---|---|
| Renderer/live renderer/escapeHtml | 270–450 (→ `js/rich-render.js`) |
| Regex cache + display/prompt application | 495–538 |
| Message tree, branch bar, graph | 798–1795 (pure parts → `js/chat-tree.js`) |
| Library drawer → sheets/chat sheet | 1796–1941 |
| Preset/provider editors, model picker, fetch/test, one-tap presets | 1942–2514 |
| Diagnostics panel | 2515–2529 |
| Context build + generation flows (drop stage hooks) | 2530–3034 |
| Vault export/import, per-chat export/import, preset/book import | 3035–3329 |
| Persona/character editors, card import, alt greetings, lore entries | 3330–3680 |
| Shell plumbing: autogrow, drawers, keyboard, SW register, diag copy | 3681–3786 |
| Router + views: home/chars/detail/presets/books + book editor | 3787–4464 |
| Regex view + test drive + import | 4465–4680 |
| Theme + derived color helpers | 6456–6558 |
| Boot/seeding/wiring (included features only) | 6560–7234 (minus Forge/Stages/Games wiring) |
| Config defaults, prompt templates, themes, provider presets | `js/config.js` |

Keep v1 files on disk through M4; do not edit v1 except the v1.9.8 SW guard in M0. New v2-only pieces (no v1 source): Home Continue card, Character covers/hero/palette, conversation search, pins, context meter, privacy shield, chats sheet, Style Lab.

---

## 11. Testing & verification

### 11.1 Existing tests must stay green (run before every milestone commit)
- Module-goal parse of `sw.js` + every `js/*.js` + every `v2/js/**/*.js` + `v2/sw.js` (stage copies with `{"type":"module"}` + `node --check`), plus boot tests.
- `node tools/boot.test.mjs` → INIT_OK / NO_REJECTIONS / BOOT_CLEAN.
- `node tools/db-migrate.test.mjs` (24), `minigame.test.mjs` (171), `frame.test.mjs` (67), `forge-game.test.mjs` (33), `model-catalog.test.mjs`, `nonstream.test.mjs`, `gemini-st.test.mjs`, `thought-strip.test.mjs`.
- `node tools/stream-equiv.test.mjs` → 0 failures (repoint to `rich-render.js` or v1 re-export).

### 11.2 New tests
- `tools/rich-render.test.mjs` — extraction equivalence + hostile corpus XSS + link rel + font-color allowlist + streaming/full equality.
- `tools/chat-tree.test.mjs` — `groupRows`/`branchSiblings` parity fixtures; plans for leaf switch, sibling switch, delete repair, retryFromUser; swipe group rules.
- `tools/context-golden.test.mjs` — `context.js` against fake repo fixtures; output matches v1 assembly for chars/persona/lore/note/prefill/reasoning style/macros/prompt regex/budget; estimateUsage breakdown sums correctly.
- `tools/payload-parity.test.mjs` — same provider/preset fixtures produce identical `buildPayload` JSON as v1.
- `tools/dialogs.test.mjs` — promise resolution, cancel/Escape/backdrop, focus restore, validation errors (DOM stub).
- `tools/v2-store-repo.test.mjs` — drafts (dirty, discard, no write on switch), per-domain invalidation, selection keys, BroadcastChannel validation, vault preflight/rollback with fake IDB, search feed results/cancellation.
- `tools/v2-boot.test.mjs` — real v2 `main.js` with DOM + IDB stubs: listeners wired synchronously before IDB resolves; seeds land; zero console errors; no native dialogs; palette fallback deterministic.
- `tools/v2-guards.test.mjs` — static scan: forbidden native dialogs/eval; HTML sinks allowlist; CSP meta exact; no `*/` in block comments; manifest/SW version consistency; SW asset list vs imported modules; fetch allowlist; no v2 import of excluded modules; storage key allowlist; relative imports resolve.
- `tools/palette.test.mjs` — deterministic monogram palettes; injected pixel sampler; cache keying.
- `tools/key-leak.test.mjs` — sentinel key never appears in diagnostics/export-default/toast/error strings.

### 11.3 Manual iOS matrix (M4 sign-off)
Devices: iPhone (current iOS Safari + Add to Home Screen standalone), plus an older iOS 17/18 device or simulator where available. Viewports 360×740, 390×844, 430×932; iPad width spot-check (column max-width, no stretched chat).
- **Style Lab review (M0):** visual/feel sign-off before features.
- Keyboard: focus composer open/close, rotate while open, hardware Enter/Shift+Enter, sheets with keyboard.
- Streaming: long reply on slow NVIDIA model (pending indicator, Stop), thought chip, branch mid-stream, background app mid-stream → resume.
- Touch: swipe variants vs vertical scroll, long-press sheet, sheet swipe-dismiss, back button pops pushed pages, Android hardware back if available.
- PWA: install, standalone launch, offline cold start, update banner after push, cache names in devtools, zero CSP/CORS console errors except provider failures.
- Data: vault round-trip v1↔v2 both directions, per-chat import, PNG+JSON card import, regex prompt/display, theme/toggles shared with v1, privacy shield snapshot check.

### 11.4 Performance budgets (measured in M4)
- Shell wired before IndexedDB resolves; first interactive < 1.0s cached load on iPhone.
- JS ≤ ~120 KB, CSS ≤ ~35 KB gzip (verify gzip sizes).
- Streaming: main-thread JS ≤ ~1ms/frame typical; no long task > 50 ms on send/finalize.
- Tab switch: no full-table re-read unless domain invalid; < 16ms script work for cached views.
- Memory: avatar object URLs bounded (LRU), revoked on eviction/unmount; transcript DOM ≤ ~250 rows after load-earlier; palette cache bounded.
- Visual stability: zero layout shift on send/receive/tab switch; 60 fps cover shelf scroll.

---

## 12. Risks & mitigations

| Risk | Mitigation |
|---|---|
| Shared origin: v2 preview writes to live DB | Same v5 shapes, no new fields, pinned chats in localStorage; first-run export notice; preflight/snapshot import; instant rollback to v1 |
| Root SW poisons v1 offline shell at `/v2/` | v1.9.8 guard shipped in M0 first (§7.2) |
| Both SWs on same origin | Different scopes (`/polyglot/` vs `/polyglot/v2/`); v1 ignores `/v2/`; v2 cache under own name; promotion bumps root |
| Prompt drift from v1 | `context.js` golden test; no stage/minigame blocks by scope; diagnostics + probes |
| Visual ambition hurts iPhone perf (blur, canvas, palette) | Blur only fixed chrome; Solid toggle; palette idle/cached; animations transform/opacity only; budgets in §11.4; device review at M0/M1 |
| Hero View Transition jank/unsupported | Feature-detected; plain push fallback always shipped |
| iOS quirks (keyboard/scroll/selection) | Device-first checks every milestone; long-press respects text selection; `pan-y` swipes; restore focus/selection |
| Regex extraction/refactor breaks v1 tests | v1 re-exports preserved; stream-equiv + boot tests run every M0 commit before push |
| Scope creep back to Forge/Stages/Games | Explicitly out; modules never imported/precached; data untouched via shared db/vault |
| CSP breaks a feature | CSP enforced from M0 in Style Lab; fix code (CSSOM) never loosen policy |
| Palette extraction reads hostile image | Only same-origin data/blob avatar URLs from character record; 24×24 canvas local; no network |

---

## 13. Decisions locked in this revision

1. **No build step, zero runtime dependencies** — vanilla ES modules + hand-written CSS, JSDoc types only.
2. **iOS 17+ baseline**, iPhone-first polish, Safari 18/26 enhancements feature-detected; Solid surfaces in-app toggle (since `prefers-reduced-transparency` isn't in Safari).
3. **Navigation:** 4-tab floating bottom bar (Home / Characters / Chat / Library) + per-tab push stacks; Settings full-screen grouped page; Sheets/alerts/action sheets built on `<dialog>`; no native dialogs.
4. **Regex scripts and the chat graph stay** in v2.0. Forge, Stages, Games stay cut (data preserved and carried through vaults).
5. **New features confirmed in scope:** conversation search, pinned chats, context meter, persona quick-chip, privacy shield, System theme, Solid surfaces, Forget all API keys, first-run welcome, Style Lab preview.
6. **Preview at `/polyglot/v2/`** on `main`, with v1.9.8 SW guard shipped first; promotion at M5 after parity + iPhone sign-off.
7. **Review gates:** you review the Style Lab (M0), Chat on iPhone (M1), and full parity + payload/vault round-trip (M3) before hardening/promotion.
