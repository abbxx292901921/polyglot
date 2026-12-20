// Sticky page headers: large titles for root tabs (Home / Characters /
// Library) that collapse into a compact glass bar on scroll, and compact
// glass bars for pushed pages (Detail / Settings / Lab / sub-pages).

import { el, icon, frameOnce } from "../dom.js";

export function pageHeader({
  title = "",
  eyebrow = "",
  large = false,
  back = null,
  backLabel = "Back",
  actions = [],
  className = ""
} = {}) {
  const eyebrowNode = el("p", { class: "page-eyebrow", text: eyebrow, hidden: !eyebrow });
  const titleNode = el("h1", { class: large ? "page-title large-title" : "page-title compact-title", text: title });
  const titles = el("div", { class: "page-head-titles" }, eyebrowNode, titleNode);
  let backNode = null;
  if (typeof back === "function") {
    backNode = el("button", {
      class: "icon-btn glass head-back",
      type: "button",
      "aria-label": backLabel,
      onclick: () => back()
    }, icon("chevron-left"));
  }
  const actionNodes = (Array.isArray(actions) ? actions : [actions]).filter(Boolean);
  const actionsWrap = actionNodes.length ? el("div", { class: "page-head-actions" }, ...actionNodes) : null;
  const row = el("div", { class: "page-head-row" }, backNode, titles, actionsWrap);
  const node = el("header", {
    class: `page-head ${large ? "page-head-large" : "page-head-compact"} ${className}`.trim()
  }, row);

  return {
    el: node,
    titleNode,
    eyebrowNode,
    setTitle(text) { titleNode.textContent = String(text ?? ""); },
    setEyebrow(text) {
      const s = String(text ?? "");
      eyebrowNode.textContent = s;
      eyebrowNode.hidden = !s;
    }
  };
}

// Toggle .is-scrolled on a large header as its scroll container moves. Uses
// one passive listener + rAF coalescing; returns a cleanup function.
export function bindScrolled(scroller, head, threshold = 8) {
  if (!scroller || !head) return () => {};
  const apply = () => {
    const top = Number(scroller.scrollTop) || 0;
    head.classList.toggle("is-scrolled", top > threshold);
  };
  const schedule = frameOnce(apply);
  scroller.addEventListener("scroll", schedule, { passive: true });
  apply();
  return () => {
    scroller.removeEventListener("scroll", schedule);
    schedule.cancel?.();
  };
}
