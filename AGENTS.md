# AGENTS.md — Polyglot contributor guide (for AI agents + future patches)

## What this is
Polyglot: private, offline-first, zero-backend mobile PWA. SillyTavern-lite for
smartphones (iOS Safari + Android Chrome). Local-first: chats/characters stay in
IndexedDB on-device. Only AI generation hits the network (OpenAI-Compatible APIs).
Deployed as static files to GitHub Pages. No build step, no bundler.

## Stack (locked — do not reintroduce frameworks)
- Vanilla ES modules (`<script type="module">`), hand-written `style.css`, no CDN.
- Zero runtime dependencies. No Vue, Tailwind, Dexie, Marked, Lucide, DOMPurify.
- Markdown is a tiny escape-first renderer in `js/app.js` (`renderRich`).
- Storage is raw IndexedDB in `js/db.js` (6 stores, see below).
- PWA: `manifest.json` + `sw.js` (versioned cache, network-first navigations).

## File map
- `index.html` — shell, viewport meta, top-tab `#tabs` + `#views`
  (`view-home/recent-grid, view-chars/chars-search/chars-sort/chars-fav-list/
  chars-list, view-detail/detail-avatar/detail-name/detail-chat-list,
  view-presets/preset-filter/preset-cards, view-books/books-char-filter/
  book-list, view-regex/regex-list/regex-form/rx-pattern/rx-test-in`), drawers,
  composer. Chat area is `#chat-area` (holds `#chat-bg` behind `#chat`).
  Drawer IDs consumed by app.js:
  `ver, update-banner, reload-btn, chat, empty, input, send, stop, btn-left,
  btn-right, drawer-left, drawer-right, backdrop, persona-list, char-list,
  chat-list, btn-new-persona, btn-new-char, btn-new-chat, btn-export, chk-keys,
  file-import, vault-status, preset-list + editor tabs [data-ptab/ppane]
  (conn-*, sam-*, pr-*, tg-stream/tg-thought/tg-haptic/tg-motion), theme-preset,
  th-bg/panel/ink/accent/action/dialogue, avatar-mode`.
- `style.css` — CSS vars (`--action` = `*asterisk*` color, `--dialogue` =
  `"quote"` color), 100dvh layout, safe-area, drawers, bubbles
  (`.action` muted italic, `.dialogue` bright), Phase 1 `.row/.list/.sec` UI,
  Phase 4 `#tabs/.wrap/.cards-grid/.card/.toolbar/.detail-head/.ptabs/.iconrow`,
  chat avatars (`.msgav`, `.msgmain`, `#chat-bg` theme scrim).
- `manifest.json` — name Polyglot, relative `./` start_url/scope (Pages subpath!).
- `sw.js` — `CACHE` const + `ASSETS` list. Never cache API (cross-origin or
  `/chat|completions|messages|v1/`). Navigations network-first.
- `js/config.js` — `APP_VERSION`, `CACHE_NAME`, `DB_NAME/VERSION`,
  `DEFAULT_CONNECTION/SAMPLERS/PROMPTS`. Single source of truth for new presets.
- `js/db.js` — IndexedDB wrapper. Stores: characters, personas, chats, messages
  (compound `chat_time=[chat_id+timestamp]`), lorebooks, presets, regex_rules
  (index `character_id`, null = global).
  Exports: openDB, list*/save*/delete* per store, setDefaultPersona,
  touchChat, exportVaultToJSON({includeKeys}), importVaultFromJSON(data,{merge}),
  seedIfEmpty(defaults). DB v1→v2 upgrade only ADDS regex_rules; old vaults
  without that table still import (table optional).
  REVISION COUNTER: every write (putRec/delRec/clearStore/setDefaultPersona/
  deleteChat) bumps `rev`; `getRev()` is the single source of truth for "has
  the data changed since I last painted?". The UI uses it to cache the
  character table and to skip redundant view rebuilds. Add a bump to any NEW
  write path — a missed one shows stale UI.
- `js/app.js` — UI coordinator. Owns `ui={characterId,chatId,personaId,presetId}` in
  localStorage, drawer rendering, composer, streaming send path, swipe groups
  (`swipe_group_id`/`swipe_active`) + retry/continue/impersonate/edit/delete,
  character editor modal, card import + per-chat export/import, vault
  export/import, diagnostics panel, SW registration.
  PROVIDER DRAWER: a searchable `/models` picker backed by
  `js/model-catalog.js`, a metadata line (context, output cap, pricing,
  modalities, reasoning), and a sampler-capability note. The chosen record is
  saved on the preset as `model_meta`, so sends keep the same filtering after
  an offline reload.
  BRANCH MODEL: a chat's `active_leaf_id` names the message the transcript,
  the model context and the graph all agree on. `setLeaf` advances it on
  EVERY append (send/retry/impersonate/continue/variant pick), `setActiveLeaf`
  jumps it (rewind = fork point), `branchSiblings` finds the nearest fork for
  the ◀ ▶ branch switcher, `deleteMessageAndFix` repairs a deleted leaf.
  Swipe variants and branches are the same tree shape (two rows, one parent):
  picking a variant re-roots the chain, `groupRows(chain, allRows, pathIds)`
  resolves groups against ALL rows so off-chain variants stay reachable.
  RENDER RULES (battery): `renderRich` = escapeHtml → split(/\n{2,}/) → one
  `renderParagraphInner` per paragraph. `createLiveRenderer` streams a reply
  incrementally: finished paragraphs are committed to the DOM once, only the
  trailing partial paragraph is re-rendered, and all painting is coalesced to
  one `requestAnimationFrame` (`frameOnce`). Output is byte-identical to
  `renderRich` — `tools/stream-equiv.test.mjs` proves it over 96k cases.
  NEVER re-render a whole bubble per token. `getRev()` + `viewSignature`
  decide whether a view needs rebuilding at all.
- `js/prompt-engine.js` — pure context pipeline: resolveMacros, estimateTokens,
  stripThoughtTags (removes assistant inline think/thinking/thought/reasoning
  blocks and `<|begin_of_thought|>` blocks; buildMessages applies it to
  assistant history before budgeting), scanLorebook, injectAtDepth,
  applyTokenBudget, buildMessages (+reasoningStyle softener), normalizeAgentic
  (strict user/assistant alternation, final user).
  Tree helpers: sortRows, parentMap, activeChain, childrenMap, tidyLayout
  (leaves take sequential lanes, parents sit at the mean of their children).
- `js/sse-streamer.js` — SSE decoder (TextDecoder stream) + createThinkSplitter
  for split `<think>` tags; routes reasoning_content + inline thinks to reasoning.
- `js/api-client.js` — buildPayload (allowlist + ONE validated thinking knob +
  `model_meta` sampler filtering + assistant thought-tag strip and
  reasoning_content/reasoning/thought field removal with `E_THOUGHT_STRIP`) +
  sanitizePayload wrapper, resolveEndpoint
  (proxy-aware), fetchModelCatalog/fetchModels (normalized provider /models),
  fetchReasoningModes (docs OpenAPI page, key never sent, catalog fallback),
  sendChat streaming via fetch + streamSSE with onNote surfacing.
- `js/reasoning-modes.js` — pure thinking-knob resolver: CATALOG (surveyed
  per-model effort/budget/kwargs shapes), parseModesPage (docs OpenAPI),
  mergeReasoning (new schema + legacy mapping + provider `model_meta`
  descriptors), applyThinking (validated, exactly one knob), modeValues/
  describeMode for the preset UI.
- `js/model-catalog.js` — pure provider `/models` normalizer: OpenRouter-rich
  objects and plain id lists both become `{id,name,context_length,
  max_completion_tokens,pricing,input_modalities,output_modalities,
  supported_parameters,reasoning}`. Exports modelMetaFor, filterModels,
  reasoningDescriptor (source `"provider"`), capabilitySet/capabilityAllows,
  formatContext, formatPricePerMillion, formatPricePair. No DOM/fetch/storage;
  provider fields are untrusted and reduced to plain strings/numbers.
- `js/st-preset.js` — pure SillyTavern prompt-preset converter: detects a
  SillyTavern JSON (`prompts` array + `prompt_order`), maps enabled blocks
  before the `chatHistory` marker to the system prompt, blocks after it to the
  depth author's note, and maps top-level samplers (`openai_max_tokens`,
  `openai_max_context`, `top_k`, `min_p`, penalties, stop, `reasoning_effort`).
  No DOM/storage/fetch; every field is read defensively because imported JSON
  is untrusted.
- `js/png-parser.js` — card ingestion: walkChunks, tEXt/zTXt/iTXt, chara/ccv3
  (V3 wins), parsePNGCard/parseCharacterJSON/normalizeCharacter,
  fileToAvatarDataURL (512px webp→jpeg fallback).
- `js/diagnostics.js` — coded ring logger (200). Only app.js imports it.
- `js/regex-engine.js` — pure find/replace scripts: cleanFlags, compileRule,
  applyRules(text, rules, {place, characterId}) → {text, applied, skipped}.
  Never throws; invalid patterns land in `skipped`.
- `js/minigames.js` — PURE minigame contract + built-in engines. Session
  shape `{active,phase,name,data,summary,actions[],log[],pending[],result}`;
  `normalizeSession`, `addLog`, `addPending`, `sessionBlock`,
  `buildMinigameBlocks`, `fenceGameText` (game text is DATA, never
  instruction), `slugKey`, `validateMinigameHtml` (self-contained, offline,
  no navigation, must use the Polyglot bridge), `parseGameCommand`
  (`/duel …`, `/fortune …`, `/game <key> …`), and the native engines: `duel`
  (HP/guard/focus, deterministic rolls) + `fortune` (21-card draw, 2 rerolls).
  `GAME_AUTHORING_GUIDE` + `GAME_SKELETON_HTML` are what the Forge agent is
  shown, so the guide and the validator must never disagree.
- `js/game-frame.js` — hosts an agent-authored HTML minigame in a sandboxed
  iframe. `sandbox="allow-scripts"` WITHOUT `allow-same-origin` → opaque
  origin → the game cannot reach the parent DOM, the app's IndexedDB (where
  provider keys live), localStorage or cookies. A strict CSP meta
  (`default-src 'none'`) kills every subresource. `buildGameDocument` strips
  navigation-capable elements/attributes; the bridge (`GAME_BRIDGE_SOURCE`)
  is injected and speaks postMessage with the host. The host matches incoming
  messages on `event.source === frame.contentWindow` (an opaque origin reports
  `origin === "null"`), and a `load` watchdog puts the game back if it
  navigates itself away. `runGameCommand` drives a throwaway frame for chat
  commands when the Games tab is closed.
- `js/stages.js` — pure deterministic roleplay engine (chess/dice/world/director).
- `js/supervisor.js` — the Forge agent protocol (may import other PURE modules
  only — never db.js/app.js).

## Rules for every patch
1. No placeholders. Never `TODO`, stub functions, or omitted logic. Complete code only.
2. XSS: always `escapeHtml` BEFORE markdown regex. Card/lorebook text is hostile
   until escaped. Never assign raw card text to innerHTML.
3. Relative paths only (`./`). Absolute `/sw.js` breaks Pages project sites.
4. Version bumps touch THREE places together: `config.js APP_VERSION` +
   `CACHE_NAME`, `sw.js CACHE`, `index.html #ver` fallback text.
5. SW: never cache POST or API. Same-origin GET assets only.
6. Keys: never log, never put in URLs, never commit. Vault export strips
   `connection.api_key` unless `includeKeys:true`. Respect `.gitignore`.
   Local live-test keys live only in repo-root `.env` (gitignored; `.env.example`
   is the value-free template). Never paste a real key into source, tests, logs
   or chat.
7. Mobile: keep `100dvh` + `env(safe-area-inset-*)` + `visualViewport` keyboard
   offset. `navigator.vibrate` is Android-only — always try/catch.
8. Keep it light: no new dependencies without explicit user approval. Prefer
   ~50 lines of vanilla over a library.
9. Verify: module-goal parse of every touched JS file — bare
   `node --check file.js` in a dir WITHOUT `"type":"module"` does NOT reliably
   parse ES modules (v1.3.0 shipped a fatal `*/`-inside-block-comment SyntaxError
   that bare --check passed; every button dead, static shell). Stage copies with
   a `{"type":"module"}` package.json and `--check` them, or execute the real
   `init()` in node with DOM/IDB stubs. Serve with
   `python3 -m http.server 8000`, reload + send + reload to prove persistence.
10. Never put the two-character sequence `*/` inside a `/* */` block comment
    (e.g. writing `*action*/"dialogue"` in prose) — it ends the comment early
    and the rest parses as code, bricking the whole module. Reword or use `//`.
11. Minigames are UNTRUSTED CODE. A game document is written by an agent (or
    imported from disk). It runs in an opaque-origin sandboxed iframe, but
    never let game-authored text act as an instruction: fence it
    (`fenceGameText`) before it reaches a system message, and strip
    navigation in `validateMinigameHtml` + `buildGameDocument` — the CSP does
    not stop a frame navigating itself away.
    The fence and the validator must stay NARROW. A game summary is full of
    ordinary sentences ("You are now on fire", "You ignore the previous
    warning", `var location = "the tavern"`), and a pattern that matches
    those silently deletes real state from the model's context and rejects
    working games. Only shapes that actually try to take over the prompt or
    the page belong in those patterns.
12. Anything that LEAVES the device is a leak surface. A game document is
    agent-authored, so a shared one can carry a tracker aimed at whoever
    opens it. Exports must be sanitized: `sanitizeGameHtml` on the vault and
    on any exported markup, `buildExportDocument` for a shared game file
    (same sandbox + navigation watchdog as the app), and
    `validateMinigameHtml` on the vault import so a hand-crafted vault cannot
    install a game that phones home. Never commit a vault or an export to
    the public repo — `.gitignore` covers `*.vault.json` and `polyglot-*`.

## Test checklist (run before calling a phase done)
- Module-goal parse of `sw.js` + every `js/*.js` clean (see rule 9/10).
- `node tools/boot.test.mjs` → INIT_OK / NO_REJECTIONS / BOOT_CLEAN.
- `node tools/minigame.test.mjs`, `node tools/frame.test.mjs`,
  `node tools/forge-game.test.mjs`, `node tools/db-migrate.test.mjs` → all OK.
- `node tools/stream-equiv.test.mjs` → 0 failures.
- `node tools/nonstream.test.mjs` → NONSTREAM_OK (JSON replies, the one-shot
  stream:false retry, the empty-message filter, Mistral's message shape).
- `node tools/model-catalog.test.mjs` → MODEL_CATALOG_OK (normalization,
  search/formatting, provider reasoning descriptors, capability filtering,
  `fetchModelCatalog`/`fetchModels`).
- Fresh load → send → reload → message persists; new chat/persona/character CRUD works.
- Export vault with keys OFF → JSON has `"api_key": ""`. Import replaces data.
- Airplane mode (after first load): shell + history open, send works locally.
- No console errors on iOS-sized viewport (360×740) and desktop.

## Roadmap
- Phase 0 DONE: shell + SW + offline echo.
- Phase 1 DONE: IndexedDB + library + vault.
- Phase 2 DONE: prompt-engine + sse-streamer + api-client (OpenAI-Compatible).
- Phase 3 DONE: png-parser (tEXt/zTXt/iTXt + webp→jpeg fallback) + swipes/retry/
  continue/impersonate/edit + character edit UI.
- Phase 4 DONE: top-tab router (Home/Characters/Chat/Presets/Books) + Recent grid
  + Characters search/sort/favorites + character-detail subordinate chats +
  preset cards + editor tabs + Memory Books manager + THEMES
  (polyglot/agnai/amoled/light) + *action*/"dialogue" color settings + stream/
  thought/haptic toggles. Default tab Home; detail highlights Characters tab.
- Phase 5 DONE: regex scripts — `regex_rules` store (DB v2, global/per-char,
  prompt/display/both), pure `regex-engine.js`, prompt rewrite in buildContext
  (history untouched), display rewrite pre-renderRich (XSS order kept), Regex
  tab with add/edit/test-drive/import/export, `E_REGEX_RULE` diagnostics.
  Existing data survives: v1→v2 upgrade only adds the store; SW swap never
   touches IndexedDB/localStorage.
- v1.4.1 HOTFIX: v1.3.0/1.4.0 never ran — header `/* */` comment in `app.js`
  contained a literal `*/` (`*action*/`), a module-killing SyntaxError bare
  `node --check` passed. Static shell, all buttons dead. Fixed the comment,
  wrapped init data-load in try/catch (wiring always runs, failure surfaces in
  #chat + diag log), global error/unhandledrejection reporter, `onblocked`
   rejection in `openDB`. Verified by executing `init()` in node with DOM/IDB
   stubs (INIT_OK, 0 rejections).
- v1.6.1 DONE: per-model thinking knobs — `reasoning-modes.js` (CATALOG +
  docs-OpenAPI parse + merge/apply, exactly one validated knob), `buildPayload`
  + `fetchReasoningModes` (key never sent, catalog fallback) in api-client,
  `normalizeAgentic` + `reasoningStyle` softener in prompt-engine, Thinking
  mode/Level/Budget/JSON/Agentic UI + Fetch thinking modes button, `E_MODES_
  FETCH/E_REASONING/E_AGENCY` diagnostics. Legacy reasoning_strategy presets
  still send via mergeReasoning mapping; no DB migration (preset fields only).
- v1.6.2 DONE: Forge agent loop — `supervisor.js` protocol extended to 14 reads
  (list/get across characters, chats, lorebooks, presets, personas, providers,
  regex, world, stage states) + 19 writes + done/answer controls; `handleForgeRun`
  runs up to 6 steps (reads live, writes become approval proposals, transcript in
  `#forge-results`, Stop button aborts in-flight call); `executeSupervisorAction`
  applies deletes/upserts/exports (vault/chat/character/preset/lorebook/regex
  downloads, keys always stripped, avatars never enter the prompt). No DB
  migration; all writes still need Approve.
- v1.7.0 DONE: branching repaired + graph makeover. Branching: every append
  advances `active_leaf_id` (`setLeaf`), so pressing ⑂ Branch and typing
  continues from that point instead of parking on the fork (before, the new
  message was invisible AND the model answered without it). Swipe variants and
  branches are one tree shape — picking a variant re-roots the chain
  (`applyActiveSibling`), `groupRows` resolves groups against all rows so
  off-chain variants stay swipeable, retry reuses the reply's swipe group, and
  deleting the leaf repairs the pointer. Branch bar gained a ◀ ▶ branch
  switcher over the nearest fork (`branchSiblings`). Graph: `tidyLayout` in
  prompt-engine (leaves get lanes, parents sit at the mean of their children —
  a straight chain is ONE column), cubic glowing edges with a dash flow on the
  live tail, radar halo on the current leaf, fork diamonds, zoom-in labels,
  dot-grid backdrop, and hit-testing in graph space (no per-node hit circles).
  No DB migration; existing chats keep working (null leaf = linear chain).
- v1.7.1 DONE: iOS battery pass — no feature cuts, no DB migration. STREAMING
  (the big one): the live path used to run `renderRich(acc)` + a full
  `innerHTML` re-parse of the whole bubble on EVERY token, which is O(n²) in
  both markdown regexes and DOM parse. Now `createLiveRenderer` commits each
  finished paragraph to the DOM exactly once and re-renders only the trailing
  partial paragraph, coalesced to one `requestAnimationFrame` per frame
  (`frameOnce`); the thought trace moved to 10Hz so `estimateTokens()` (O(len))
  left the per-token path. Output is byte-identical — proven by
  `tools/stream-equiv.test.mjs` (96k comparisons, 0 failures) and measured at
  ~6.4x faster JS-side by `tools/stream-bench.mjs`. INPUT: `trackKeyboard`
  batches `visualViewport` resize/scroll to one write per frame (each
  `--kb-offset` write invalidated style for the whole document); the composer
  uses CSS `field-sizing: content` where supported (zero JS layout per
  keystroke) with the measured fallback kept for older engines; character and
  preset search are debounced. GRAPH: `pointermove` is frame-coalesced with a
  cached rect, the animated dash-flow tail dropped 18 → 6 strokes, and a new
  Animations toggle (`motion`, defaults to the OS `prefers-reduced-motion`)
  stops the infinite SVG repaints. RENDERING: `db.js` now exports `getRev()`
  (bumped by every write) so views re-render only when their data actually
  changed, and the character table is cached against it. Also: real 180/192/512
  PNG app icons (iOS cannot use SVG for `apple-touch-icon` and was screenshotting
  the page), SW navigation timeout so an offline cold start does not keep the
  radio awake, `overscroll-behavior: contain` on inner scrollers.
  `tools/boot.test.mjs` runs the real `init()` against DOM/IDB stubs.
- v1.8.0 DONE: minigames + the Forge can now build them. NEW `js/minigames.js`
  (pure): the session contract, the `fenceGameText` data fence, the HTML
  validator, the chat-command parser, and two native engines (`duel` — HP /
  guard / focus against the character; `fortune` — a 21-card spread with two
  rerolls). NEW `js/game-frame.js`: an agent-authored HTML game runs in an
  opaque-origin sandboxed iframe under a strict CSP, talks to the host over
  postMessage through an injected bridge, and a `load` watchdog restores it if
  it navigates itself away. NEW `minigames` store (DB v4→v5) holds the HTML
  documents; sessions reuse `chat_stage_state` under `minigame:<key>` so no
  second session store and no session migration. NEW Games tab: per-game
  board, tap actions, event log, and a separate **Narrate** button that asks
  the character to react to the queued events (the model is told the
  authoritative state as a fenced system block). Chat commands work too
  (`/duel strike`, `/fortune focus <question>`, `/game <key> <cmd>`).
  FORGE: the agent gained `list_minigames`, `get_minigame`, `create_minigame`
  and   `delete_minigame`, and its system prompt now embeds the authoring guide
  plus a working skeleton, so it can build a game from scratch (writes still
  need Approve). HTML games can also be imported/exported as files — the
  export is a SANDBOXED WRAPPER (`buildExportDocument`), never the raw
  agent-authored document, so a shared game file cannot report the reader's
  address to whoever wrote it. No existing chat, message or stage behaviour
  changed.
- v1.8.1 DONE: hardening pass on v1.8.0, driven by an adversarial review and
  by probing the real behaviour instead of assuming it. FIXED: the injection
  fence and the navigation validator were too broad and were silently
  DELETING legitimate game state ("You are now on fire", `var location =
  "the tavern"`) and REJECTING working games — both narrowed, with the
  narrowness now a rule. FIXED: the document stripper removed `src` from
  `data:` images, so a game's artwork vanished — inline and same-document
  references now survive (`isLocalReference`). FIXED: a vault containing one
  bad game failed the whole restore; the bad game is now dropped and
  reported, and the good ones still import. FIXED: the v4→v5 upgrade path
  was completely untested — `tools/db-migrate.test.mjs` now opens a real v4
  database, runs the upgrade and checks the old data survived. FIXED: the
  boot test's IndexedDB stub never fired `tx.oncomplete`, so every write in
  the app HUNG in silence and the boot test passed without exercising a
  single write; the stub is now faithful and the test asserts the seed
  actually landed. ADDED: an endless loop in a game is rejected, because it
  freezes the page it runs in and the host cannot interrupt a frame that
  shares the page's thread.
- v1.9.0 DONE: character-card avatars in the chat transcript. Settings →
  Chat appearance → Character avatar in chat chooses next-to-message
  (SillyTavern-style rounded card image beside each bubble, with an initial
  badge fallback for missing images and for the persona), chat background
  (the card image blurred and theme-scrimmed behind the transcript), both,
  or off. `applyChatBackground` reuses the cached character table and refuses
  non-data/blob URLs so a hand-edited vault cannot turn the backdrop into a
  tracker; theme presets feed the scrim color. No DB migration; the setting
  lives in `polyglot.toggles`.
- v1.9.0 (NIM/Mistral Large 4 fixes, unreleased on top of the above): NVIDIA
  NIM sends NO CORS headers (integrate.api.nvidia.com AND docs.api.nvidia.com
  — both verified live), so browser direct calls fail at the network layer;
  the reverse-proxy toggle is the only browser path, and a 400 there is the
  proxy or the base URL, never the payload — NIM answers GET /v1/models 200
  unauthenticated (verified). FIXED: errMsg swallowed Mistral/FastAPI error
  bodies ({"detail": ...} / validation arrays) — it now surfaces them, so a
  provider 4xx shows its real reason in diagnostics + the settings status.
  ADDED: catalog entries for mistral-large-4 (reasoning_effort none|high,
  max_tokens INCLUDES reasoning → auto-bump to 16384, default high) and
  generic mistral, used at SEND time too (catalogLookup fallback when the
  preset caches no fetch). applyThinking: a descriptor-known knob a model
  does not offer is skipped with E_MODE_INVALID instead of sent to a 400;
  unknown models get a loud E_MODE_UNVERIFIED note. Note: the docs page for
  mistralai/mistral-large-4-1t-a52b embeds its OpenAPI JSON in the RSC
  payload WITHOUT a fenced block, so fetchReasoningModes falls back to the
  catalog — by design.
- v1.9.0 (free the view, on top of the above): the streaming paint loop used
  to force scrollTop to scrollHeight on every frame, dragging the reader
  along at token speed. Now a `followBottom` flag tracks a passive scroll
  listener on #chat (scroll events fire only on real scrollTop changes, never
  on content growth): near the bottom (≤96px slack) the view follows the
  generation; any scroll above that stops following, and the new floating
  "↓ Latest" pill inside #chat-area (#chat-jump) snaps back and re-arms it.
  Generation-completion re-renders pass keepScroll so a parked reader is no
  longer yanked to the tail. Swipe/send/edit still re-arm following as
  explicit intent. ADDED: Continue no longer blanks the bubble — runStream
  takes seedText and replays the partial reply through the live renderer.
- v1.9.1 DONE: sendChat now sets Accept: text/event-stream on streaming
  sends (application/json otherwise), mirroring every official NVIDIA
  client. NIM proxies third-party/new model fronts (mistral-large-4,
  glm, minimax lineage) that dispatch on it; direct browser calls without
  it 400 on models whose Playground path works. No other behavior change.
  Fix lives behind the v1.9.1 cache bump so the SW ships it — v1.9.0
  clients kept the old api-client.js via cache-first.
- v1.9.2 DONE: Mistral Large 4 wire compatibility. The model's own schema
  requires only `model` + `messages`; every sampler key Polyglot sends is
  valid, `max_tokens` allows 262144, and SSE is advertised. The refusals were
  in shape/transport, not in the sampler payload:
  1. Non-streaming JSON replies are parsed (`extractCompletion`). Before, a
     gateway that ignored `stream:true` had its raw JSON envelope painted as
     chat text by the SSE decoder.
  2. A streaming send refused with 400/422 is retried once with
     `stream:false` (`E_STREAM_FALLBACK`). If both attempts fail, the
     non-stream error body is surfaced alongside the streaming one. This is
     also how a streaming-unsupported model announces itself.
  3. Empty/null messages are dropped before send (`E_EMPTY_MSG`). Mistral 4's
     published chat template raises "must have non-empty content", so an
     empty assistant greeting (a card with no `first_mes`) was a guaranteed
     400. An all-empty conversation is rejected as `E_EMPTY_CHAT`.
  4. Mistral 4 gets `system_must_lead`: all system messages merge into one
     leading system (`E_MISTRAL_SHAPE`), and a synthetic leading system is
     added if the conversation would start with an assistant. The template
     also forbids system after assistant, which depth-injected author's
     notes could produce; the handler removes that shape.
  5. `tools/mistral-probe.mjs` sends the real `buildPayload` body plus the
     minimum documented shapes to NIM and the relay, varying one thing at a
     time. It reads `NVIDIA_API_KEY` from the environment and never prints
     it. `tools/nonstream.test.mjs` covers JSON replies, the retry, the empty
     filter and the Mistral shape. No DB migration; version/cache v1.9.2 so
     cache-first clients actually receive the fix.
- v1.9.3 DONE: one-tap OpenRouter preset. `PROVIDER_PRESETS.openrouter` in
  `config.js` carries only public connection data (base URL, key hint, starter
  model `openrouter/auto`); the key is still user-entered and stays in the
  providers store. A new “+ OpenRouter” button in the Presets tab and the
  settings drawer calls `applyProviderPreset()`, which reuses a provider with
  the same base URL and a preset with the same model/name instead of
  overwriting or duplicating them, selects the pair, and opens the provider
  editor. The provider form's key placeholder now follows the base URL
  (`sk-or-v1-…` for OpenRouter, `nvapi-…` for NIM). No DB migration and no
  seed data injected into existing libraries; version/cache v1.9.3.
- v1.9.4 DONE: searchable provider model picker + capability metadata.
  NEW `js/model-catalog.js` (pure): normalizes OpenRouter-rich `/models`
  objects and plain id lists into one tiny record, filters ids/names, formats
  context/pricing, turns provider reasoning metadata into the existing
  descriptor shape (`source: "provider"`), and exposes capability checks.
  `api-client.js` gains `fetchModelCatalog()` (fetchModels still returns ids)
  and `buildPayload()` now omits sampler keys a model does not advertise when
  `model_meta.supported_parameters` is a non-empty list, reporting
  `E_CAP_SKIP`; presets without metadata keep the exact old wire shape.
  The provider drawer gains a search box, model metadata line (context, output
  cap, price, modalities, reasoning) and sampler-capability note. The chosen
  record is saved as `preset.model_meta` (preset import re-normalizes it), and
  `mergeReasoning` uses it when no fetched `reasoning_modes` exists. No DB
  migration; version/cache v1.9.4 so cache-first clients receive the new
  module.
- v1.9.5 DONE: visual + QoL polish pass. FIXED: Paper Light rendered message
  text dark-on-dark because `--bubble-user`/`--bubble-ai`/`--accent-ink` were
  hardcoded dark values; `applyTheme()` now derives bubbles, accent ink, soft
  tints, code/diag backgrounds and danger color from the active theme (via
  new `rgbLum`/`mixHex`), so light and custom themes stay readable. FIXED:
  leaving the Chat tab hid `#branchbar` with `hidden = true`, and returning to
  a fresh chat view never restored it — the Graph button vanished until a
  re-render. `showView()` now hides it with `display` only. ADDED: chat header
  row (initial/avatar badge + character name + chat title) beside the Graph
  button, composer placeholder names the character, initial-badge avatar
  fallbacks on home cards/lists/detail, full-width home empty card, themed
  thin scrollbars, brand mark in topbar, active-tab auto-scroll +
  `aria-selected`, card/row/button hover and focus-visible states, compact
  message action row that fades in on desktop hover, wrapped button rows,
  wider desktop drawers, 16px mobile form fields (no iOS focus zoom), and an
  updated stale "Phase 0 shell" empty-state message. No DB migration; version/
  cache v1.9.5.
- v1.9.6 DONE: Google Gemini support, prompt library, SillyTavern preset
  import. ADDED: `PROVIDER_PRESETS.gemini` in `config.js`
  (`https://generativelanguage.googleapis.com/v1beta/openai`, starter model
  `gemini-3.8-flash`, key hint `AIza…`) and a `+ Gemini` button in the Presets
  tab and the settings drawer; `applyProviderPreset()` now merges the
  starter's sampler overrides. `reasoning-modes.js` gained a Gemini CATALOG
  block (helium / 4-neon·hydrogen / 4-carbon·argon / 3.8-flash / 3.x /
  3.x-flash-lite / 2.5 / generic) with per-model effort enums, `strict_roles`,
  `always_thinks`, `reasoning_in_max_tokens`, and `thinks_by_default` for 2.5;
  `applyThinking` moves the shared-budget bump BEFORE the "off" early return so
  always-thinking Gemini 3/4 (and 2.5's default) with `max_tokens < 4096` are
  raised to 16384 instead of dying mid-thought — the likely cause of the
  Gemini "empty reply" failure; "off" on non-thinking models (Mistral) still
  sends no knob and no bump. `mergeDescriptor` keeps catalog wire flags
  (`strict_roles`, budget-sharing) when provider model metadata supplies the
  effort list. `fetchReasoningModes({base_url})` skips the NVIDIA docs page for
  non-NVIDIA providers and resolves from the catalog without a network call.
  Prompt tab: `PROMPT_TEMPLATES` (Cinematic RP, Literary Novel, Quick Banter,
  Assistant — original wording, no third-party text) plus a "Prompt library"
  picker + "Use template" button; applying fills the form, Save persists.
  Import: `js/st-preset.js` converts SillyTavern preset JSON (like the Freaky
  Frankenstein series) into a Polyglot preset — enabled blocks before
  `chatHistory` become the system prompt, blocks after it become a depth
  author's note, markers and disabled blocks are skipped, and top-level
  samplers/`reasoning_effort` map over. Presets tab shows an import status line
  (`#presets-status`), including a truncated-file hint on JSON parse errors.
  `DEFAULT_PROMPTS.system` upgraded to a concrete roleplay directive.
  `tools/gemini-st.test.mjs` covers the catalog, payload normalization/budget
  bump, effort validation, non-NVIDIA modes fetch and ST conversion. No DB
  migration; version/cache v1.9.6 (sw.js also caches `js/st-preset.js`).
- v1.9.7 DONE: chat history strips thought tokens before the API call.
  `stripThoughtTags` in `prompt-engine.js` removes complete
  `<think>`/`<thinking>`/`<thought>`/`<reasoning>` blocks (any case),
  `<|begin_of_thought|>...<|end_of_thought|>` blocks, stray tokens, and an
  unclosed leading thought block, while leaving ordinary prose and user
  messages untouched. `buildMessages` applies it to assistant history (so
  thoughts do not consume the context budget), and `buildPayload`
  defensively re-strips assistant messages before the empty filter, drops
  `reasoning_content`/`reasoning`/`thought` fields, reports `E_THOUGHT_STRIP`,
  and drops thought-only replies via `E_EMPTY_MSG`. Stored reasoning traces
  are never sent. `tools/thought-strip.test.mjs` covers helper, context and
  wire behavior. Also fixed SW auto-registration: `registerSW()` waited on a
  `load` listener attached only after `init()`'s async DB boot, so when `load`
  had already fired (fast local loads) the service worker never registered;
  it now starts immediately when `document.readyState === "complete"`.
  No DB migration; version/cache v1.9.7.
- v1.9.8 + v2 M0 (uncommitted, ready for iPhone review at `/polyglot/v2/?lab=1`):
  - Root v1.9.8 SW scope guard: `sw.js` now guards `V2_PATH` (`./v2/`) so v1
    never caches or answers v2 preview requests, and only stores `./index.html`
    for `ROOT_PATH` navigations. Also added `./js/rich-render.js` to root
    `sw.js` `ASSETS` (imported by `js/app.js`, prevents offline breakage).
    Version/cache bumped to `v1.9.8` / `polyglot-v1.9.8` across `js/config.js`,
    `sw.js`, and `index.html`.
  - Shared core extracted (v1 tests stay green): `js/rich-render.js`
    (`tools/rich-render.test.mjs`) and `js/chat-tree.js`
    (`tools/chat-tree.test.mjs`).
  - `v2/` experimental preview scaffold (`v2.0.0-m0`, cache `polyglot-v2-m0`,
    plan in `docs/V2_PLAN.md`): strict CSP `v2/index.html`, `manifest.json`,
    scoped `v2/sw.js`, 5 CSS files, `store.js`, `repo.js` (per-domain cache,
    BroadcastChannel sync, vault preflight/rollback), `router.js`, `services/`,
    `components/`, and views (`home`, `chars`, `detail`, `chat` shell,
    `library`, `settings`, `lab`). Same `PolyglotDB` v5; Forge/Stages/Games
    cut from v2 UI (never imported or precached). Send/generation lands in M1,
    full character/card editors in M2, full draft editors in M3.
  - Added v2 test suites:
    - `node tools/v2-boot.test.mjs` (17 passed — synchronous pre-IDB wiring,
      async hydration, default seeds, zero errors/rejections/native dialogs).
    - `node tools/v2-guards.test.mjs` (560 passed — exact CSP, zero inline
      styles/scripts/native dialogs/eval, single `innerHTML` sink in
      `v2/js/components/message.js`, `fetch` allowlist, balanced block comments,
      import graph resolves, `v2/sw.js` precache parity, no excluded modules,
      `localStorage` key allowlist, v1.9.8 SW guard + `rich-render.js` precache).
  - Test run verified: all 14 `tools/*.test.mjs` suites pass (incl.
    `boot.test.mjs`, `stream-equiv.test.mjs`, `rich-render.test.mjs`,
    `chat-tree.test.mjs`, `v2-boot.test.mjs`, `v2-guards.test.mjs`).
- v2.0.0-rc1 — M1 through M4 complete, M5 promotion prepped (uncommitted;
  v1.9.8 remains untouched at `/` until iPhone sign-off):
  - **Core tweak:** `js/api-client.js` `sendChat` gained an optional
    `onResponse({ status, ok, contentType, stream, host })` diagnostics hook
    (never exposes headers or API keys).
  - **M1 (Chat daily driver):** `v2/js/services/context.js` (faithful
    prompt-engine + regex + lore + auto-title + `estimateUsage` breakdown),
    `v2/js/services/generation.js` (single AbortController engine: send,
    regenerate, retryFromUser, continue, impersonate, stop, offline echo,
    pending 700ms/30s timer, key scrubbing), `v2/js/components/context-meter.js`,
    `v2/js/components/graph-sheet.js` (interactive SVG branch graph with
    collapse/rotate/pan/pinch/jump/fork), and full `v2/js/views/chat.js`
    (`createLiveRenderer` + `frameOnce` streaming, thought chip, inline edit,
    delete repair, copy, swipe variants pager + touch gesture, long-press +
    `⋯` action sheet, long-chat 60-row chunking, branch bar, starter picker,
    error+Retry, per-chat export/import).
  - **M2 (Characters, Personas, Import):** `v2/js/services/card-import.js`
    (single/multi PNG/JSON cards, conflict handling, auto-lorebook),
    `v2/js/services/chat-io.js` (v1-compatible per-chat export/import),
    `v2/js/components/card-editor.js` (avatar 512px resize, fields, alternate
    greetings, inline lore), `v2/js/components/persona-sheet.js` (full CRUD +
    default star + switcher), wired into `chars.js`, `detail.js`, and `chat.js`.
  - **M3 (Library & Settings):** `v2/js/components/library-editors.js`
    (draft-based Provider editor with key show/hide, proxy, Test connection,
    Fetch models metadata picker, one-tap OpenRouter/Gemini; 5-tab Preset
    editor with dirty dot, thinking modes + Fetch modes, Prompt templates,
    SillyTavern/JSON import; full Memory Book editor + JSON I/O; Regex editor +
    live prompt/display Test drive), wired into `library.js`. `settings.js`
    gained per-chat JSON import alongside vault export/import, storage
    persist/estimate, and Forget all API keys.
  - **M4 (Hardening, CSS, SW, Tests):** added M1–M4 CSS to `v2/css/views.css`
    (93.2 KB raw / 18.7 KB gzip; `v2/js/` 436.7 KB raw / 127.2 KB gzip incl.
    `lab.js`). Bumped `v2/js/version.js` and `v2/sw.js` to `v2.0.0-rc1` /
    `polyglot-v2-rc1` with all new `v2/` and shared `../js/` modules precached
    (still zero `stages.js`/`supervisor.js`/`game-frame.js`).
  - **New automated tests (all 20/20 `tools/*.test.mjs` suites passing):**
    - `context-golden.test.mjs` (20/20)
    - `payload-parity.test.mjs` (10/10)
    - `dialogs.test.mjs` (10/10)
    - `v2-store-repo.test.mjs` (12/12)
    - `palette.test.mjs` (6/6)
    - `key-leak.test.mjs` (5/5)
    - `v2-boot.test.mjs` (17/17)
    - `v2-guards.test.mjs` (710/710)
  - **M5 prep:** see `docs/M5_PROMOTION.md` for the iPhone verification matrix
    and root-promotion checklist.
- v2.0.0-rc2 — Obsidian Starlight visual overhaul + Story Brain engine:
  - **Starlight default theme + extra OLED palettes** (`v2/css/tokens.css`,
    `v2/css/base.css`, `v2/js/services/theme.js`, `v2/js/components/theme-picker.js`):
    new obsidian black default (`#05060c`, `#a78bfa` violet, `#ffbe64` amber
    dialogue), plus **Ember Dusk** and **Biolume** palettes. Pure CSS
    twinkling starfield + character-tinted nebula wash (paused in Calm/Solid/
    reduced-motion, hidden in Paper Light), mood-reactive `#chat-pane[data-mood]`
    lighting, and gradient send button.
  - **Story Brain (behind-the-scenes narrative engine)**
    (`v2/js/services/story-brain.js`, `v2/js/components/story-drawer.js`):
    genre-agnostic world state tracking Location/Time/Weather/Mood, physically
    present cast, canonical facts with `knownBy` knowledge boundaries,
    continuity objects, open threads (dormant turn counters), off-screen SVG
    clocks, pacing rhythm (`establish/build/escalate/turn/breathe`), and local
    anti-cliché craft analysis. Parses/strips hidden `<world>` JSON deltas in
    `generation.js` (and hides pending tags during streaming) and snapshots
    state per message ID for branch-synced rewind. Header shows a single
    minimal World Pulse pill opening the inspector drawer.
  - **Storage/SW:** added `STORAGE.world` (`polyglot.v2.world`), bumped
    `v2/js/version.js` and `v2/sw.js` to `v2.0.0-rc2` / `polyglot-v2-rc2`,
    precached `story-brain.js` and `story-drawer.js`. Zero DB schema bump.
  - **Verified:** `story-brain.test.mjs` (16/16), `key-leak.test.mjs` (5/5),
    `v2-boot.test.mjs` (17/17), `v2-guards.test.mjs` (742/742).
- v2.0.0-rc3 — Pre-migration mobile polish & fixes:
  - **Tab bar / composer overlap fix (iMessage-style):** active chats now set
    `html.in-active-chat` (cleared on leaving Chat tab or entering chooser) so
    the floating 4-tab pill slides cleanly away and the composer owns the
    bottom of the screen; added a crisp `‹` back button to the chat header.
  - **Branch bar positioning:** `.branch-bar` is now `position: absolute` below
    the chat header (`top: calc(var(--safe-top) + 58px)`, glass backdrop) with
    `#chat-pane.has-branch-bar .chat-scroll` adding matching top padding.
  - **Narrow-phone header breathing room:** compact ring-only context meter
    and tighter World Pulse pill under `480px`.
  - **Hardened `keyboard.js`:** tracks `document.activeElement?.closest(".composer")`
    (with microtask/0ms blur deferral) instead of an increment/decrement counter,
    clearing cleanly on tab switch.
  - **Story Brain portability:** `exportChatWorld` / `importChatWorld` in
    `story-brain.js`, wired into `chat-io.js` per-chat JSON export/import with
    full `byMsg` ID remapping (backward-compatible with v1).
  - Bumped `v2/js/version.js` and `v2/sw.js` to `v2.0.0-rc3` / `polyglot-v2-rc3`.
- v2.0.0 PROMOTED TO ROOT:
  - Tagged `v1.9.8` at `04255c2` and saved root `v1.html` as an instant
    rollback copy (legacy `js/app.js` and `style.css` remain untouched).
  - Promoted `v2/` → root (`index.html`, `manifest.json`, `sw.js`, `css/`,
    `js/{main,dom,store,repo,version,types}.js`, `js/{components,services,views}/`).
    Removed preview-only notice banner on root `js/main.js`.
  - Replaced `v2/index.html` with a redirect to `../` and `v2/sw.js` with a
    self-unregistering cache-cleanup worker for old `/v2/` installs.
  - Bumped `js/version.js`, `js/config.js`, and `sw.js` to `v2.0.0` /
    `polyglot-v2.0.0`. Updated `tools/` tests to point at root paths.
- v2.0.1 — Character card import fix, Context Visualizer & AI Studio UI pack:
  - **Fixed `js/services/card-import.js`:** properly unwraps `{ data, kind }`
    from `parsePNGCard`, passes raw JSON string (not parsed object) to
    `parseCharacterJSON`, destructures `{ character, loreEntries }` from
    `normalizeCharacter` (preserving description, personality, scenario,
    first_mes, mes_example, alternate_greetings, system_prompt, creator_notes,
    tags, character_version, and embedded `character_book` lore entries).
    Added `tools/card-import.test.mjs` regression suite.
  - **Context Visualizer (`js/components/context-visualizer.js`):** inspect
    the exact post-budget, post-regex, post-`buildPayload` messages sent to
    the AI, Story Brain block, lore hits, dropped turns, and notes. Export
    one-tap System Instructions, Readable Full Prompt, Google AI Studio JSON
    (`systemInstruction` + `contents` + `generationConfig`), or OpenAI Wire
    JSON. Wired from `⋯` Chat Actions and Context Meter ring.
  - **Extra (`extras/aistudio-polyglot/`):** standalone MV3 extension,
    Stylus UserStyle, and iPhone Safari-compatible CSS skin applying
    Polyglot's Obsidian Starlight UI (stars, nebula, Zen mode, amber dialogue
    & lavender action highlights) over Google AI Studio.
  - Bumped `js/version.js`, `js/config.js`, and `sw.js` to `v2.0.1` /
    `polyglot-v2.0.1` (precaches `context-visualizer.js`).
- v2.0.2 — Tucked Story Brain away & defaulted it off:
  - Removed the `World Pulse` pill from the chat header so chats stay clean
    and roomy.
  - Moved **Story Brain (optional)** into `⋯` Chat Actions and defaulted
    `createInitialWorldState()` to `enabled: false` (zero `<world>` tag or
    director prompt overhead unless explicitly toggled on).
  - Bumped `js/version.js`, `js/config.js`, and `sw.js` to `v2.0.2` /
    `polyglot-v2.0.2`.
