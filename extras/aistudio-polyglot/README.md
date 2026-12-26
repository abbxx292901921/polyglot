# Polyglot UI for Google AI Studio

Gives [Google AI Studio](https://aistudio.google.com/) Polyglot's **Obsidian Starlight** look:
- Pure obsidian black (`#05060c`) + twinkling CSS starfield + subtle nebula glow
- Three accent themes: **Starlight (Violet)**, **Ember (Rose/Gold)**, **Biolume (Emerald)**
- **Zen mode** toggle to hide sidebars for distraction-free writing
- Centered Polyglot-style glass message cards & floating glass prompt composer
- Safe amber `"dialogue"` and lavender `*action*` highlights inside model replies (never touches editors, code blocks, or copyable inputs)
- Zero permissions, zero network calls, zero tracking

---

## Option A — Chrome / Brave / Edge (Full UI + floating `✦ Polyglot` toggle pill)

1. Open `brave://extensions` (or `chrome://extensions` / `edge://extensions`).
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select this folder: `extras/aistudio-polyglot`.
4. Open https://aistudio.google.com/ — click the floating **✦ Polyglot** pill in the bottom-left to toggle **Zen mode**, **Starfield**, **Quote/action colors**, or switch themes!

## Option B — Stylus (CSS-only, desktop browsers)

1. Install the **Stylus** extension.
2. Create a new style and import/paste `polyglot-aistudio.user.css`.
3. Save and reload Google AI Studio.

## Option C — iPhone Safari (Stay / Userscripts) — Full UI + floating pill

1. Install **Userscripts** (free) or **Stay** from the App Store and enable it in **Settings → Apps → Safari → Extensions**.
2. Add **`polyglot-aistudio.user.js`** (NOT `.user.css` — Safari Userscripts/Stay expect `// ==UserScript==` format with `@match`!).
   - You can also install it directly from the raw GitHub URL once pushed:
     `https://raw.githubusercontent.com/abbxx292901921/polyglot/main/extras/aistudio-polyglot/polyglot-aistudio.user.js`
3. Open/refresh AI Studio in Safari — you get the **full** theme, starfield, Zen mode, and floating **✦ Polyglot** pill!

*(Works identically in **Tampermonkey** and **Violentmonkey** on desktop too!)*

---

## Pairing with Polyglot's Context Visualizer

1. Inside any Polyglot chat, tap **`⋯` → Inspect prompt & export** (or tap the Context Meter ring → **Inspect prompt**).
2. Switch to the **AI Studio** tab.
3. Tap **Copy System Instructions** and paste it directly into AI Studio's *System Instructions* box.
4. Optionally copy or download the **Google AI Studio JSON** (`systemInstruction` + `contents` + `generationConfig`) or **Full Prompt (Readable Text)** to continue a scene seamlessly.
