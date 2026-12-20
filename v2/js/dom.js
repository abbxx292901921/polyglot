// Tiny DOM helpers. Build nodes with textContent; rendered model/card HTML
// goes through rich-render.js only (see components/message.js setRichText).

import { frameOnce } from "../../js/rich-render.js";

export { frameOnce };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

const PROPS = new Set([
  "value", "checked", "disabled", "hidden", "selected", "multiple",
  "readOnly", "required", "tabIndex", "title", "textContent", "type"
]);

function isNode(x) {
  return !!x && typeof x === "object" && typeof x.nodeType === "number";
}

function appendChildren(node, children) {
  for (const child of children) {
    if (child == null || child === false || child === true) continue;
    if (Array.isArray(child)) appendChildren(node, child);
    else if (isNode(child)) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
}

export function el(tag, attrs = null, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val == null || val === false) continue;
      if (key === "class") {
        if (val) node.className = String(val);
      } else if (key === "text") {
        node.textContent = String(val);
      } else if (key === "dataset" && typeof val === "object") {
        for (const [dk, dv] of Object.entries(val)) {
          if (dv != null) node.dataset[dk] = String(dv);
        }
      } else if (key.startsWith("on") && typeof val === "function") {
        node.addEventListener(key.slice(2), val);
      } else if (key === "style" && typeof val === "object") {
        for (const [sk, sv] of Object.entries(val)) {
          if (sv != null) node.style.setProperty(sk, String(sv));
        }
      } else if (PROPS.has(key) && key !== "title") {
        if (key === "textContent") node.textContent = String(val);
        else node[key] = val;
      } else if (val === true) {
        node.setAttribute(key, "");
      } else {
        node.setAttribute(key, String(val));
      }
    }
  }
  appendChildren(node, children);
  return node;
}

export function frag(...children) {
  const f = document.createDocumentFragment();
  appendChildren(f, children);
  return f;
}

export function on(target, type, handler, opts) {
  if (!target || typeof target.addEventListener !== "function") return () => {};
  target.addEventListener(type, handler, opts);
  return () => target.removeEventListener(type, handler, opts);
}

export function clear(node) {
  if (!node) return node;
  while (node.firstChild) node.removeChild(node.firstChild);
  return node;
}

export function svgEl(tag, attrs = null, ...children) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  if (attrs) {
    for (const [key, val] of Object.entries(attrs)) {
      if (val == null || val === false) continue;
      if (key === "class") node.setAttribute("class", String(val));
      else if (key.startsWith("on") && typeof val === "function") node.addEventListener(key.slice(2), val);
      else node.setAttribute(key, String(val));
    }
  }
  for (const child of children) {
    if (child == null) continue;
    if (Array.isArray(child)) child.forEach((c) => c && node.appendChild(c));
    else if (isNode(child)) node.appendChild(child);
    else node.appendChild(document.createTextNode(String(child)));
  }
  return node;
}

// Reference a symbol from the static sprite in index.html.
export function icon(name, cls = "icon") {
  const svg = svgEl("svg", { class: cls, "aria-hidden": "true", focusable: "false" });
  const use = svgEl("use", { href: `#i-${name}` });
  svg.appendChild(use);
  return svg;
}

export function timeAgo(ts) {
  const s = Math.max(1, Math.floor((Date.now() - Number(ts || Date.now())) / 1000));
  if (s < 60) return "just now";
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h} hour${h === 1 ? "" : "s"} ago`;
  const d = Math.floor(h / 24);
  if (d < 30) return `${d} day${d === 1 ? "" : "s"} ago`;
  const mo = Math.floor(d / 30);
  if (mo < 12) return `${mo} mo ago`;
  return `${Math.floor(mo / 12)} yr ago`;
}

export function truncate(text, max = 160) {
  const s = String(text ?? "").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

export function prefersReducedMotion() {
  try {
    return !!(window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches);
  } catch {
    return false;
  }
}

// Android-only; iOS Safari has no vibration API. Always try/catch.
export function triggerHaptic(enabled, ms = 10) {
  try {
    if (!enabled) return;
    if (navigator.vibrate) navigator.vibrate(ms);
  } catch { /* noop */ }
}

export async function copyText(text) {
  const value = String(text ?? "");
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value);
      return true;
    }
  } catch { /* fall through to the legacy path */ }
  try {
    const ta = document.createElement("textarea");
    ta.value = value;
    ta.setAttribute("readonly", "");
    ta.style.setProperty("position", "fixed");
    ta.style.setProperty("opacity", "0");
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return !!ok;
  } catch {
    return false;
  }
}

export function debounce(fn, ms = 140) {
  let t = 0;
  const wrapped = (...args) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => { t = 0; fn(...args); }, ms);
  };
  wrapped.cancel = () => { if (t) { clearTimeout(t); t = 0; } };
  return wrapped;
}

export function nextFrame(fn) {
  if (typeof window.requestAnimationFrame === "function") return window.requestAnimationFrame(fn);
  return setTimeout(fn, 16);
}

// Trigger a browser download of generated text (vault JSON, diagnostics log,
// exports). Nothing here talks to the network: the blob is local, revoked as
// soon as the anchor has been clicked.
export function downloadText(filename, text, mime = "application/json") {
  try {
    const blob = new Blob([String(text ?? "")], { type: `${mime};charset=utf-8` });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = String(filename || "download.txt");
    a.rel = "noopener";
    a.style.setProperty("display", "none");
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      try { a.remove(); } catch { /* noop */ }
      try { URL.revokeObjectURL(url); } catch { /* noop */ }
    }, 400);
    return true;
  } catch {
    return false;
  }
}

export function initialsOf(name, max = 2) {
  const words = String(name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return "?";
  if (words.length === 1) return words[0].slice(0, 1).toUpperCase();
  return words.slice(0, max).map((w) => w[0].toUpperCase()).join("");
}
