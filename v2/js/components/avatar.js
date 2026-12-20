// Avatar + character cover primitives. Artwork sources are restricted to
// local data: image URLs and blob: URLs; anything else falls back to the
// tinted monogram mesh so a hand-edited vault cannot pull in remote images.

import { el, initialsOf } from "../dom.js";
import { applyTint, paletteFromName } from "../services/palette.js";

const DATA_IMAGE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[a-z0-9+/=\s]+$/i;
const BLOB_URL = /^blob:https?:\/\/[^\s]+$/i;

export function safeAvatarSrc(avatar) {
  const s = typeof avatar === "string" ? avatar.trim() : "";
  if (!s || s.length > 4 * 1024 * 1024) return "";
  if (DATA_IMAGE.test(s) || BLOB_URL.test(s)) return s;
  return "";
}

function initialOf(name) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  return words[0].slice(0, 1).toUpperCase();
}

// Reusable cover art element (3:4 card, detail hero, list thumb). Patch it via
// setCharacter() instead of rebuilding so lists stay flicker-free.
export function createCover(paletteService = null) {
  const initial = el("span", { class: "cover-initial", "aria-hidden": "true", text: "?" });
  const mono = el("span", { class: "cover-mono", "aria-hidden": "true" }, initial);
  const img = el("img", { class: "cover-img", alt: "", decoding: "async", hidden: true });
  const node = el("span", { class: "cover-art" }, mono, img);
  let lastSrc = "";
  let lastInitial = "";
  let lastKey = "";

  img.addEventListener("error", () => {
    img.hidden = true;
    node.classList.remove("has-avatar");
  });

  function setCharacter(character) {
    const name = character?.name || "Character";
    const pal = paletteService?.paletteFor(character) || paletteFromName(name);
    applyTint(node, pal);
    const key = `${character?.id ?? "x"}${name}`;
    if (key !== lastKey) {
      lastKey = key;
      const ini = initialOf(name);
      if (ini !== lastInitial) {
        lastInitial = ini;
        initial.textContent = ini;
      }
    }
    const src = safeAvatarSrc(character?.avatar);
    if (src !== lastSrc) {
      lastSrc = src;
      if (src) {
        img.hidden = false;
        img.src = src;
      } else {
        img.hidden = true;
        img.removeAttribute("src");
      }
      node.classList.toggle("has-avatar", !!src);
    }
  }

  return { el: node, setCharacter };
}

// Static avatar disc (message rows, detail, chooser). Falls back to the
// monogram when there is no safe source.
export function avatarNode(character, paletteService = null, { size = "md", className = "", decorative = true } = {}) {
  const name = character?.name || "You";
  const pal = paletteService?.paletteFor(character) || paletteFromName(name);
  const initial = el("span", { class: "avatar-initial", "aria-hidden": "true", text: initialsOf(name, 2) });
  const node = el("span", {
    class: `avatar avatar-${size} ${className}`.trim(),
    role: decorative ? null : "img",
    "aria-label": decorative ? null : `${name} avatar`,
    "aria-hidden": decorative ? "true" : null
  }, initial);
  applyTint(node, pal);
  const src = safeAvatarSrc(character?.avatar);
  if (src) {
    const img = el("img", { class: "avatar-img", src, alt: "", decoding: "async" });
    img.addEventListener("error", () => {
      img.remove();
      node.classList.remove("has-avatar");
    });
    node.appendChild(img);
    node.classList.add("has-avatar");
  }
  return node;
}
