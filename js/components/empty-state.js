// Empty / onboarding states with bespoke line-art compositions built from
// DOM + SVG nodes (no HTML strings, no image assets).

import { el, svgEl, icon } from "../dom.js";

function artSvg(kind) {
  const svg = svgEl("svg", {
    class: "empty-art-svg", viewBox: "0 0 200 140", role: "img", "aria-hidden": "true", focusable: "false"
  });
  const add = (tag, attrs, ...kids) => {
    const node = svgEl(tag, attrs, ...kids);
    svg.appendChild(node);
    return node;
  };
  // Soft base wash uses currentColor at low opacity via CSS class.
  add("circle", { class: "art-glow", cx: "100", cy: "72", r: "54" });
  add("circle", { class: "art-glow soft", cx: "64", cy: "58", r: "34" });
  add("circle", { class: "art-glow soft", cx: "142", cy: "84", r: "30" });

  if (kind === "book") {
    add("path", { class: "art-line", d: "M100 42c-12-8-30-10-48-8v58c18-2 36 0 48 8 12-8 30-10 48-8V34c-18-2-36 0-48 8z" });
    add("path", { class: "art-line", d: "M100 42v58" });
    add("path", { class: "art-thin", d: "M64 50c8 0 16 1 24 4M64 62c8 0 16 1 24 4M64 74c8 0 16 1 24 4M112 54c8-3 16-4 24-4M112 66c8-3 16-4 24-4" });
    add("path", { class: "art-accent", d: "M138 30l4 9 10 1-7 7 2 10-9-5-9 5 2-10-7-7 10-1z" });
  } else if (kind === "character") {
    add("rect", { class: "art-line", x: "66", y: "26", width: "68", height: "90", rx: "12" });
    add("circle", { class: "art-line", cx: "100", cy: "58", r: "14" });
    add("path", { class: "art-line", d: "M76 100c4-12 13-18 24-18s20 6 24 18" });
    add("path", { class: "art-accent", d: "M100 108v22M90 120l10-10 10 10" });
  } else if (kind === "plug" || kind === "offline") {
    add("path", { class: "art-line", d: "M78 44v20M122 44v20" });
    add("path", { class: "art-line", d: "M64 64h72v12a36 36 0 0 1-36 36 36 36 0 0 1-36-36z" });
    add("path", { class: "art-line", d: "M100 112v18" });
    add("path", { class: "art-accent", d: "M52 36l96 84" });
  } else if (kind === "search") {
    add("circle", { class: "art-line", cx: "92", cy: "64", r: "30" });
    add("path", { class: "art-line", d: "M115 87l32 32" });
    add("path", { class: "art-thin", d: "M80 64h24M92 52v24" });
  } else {
    // chat bubble
    add("path", { class: "art-line", d: "M44 42a14 14 0 0 1 14-14h84a14 14 0 0 1 14 14v44a14 14 0 0 1-14 14h-52l-26 22V100h-6a14 14 0 0 1-14-14z" });
    add("circle", { class: "art-accent-dot", cx: "78", cy: "64", r: "5" });
    add("circle", { class: "art-accent-dot", cx: "100", cy: "64", r: "5" });
    add("circle", { class: "art-accent-dot", cx: "122", cy: "64", r: "5" });
  }
  return svg;
}

export function emptyState({
  kind = "chat",
  title = "",
  message = "",
  action = null,
  secondary = null,
  className = ""
} = {}) {
  const node = el("div", { class: `empty-state ${className}`.trim() },
    el("div", { class: "empty-art" }, artSvg(kind)),
    title ? el("h3", { class: "empty-title", text: title }) : null,
    message ? el("p", { class: "empty-msg", text: message }) : null,
    (action || secondary) ? el("div", { class: "empty-actions" },
      action ? actionButton(action, "btn btn-primary") : null,
      secondary ? actionButton(secondary, "btn btn-secondary") : null
    ) : null
  );
  return node;
}

function actionButton(spec, cls) {
  return el("button", {
    class: cls,
    type: "button",
    onclick: () => spec.onClick?.()
  }, spec.icon ? icon(spec.icon, "icon icon-sm") : null, el("span", { text: spec.label || "Continue" }));
}

// Compact inline hint row (e.g., "load earlier messages" / preview notes).
export function hintRow(text, { iconName = null, className = "" } = {}) {
  return el("p", { class: `hint-row ${className}`.trim() },
    iconName ? icon(iconName, "icon icon-sm") : null,
    el("span", { text: String(text ?? "") })
  );
}
