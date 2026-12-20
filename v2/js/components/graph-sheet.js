// Interactive SVG branch graph sheet (<dialog>).
// Uses js/prompt-engine.js tidyLayout() and js/chat-tree.js buildRuns() /
// chainInfo(). Supports collapse-runs toggle, rotate vertical/horizontal,
// reset view, pointer pan/pinch zoom, preview card, tap-to-jump leaf, and
// fork-from-here (composer focus handled by caller). Zero innerHTML.

import { el, icon, svgEl, clear, truncate, timeAgo } from "../dom.js";
import { tidyLayout } from "../../../js/prompt-engine.js";
import { buildRuns, chainInfo } from "../../../js/chat-tree.js";

function computeLayout(rows, collapsed, rotated) {
  const runs = buildRuns(rows, collapsed);
  const runIdMap = new Map(runs.map((r, i) => [r, `r${i}`]));
  const items = runs.map((r) => ({
    id: runIdMap.get(r),
    parent: r.parent ? runIdMap.get(r.parent) : null
  }));
  const { depth, lane, maxDepth } = tidyLayout(items);
  const maxLane = Math.max(0, ...[...lane.values()]);
  const colGap = rotated ? 92 : 112;
  const rowGap = rotated ? 58 : 74;
  const pad = 44;
  const coords = new Map();
  for (const r of runs) {
    const id = runIdMap.get(r);
    const d = maxDepth - (depth.get(id) ?? 0);
    const l = lane.get(id) ?? 0;
    const x = pad + (rotated ? d * colGap : l * rowGap);
    const y = pad + (rotated ? l * rowGap : d * colGap);
    coords.set(r, { x, y, id });
  }
  const width = Math.max(280, pad * 2 + (rotated ? maxDepth * colGap : maxLane * rowGap));
  const height = Math.max(240, pad * 2 + (rotated ? maxLane * rowGap : maxDepth * colGap));
  return { runs, coords, width, height };
}

export function openGraphSheet({
  chat,
  rows,
  characterName = "Assistant",
  calm = false,
  onJump = null,
  onFork = null
} = {}) {
  return new Promise((resolve) => {
    const host = document.getElementById("dialog-host");
    if (!host || !Array.isArray(rows) || !rows.length) {
      resolve(null);
      return;
    }

    const byId = new Map(rows.map((r) => [r.id, r]));
    const info = chainInfo(rows, chat);
    const activeIds = info.pathIds;
    const currentLeafId = info.leafId;

    let collapsed = rows.length > 18;
    let rotated = false;
    let selectedRun = null;
    let scale = 1;
    let panX = 0;
    let panY = 0;
    const pointers = new Map();
    let lastDist = 0;
    let lastMid = null;

    const dialog = el("dialog", { class: "dlg dlg-sheet dlg-graph" });
    const card = el("div", { class: "dlg-card graph-card" });

    let settled = false;
    const close = (result = null) => {
      if (settled) return;
      settled = true;
      try { if (dialog.open) dialog.close(); } catch { /* noop */ }
      dialog.remove();
      resolve(result);
    };

    const collapseBtn = el("button", {
      class: "chip",
      type: "button",
      "aria-pressed": collapsed ? "true" : "false",
      onclick: () => {
        collapsed = !collapsed;
        collapseBtn.setAttribute("aria-pressed", collapsed ? "true" : "false");
        collapseBtn.classList.toggle("chip-accent", collapsed);
        paintGraph();
      }
    }, el("span", { text: "Collapse runs" }));
    if (collapsed) collapseBtn.classList.add("chip-accent");

    const rotateBtn = el("button", {
      class: "chip",
      type: "button",
      "aria-pressed": "false",
      onclick: () => {
        rotated = !rotated;
        rotateBtn.setAttribute("aria-pressed", rotated ? "true" : "false");
        rotateBtn.classList.toggle("chip-accent", rotated);
        resetView();
        paintGraph();
      }
    }, el("span", { text: "Rotate" }));

    const resetBtn = el("button", {
      class: "chip",
      type: "button",
      onclick: () => resetView()
    }, el("span", { text: "Reset" }));

    const stats = el("span", {
      class: "graph-stats",
      text: `${rows.length} msgs · ${info.hidden} off-branch`
    });

    const stage = el("div", { class: "graph-stage", tabindex: "0", "aria-label": "Conversation tree" });
    const svgWrap = el("div", { class: `graph-transform${calm ? " is-calm" : ""}` });
    stage.appendChild(svgWrap);

    const preview = el("div", { class: "graph-preview" });

    function applyTransform() {
      svgWrap.style.setProperty("transform", `translate(${panX.toFixed(1)}px, ${panY.toFixed(1)}px) scale(${scale.toFixed(3)})`);
    }

    function resetView() {
      scale = 1;
      panX = 0;
      panY = 0;
      applyTransform();
    }

    function paintPreview() {
      clear(preview);
      if (!selectedRun) {
        preview.appendChild(el("p", {
          class: "graph-preview-hint",
          text: "Tap any node to inspect it, jump there, or start a new branch."
        }));
        return;
      }
      const targetId = selectedRun.ids[selectedRun.ids.length - 1];
      const msg = byId.get(targetId);
      if (!msg) return;
      const who = msg.role === "user" ? "You" : characterName;
      const isLeaf = targetId === currentLeafId;
      const isActive = selectedRun.ids.some((id) => activeIds.has(id));
      const runTag = selectedRun.count > 1 ? ` · ${selectedRun.count} messages in run` : "";
      preview.append(
        el("div", { class: "graph-preview-head" },
          el("span", { class: "graph-preview-who", text: `${who}${runTag}` }),
          el("span", {
            class: `tag${isLeaf ? " tag-accent" : ""}`,
            text: isLeaf ? "Current leaf" : isActive ? "On branch" : "Off branch"
          }),
          el("span", { class: "graph-preview-time", text: timeAgo(msg.timestamp) })
        ),
        el("p", { class: "graph-preview-text", text: truncate(msg.content || "(empty)", 190) }),
        el("div", { class: "graph-preview-actions" },
          el("button", {
            class: "btn btn-primary btn-sm",
            type: "button",
            disabled: isLeaf,
            onclick: () => {
              if (onJump) onJump(targetId);
              close({ action: "jump", msgId: targetId });
            }
          }, el("span", { text: isLeaf ? "Already here" : "Jump here" })),
          el("button", {
            class: "btn btn-secondary btn-sm",
            type: "button",
            onclick: () => {
              if (onFork) onFork(targetId);
              close({ action: "fork", msgId: targetId });
            }
          }, icon("branch", "icon icon-sm"), el("span", { text: "Fork from here" }))
        )
      );
    }

    function paintGraph() {
      clear(svgWrap);
      const { runs, coords, width, height } = computeLayout(rows, collapsed, rotated);
      const svg = svgEl("svg", {
        class: "graph-svg",
        viewBox: `0 0 ${width} ${height}`,
        width: String(width),
        height: String(height)
      });

      // Edges first so nodes paint cleanly on top.
      for (const r of runs) {
        if (!r.parent) continue;
        const from = coords.get(r.parent);
        const to = coords.get(r);
        if (!from || !to) continue;
        const onPath = r.ids.some((id) => activeIds.has(id)) && r.parent.ids.some((id) => activeIds.has(id));
        const d = rotated
          ? `M ${from.x} ${from.y} C ${(from.x + to.x) / 2} ${from.y}, ${(from.x + to.x) / 2} ${to.y}, ${to.x} ${to.y}`
          : `M ${from.x} ${from.y} C ${from.x} ${(from.y + to.y) / 2}, ${to.x} ${(from.y + to.y) / 2}, ${to.x} ${to.y}`;
        svg.appendChild(svgEl("path", {
          class: `graph-edge${onPath ? " active" : ""}`,
          d
        }));
      }

      for (const r of runs) {
        const pos = coords.get(r);
        const lastId = r.ids[r.ids.length - 1];
        const msg = byId.get(lastId);
        const isLeaf = r.ids.includes(currentLeafId);
        const onPath = r.ids.some((id) => activeIds.has(id));
        const isSelected = selectedRun && selectedRun.ids[selectedRun.ids.length - 1] === lastId;
        const isRun = r.count > 1;
        const g = svgEl("g", {
          class: `graph-node ${msg?.role === "user" ? "is-user" : "is-asst"}${onPath ? " active" : ""}${isLeaf ? " leaf" : ""}${isSelected ? " selected" : ""}`,
          role: "button",
          tabindex: "0",
          "aria-label": isRun ? `Run of ${r.count} messages` : `${msg?.role || "message"}: ${truncate(msg?.content || "", 40)}`,
          onclick: (e) => {
            e.stopPropagation();
            selectedRun = r;
            paintGraph();
            paintPreview();
          }
        });
        if (isRun) {
          g.appendChild(svgEl("rect", {
            x: String(pos.x - 24),
            y: String(pos.y - 14),
            width: "48",
            height: "28",
            rx: "14"
          }));
          const label = svgEl("text", { x: String(pos.x), y: String(pos.y + 4), "text-anchor": "middle" }, `${r.count} msgs`);
          g.appendChild(label);
        } else {
          g.appendChild(svgEl("circle", {
            cx: String(pos.x),
            cy: String(pos.y),
            r: isLeaf ? "15" : "12"
          }));
          const mark = msg?.role === "user" ? "Y" : (characterName || "A").slice(0, 1).toUpperCase();
          g.appendChild(svgEl("text", { x: String(pos.x), y: String(pos.y + 4), "text-anchor": "middle" }, mark));
        }
        svg.appendChild(g);
      }

      svgWrap.appendChild(svg);
      if (!selectedRun) {
        selectedRun = runs.find((r) => r.ids.includes(currentLeafId)) || runs[runs.length - 1] || null;
      }
      paintPreview();
    }

    // Pointer pan + two-finger pinch zoom.
    stage.addEventListener("pointerdown", (e) => {
      if (e.target.closest?.(".graph-node")) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        lastDist = Math.hypot(b.x - a.x, b.y - a.y);
        lastMid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      }
    });
    stage.addEventListener("pointermove", (e) => {
      if (!pointers.has(e.pointerId)) return;
      const prev = pointers.get(e.pointerId);
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (pointers.size === 1) {
        panX += e.clientX - prev.x;
        panY += e.clientY - prev.y;
        applyTransform();
      } else if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const dist = Math.hypot(b.x - a.x, b.y - a.y);
        const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        if (lastDist > 0) {
          scale = Math.max(0.45, Math.min(2.6, scale * (dist / lastDist)));
        }
        if (lastMid) {
          panX += mid.x - lastMid.x;
          panY += mid.y - lastMid.y;
        }
        lastDist = dist;
        lastMid = mid;
        applyTransform();
      }
    });
    const endPtr = (e) => {
      pointers.delete(e.pointerId);
      if (pointers.size < 2) { lastDist = 0; lastMid = null; }
    };
    stage.addEventListener("pointerup", endPtr);
    stage.addEventListener("pointercancel", endPtr);
    stage.addEventListener("wheel", (e) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.12 : 0.89;
      scale = Math.max(0.45, Math.min(2.6, scale * factor));
      applyTransform();
    }, { passive: false });

    card.append(
      el("div", { class: "dlg-grab-zone" }, el("div", { class: "dlg-grab", "aria-hidden": "true" })),
      el("div", { class: "picker-head" },
        el("h2", { class: "dlg-title", text: "Branch graph" }),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Close graph", onclick: () => close(null) }, icon("close"))
      ),
      el("div", { class: "graph-toolbar" }, collapseBtn, rotateBtn, resetBtn, stats),
      stage,
      preview
    );
    dialog.appendChild(card);
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); close(null); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) close(null); });
    host.appendChild(dialog);
    try { dialog.showModal?.(); } catch { dialog.setAttribute("open", ""); }
    paintGraph();
    applyTransform();
  });
}
