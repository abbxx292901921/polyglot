// Floating glass composer: expandable textarea, persona chip, and a circular
// accent send button that morphs into a stop square while a job is active.
// Draft persistence belongs to the view via onInput; the component owns only
// its input element and busy visual state.

import { el, icon, initialsOf } from "../dom.js";
import { bindAutogrow } from "../services/keyboard.js";

let composerSeq = 0;

export function createComposer({
  placeholder = "Message…",
  label = "Message",
  initialValue = "",
  persona = null,
  showPersona = true,
  onInput = null,
  onSend = null,
  onStop = null,
  onPersona = null
} = {}) {
  let busy = false;
  let personaValue = persona || null;
  const inputId = `composer-input-${++composerSeq}`;

  const input = el("textarea", {
    class: "composer-input",
    id: inputId,
    rows: 1,
    placeholder,
    autocomplete: "off",
    autocapitalize: "sentences",
    spellcheck: "true",
    enterkeyhint: "send",
    "aria-label": label
  });
  input.value = String(initialValue ?? "");

  const sendBtn = el("button", {
    class: "send-btn",
    type: "button",
    "aria-label": "Send message",
    onclick: () => clickSend()
  }, icon("send"));

  const personaInitial = el("span", { class: "persona-initial", "aria-hidden": "true" });
  const personaName = el("span", { class: "persona-name" });
  const personaBtn = el("button", {
    class: "persona-chip",
    type: "button",
    onclick: () => { try { onPersona?.(); } catch (e) { console.error("composer onPersona failed", e); } }
  }, personaInitial, personaName);

  const node = el("div", { class: "composer" }, personaBtn, input, sendBtn);
  const wrap = el("div", { class: "composer-wrap" }, node);

  const autogrow = bindAutogrow(input, { maxHeight: 132 });

  function hasText() {
    return !!String(input.value || "").trim();
  }

  function syncButton() {
    node.classList.toggle("is-busy", busy);
    sendBtn.classList.toggle("stop", busy);
    sendBtn.setAttribute("aria-label", busy ? "Stop generating" : "Send message");
    const desired = busy ? "stop" : "send";
    if (sendBtn.dataset.mode !== desired) {
      sendBtn.dataset.mode = desired;
      sendBtn.replaceChildren(icon(desired));
    }
    sendBtn.disabled = !busy && !hasText();
  }

  function setPersona(next) {
    personaValue = next || null;
    const visible = !!personaValue && showPersona;
    personaBtn.hidden = !visible;
    if (visible) {
      personaInitial.textContent = initialsOf(personaValue.name || "You", 1);
      personaName.textContent = personaValue.name || "You";
      personaBtn.setAttribute("aria-label", `Persona: ${personaValue.name || "You"}. Change persona`);
    }
  }

  function setValue(value, { silent = true } = {}) {
    input.value = String(value ?? "");
    autogrow.fit?.();
    syncButton();
    if (!silent) emitInput();
  }

  function emitInput() {
    syncButton();
    try { onInput?.(input.value); } catch (e) { console.error("composer onInput failed", e); }
  }

  function clear() {
    setValue("", { silent: true });
  }

  function submit() {
    if (busy || !hasText()) return;
    const value = input.value;
    try {
      onSend?.(value, { clear: () => setValue("", { silent: true }) });
    } catch (e) {
      console.error("composer onSend failed", e);
    }
  }

  function clickSend() {
    if (busy) {
      try { onStop?.(); } catch (e) { console.error("composer onStop failed", e); }
      return;
    }
    submit();
  }

  input.addEventListener("input", emitInput);
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || e.shiftKey || e.isComposing || e.keyCode === 229) return;
    e.preventDefault();
    submit();
  });

  setPersona(personaValue);
  syncButton();

  return {
    el: wrap,
    input,
    sendBtn,
    personaBtn,
    getValue: () => input.value,
    setValue,
    clear,
    focus() {
      try { input.focus({ preventScroll: true }); } catch { /* noop */ }
    },
    blur() {
      try { input.blur(); } catch { /* noop */ }
    },
    setPlaceholder(text) { input.placeholder = String(text ?? ""); },
    setPersona,
    setBusy(next, { pending = false } = {}) {
      busy = !!next;
      node.classList.toggle("is-pending", busy && pending);
      syncButton();
    },
    isBusy: () => busy,
    dispose() {
      try { autogrow(); } catch { /* noop */ }
    }
  };
}
