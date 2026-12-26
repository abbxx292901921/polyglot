// Context usage meter ring + tap-to-open token breakdown sheet.
// Uses SVG attributes only (no innerHTML, no inline style attributes).

import { el, svgEl } from "../dom.js";
import { estimateUsage } from "../services/context.js";

const R = 9;
const CIRC = 2 * Math.PI * R;

export function formatTokens(n) {
  const v = Math.max(0, Math.round(Number(n) || 0));
  if (v >= 10000) return `${(v / 1000).toFixed(0)}k`;
  if (v >= 1000) return `${(v / 1000).toFixed(1)}k`;
  return String(v);
}

export function createContextMeter({ onClick = null } = {}) {
  const track = svgEl("circle", { class: "meter-track", cx: 12, cy: 12, r: R });
  const arc = svgEl("circle", {
    class: "meter-arc",
    cx: 12,
    cy: 12,
    r: R,
    "stroke-dasharray": CIRC.toFixed(2),
    "stroke-dashoffset": CIRC.toFixed(2)
  });
  const svg = svgEl("svg", { class: "meter-svg", viewBox: "0 0 24 24", "aria-hidden": "true" }, track, arc);
  const label = el("span", { class: "meter-label", text: "0%" });
  const btn = el("button", {
    class: "icon-btn glass meter-btn",
    type: "button",
    "aria-label": "Context usage",
    onclick: () => { if (onClick) onClick(lastUsage); }
  }, svg, label);

  let lastUsage = null;

  function update(usage) {
    lastUsage = usage || null;
    const pct = Math.max(0, Math.min(1, Number(usage?.pct) || 0));
    const offset = CIRC * (1 - pct);
    arc.setAttribute("stroke-dashoffset", offset.toFixed(2));
    const pctText = `${Math.round(pct * 100)}%`;
    label.textContent = pctText;
    btn.classList.toggle("warn", pct >= 0.78 && pct < 0.94);
    btn.classList.toggle("crit", pct >= 0.94);
    const total = formatTokens(usage?.total || 0);
    const avail = formatTokens(usage?.available || 0);
    btn.setAttribute("aria-label", `Context usage ${pctText} (${total} of ${avail} tokens)`);
  }

  return {
    el: btn,
    update,
    compute(args) {
      const u = estimateUsage(args);
      update(u);
      return u;
    },
    getUsage: () => lastUsage
  };
}

export async function showContextBreakdown(dialogs, usage, { onInspect = null } = {}) {
  if (!usage) return;
  const rows = [
    ["System prompt", usage.system],
    ["Character card", usage.character],
    ["Persona", usage.persona],
    [`Lorebook (${usage.loreHits || 0} hit${usage.loreHits === 1 ? "" : "s"})`, usage.lore],
    ["Jailbreak", usage.jailbreak],
    ["Author's note", usage.note],
    ["Chat history", usage.history],
    ["Current draft", usage.draft],
    ["Message framing", usage.overhead]
  ].filter(([, n]) => n > 0);
  const details = [
    ...rows.map(([k, n]) => `${k}: ~${n.toLocaleString()} tok`),
    `Total used: ~${usage.total.toLocaleString()} / ${usage.available.toLocaleString()} (${Math.round((usage.pct || 0) * 100)}%)`,
    `Output reserve: ${usage.maxTokens.toLocaleString()} · Window: ${usage.limit.toLocaleString()}`
  ];
  const openFull = await dialogs.sheetConfirm({
    title: "Context meter",
    message: usage.remaining > 0
      ? `About ${usage.remaining.toLocaleString()} tokens left before oldest messages trim.`
      : "Window is full — oldest non-system turns will trim automatically on send.",
    details,
    confirmLabel: onInspect ? "Inspect prompt" : "Done",
    cancelLabel: "Close"
  });
  if (openFull && onInspect) onInspect();
}
