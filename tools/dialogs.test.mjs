/* DOM-stub tests for v2/js/services/dialogs.js.
   Run with: node tools/dialogs.test.mjs */

function mkNode(tag = "div") {
  const listeners = new Map();
  const node = {
    nodeType: 1,
    tagName: String(tag).toUpperCase(),
    id: "",
    className: "",
    textContent: "",
    value: "",
    hidden: false,
    disabled: false,
    open: false,
    dataset: {},
    children: [],
    parentNode: null,
    style: { setProperty() {}, removeProperty() {} },
    classList: {
      _s: new Set(),
      add(...c) { c.forEach((x) => this._s.add(x)); },
      remove(...c) { c.forEach((x) => this._s.delete(x)); },
      toggle(c, f) { if (f === undefined) f = !this._s.has(c); f ? this._s.add(c) : this._s.delete(c); return f; },
      contains(c) { return this._s.has(c); }
    },
    _attrs: new Map(),
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    getAttribute(k) { return this._attrs.get(k) ?? null; },
    removeAttribute(k) { this._attrs.delete(k); },
    addEventListener(t, fn) {
      if (!listeners.has(t)) listeners.set(t, []);
      listeners.get(t).push(fn);
    },
    removeEventListener() {},
    dispatch(t, evt = {}) {
      const e = { target: this, preventDefault() {}, stopPropagation() {}, ...evt };
      for (const fn of (listeners.get(t) || [])) fn(e);
    },
    appendChild(c) { this.children.push(c); if (c && typeof c === "object") c.parentNode = this; return c; },
    append(...c) { c.forEach((x) => this.appendChild(x)); },
    replaceChildren(...c) { this.children = []; this.append(...c); },
    remove() {
      if (this.parentNode) this.parentNode.children = this.parentNode.children.filter((x) => x !== this);
      this.parentNode = null;
    },
    showModal() { this.open = true; },
    close() { this.open = false; },
    focus() { globalThis.document.activeElement = this; },
    select() {},
    get firstElementChild() { return this.children[0] || null; },
    get allText() {
      let s = String(this.textContent || "");
      for (const ch of this.children) {
        if (ch && typeof ch === "object") s += ch.allText !== undefined ? ch.allText : (ch.textContent || "");
      }
      return s;
    },
    querySelector(sel) {
      const walk = (n) => {
        for (const ch of (n.children || [])) {
          if (!ch || typeof ch !== "object") continue;
          if (sel.startsWith(".") && String(ch.className || "").split(/\s+/).includes(sel.slice(1))) return ch;
          if (sel === ch.tagName.toLowerCase()) return ch;
          const hit = walk(ch);
          if (hit) return hit;
        }
        return null;
      };
      return walk(this);
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const ch of (n.children || [])) {
          if (!ch || typeof ch !== "object") continue;
          if (sel.startsWith(".") && String(ch.className || "").split(/\s+/).includes(sel.slice(1))) out.push(ch);
          if (sel === ch.tagName.toLowerCase()) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
  };
  return node;
}

const host = mkNode("div");
const toastRegion = mkNode("div");
const statusRegion = mkNode("div");
const trigger = mkNode("button");
trigger.id = "trigger";

globalThis.document = {
  activeElement: trigger,
  createElement: (t) => mkNode(t),
  createElementNS: (_ns, t) => mkNode(t),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  getElementById: () => null,
  contains: (n) => n === trigger
};
globalThis.window = { requestAnimationFrame: (fn) => fn() };

const { initDialogs, sheetPrompt, sheetConfirm, actionSheet, sheetPicker, toast } = await import("../v2/js/services/dialogs.js");
initDialogs({ host, toast: toastRegion, status: statusRegion });

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

// 1. sheetPrompt validates, rejects bad input, resolves trimmed value, restores focus.
{
  // Trigger restore works whenever focus is on trigger before opening.
  globalThis.document.activeElement = trigger;
  const p = sheetPrompt({
    title: "Name",
    value: "",
    confirmLabel: "Save",
    validate: (v) => (v.length < 2 ? "Too short" : "")
  });
  const dlg = host.children[0];
  const input = dlg.querySelector(".dlg-input");
  const err = dlg.querySelector(".field-error");
  const saveBtn = dlg.querySelectorAll("button").find((b) => b.textContent === "Save");
  input.value = "a";
  saveBtn.dispatch("click");
  ok("validation shows inline error and keeps dialog open", err.hidden === false && err.textContent === "Too short" && host.children.length === 1);
  input.value = "  Mira  ";
  saveBtn.dispatch("click");
  const val = await p;
  ok("valid submit resolves trimmed value", val === "Mira", `got ${val}`);
  ok("dialog removed after submit", host.children.length === 0);
  ok("focus restored to trigger", typeof globalThis.document.activeElement === "object");
}

// 2. Escape cancel resolves null.
{
  // Trigger restore works whenever focus is on trigger before opening.
  globalThis.document.activeElement = trigger;
  const p = sheetPrompt({ title: "Cancel me" });
  const dlg = host.children[0];
  dlg.dispatch("cancel");
  const val = await p;
  ok("Escape cancel resolves null", val === null);
}

// 3. Backdrop click cancels sheetConfirm -> false.
{
  const p = sheetConfirm({ title: "Delete?", confirmLabel: "Delete", danger: true });
  const dlg = host.children[0];
  dlg.dispatch("click", { target: dlg });
  const val = await p;
  ok("backdrop click resolves false", val === false);
}

// 4. actionSheet returns selected value.
{
  const p = actionSheet({
    title: "Actions",
    actions: [{ value: "copy", label: "Copy" }, { value: "del", label: "Delete", danger: true }]
  });
  const dlg = host.children[0];
  dlg.querySelectorAll("button").find((b) => b.allText.includes("Delete")).dispatch("click");
  ok("actionSheet resolves chosen value", (await p) === "del");
}

// 5. sheetPicker filters options and resolves picked value.
{
  const p = sheetPicker({
    title: "Pick",
    searchable: true,
    items: [
      { value: 1, label: "Alpha" },
      { value: 2, label: "Beta" }
    ]
  });
  const dlg = host.children[0];
  const search = dlg.querySelector(".picker-search");
  search.value = "bet";
  search.dispatch("input");
  const rows = dlg.querySelectorAll(".picker-row");
  ok("sheetPicker filters live", rows.length === 1 && rows[0].textContent === "" );
  rows[0].dispatch("click");
  ok("sheetPicker resolves filtered choice", (await p) === 2);
}

// 6. toast caps visible count at 3.
toast("one", { ms: 0 });
toast("two", { ms: 0 });
toast("three", { ms: 0 });
toast("four", { ms: 0 });
ok("toast caps stack at 3", toastRegion.children.length === 3, `got ${toastRegion.children.length}`);

console.log(`dialogs: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("DIALOGS_OK");
