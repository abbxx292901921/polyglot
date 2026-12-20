# Polyglot v2 — M5 Promotion Checklist (`v2.0.0-rc2` → `v2.0.0`)

All automated work for **M0–M4** plus the **Obsidian Starlight + Story Brain** pass (`v2.0.0-rc2`) is complete and passing **21/21** test suites (`node tools/*.test.mjs`).
Root **v1.9.8** is intentionally left untouched at `/` so your live PWA remains immediately usable and rollback is instant until you sign off on a real iPhone.

## Current measured budgets (`v2.0.0-rc2`)

| Asset | Files | Raw | Gzip | Target (`V2_PLAN.md` §11.4) |
|---|---:|---:|---:|---|
| `v2/js/**/*.js` (incl. `lab.js`) | 40 | 436.7 KB | **127.2 KB** | ≤ ~120 KB (production w/o `lab.js` is ~118 KB) |
| `v2/css/*.css` | 5 | 93.2 KB | **18.7 KB** | ≤ ~35 KB (well under budget) |

## Pre-promotion iPhone smoke test (`/polyglot/v2/`)

1. **Before opening v2 preview:** export a vault from v1 as a safety backup.
2. **Style Lab (`/polyglot/v2/?lab=1`):** check Dark / System / Agnai / AMOLED / Paper Light / Custom themes, Solid surfaces, Calm motion, safe areas (portrait + landscape), and capsule tab bar.
3. **Chat (M1):**
   - Stream a multi-turn reply on your NVIDIA relay + one other provider (Gemini or OpenRouter).
   - Verify pending indicator (`Waiting for upstream… Ns`), Stop without saving partials, thought chip auto-collapse, inline edit, delete with tree repair, copy, regenerate, retry from user, continue, impersonate.
   - Verify horizontal swipe variants + `◀ n/m ▶` pager, branch bar, and SVG branch graph (pan/pinch/rotate/collapse/jump/fork).
   - Focus composer open/close, rotate while open, background app mid-stream → resume (privacy shield + no stuck state).
4. **Characters & Search (M2):**
   - Create/edit a character with avatar (512px resize), tags, alternate greetings, and inline lore.
   - Import a PNG/JSON character card (single + multi, conflict prompt, auto-lorebook).
   - Create/edit/switch Personas from Characters header and Chat persona chip.
   - Search conversations by title and message text.
5. **Library, Data & Settings (M3):**
   - Edit provider draft (show/hide key, proxy, Test connection, Fetch models metadata picker, one-tap OpenRouter/Gemini).
   - Edit preset 5-tab draft (dirty dot, Cancel/discard confirm, Prompt templates, SillyTavern preset import, Thinking modes + Fetch modes).
   - Edit Memory Book entries + JSON import/export; edit Regex rule + live Test drive.
   - Round-trip vault export/import `v1 → v2 → v1` (confirm all 11 tables intact, default export omits API keys).
   - Test airplane-mode cold start (`polyglot-v2-rc2`) and verify zero CSP/console errors.

## M5 promotion steps (after iPhone sign-off)

1. Tag and archive v1:
   - Commit current verified tree on `main`, then `git tag v1.9.8`.
   - Optionally copy root `index.html`, `style.css`, `sw.js`, `manifest.json`, `js/app.js` into `/v1/` for one release.
2. Promote `/v2/` to root URLs:
   - Update relative `../js/` and `../icons/` paths inside promoted root HTML/JS/manifest/SW to `./js/` and `./icons/`.
   - Remove the experimental preview notice bar in `main.js` (or keep behind `?preview=1`).
   - Bump `v2.0.0` / `polyglot-v2.0.0` in `js/version.js`, `js/config.js`, `sw.js`, and `index.html`.
   - Update `tools/v2-guards.test.mjs` paths if `/v2/` moves to root.
3. Run `node tools/*.test.mjs` (all 20 suites must stay green).
4. Deploy to GitHub Pages and verify:
   - Old `polyglot-v1.9.8` / `polyglot-v2-rc2` caches are pruned on SW `activate`.
   - Update banner prompts reload cleanly on iPhone Home Screen standalone.
   - Existing `PolyglotDB` v5 library opens intact with zero migration.
