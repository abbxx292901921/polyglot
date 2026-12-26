# Polyglot Studio — Companion UI & Library for Google AI Studio

Turns [Google AI Studio](https://aistudio.google.com/) into a full **Polyglot-inspired story workspace** (zero permissions, zero network calls, zero tracking — everything stays privately in `localStorage` on your device):

- **Look:** Obsidian Starlight black OLED (`#05060c`), twinkling CSS starfield, nebula wash, **Violet / Ember / Biolume** themes, **Zen mode** (hides sidebars), centered glass cards, floating glass composer, safe amber `"dialogue"` & lavender `*action*` highlights.
- **Character Vault (Chars tab):** import V2/V3 **`.png` & `.json` character cards** (`tEXt` / `zTXt` / `iTXt`), hold/edit/delete multiple characters, copy opening messages, and apply any character straight into AI Studio.
- **Custom Prompts, Persona & Lore (Prompts tab):** built-in RP templates (`Cinematic RP`, `Literary Novel`, `Quick Banter`) + create/edit/delete your own custom prompts, set your `{{user}}` persona, and pin **Lore / World Notes** that always ride along. Live token count (`~sys tok`) in the header!
- **One-tap Apply / Copy System Instructions:** resolves `{{char}}` and `{{user}}` macros automatically, tries to fill AI Studio's System Instructions box directly, and always copies to your clipboard as a rock-solid fallback.
- **Chat Import / Export & Backup (Chat tab):** load Polyglot **AI Studio JSON** or **chat exports** for one-tap System + History copy, export visible AI Studio turns to `.md`, and back up/restore your entire AI Studio Polyglot library as JSON.

---

## Option A — Chrome / Brave / Edge (Unpacked Extension)

1. Open `brave://extensions` (or `chrome://extensions` / `edge://extensions`).
2. Turn on **Developer mode** (top-right).
3. Click **Load unpacked** and select `C:\AI Projects\Aigoonstic\extras\aistudio-polyglot`.
4. Open/refresh https://aistudio.google.com/ and click **✦ Polyglot** (bottom-left).

## Option B — iPhone Safari (`Userscripts` / `Stay`) or Desktop (`Tampermonkey` / `Violentmonkey`)

Install **`polyglot-aistudio.user.js`** (NOT `.user.css` — Userscripts apps require `// ==UserScript==` format):
- Local file: `C:\AI Projects\Aigoonstic\extras\aistudio-polyglot\polyglot-aistudio.user.js`
- Raw GitHub URL (if repo is public):
  `https://raw.githubusercontent.com/abbxx292901921/polyglot/main/extras/aistudio-polyglot/polyglot-aistudio.user.js`

You get the **exact same** full drawer, Character Vault, Prompts, Personas, Chat tools, themes, and Zen mode on iPhone Safari too!

## Option C — Stylus (CSS-only visual skin)

Paste `polyglot-aistudio.user.css` into **Stylus** on desktop (theme/stars/layout only — no JS drawer).
