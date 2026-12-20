// Full Character card editor sheet (<dialog>).
// Edits avatar (512px resize via js/png-parser.js), name, tags, description,
// personality, scenario, first_mes, mes_example, system_prompt, alternate
// greetings (add/edit/remove/reorder), and inline character lore entries.
// Draft-based: Cancel or Escape discards all unsaved edits.

import { el, icon, clear } from "../dom.js";
import { segmented } from "./segmented.js";
import { fileToAvatarDataURL } from "../../../js/png-parser.js";

export function openCardEditor({ character = null, repo, dialogs } = {}) {
  return new Promise((resolve) => {
    const host = document.getElementById("dialog-host");
    if (!host) { resolve(null); return; }

    const isNew = !character || character.id == null;
    const draft = {
      name: String(character?.name || ""),
      avatar: String(character?.avatar || ""),
      tags: Array.isArray(character?.tags) ? character.tags.join(", ") : String(character?.tags || ""),
      description: String(character?.description || ""),
      personality: String(character?.personality || ""),
      scenario: String(character?.scenario || ""),
      first_mes: String(character?.first_mes || ""),
      mes_example: String(character?.mes_example || ""),
      system_prompt: String(character?.system_prompt || ""),
      alternate_greetings: Array.isArray(character?.alternate_greetings)
        ? character.alternate_greetings.map((s) => String(s ?? ""))
        : [],
      lore_entries: Array.isArray(character?.lore_entries)
        ? character.lore_entries.map((e) => ({
            keys: Array.isArray(e.keys) ? [...e.keys] : [],
            content: String(e.content || ""),
            enabled: e.enabled !== false,
            insertion_order: Number(e.insertion_order ?? 100) || 100
          }))
        : []
    };

    let tab = "card";
    let settled = false;
    const dialog = el("dialog", { class: "dlg dlg-sheet dlg-editor" });
    const card = el("div", { class: "dlg-card editor-card" });
    const body = el("div", { class: "editor-body" });
    const errEl = el("p", { class: "field-error", role: "alert", hidden: true });

    const finish = (val = null) => {
      if (settled) return;
      settled = true;
      try { seg.dispose?.(); } catch { /* noop */ }
      try { if (dialog.open) dialog.close(); } catch { /* noop */ }
      dialog.remove();
      resolve(val);
    };

    const seg = segmented({
      label: "Character editor sections",
      options: [
        { value: "card", label: "Card" },
        { value: "greetings", label: "Greetings" },
        { value: "lore", label: "Lore" }
      ],
      value: tab,
      onChange: (next) => {
        tab = next;
        paintBody();
      }
    });

    function field(labelText, key, { multiline = false, rows = 4, placeholder = "", hint = "" } = {}) {
      const ctrl = multiline
        ? el("textarea", { class: "input", rows, placeholder, value: draft[key], "aria-label": labelText })
        : el("input", { class: "input", type: "text", placeholder, value: draft[key], "aria-label": labelText });
      ctrl.addEventListener("input", () => { draft[key] = ctrl.value; errEl.hidden = true; });
      return el("div", { class: "form-field" },
        el("label", { class: "field-label", text: labelText }),
        ctrl,
        hint ? el("p", { class: "field-hint", text: hint }) : null
      );
    }

    function paintCardTab() {
      const avatarPreview = el("div", { class: "editor-avatar-preview" });
      const paintAvatar = () => {
        clear(avatarPreview);
        if (draft.avatar && /^data:image\//.test(draft.avatar)) {
          avatarPreview.appendChild(el("img", { class: "editor-avatar-img", src: draft.avatar, alt: "Character avatar" }));
        } else {
          avatarPreview.appendChild(icon("person", "icon icon-lg"));
        }
      };
      paintAvatar();

      const fileIn = el("input", { class: "sr-only", type: "file", accept: "image/*" });
      fileIn.addEventListener("change", async () => {
        const f = fileIn.files?.[0];
        if (!f) return;
        try {
          draft.avatar = await fileToAvatarDataURL(f);
          paintAvatar();
        } catch (e) {
          dialogs.toast(e?.message || "Could not process image", { kind: "error" });
        }
        fileIn.value = "";
      });

      const avatarRow = el("div", { class: "editor-avatar-row" },
        avatarPreview,
        el("div", { class: "editor-avatar-btns" },
          el("button", { class: "btn btn-secondary btn-sm", type: "button", text: draft.avatar ? "Change avatar" : "Upload avatar", onclick: () => fileIn.click() }),
          draft.avatar ? el("button", {
            class: "btn btn-ghost btn-sm", type: "button", text: "Remove",
            onclick: () => { draft.avatar = ""; paintAvatar(); paintBody(); }
          }) : null,
          el("p", { class: "field-hint", text: "Resized to 512px locally on device." }),
          fileIn
        )
      );

      body.append(
        avatarRow,
        field("Name", "name", { placeholder: "e.g. Mira Voss" }),
        field("Tags", "tags", { placeholder: "sci-fi, noir, mentor (comma-separated)" }),
        field("Description", "description", { multiline: true, rows: 4, placeholder: "Appearance, background, voice…" }),
        field("Personality", "personality", { multiline: true, rows: 3, placeholder: "Core traits and habits…" }),
        field("Scenario", "scenario", { multiline: true, rows: 3, placeholder: "Where the scene opens…" }),
        field("First message", "first_mes", { multiline: true, rows: 4, placeholder: "Opening line saved into new chats…" }),
        field("Example dialogue", "mes_example", { multiline: true, rows: 3, placeholder: "{{user}}: …\n{{char}}: …" }),
        field("System prompt", "system_prompt", { multiline: true, rows: 3, placeholder: "Optional card-specific instructions…" })
      );
    }

    function paintGreetingsTab() {
      body.appendChild(el("p", {
        class: "field-hint",
        text: "Alternate greetings let you choose how a new chat opens when you tap New chat on this character's page."
      }));
      const list = el("div", { class: "editor-list" });
      draft.alternate_greetings.forEach((text, idx) => {
        const ta = el("textarea", {
          class: "input",
          rows: 3,
          value: text,
          placeholder: `Alternate greeting ${idx + 1}…`,
          "aria-label": `Alternate greeting ${idx + 1}`
        });
        ta.addEventListener("input", () => { draft.alternate_greetings[idx] = ta.value; });
        list.appendChild(el("div", { class: "card editor-item" },
          el("div", { class: "editor-item-head" },
            el("span", { class: "field-label", text: `Alternate ${idx + 1}` }),
            el("div", { class: "editor-item-actions" },
              el("button", {
                class: "icon-btn", type: "button", disabled: idx === 0, "aria-label": "Move up",
                onclick: () => {
                  const tmp = draft.alternate_greetings[idx - 1];
                  draft.alternate_greetings[idx - 1] = draft.alternate_greetings[idx];
                  draft.alternate_greetings[idx] = tmp;
                  paintBody();
                }
              }, icon("chevron-left", "icon icon-sm")),
              el("button", {
                class: "icon-btn", type: "button", disabled: idx === draft.alternate_greetings.length - 1, "aria-label": "Move down",
                onclick: () => {
                  const tmp = draft.alternate_greetings[idx + 1];
                  draft.alternate_greetings[idx + 1] = draft.alternate_greetings[idx];
                  draft.alternate_greetings[idx] = tmp;
                  paintBody();
                }
              }, icon("chevron-right", "icon icon-sm")),
              el("button", {
                class: "icon-btn danger", type: "button", "aria-label": "Remove greeting",
                onclick: () => {
                  draft.alternate_greetings.splice(idx, 1);
                  paintBody();
                }
              }, icon("trash", "icon icon-sm"))
            )
          ),
          ta
        ));
      });
      body.append(
        list,
        el("button", {
          class: "btn btn-secondary btn-block",
          type: "button",
          onclick: () => { draft.alternate_greetings.push(""); paintBody(); }
        }, icon("plus", "icon icon-sm"), el("span", { text: "Add alternate greeting" }))
      );
    }

    function paintLoreTab() {
      body.appendChild(el("p", {
        class: "field-hint",
        text: "Inline lore entries inject automatically whenever recent messages match any keyword."
      }));
      const list = el("div", { class: "editor-list" });
      draft.lore_entries.forEach((entry, idx) => {
        const keysIn = el("input", {
          class: "input", type: "text", value: entry.keys.join(", "),
          placeholder: "keywords, comma separated",
          "aria-label": `Lore ${idx + 1} keywords`
        });
        keysIn.addEventListener("input", () => {
          entry.keys = keysIn.value.split(",").map((s) => s.trim()).filter(Boolean);
        });
        const orderIn = el("input", {
          class: "input input-num", type: "number", value: String(entry.insertion_order ?? 100),
          "aria-label": `Lore ${idx + 1} order`
        });
        orderIn.addEventListener("input", () => { entry.insertion_order = Number(orderIn.value) || 0; });
        const contentIn = el("textarea", {
          class: "input", rows: 3, value: entry.content,
          placeholder: "Lore fact injected when matched…",
          "aria-label": `Lore ${idx + 1} content`
        });
        contentIn.addEventListener("input", () => { entry.content = contentIn.value; });
        const enChk = el("input", { type: "checkbox", checked: entry.enabled !== false, "aria-label": "Enabled" });
        enChk.addEventListener("change", () => { entry.enabled = !!enChk.checked; });

        list.appendChild(el("div", { class: "card editor-item" },
          el("div", { class: "editor-item-head" },
            el("label", { class: "check-row" }, enChk, el("span", { text: `Entry ${idx + 1}` })),
            el("button", {
              class: "icon-btn danger", type: "button", "aria-label": "Remove lore entry",
              onclick: () => { draft.lore_entries.splice(idx, 1); paintBody(); }
            }, icon("trash", "icon icon-sm"))
          ),
          el("div", { class: "form-row-split" }, keysIn, orderIn),
          contentIn
        ));
      });
      body.append(
        list,
        el("button", {
          class: "btn btn-secondary btn-block",
          type: "button",
          onclick: () => {
            draft.lore_entries.push({ keys: [], content: "", enabled: true, insertion_order: 100 });
            paintBody();
          }
        }, icon("plus", "icon icon-sm"), el("span", { text: "Add lore entry" }))
      );
    }

    function paintBody() {
      clear(body);
      if (tab === "greetings") paintGreetingsTab();
      else if (tab === "lore") paintLoreTab();
      else paintCardTab();
    }

    const saveBtn = el("button", {
      class: "btn btn-primary",
      type: "button",
      text: isNew ? "Create character" : "Save changes",
      onclick: async () => {
        const cleanName = draft.name.trim();
        if (!cleanName) {
          errEl.textContent = "Give the character a name.";
          errEl.hidden = false;
          tab = "card";
          seg.setValue("card", { silent: true });
          paintBody();
          return;
        }
        saveBtn.disabled = true;
        try {
          const payload = {
            ...(character || {}),
            name: cleanName.slice(0, 80),
            avatar: draft.avatar,
            tags: draft.tags.split(",").map((s) => s.trim()).filter(Boolean),
            description: draft.description,
            personality: draft.personality,
            scenario: draft.scenario,
            first_mes: draft.first_mes,
            mes_example: draft.mes_example,
            system_prompt: draft.system_prompt,
            alternate_greetings: draft.alternate_greetings.map((s) => s.trim()).filter(Boolean),
            lore_entries: draft.lore_entries.filter((e) => e.keys.length && e.content.trim()),
            favorite: character?.favorite ? 1 : 0
          };
          const id = await repo.saveCharacter(payload);
          dialogs.toast(isNew ? `Created ${payload.name}` : "Character saved", { kind: "success" });
          finish(id);
        } catch (e) {
          errEl.textContent = e?.message || "Could not save character.";
          errEl.hidden = false;
        } finally {
          saveBtn.disabled = false;
        }
      }
    });

    card.append(
      el("div", { class: "dlg-grab-zone" }, el("div", { class: "dlg-grab", "aria-hidden": "true" })),
      el("div", { class: "picker-head" },
        el("h2", { class: "dlg-title", text: isNew ? "New character" : `Edit ${character.name || "character"}` }),
        el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: () => finish(null) }, icon("close"))
      ),
      seg.el,
      body,
      errEl,
      el("div", { class: "dlg-actions" },
        el("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: () => finish(null) }),
        saveBtn
      )
    );
    dialog.appendChild(card);
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(null); });
    host.appendChild(dialog);
    try { dialog.showModal?.(); } catch { dialog.setAttribute("open", ""); }
    paintBody();
  });
}
