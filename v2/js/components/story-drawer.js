// Story Brain Inspector (<dialog>) + compact World Pulse header pill.
// Shows the hidden simulation cleanly without cluttering prose:
// - Scene anchor (Location, Time, Weather, live Atmosphere Mood)
// - Cast physically present right now
// - Facts & knowledge boundaries (who knows what — dramatic irony!)
// - Continuity objects
// - Open narrative threads (with dormant turn count + resolve toggle)
// - Off-screen ticking clocks (Blades-style SVG arc meters)
// - Director pacing beat, anti-cliché craft notes & 1-tap next-turn cue
// Zero innerHTML, zero inline style attributes, zero RPG bloat.

import { el, icon, svgEl, clear } from "../dom.js";
import {
  MOODS,
  analyzeCraft,
  buildDirectorBlock,
  saveWorldSnapshot,
  saveWorldBase
} from "../services/story-brain.js";

function clockArc(current, max) {
  const r = 12;
  const c = 2 * Math.PI * r;
  const ratio = Math.max(0, Math.min(1, max > 0 ? current / max : 0));
  return svgEl("svg", { class: "sb-clock-svg", viewBox: "0 0 30 30", "aria-hidden": "true" },
    svgEl("circle", { class: "sb-clock-track", cx: 15, cy: 15, r }),
    svgEl("circle", {
      class: `sb-clock-fill${current >= max ? " full" : ""}`,
      cx: 15, cy: 15, r,
      "stroke-dasharray": c.toFixed(1),
      "stroke-dashoffset": (c * (1 - ratio)).toFixed(1)
    }),
    svgEl("text", { x: 15, y: 19, "text-anchor": "middle", class: "sb-clock-num" }, `${current}/${max}`)
  );
}

export function createWorldPulse({ onClick = null } = {}) {
  const dot = el("span", { class: "pulse-dot", "aria-hidden": "true" });
  const text = el("span", { class: "pulse-text", text: "Story" });
  const btn = el("button", {
    class: "world-pulse glass",
    type: "button",
    "aria-label": "Open Story Brain",
    onclick: () => { if (onClick) onClick(); }
  }, dot, text);

  function update(state) {
    if (!state || state.enabled === false) {
      btn.classList.add("is-off");
      text.textContent = "Brain off";
      return;
    }
    btn.classList.remove("is-off");
    const loc = state.scene?.location;
    const due = (state.clocks || []).some((c) => c.current >= c.max);
    btn.classList.toggle("is-due", due);
    btn.dataset.phase = state.phase || "establish";
    btn.dataset.mood = state.scene?.mood || "quiet";
    text.textContent = loc ? `${loc}` : `${state.phase || "establish"}`;
    btn.setAttribute("aria-label", `Story Brain — phase ${state.phase}, tension ${state.tension}%${loc ? `, at ${loc}` : ""}`);
  }

  return { el: btn, update };
}

export function openStoryDrawer({
  chatId,
  leafId,
  state: initialState,
  history = [],
  onUpdate = null,
  dialogs
} = {}) {
  return new Promise((resolve) => {
    const host = document.getElementById("dialog-host");
    if (!host) { resolve(null); return; }

    let state = JSON.parse(JSON.stringify(initialState || {}));
    const dialog = el("dialog", { class: "dlg dlg-sheet dlg-editor dlg-story" });
    const card = el("div", { class: "dlg-card editor-card" });
    const body = el("div", { class: "editor-body" });

    let settled = false;
    const persist = () => {
      if (leafId != null) saveWorldSnapshot(chatId, leafId, state);
      else saveWorldBase(chatId, state);
      onUpdate?.(state);
    };
    const finish = () => {
      if (settled) return;
      settled = true;
      try { if (dialog.open) dialog.close(); } catch { /* noop */ }
      dialog.remove();
      resolve(state);
    };

    function paint() {
      clear(body);
      const craft = analyzeCraft(history);

      // 1. Master toggle + Director cue chips
      const enChk = el("input", { type: "checkbox", checked: state.enabled !== false, "aria-label": "Enable Story Brain" });
      enChk.addEventListener("change", () => { state.enabled = !!enChk.checked; persist(); paint(); });

      const cueBtn = (id, label) => el("button", {
        class: `chip${state.nextDirective === id ? " chip-accent" : ""}`,
        type: "button",
        onclick: () => {
          state.nextDirective = state.nextDirective === id ? "" : id;
          persist();
          paint();
        }
      }, el("span", { text: label }));

      body.append(
        el("div", { class: "card sb-card" },
          el("div", { class: "sb-head-row" },
            el("label", { class: "check-row" }, enChk, el("span", { text: "Auto-Director active" })),
            el("span", { class: `tag tag-accent sb-phase`, text: `${String(state.phase || "establish").toUpperCase()} · ${state.tension}%` })
          ),
          el("p", { class: "field-hint", text: "Silently tracks truth, knowledge boundaries, clocks, and prose craft so the model focuses purely on writing." }),
          el("div", { class: "sb-tension-row" },
            el("span", { class: "field-label", text: "Tension" }),
            el("input", {
              class: "sb-slider",
              type: "range",
              min: "0",
              max: "100",
              value: String(state.tension ?? 25),
              "aria-label": "Scene tension",
              oninput: (e) => { state.tension = Number(e.target.value) || 0; persist(); }
            })
          ),
          el("div", { class: "chip-row" },
            cueBtn("complication", "+ Complication"),
            cueBtn("breathe", "Let breathe"),
            cueBtn("timeskip", "Time skip")
          )
        )
      );

      // 2. Scene anchor + Live atmosphere mood
      const locIn = el("input", { class: "input", type: "text", value: state.scene.location || "", placeholder: "Location (e.g. Harbor pier)" });
      locIn.addEventListener("change", () => { state.scene.location = locIn.value.trim(); persist(); });
      const timeIn = el("input", { class: "input", type: "text", value: state.scene.time || "", placeholder: "Time (e.g. Late dusk)" });
      timeIn.addEventListener("change", () => { state.scene.time = timeIn.value.trim(); persist(); });
      const wxIn = el("input", { class: "input", type: "text", value: state.scene.weather || "", placeholder: "Lighting / weather" });
      wxIn.addEventListener("change", () => { state.scene.weather = wxIn.value.trim(); persist(); });
      const castIn = el("input", { class: "input", type: "text", value: (state.cast || []).join(", "), placeholder: "Who is in the room (comma-separated)" });
      castIn.addEventListener("change", () => {
        state.cast = castIn.value.split(",").map((s) => s.trim()).filter(Boolean);
        persist();
      });

      const moodRow = el("div", { class: "chip-row" },
        ...MOODS.map((m) => el("button", {
          class: `chip${state.scene.mood === m ? " chip-accent" : ""}`,
          type: "button",
          text: m,
          onclick: () => { state.scene.mood = m; persist(); paint(); }
        }))
      );

      body.append(
        el("div", { class: "card sb-card" },
          el("h3", { class: "card-title", text: "Scene & Atmosphere" }),
          locIn,
          el("div", { class: "form-grid-2" }, timeIn, wxIn),
          castIn,
          el("div", { class: "form-field" }, el("span", { class: "field-label", text: "Backdrop mood" }), moodRow)
        )
      );

      // 3. Off-screen ticking clocks
      const clockList = el("div", { class: "sb-clock-grid" });
      for (const c of (state.clocks || [])) {
        clockList.appendChild(el("div", { class: "sb-clock-item" },
          el("button", {
            class: "sb-clock-btn",
            type: "button",
            "aria-label": `Tick ${c.label}`,
            onclick: () => {
              c.current = c.current >= c.max ? 0 : c.current + 1;
              persist();
              paint();
            }
          }, clockArc(c.current, c.max)),
          el("div", { class: "sb-clock-meta" },
            el("span", { class: "sb-clock-label", text: c.label }),
            c.onFull ? el("span", { class: "list-sub", text: `At full: ${c.onFull}` }) : null
          ),
          el("button", {
            class: "icon-btn danger", type: "button", "aria-label": `Remove ${c.label}`,
            onclick: () => { state.clocks = state.clocks.filter((x) => x.id !== c.id); persist(); paint(); }
          }, icon("trash", "icon icon-sm"))
        ));
      }
      body.append(
        el("div", { class: "card sb-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "Off-screen Clocks" }),
            el("button", {
              class: "btn btn-secondary btn-sm", type: "button", text: "+ Clock",
              onclick: async () => {
                const label = await dialogs.sheetPrompt({ title: "New clock", label: "What's approaching?", placeholder: "e.g. Ferry departs", confirmLabel: "Next", validate: (v) => (!v.trim() ? "Enter a label." : "") });
                if (!label) return;
                const onFull = await dialogs.sheetPrompt({ title: "When clock fills", label: "What happens? (optional)", placeholder: "e.g. Last boat leaves the harbor", confirmLabel: "Add clock" });
                state.clocks.push({ id: `c_${Date.now()}`, label: label.trim().slice(0, 48), current: 0, max: 4, onFull: String(onFull || "").trim().slice(0, 80) });
                persist();
                paint();
              }
            })
          ),
          (state.clocks || []).length ? clockList : el("p", { class: "field-hint", text: "No ticking events yet. Add one to build real momentum off-screen." })
        )
      );

      // 4. Canonical facts & knowledge boundaries
      const factList = el("div", { class: "editor-list" });
      for (const f of (state.facts || [])) {
        factList.appendChild(el("div", { class: "sb-fact-row" },
          el("div", { class: "sb-fact-text" },
            el("span", { text: f.fact }),
            el("span", { class: "tag", text: f.knownBy?.length ? `Known: ${f.knownBy.join(", ")}` : "Common truth" })
          ),
          el("button", {
            class: "icon-btn danger", type: "button", "aria-label": "Remove fact",
            onclick: () => { state.facts = state.facts.filter((x) => x.id !== f.id); persist(); paint(); }
          }, icon("close", "icon icon-sm"))
        ));
      }
      body.append(
        el("div", { class: "card sb-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "Facts & Secrets" }),
            el("button", {
              class: "btn btn-secondary btn-sm", type: "button", text: "+ Fact",
              onclick: async () => {
                const fact = await dialogs.sheetPrompt({ title: "Canonical fact", label: "What is true?", placeholder: "e.g. Mira hid the letter in her coat", confirmLabel: "Next", validate: (v) => (!v.trim() ? "Enter a fact." : "") });
                if (!fact) return;
                const who = await dialogs.sheetPrompt({ title: "Who knows?", label: "Character names (blank = common truth)", placeholder: "e.g. Mira", confirmLabel: "Save fact" });
                const knownBy = String(who || "").split(",").map((s) => s.trim()).filter(Boolean);
                state.facts.push({ id: `f_${Date.now()}`, fact: fact.trim().slice(0, 140), knownBy });
                persist();
                paint();
              }
            })
          ),
          (state.facts || []).length ? factList : el("p", { class: "field-hint", text: "Facts lock truth and prevent characters from knowing secrets they didn't witness." })
        )
      );

      // 5. Open threads
      const openThreads = (state.threads || []).filter((t) => t.status === "open");
      const threadList = el("div", { class: "editor-list" });
      for (const th of openThreads) {
        threadList.appendChild(el("div", { class: "sb-fact-row" },
          el("div", { class: "sb-fact-text" },
            el("span", { text: th.text }),
            el("span", { class: "tag", text: `${th.dormant || 0}t dormant` })
          ),
          el("button", {
            class: "icon-btn", type: "button", "aria-label": "Resolve thread",
            onclick: () => { th.status = "resolved"; persist(); paint(); }
          }, icon("check", "icon icon-sm"))
        ));
      }
      body.append(
        el("div", { class: "card sb-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "Open Threads" }),
            el("button", {
              class: "btn btn-secondary btn-sm", type: "button", text: "+ Thread",
              onclick: async () => {
                const text = await dialogs.sheetPrompt({ title: "New narrative thread", label: "Unresolved hook or promise", placeholder: "e.g. The unpaid debt to the harbor captain", confirmLabel: "Add", validate: (v) => (!v.trim() ? "Enter a thread." : "") });
                if (!text) return;
                state.threads.push({ id: `t_${Date.now()}`, text: text.trim().slice(0, 120), dormant: 0, status: "open" });
                persist();
                paint();
              }
            })
          ),
          openThreads.length ? threadList : el("p", { class: "field-hint", text: "Unresolved promises and mysteries surface automatically when ready for a callback." })
        )
      );

      // 6. Craft diagnostics (anti-repetition)
      const directorPreview = buildDirectorBlock(state, { history, includeSchema: false });
      body.append(
        el("div", { class: "card sb-card" },
          el("h3", { class: "card-title", text: "Craft & Next-Turn Prompt" }),
          craft.warnings.length
            ? el("ul", { class: "sb-craft-list" }, ...craft.warnings.map((w) => el("li", { text: w })))
            : el("p", { class: "field-hint", text: "Prose rhythm looks fresh — no repeated openers or clichés detected." }),
          el("pre", { class: "sb-preview", text: directorPreview || "Story Brain is off for this chat." })
        )
      );
    }

    card.append(
      el("div", { class: "dlg-grab-zone" }, el("div", { class: "dlg-grab", "aria-hidden": "true" })),
      el("div", { class: "picker-head" },
        el("h2", { class: "dlg-title", text: "Story Brain" }),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: finish }, icon("close"))
      ),
      body,
      el("div", { class: "dlg-actions" },
        el("button", { class: "btn btn-primary btn-block", type: "button", text: "Done", onclick: finish })
      )
    );
    dialog.appendChild(card);
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(); });
    host.appendChild(dialog);
    try { dialog.showModal?.(); } catch { dialog.setAttribute("open", ""); }
    paint();
  });
}
