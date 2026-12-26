// Chat Context Visualizer (<dialog>): inspect the exact prompt payload sent to
// the AI, token distribution, lore hits, Story Brain director block, dropped
// turns, regex/payload notes, and export cleanly to Google AI Studio or plain
// prompt text. Zero innerHTML, zero inline styles, zero API keys ever shown.

import { el, icon, clear, copyText, downloadText } from "../dom.js";
import { segmented } from "./segmented.js";
import {
  buildChatContext,
  estimateUsage,
  extractSystemInstructions,
  formatForAIStudio,
  formatAsPlainPrompt,
  characterLabel,
  personaLabel
} from "../services/context.js";
import { getWorldState, buildDirectorBlock } from "../services/story-brain.js";
import { todayStamp } from "../services/vault-files.js";
import { buildPayload } from "../api-client.js";
import { estimateTokens } from "../prompt-engine.js";

function slug(s) {
  return String(s || "chat").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 36) || "chat";
}

function classifySystemBlock(text) {
  const s = String(text || "");
  if (s.includes("[STORY ENGINE")) return "Story Brain";
  if (s.startsWith("[Lorebook:")) return "Lorebook";
  if (s.includes("[User Persona:")) return "System + Card + Persona";
  return "System";
}

export function openContextVisualizer({
  chat = null,
  character = null,
  persona = null,
  preset = null,
  provider = null,
  lorebooks = [],
  regexRules = [],
  history = [],
  draftText = "",
  dialogs
} = {}) {
  return new Promise((resolve) => {
    const host = document.getElementById("dialog-host");
    if (!host) { resolve(null); return; }

    const worldState = chat ? getWorldState(chat.id, history) : null;
    const hasLiveModel = !!(provider?.base_url && (preset?.model || preset?.connection?.model));
    const directorBlock = worldState && worldState.enabled !== false
      ? buildDirectorBlock(worldState, { history, includeSchema: hasLiveModel })
      : "";

    const draftHistory = draftText && draftText.trim()
      ? [...history, { role: "user", content: draftText.trim() }]
      : history;

    const ctx = buildChatContext({
      character,
      persona,
      preset,
      lorebooks,
      regexRules,
      history: draftHistory,
      extraScanText: draftText || "",
      extraDirective: directorBlock
    });

    const usage = estimateUsage({
      character,
      persona,
      preset,
      lorebooks,
      history,
      draftText
    });

    const effPreset = {
      ...(preset || {}),
      model: preset?.model || preset?.connection?.model || ""
    };
    const wire = buildPayload(effPreset, ctx.messages);
    // Double-check secret scrubbing: wire body never carries api_key.
    const wireJson = JSON.stringify(wire.body, null, 2);
    const aiStudioObj = formatForAIStudio({ messages: wire.body.messages, preset: effPreset });
    const aiStudioJson = JSON.stringify(aiStudioObj, null, 2);
    const sysInstructions = extractSystemInstructions(wire.body.messages);
    const plainPrompt = formatAsPlainPrompt(wire.body.messages, {
      characterName: characterLabel(character),
      userName: personaLabel(persona)
    });

    let activeTab = "messages";
    let expandAll = false;
    let settled = false;

    const dialog = el("dialog", { class: "dlg dlg-sheet dlg-editor dlg-ctx" });
    const card = el("div", { class: "dlg-card editor-card" });
    const body = el("div", { class: "editor-body ctx-body" });

    const finish = () => {
      if (settled) return;
      settled = true;
      try { seg.dispose?.(); } catch { /* noop */ }
      try { if (dialog.open) dialog.close(); } catch { /* noop */ }
      dialog.remove();
      resolve(true);
    };

    const seg = segmented({
      label: "Context view mode",
      options: [
        { value: "messages", label: "Messages" },
        { value: "aistudio", label: "AI Studio" },
        { value: "wire", label: "Wire JSON" }
      ],
      value: activeTab,
      onChange: (next) => { activeTab = next; paint(); }
    });

    async function copyAction(text, label) {
      const ok = await copyText(text);
      dialogs?.toast?.(ok ? `${label} copied` : "Copy failed — try downloading", { kind: ok ? "success" : "error" });
    }

    function paintSummary() {
      const chips = [
        el("span", { class: "tag tag-accent", text: effPreset.model || "No model" }),
        el("span", { class: "tag", text: `~${ctx.estimated.toLocaleString()} / ${(ctx.limit - ctx.maxTokens).toLocaleString()} tok` }),
        el("span", { class: "tag", text: `${wire.body.messages.length} wire msg${wire.body.messages.length === 1 ? "" : "s"}` }),
        ctx.loreHits ? el("span", { class: "tag", text: `${ctx.loreHits} lore hit${ctx.loreHits === 1 ? "" : "s"}` }) : null,
        directorBlock ? el("span", { class: "tag tag-accent", text: "Story Brain ON" }) : null,
        ctx.dropped > 0 ? el("span", { class: "tag tag-danger", text: `${ctx.dropped} trimmed` }) : null,
        draftText && draftText.trim() ? el("span", { class: "tag", text: "Incl. draft" }) : null
      ];
      const allNotes = [...(ctx.regexNotes || []).map((n) => `Regex skipped: ${n}`), ...(wire.notes || [])];
      const notesBox = allNotes.length
        ? el("div", { class: "ctx-notes" },
            ...allNotes.map((n) => el("p", { class: "ctx-note", text: n }))
          )
        : null;
      return el("div", { class: "ctx-summary" },
        el("div", { class: "chip-row" }, ...chips),
        notesBox
      );
    }

    function paintMessages() {
      const controls = el("div", { class: "ctx-toolbar" },
        el("span", {
          class: "field-hint",
          text: `Exact post-budget, post-regex turns sent to the model (~${usage.remaining.toLocaleString()} tok free).`
        }),
        el("button", {
          class: "chip",
          type: "button",
          text: expandAll ? "Collapse long" : "Expand all",
          onclick: () => { expandAll = !expandAll; paint(); }
        })
      );
      body.append(paintSummary(), controls);
      const list = el("div", { class: "ctx-msg-list" });
      wire.body.messages.forEach((m, idx) => {
        const text = String(m.content || "");
        const toks = estimateTokens(text) + 4;
        const badge = m.role === "system" ? classifySystemBlock(text) : m.role.toUpperCase();
        const isLong = text.length > 420;
        let open = expandAll || !isLong;

        const pre = el("pre", {
          class: `ctx-msg-text${open ? "" : " is-clamped"}`,
          text
        });
        const toggleBtn = isLong
          ? el("button", {
              class: "ctx-toggle-btn",
              type: "button",
              text: open ? "Show less" : `Show all (${text.length.toLocaleString()} chars)`,
              onclick: () => {
                open = !open;
                pre.classList.toggle("is-clamped", !open);
                toggleBtn.textContent = open ? "Show less" : `Show all (${text.length.toLocaleString()} chars)`;
              }
            })
          : null;

        list.appendChild(el("div", { class: `card ctx-msg-card role-${m.role}` },
          el("div", { class: "ctx-msg-head" },
            el("span", { class: "ctx-idx", text: `#${idx + 1}` }),
            el("span", { class: `tag ctx-role role-${m.role}`, text: badge }),
            el("span", { class: "ctx-toks", text: `~${toks} tok · ${text.length.toLocaleString()} ch` }),
            el("button", {
              class: "icon-btn",
              type: "button",
              "aria-label": `Copy message ${idx + 1}`,
              onclick: () => copyAction(text, `Message #${idx + 1}`)
            }, icon("copy", "icon icon-sm"))
          ),
          pre,
          toggleBtn
        ));
      });
      body.appendChild(list);
    }

    function paintAIStudio() {
      body.append(
        paintSummary(),
        el("div", { class: "card ctx-export-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "System Instructions" }),
            el("button", {
              class: "btn btn-primary btn-sm",
              type: "button",
              onclick: () => copyAction(sysInstructions, "System Instructions")
            }, icon("copy", "icon icon-sm"), el("span", { text: "Copy" }))
          ),
          el("p", { class: "field-hint", text: "Paste straight into Google AI Studio's System Instructions box (includes character card, persona, lore hits & Story Brain truth)." }),
          el("pre", { class: "ctx-code", text: sysInstructions || "(No system instructions)" })
        ),
        el("div", { class: "card ctx-export-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "Full Prompt (Readable Text)" }),
            el("button", {
              class: "btn btn-secondary btn-sm",
              type: "button",
              onclick: () => copyAction(plainPrompt, "Full prompt")
            }, icon("copy", "icon icon-sm"), el("span", { text: "Copy" }))
          ),
          el("p", { class: "field-hint", text: "Paste into any chat UI, Gemini, Claude, or notes app." }),
          el("pre", { class: "ctx-code", text: plainPrompt || "(Empty)" })
        ),
        el("div", { class: "card ctx-export-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "Google AI Studio JSON" }),
            el("div", { class: "picker-head-actions" },
              el("button", {
                class: "btn btn-secondary btn-sm",
                type: "button",
                text: "Copy",
                onclick: () => copyAction(aiStudioJson, "AI Studio JSON")
              }),
              el("button", {
                class: "btn btn-secondary btn-sm",
                type: "button",
                text: "Download",
                onclick: () => {
                  const fn = `polyglot-aistudio-${slug(character?.name || chat?.title)}-${todayStamp()}.json`;
                  const ok = downloadText(fn, aiStudioJson, "application/json");
                  dialogs?.toast?.(ok ? `Saved ${fn}` : "Download blocked", { kind: ok ? "success" : "error" });
                }
              })
            )
          ),
          el("p", { class: "field-hint", text: "Gemini API / AI Studio shape: systemInstruction, contents (user/model), generationConfig. No API keys included." }),
          el("pre", { class: "ctx-code", text: aiStudioJson })
        )
      );
    }

    function paintWire() {
      body.append(
        paintSummary(),
        el("div", { class: "card ctx-export-card" },
          el("div", { class: "sb-head-row" },
            el("h3", { class: "card-title", text: "OpenAI-Compatible Wire Payload" }),
            el("div", { class: "picker-head-actions" },
              el("button", {
                class: "btn btn-secondary btn-sm",
                type: "button",
                text: "Copy",
                onclick: () => copyAction(wireJson, "Wire JSON")
              }),
              el("button", {
                class: "btn btn-secondary btn-sm",
                type: "button",
                text: "Download",
                onclick: () => {
                  const fn = `polyglot-payload-${slug(character?.name || chat?.title)}-${todayStamp()}.json`;
                  const ok = downloadText(fn, wireJson, "application/json");
                  dialogs?.toast?.(ok ? `Saved ${fn}` : "Download blocked", { kind: ok ? "success" : "error" });
                }
              })
            )
          ),
          el("p", { class: "field-hint", text: "Exact request body built by buildPayload() — sampler caps, thought stripping, role normalization, and thinking knob applied. Authorization header never appears here." }),
          el("pre", { class: "ctx-code", text: wireJson })
        )
      );
    }

    function paint() {
      clear(body);
      if (activeTab === "aistudio") paintAIStudio();
      else if (activeTab === "wire") paintWire();
      else paintMessages();
    }

    card.append(
      el("div", { class: "dlg-grab-zone" }, el("div", { class: "dlg-grab", "aria-hidden": "true" })),
      el("div", { class: "picker-head" },
        el("h2", { class: "dlg-title", text: "Context Visualizer" }),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: finish }, icon("close"))
      ),
      seg.el,
      body,
      el("div", { class: "dlg-actions" },
        el("button", {
          class: "btn btn-secondary",
          type: "button",
          text: "Copy System",
          onclick: () => copyAction(sysInstructions, "System Instructions")
        }),
        el("button", {
          class: "btn btn-primary",
          type: "button",
          text: "Done",
          onclick: finish
        })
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
