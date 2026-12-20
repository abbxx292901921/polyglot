// Full Persona CRUD & picker sheet (<dialog>). Shared by Characters header
// and the Chat composer persona quick-switch chip.

import { el, icon, clear } from "../dom.js";
import { updateSelection } from "../store.js";

export function openPersonaSheet({ repo, store, dialogs } = {}) {
  return new Promise((resolve) => {
    const host = document.getElementById("dialog-host");
    if (!host) { resolve(null); return; }

    const dialog = el("dialog", { class: "dlg dlg-sheet dlg-editor" });
    const card = el("div", { class: "dlg-card editor-card" });
    let listHost = el("div", { class: "persona-sheet-list" });
    let editing = null; // null | { id?, name, description, is_default }
    let personas = [];

    let settled = false;
    const finish = (val = null) => {
      if (settled) return;
      settled = true;
      try { if (dialog.open) dialog.close(); } catch { /* noop */ }
      dialog.remove();
      resolve(val);
    };

    const formArea = el("div", { class: "persona-editor-area", hidden: true });

    async function refresh() {
      personas = await repo.getPersonas();
      paint();
    }

    function openForm(persona = null) {
      editing = persona
        ? { id: persona.id, name: persona.name || "", description: persona.description || "", is_default: !!persona.is_default }
        : { id: null, name: "", description: "", is_default: personas.length === 0 };
      paintForm();
      formArea.hidden = false;
      listHost.hidden = true;
    }

    function closeForm() {
      editing = null;
      formArea.hidden = true;
      listHost.hidden = false;
      clear(formArea);
    }

    function paintForm() {
      clear(formArea);
      if (!editing) return;
      const nameIn = el("input", {
        class: "input",
        type: "text",
        placeholder: "e.g. Owen",
        maxlength: 80,
        value: editing.name,
        "aria-label": "Persona name"
      });
      const descIn = el("textarea", {
        class: "input textarea-tall",
        rows: 5,
        placeholder: "Pronouns, appearance, personality, context the character should know about you…",
        value: editing.description,
        "aria-label": "Persona description"
      });
      const defChk = el("input", { type: "checkbox", checked: !!editing.is_default, "aria-label": "Default persona" });
      const errEl = el("p", { class: "field-error", role: "alert", hidden: true });

      const saveBtn = el("button", {
        class: "btn btn-primary",
        type: "button",
        text: editing.id != null ? "Save persona" : "Create persona",
        onclick: async () => {
          const cleanName = nameIn.value.trim();
          if (!cleanName) {
            errEl.textContent = "Give the persona a name.";
            errEl.hidden = false;
            nameIn.focus?.();
            return;
          }
          saveBtn.disabled = true;
          try {
            const payload = {
              ...(editing.id != null ? { id: editing.id } : {}),
              name: cleanName.slice(0, 80),
              description: descIn.value,
              is_default: defChk.checked ? 1 : 0
            };
            const id = await repo.savePersona(payload);
            if (defChk.checked && id != null) await repo.setDefaultPersona(id);
            dialogs.toast(editing.id != null ? "Persona saved" : "Persona created", { kind: "success" });
            closeForm();
            await refresh();
          } catch (e) {
            errEl.textContent = e?.message || "Could not save persona.";
            errEl.hidden = false;
          } finally {
            saveBtn.disabled = false;
          }
        }
      });

      formArea.append(
        el("h3", { class: "section-heading", text: editing.id != null ? "Edit persona" : "New persona" }),
        el("label", { class: "field-label", text: "Name" }),
        nameIn,
        el("label", { class: "field-label", text: "Description" }),
        descIn,
        el("label", { class: "check-row" }, defChk, el("span", { text: "Set as default for new chats" })),
        errEl,
        el("div", { class: "dlg-actions" },
          el("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: closeForm }),
          saveBtn
        )
      );
      queueMicrotask(() => nameIn.focus?.());
    }

    function paint() {
      clear(listHost);
      const activeId = store.get().selection.personaId;
      for (const p of personas) {
        const selected = p.id === activeId;
        listHost.appendChild(el("div", { class: `list-row persona-row${selected ? " selected" : ""}` },
          el("button", {
            class: "persona-select",
            type: "button",
            onclick: () => {
              updateSelection(store, { personaId: p.id });
              dialogs.toast(`Active persona: ${p.name || "Persona"}`);
              finish(p.id);
            }
          },
            el("span", { class: "list-text" },
              el("span", { class: "list-title", text: `${p.name || "Persona"}${p.is_default ? " · default" : ""}` }),
              el("span", { class: "list-sub", text: p.description ? p.description.slice(0, 90) : "No description" })
            ),
            selected ? icon("check", "icon icon-sm picker-check") : null
          ),
          el("div", { class: "persona-row-actions" },
            el("button", {
              class: `icon-btn${p.is_default ? " accent" : ""}`,
              type: "button",
              "aria-label": p.is_default ? "Default persona" : `Set ${p.name} as default`,
              onclick: async () => {
                await repo.setDefaultPersona(p.id);
                dialogs.toast(`${p.name} is now default`);
                await refresh();
              }
            }, icon("star", "icon icon-sm")),
            el("button", {
              class: "icon-btn",
              type: "button",
              "aria-label": `Edit ${p.name}`,
              onclick: () => openForm(p)
            }, icon("edit", "icon icon-sm")),
            el("button", {
              class: "icon-btn danger",
              type: "button",
              "aria-label": `Delete ${p.name}`,
              disabled: personas.length <= 1,
              onclick: async () => {
                if (personas.length <= 1) return;
                const ok = await dialogs.sheetConfirm({
                  title: `Delete ${p.name || "persona"}?`,
                  message: "Chats using this persona will fall back to your default persona.",
                  confirmLabel: "Delete",
                  danger: true
                });
                if (!ok) return;
                await repo.deletePersona(p.id);
                if (store.get().selection.personaId === p.id) {
                  const rest = (await repo.getPersonas())[0];
                  updateSelection(store, { personaId: rest?.id ?? null });
                }
                dialogs.toast("Persona deleted");
                await refresh();
              }
            }, icon("trash", "icon icon-sm"))
          )
        ));
      }
      if (!personas.length) {
        listHost.appendChild(el("p", { class: "field-hint", text: "No personas yet. Tap New to create one." }));
      }
    }

    card.append(
      el("div", { class: "dlg-grab-zone" }, el("div", { class: "dlg-grab", "aria-hidden": "true" })),
      el("div", { class: "picker-head" },
        el("h2", { class: "dlg-title", text: "Personas" }),
        el("div", { class: "picker-head-actions" },
          el("button", {
            class: "btn btn-primary btn-sm",
            type: "button",
            onclick: () => openForm(null)
          }, icon("plus", "icon icon-sm"), el("span", { text: "New" })),
          el("button", {
            class: "icon-btn", type: "button", "aria-label": "Close",
            onclick: () => finish(null)
          }, icon("close"))
        )
      ),
      listHost,
      formArea
    );
    dialog.appendChild(card);
    dialog.addEventListener("cancel", (e) => { e.preventDefault(); finish(null); });
    dialog.addEventListener("click", (e) => { if (e.target === dialog) finish(null); });
    host.appendChild(dialog);
    try { dialog.showModal?.(); } catch { dialog.setAttribute("open", ""); }
    refresh().catch(() => {});
  });
}
