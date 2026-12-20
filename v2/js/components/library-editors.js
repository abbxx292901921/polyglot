// Full M3 draft-based editors for Polyglot v2 Library:
// - Provider editor (key show/hide, proxy, Fetch models + metadata picker,
//   Test connection, one-tap OpenRouter/Gemini, "Use in preset")
// - Preset 5-tab draft editor (General / Prompt / Memory / Samplers / Toggles)
//   with model-aware thinking modes, Fetch modes, prompt library templates,
//   and SillyTavern/JSON preset import
// - Memory book editor (entries CRUD + JSON export/import)
// - Regex rule editor (compile validation + live prompt/display test drive)
//
// Draft-based invariant: nothing writes to IndexedDB until Save is tapped.
// API keys are never logged, announced, or included in error text.

import { el, icon, clear, downloadText } from "../dom.js";
import { segmented } from "./segmented.js";
import {
  DEFAULT_PROVIDER,
  DEFAULT_SAMPLERS,
  DEFAULT_PROMPTS,
  PROVIDER_PRESETS,
  PROMPT_TEMPLATES
} from "../../../js/config.js";
import { fetchModelCatalog, fetchReasoningModes } from "../../../js/api-client.js";
import { mergeReasoning, modeValues, describeMode } from "../../../js/reasoning-modes.js";
import { formatContext, formatPricePair } from "../../../js/model-catalog.js";
import { isSillyTavernPreset, convertSillyTavernPreset } from "../../../js/st-preset.js";
import { applyRules, compileRule, cleanFlags } from "../../../js/regex-engine.js";

function scrub(msg, secret) {
  let out = String(msg || "Error");
  if (secret && secret.length >= 4) out = out.split(secret).join("[redacted]");
  return out.slice(0, 320);
}

function makeSheet(title, onDirtyCheck) {
  const host = document.getElementById("dialog-host");
  if (!host) return null;
  const dialog = el("dialog", { class: "dlg dlg-sheet dlg-editor" });
  const card = el("div", { class: "dlg-card editor-card" });
  const dirtyDot = el("span", { class: "dirty-dot", hidden: true, title: "Unsaved changes", "aria-label": "Unsaved changes" });
  const titleEl = el("h2", { class: "dlg-title", text: title });
  let resolveFn = null;
  let settled = false;
  let onDispose = null;

  const forceClose = (val = null) => {
    if (settled) return;
    settled = true;
    try { onDispose?.(); } catch { /* noop */ }
    try { if (dialog.open) dialog.close(); } catch { /* noop */ }
    dialog.remove();
    resolveFn?.(val);
  };

  const requestClose = async () => {
    if (onDirtyCheck && onDirtyCheck()) {
      const leave = await onDirtyCheck("confirm");
      if (!leave) return;
    }
    forceClose(null);
  };

  const closeBtn = el("button", { class: "icon-btn", type: "button", "aria-label": "Close", onclick: requestClose }, icon("close"));
  card.append(
    el("div", { class: "dlg-grab-zone" }, el("div", { class: "dlg-grab", "aria-hidden": "true" })),
    el("div", { class: "picker-head" },
      el("div", { class: "editor-title-row" }, titleEl, dirtyDot),
      closeBtn
    )
  );
  dialog.appendChild(card);
  dialog.addEventListener("cancel", (e) => { e.preventDefault(); requestClose(); });
  dialog.addEventListener("click", (e) => { if (e.target === dialog) requestClose(); });
  host.appendChild(dialog);
  try { dialog.showModal?.(); } catch { dialog.setAttribute("open", ""); }
  const promise = new Promise((r) => { resolveFn = r; });
  return {
    dialog,
    card,
    dirtyDot,
    promise,
    forceClose,
    requestClose,
    setTitle: (t) => { titleEl.textContent = t; },
    setDirty: (d) => { dirtyDot.hidden = !d; },
    onDispose: (fn) => { onDispose = fn; }
  };
}

function modelMetaLine(m) {
  const parts = [];
  if (m.context_length) parts.push(`ctx ${formatContext(m.context_length)}`);
  if (m.max_completion_tokens) parts.push(`out ${formatContext(m.max_completion_tokens)}`);
  const price = formatPricePair(m.pricing);
  if (price) parts.push(price);
  if (Array.isArray(m.input_modalities) && m.input_modalities.length) parts.push(m.input_modalities.join("+"));
  if (m.reasoning?.efforts?.length) parts.push(`think:${m.reasoning.efforts.join("/")}`);
  return parts.join(" · ") || "No extra metadata";
}

// --- 1. Provider Draft Editor -----------------------------------------------

export function openProviderEditor({ provider = null, preset = null, repo, dialogs }) {
  const isNew = !provider || provider.id == null;
  const draft = {
    name: String(provider?.name || (isNew ? "New provider" : "")),
    base_url: String(provider?.base_url ?? DEFAULT_PROVIDER.base_url),
    api_key: String(provider?.api_key || ""),
    use_proxy: !!provider?.use_proxy,
    proxy_url: String(provider?.proxy_url || "")
  };
  let dirty = false;
  let showKey = false;
  let fetchedCatalog = [];

  const sheet = makeSheet(isNew ? "New provider" : `Edit ${provider.name || "provider"}`, async (mode) => {
    if (mode !== "confirm") return dirty;
    return dialogs.sheetConfirm({
      title: "Discard unsaved changes?",
      message: "Your edits to this provider have not been saved.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
      danger: true
    });
  });
  if (!sheet) return Promise.resolve(null);

  const markDirty = () => { dirty = true; sheet.setDirty(true); };
  const statusEl = el("p", { class: "editor-status", role: "status", hidden: true });
  const setStatus = (msg, kind = "") => {
    statusEl.textContent = scrub(msg, draft.api_key);
    statusEl.className = `editor-status${kind ? ` is-${kind}` : ""}`;
    statusEl.hidden = !msg;
  };

  const nameIn = el("input", { class: "input", type: "text", value: draft.name, placeholder: "e.g. OpenRouter", "aria-label": "Provider name" });
  nameIn.addEventListener("input", () => { draft.name = nameIn.value; markDirty(); });

  const urlIn = el("input", { class: "input", type: "url", value: draft.base_url, placeholder: "https://api.openai.com", autocapitalize: "none", spellcheck: "false", "aria-label": "Base URL" });
  urlIn.addEventListener("input", () => { draft.base_url = urlIn.value; markDirty(); });

  const keyIn = el("input", { class: "input key-input", type: "password", value: draft.api_key, placeholder: "sk-… / AIza…", autocomplete: "off", autocapitalize: "none", spellcheck: "false", "aria-label": "API key" });
  keyIn.addEventListener("input", () => { draft.api_key = keyIn.value; markDirty(); });
  const eyeBtn = el("button", {
    class: "icon-btn", type: "button", "aria-label": "Show API key",
    onclick: () => {
      showKey = !showKey;
      keyIn.type = showKey ? "text" : "password";
      eyeBtn.setAttribute("aria-label", showKey ? "Hide API key" : "Show API key");
      eyeBtn.replaceChildren(icon(showKey ? "eye-off" : "eye", "icon icon-sm"));
    }
  }, icon("eye", "icon icon-sm"));

  const proxyChk = el("input", { type: "checkbox", checked: draft.use_proxy, "aria-label": "Use reverse proxy" });
  const proxyIn = el("input", { class: "input", type: "url", value: draft.proxy_url, placeholder: "https://your-relay.workers.dev", autocapitalize: "none", spellcheck: "false", hidden: !draft.use_proxy, "aria-label": "Proxy URL" });
  proxyChk.addEventListener("change", () => {
    draft.use_proxy = !!proxyChk.checked;
    proxyIn.hidden = !draft.use_proxy;
    markDirty();
  });
  proxyIn.addEventListener("input", () => { draft.proxy_url = proxyIn.value; markDirty(); });

  const applyStarter = (key) => {
    const p = PROVIDER_PRESETS?.[key];
    if (!p) return;
    draft.name = p.name || key;
    draft.base_url = p.base_url || "";
    nameIn.value = draft.name;
    urlIn.value = draft.base_url;
    if (p.key_hint) keyIn.placeholder = p.key_hint;
    markDirty();
    setStatus(`Filled ${p.name} defaults${p.starter_model ? ` (starter model: ${p.starter_model})` : ""}. Save when ready.`, "ok");
  };

  const modelsBtn = el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Fetch models" });
  const testBtn = el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Test connection" });

  testBtn.addEventListener("click", async () => {
    if (!draft.base_url.trim()) { setStatus("Enter a base URL first.", "err"); return; }
    testBtn.disabled = true;
    setStatus("Testing connection…");
    try {
      const list = await fetchModelCatalog({
        base_url: draft.base_url.trim(),
        api_key: draft.api_key.trim(),
        use_proxy: draft.use_proxy,
        proxy_url: draft.proxy_url.trim()
      });
      fetchedCatalog = list;
      setStatus(`Connected — ${list.length} model${list.length === 1 ? "" : "s"} available.`, "ok");
    } catch (e) {
      setStatus(e?.message || "Connection failed.", "err");
    } finally {
      testBtn.disabled = false;
    }
  });

  modelsBtn.addEventListener("click", async () => {
    if (!draft.base_url.trim()) { setStatus("Enter a base URL first.", "err"); return; }
    modelsBtn.disabled = true;
    setStatus("Fetching /models…");
    try {
      fetchedCatalog = await fetchModelCatalog({
        base_url: draft.base_url.trim(),
        api_key: draft.api_key.trim(),
        use_proxy: draft.use_proxy,
        proxy_url: draft.proxy_url.trim()
      });
      if (!fetchedCatalog.length) {
        setStatus("Provider returned an empty model list.", "err");
        return;
      }
      setStatus(`Loaded ${fetchedCatalog.length} models.`, "ok");
      const items = fetchedCatalog.map((m) => ({
        value: m.id,
        label: m.name && m.name !== m.id ? `${m.name} (${m.id})` : m.id,
        sub: modelMetaLine(m),
        keywords: `${m.id} ${m.name || ""}`
      }));
      const picked = await dialogs.sheetPicker({
        title: "Choose a model",
        message: "Select a model to apply to the active preset.",
        items,
        value: preset?.model || null,
        searchable: true
      });
      if (!picked) return;
      const meta = fetchedCatalog.find((m) => m.id === picked) || null;
      if (preset) {
        await repo.savePreset({ ...preset, model: picked, model_meta: meta || undefined });
        dialogs.toast(`Preset model set to ${picked}`, { kind: "success" });
        setStatus(`Applied ${picked} to preset “${preset.name}”.`, "ok");
      } else {
        setStatus(`Selected ${picked}. Open a preset to assign it.`, "ok");
      }
    } catch (e) {
      setStatus(e?.message || "Could not fetch models.", "err");
    } finally {
      modelsBtn.disabled = false;
    }
  });

  const saveBtn = el("button", {
    class: "btn btn-primary",
    type: "button",
    text: isNew ? "Add provider" : "Save provider",
    onclick: async () => {
      const cleanName = draft.name.trim();
      if (!cleanName) { setStatus("Give the provider a name.", "err"); return; }
      if (draft.base_url.trim() && !/^https?:\/\/\S+$/i.test(draft.base_url.trim())) {
        setStatus("Base URL must start with http:// or https://.", "err");
        return;
      }
      saveBtn.disabled = true;
      try {
        const id = await repo.saveProvider({
          ...(provider || {}),
          name: cleanName.slice(0, 60),
          base_url: draft.base_url.trim(),
          api_key: draft.api_key,
          use_proxy: draft.use_proxy ? 1 : 0,
          proxy_url: draft.proxy_url.trim()
        });
        dirty = false;
        dialogs.toast(isNew ? "Provider added" : "Provider saved", { kind: "success" });
        sheet.forceClose(id);
      } catch (e) {
        setStatus(e?.message || "Could not save provider.", "err");
      } finally {
        saveBtn.disabled = false;
      }
    }
  });

  const oneTap = el("div", { class: "chip-row" },
    PROVIDER_PRESETS?.openrouter ? el("button", { class: "chip", type: "button", text: "+ OpenRouter", onclick: () => applyStarter("openrouter") }) : null,
    PROVIDER_PRESETS?.gemini ? el("button", { class: "chip", type: "button", text: "+ Gemini", onclick: () => applyStarter("gemini") }) : null
  );

  const body = el("div", { class: "editor-body" },
    el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Quick starters" }), oneTap),
    el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Name" }), nameIn),
    el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Base URL" }), urlIn),
    el("div", { class: "form-field" },
      el("label", { class: "field-label", text: "API key" }),
      el("div", { class: "key-row" }, keyIn, eyeBtn),
      el("p", { class: "field-hint", text: "Stored only on this device. Sent solely in the Authorization header." })
    ),
    el("label", { class: "check-row" }, proxyChk, el("span", { text: "Use reverse proxy (CORS relay)" })),
    proxyIn,
    el("div", { class: "card-actions" }, testBtn, modelsBtn),
    statusEl
  );

  sheet.card.append(
    body,
    el("div", { class: "dlg-actions" },
      el("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: () => sheet.requestClose() }),
      saveBtn
    )
  );
  return sheet.promise;
}

// --- 2. Preset 5-Tab Draft Editor -------------------------------------------

export function openPresetEditor({ preset = null, provider = null, repo, dialogs }) {
  const isNew = !preset || preset.id == null;
  const draft = {
    name: String(preset?.name || (isNew ? "New preset" : "")),
    model: String(preset?.model || preset?.connection?.model || ""),
    model_meta: preset?.model_meta || null,
    reasoning_mode: String(preset?.reasoning_mode || "off"),
    reasoning_value: String(preset?.reasoning_value || ""),
    reasoning_budget: Number(preset?.reasoning_budget ?? preset?.thinking_budget ?? 2048),
    reasoning_kwargs: String(preset?.reasoning_kwargs || ""),
    reasoning_modes: preset?.reasoning_modes || null,
    reasoning_style: String(preset?.reasoning_style || ""),
    agentic_format: String(preset?.agentic_format || "auto"),
    samplers: { ...DEFAULT_SAMPLERS, ...(preset?.samplers || {}) },
    prompts: { ...DEFAULT_PROMPTS, ...(preset?.prompts || {}) }
  };
  let tab = "general";
  let dirty = false;

  const sheet = makeSheet(isNew ? "New preset" : `Edit ${preset.name || "preset"}`, async (mode) => {
    if (mode !== "confirm") return dirty;
    return dialogs.sheetConfirm({
      title: "Discard unsaved changes?",
      message: "Your edits to this preset have not been saved.",
      confirmLabel: "Discard",
      cancelLabel: "Keep editing",
      danger: true
    });
  });
  if (!sheet) return Promise.resolve(null);

  const markDirty = () => { dirty = true; sheet.setDirty(true); };
  const body = el("div", { class: "editor-body" });
  const statusEl = el("p", { class: "editor-status", role: "status", hidden: true });
  const setStatus = (msg, kind = "") => {
    statusEl.textContent = String(msg || "");
    statusEl.className = `editor-status${kind ? ` is-${kind}` : ""}`;
    statusEl.hidden = !msg;
  };

  const seg = segmented({
    label: "Preset sections",
    options: [
      { value: "general", label: "General" },
      { value: "prompt", label: "Prompt" },
      { value: "memory", label: "Memory" },
      { value: "samplers", label: "Samplers" },
      { value: "toggles", label: "Think" }
    ],
    value: tab,
    onChange: (next) => { tab = next; paint(); }
  });
  sheet.onDispose(() => seg.dispose?.());

  function paintGeneral() {
    const nameIn = el("input", { class: "input", type: "text", value: draft.name, "aria-label": "Preset name" });
    nameIn.addEventListener("input", () => { draft.name = nameIn.value; markDirty(); });
    const modelIn = el("input", { class: "input", type: "text", value: draft.model, placeholder: "e.g. openrouter/auto", autocapitalize: "none", spellcheck: "false", "aria-label": "Model ID" });
    modelIn.addEventListener("input", () => { draft.model = modelIn.value; draft.model_meta = null; markDirty(); });

    const importIn = el("input", { class: "sr-only", type: "file", accept: "application/json,.json" });
    importIn.addEventListener("change", async () => {
      const f = importIn.files?.[0];
      importIn.value = "";
      if (!f) return;
      let json;
      try {
        json = JSON.parse(await f.text());
      } catch {
        setStatus("Could not parse preset JSON — file may be truncated.", "err");
        return;
      }
      if (isSillyTavernPreset(json)) {
        try {
          const conv = convertSillyTavernPreset(json, f.name);
          if (conv.preset.name) draft.name = conv.preset.name;
          if (conv.preset.prompts) draft.prompts = { ...draft.prompts, ...conv.preset.prompts };
          if (conv.preset.samplers) draft.samplers = { ...draft.samplers, ...conv.preset.samplers };
          if (conv.preset.reasoning_mode) draft.reasoning_mode = conv.preset.reasoning_mode;
          if (conv.preset.reasoning_value) draft.reasoning_value = conv.preset.reasoning_value;
          markDirty();
          const kept = (conv.stats?.systemBlocks ?? 0) + (conv.stats?.noteBlocks ?? 0);
          setStatus(`Imported SillyTavern preset (${kept} blocks kept, ${conv.stats?.droppedBlocks ?? 0} skipped). Save to keep.`, "ok");
          paint();
        } catch (e) {
          setStatus(e?.message || "SillyTavern conversion failed.", "err");
        }
      } else if (json && typeof json === "object" && json.samplers) {
        if (json.name) draft.name = String(json.name);
        if (json.model) draft.model = String(json.model);
        draft.samplers = { ...draft.samplers, ...(json.samplers || {}) };
        if (json.prompts) draft.prompts = { ...draft.prompts, ...json.prompts };
        markDirty();
        setStatus("Imported Polyglot preset JSON. Save to keep.", "ok");
        paint();
      } else {
        setStatus("Unrecognized preset JSON format.", "err");
      }
    });

    body.append(
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Preset name" }), nameIn),
      el("div", { class: "form-field" },
        el("label", { class: "field-label", text: "Model ID" }),
        modelIn,
        draft.model_meta ? el("p", { class: "field-hint", text: modelMetaLine(draft.model_meta) }) : null
      ),
      el("div", { class: "card-actions" },
        el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Import JSON / SillyTavern", onclick: () => importIn.click() }),
        importIn
      )
    );
  }

  function paintPrompt() {
    const picker = el("select", { class: "input", "aria-label": "Prompt template" },
      ...PROMPT_TEMPLATES.map((t) => el("option", { value: t.id, text: t.name }))
    );
    const blurb = el("p", { class: "field-hint", text: PROMPT_TEMPLATES[0]?.blurb || "" });
    picker.addEventListener("change", () => {
      const t = PROMPT_TEMPLATES.find((x) => x.id === picker.value);
      blurb.textContent = t?.blurb || "";
    });
    const sysTa = el("textarea", { class: "input textarea-tall", rows: 6, value: draft.prompts.system || "", "aria-label": "System prompt" });
    sysTa.addEventListener("input", () => { draft.prompts.system = sysTa.value; markDirty(); });
    const jbTa = el("textarea", { class: "input", rows: 3, value: draft.prompts.jailbreak || "", "aria-label": "Jailbreak" });
    jbTa.addEventListener("input", () => { draft.prompts.jailbreak = jbTa.value; markDirty(); });
    const preChk = el("input", { type: "checkbox", checked: !!draft.prompts.prefill_enabled, "aria-label": "Enable prefill" });
    preChk.addEventListener("change", () => { draft.prompts.prefill_enabled = !!preChk.checked; markDirty(); });
    const preTa = el("textarea", { class: "input", rows: 2, value: draft.prompts.prefill_text || "", placeholder: "Optional assistant prefill (e.g. *)", "aria-label": "Prefill text" });
    preTa.addEventListener("input", () => { draft.prompts.prefill_text = preTa.value; markDirty(); });

    body.append(
      el("div", { class: "form-field" },
        el("label", { class: "field-label", text: "Prompt library" }),
        el("div", { class: "form-row-split" },
          picker,
          el("button", {
            class: "btn btn-secondary btn-sm", type: "button", text: "Use template",
            onclick: () => {
              const t = PROMPT_TEMPLATES.find((x) => x.id === picker.value);
              if (!t?.prompts) return;
              draft.prompts = { ...draft.prompts, ...t.prompts };
              sysTa.value = draft.prompts.system || "";
              jbTa.value = draft.prompts.jailbreak || "";
              preChk.checked = !!draft.prompts.prefill_enabled;
              preTa.value = draft.prompts.prefill_text || "";
              markDirty();
              setStatus(`Loaded template “${t.name}”. Save to persist.`, "ok");
            }
          })
        ),
        blurb
      ),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "System prompt" }), sysTa),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Post-lore instruction" }), jbTa),
      el("div", { class: "form-field" },
        el("label", { class: "check-row" }, preChk, el("span", { text: "Assistant prefill" })),
        preTa
      )
    );
  }

  function paintMemory() {
    const noteTa = el("textarea", { class: "input", rows: 4, value: draft.prompts.authors_note || "", placeholder: "Injected as a system message near the bottom of history…", "aria-label": "Author's note" });
    noteTa.addEventListener("input", () => { draft.prompts.authors_note = noteTa.value; markDirty(); });
    const depthIn = el("input", { class: "input input-num", type: "number", min: "0", max: "20", value: String(draft.prompts.authors_note_depth ?? 2), "aria-label": "Author's note depth" });
    depthIn.addEventListener("input", () => { draft.prompts.authors_note_depth = Math.max(0, Number(depthIn.value) || 0); markDirty(); });
    const ctxIn = el("input", { class: "input input-num", type: "number", min: "1024", max: "2000000", step: "512", value: String(draft.samplers.context_window_limit ?? 8192), "aria-label": "Context window limit" });
    ctxIn.addEventListener("input", () => { draft.samplers.context_window_limit = Math.max(1024, Number(ctxIn.value) || 8192); markDirty(); });

    body.append(
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Context window limit (tokens)" }), ctxIn),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Author's note" }), noteTa),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Injection depth (turns from end)" }), depthIn)
    );
  }

  function numField(labelText, key, { min, max, step = "0.05", fallback = 0 } = {}) {
    const inp = el("input", {
      class: "input", type: "number",
      min: min != null ? String(min) : undefined,
      max: max != null ? String(max) : undefined,
      step: String(step),
      value: String(draft.samplers[key] ?? fallback),
      "aria-label": labelText
    });
    inp.addEventListener("input", () => {
      draft.samplers[key] = inp.value === "" ? fallback : Number(inp.value);
      markDirty();
    });
    return el("div", { class: "form-field" }, el("label", { class: "field-label", text: labelText }), inp);
  }

  function paintSamplers() {
    const stopIn = el("input", {
      class: "input", type: "text",
      value: Array.isArray(draft.samplers.stop) ? draft.samplers.stop.join(", ") : "",
      placeholder: "Optional stop sequences (comma-separated)",
      "aria-label": "Stop sequences"
    });
    stopIn.addEventListener("input", () => {
      draft.samplers.stop = stopIn.value.split(",").map((s) => s.trim()).filter(Boolean);
      markDirty();
    });
    body.append(
      el("div", { class: "form-grid-2" },
        numField("Temperature", "temperature", { min: 0, max: 2, step: 0.05, fallback: 0.9 }),
        numField("Top P", "top_p", { min: 0, max: 1, step: 0.05, fallback: 1.0 }),
        numField("Max tokens", "max_tokens", { min: 64, max: 131072, step: 64, fallback: 800 }),
        numField("Frequency penalty", "frequency_penalty", { min: -2, max: 2, step: 0.05, fallback: 0 }),
        numField("Presence penalty", "presence_penalty", { min: -2, max: 2, step: 0.05, fallback: 0 })
      ),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Stop sequences" }), stopIn)
    );
  }

  function paintThink() {
    const resolved = mergeReasoning(draft, {}, draft.model);
    const modeSel = el("select", { class: "input", "aria-label": "Thinking mode" },
      ...["off", "effort", "budget", "kwargs", "anthropic", "custom"].map((m) =>
        el("option", { value: m, text: m === "off" ? "Off (no knob)" : m, selected: draft.reasoning_mode === m })
      )
    );
    modeSel.addEventListener("change", () => { draft.reasoning_mode = modeSel.value; markDirty(); paint(); });

    const fetchModesBtn = el("button", {
      class: "btn btn-secondary btn-sm", type: "button", text: "Fetch modes",
      onclick: async () => {
        if (!draft.model.trim()) { setStatus("Set a model ID first.", "err"); return; }
        fetchModesBtn.disabled = true;
        setStatus("Resolving reasoning modes…");
        try {
          const res = await fetchReasoningModes({
            model: draft.model.trim(),
            base_url: provider?.base_url || "",
            use_proxy: !!provider?.use_proxy,
            proxy_url: provider?.proxy_url || ""
          });
          draft.reasoning_modes = res.descriptor;
          markDirty();
          setStatus(res.note, res.source === "none" ? "" : "ok");
          paint();
        } catch (e) {
          setStatus(e?.message || "Could not fetch modes.", "err");
        } finally {
          fetchModesBtn.disabled = false;
        }
      }
    });

    const valRow = el("div", { class: "form-field" });
    if (draft.reasoning_mode === "effort" || draft.reasoning_mode === "kwargs") {
      const vals = modeValues(resolved.descriptor, draft.reasoning_mode) || ["low", "medium", "high"];
      const sel = el("select", { class: "input", "aria-label": "Thinking level" },
        ...vals.map((v) => el("option", { value: v, text: v, selected: draft.reasoning_value === v }))
      );
      sel.addEventListener("change", () => { draft.reasoning_value = sel.value; markDirty(); });
      valRow.append(el("label", { class: "field-label", text: "Mode value" }), sel);
    } else if (draft.reasoning_mode === "budget" || draft.reasoning_mode === "anthropic") {
      const inp = el("input", { class: "input", type: "number", value: String(draft.reasoning_budget ?? 2048), "aria-label": "Thinking budget" });
      inp.addEventListener("input", () => { draft.reasoning_budget = Number(inp.value) || 2048; markDirty(); });
      valRow.append(el("label", { class: "field-label", text: "Token budget" }), inp);
    } else if (draft.reasoning_mode === "custom") {
      const ta = el("textarea", { class: "input", rows: 3, value: draft.reasoning_kwargs, placeholder: '{"reasoning_effort":"high"}', "aria-label": "Custom JSON" });
      ta.addEventListener("input", () => { draft.reasoning_kwargs = ta.value; markDirty(); });
      valRow.append(el("label", { class: "field-label", text: "Custom JSON body fields" }), ta);
    }

    const agenticSel = el("select", { class: "input", "aria-label": "Agentic format" },
      ...["auto", "on", "off"].map((v) => el("option", { value: v, text: v, selected: draft.agentic_format === v }))
    );
    agenticSel.addEventListener("change", () => { draft.agentic_format = agenticSel.value; markDirty(); });

    const styleSel = el("select", { class: "input", "aria-label": "Reasoning style softener" },
      ...[["", "None"], ["brief", "Brief"], ["terse", "Terse"]].map(([v, label]) =>
        el("option", { value: v, text: label, selected: draft.reasoning_style === v })
      )
    );
    styleSel.addEventListener("change", () => { draft.reasoning_style = styleSel.value; markDirty(); });

    body.append(
      el("div", { class: "form-field" },
        el("label", { class: "field-label", text: "Thinking mode" }),
        el("div", { class: "form-row-split" }, modeSel, fetchModesBtn),
        el("p", { class: "field-hint", text: describeMode(resolved.descriptor, draft.reasoning_mode) || "Controls reasoning wire keys per model." })
      ),
      valRow.children.length ? valRow : null,
      el("div", { class: "form-grid-2" },
        el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Agentic role shape" }), agenticSel),
        el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Reasoning softener" }), styleSel)
      )
    );
  }

  function paint() {
    clear(body);
    if (tab === "prompt") paintPrompt();
    else if (tab === "memory") paintMemory();
    else if (tab === "samplers") paintSamplers();
    else if (tab === "toggles") paintThink();
    else paintGeneral();
  }

  const saveBtn = el("button", {
    class: "btn btn-primary",
    type: "button",
    text: isNew ? "Add preset" : "Save preset",
    onclick: async () => {
      const cleanName = draft.name.trim();
      if (!cleanName) { setStatus("Give the preset a name.", "err"); return; }
      if (draft.reasoning_mode === "custom" && draft.reasoning_kwargs.trim()) {
        try { JSON.parse(draft.reasoning_kwargs); }
        catch { setStatus("Custom JSON is not valid JSON.", "err"); return; }
      }
      saveBtn.disabled = true;
      try {
        const id = await repo.savePreset({
          ...(preset || {}),
          name: cleanName.slice(0, 60),
          model: draft.model.trim(),
          model_meta: draft.model_meta || undefined,
          reasoning_mode: draft.reasoning_mode,
          reasoning_value: draft.reasoning_value,
          reasoning_budget: draft.reasoning_budget,
          reasoning_kwargs: draft.reasoning_kwargs,
          reasoning_modes: draft.reasoning_modes,
          reasoning_style: draft.reasoning_style,
          agentic_format: draft.agentic_format,
          samplers: { ...draft.samplers },
          prompts: { ...draft.prompts }
        });
        dirty = false;
        dialogs.toast(isNew ? "Preset added" : "Preset saved", { kind: "success" });
        sheet.forceClose(id);
      } catch (e) {
        setStatus(e?.message || "Could not save preset.", "err");
      } finally {
        saveBtn.disabled = false;
      }
    }
  });

  sheet.card.append(
    seg.el,
    body,
    statusEl,
    el("div", { class: "dlg-actions" },
      el("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: () => sheet.requestClose() }),
      saveBtn
    )
  );
  paint();
  return sheet.promise;
}

// --- 3. Memory Book Full Editor ---------------------------------------------

export function openBookEditor({ book = null, characters = [], repo, dialogs }) {
  const isNew = !book || book.id == null;
  const draft = {
    name: String(book?.name || ""),
    character_id: book?.character_id ?? null,
    enabled: book?.enabled !== false && book?.enabled !== 0,
    entries: Array.isArray(book?.entries)
      ? book.entries.map((e) => ({
          keys: Array.isArray(e.keys) ? [...e.keys] : [],
          content: String(e.content || ""),
          enabled: e.enabled !== false,
          insertion_order: Number(e.insertion_order ?? 100) || 100
        }))
      : []
  };
  let dirty = false;
  const sheet = makeSheet(isNew ? "New memory book" : `Edit ${book.name || "book"}`, async (mode) => {
    if (mode !== "confirm") return dirty;
    return dialogs.sheetConfirm({ title: "Discard changes?", message: "Unsaved lorebook edits will be lost.", confirmLabel: "Discard", danger: true });
  });
  if (!sheet) return Promise.resolve(null);
  const markDirty = () => { dirty = true; sheet.setDirty(true); };

  const body = el("div", { class: "editor-body" });
  const paint = () => {
    clear(body);
    const nameIn = el("input", { class: "input", type: "text", value: draft.name, placeholder: "e.g. Hollow Pines lore", "aria-label": "Book name" });
    nameIn.addEventListener("input", () => { draft.name = nameIn.value; markDirty(); });
    const scopeSel = el("select", { class: "input", "aria-label": "Scope" },
      el("option", { value: "shared", text: "Shared (all characters)", selected: draft.character_id == null }),
      ...characters.map((c) => el("option", { value: String(c.id), text: c.name || "Character", selected: draft.character_id === c.id }))
    );
    scopeSel.addEventListener("change", () => {
      draft.character_id = scopeSel.value === "shared" ? null : Number(scopeSel.value);
      markDirty();
    });
    const enChk = el("input", { type: "checkbox", checked: draft.enabled, "aria-label": "Book enabled" });
    enChk.addEventListener("change", () => { draft.enabled = !!enChk.checked; markDirty(); });

    const importIn = el("input", { class: "sr-only", type: "file", accept: "application/json,.json" });
    importIn.addEventListener("change", async () => {
      const f = importIn.files?.[0];
      importIn.value = "";
      if (!f) return;
      try {
        const json = JSON.parse(await f.text());
        const entries = Array.isArray(json.entries) ? json.entries : (Array.isArray(json) ? json : []);
        for (const e of entries) {
          draft.entries.push({
            keys: Array.isArray(e.keys) ? e.keys.map(String) : (Array.isArray(e.key) ? e.key.map(String) : []),
            content: String(e.content || ""),
            enabled: e.enabled !== false,
            insertion_order: Number(e.insertion_order ?? e.order ?? 100) || 100
          });
        }
        markDirty();
        dialogs.toast(`Added ${entries.length} entries`, { kind: "success" });
        paint();
      } catch {
        dialogs.toast("Invalid lorebook JSON", { kind: "error" });
      }
    });

    const list = el("div", { class: "editor-list" });
    draft.entries.forEach((entry, idx) => {
      const keysIn = el("input", { class: "input", type: "text", value: entry.keys.join(", "), placeholder: "keywords, comma separated" });
      keysIn.addEventListener("input", () => { entry.keys = keysIn.value.split(",").map((s) => s.trim()).filter(Boolean); markDirty(); });
      const ordIn = el("input", { class: "input input-num", type: "number", value: String(entry.insertion_order ?? 100) });
      ordIn.addEventListener("input", () => { entry.insertion_order = Number(ordIn.value) || 0; markDirty(); });
      const textIn = el("textarea", { class: "input", rows: 3, value: entry.content, placeholder: "Lore text injected when keywords appear…" });
      textIn.addEventListener("input", () => { entry.content = textIn.value; markDirty(); });
      const chk = el("input", { type: "checkbox", checked: entry.enabled !== false });
      chk.addEventListener("change", () => { entry.enabled = !!chk.checked; markDirty(); });

      list.appendChild(el("div", { class: "card editor-item" },
        el("div", { class: "editor-item-head" },
          el("label", { class: "check-row" }, chk, el("span", { text: `Entry ${idx + 1}` })),
          el("button", {
            class: "icon-btn danger", type: "button", "aria-label": "Delete entry",
            onclick: () => { draft.entries.splice(idx, 1); markDirty(); paint(); }
          }, icon("trash", "icon icon-sm"))
        ),
        el("div", { class: "form-row-split" }, keysIn, ordIn),
        textIn
      ));
    });

    body.append(
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Name" }), nameIn),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Scope" }), scopeSel),
      el("label", { class: "check-row" }, enChk, el("span", { text: "Enabled in prompt scanning" })),
      el("div", { class: "card-actions" },
        el("button", {
          class: "btn btn-secondary btn-sm", type: "button", text: "Add entry",
          onclick: () => { draft.entries.push({ keys: [], content: "", enabled: true, insertion_order: 100 }); markDirty(); paint(); }
        }),
        el("button", { class: "btn btn-secondary btn-sm", type: "button", text: "Import JSON", onclick: () => importIn.click() }),
        el("button", {
          class: "btn btn-ghost btn-sm", type: "button", text: "Export JSON",
          onclick: () => {
            downloadText(`${(draft.name || "lorebook").toLowerCase().replace(/[^a-z0-9]+/g, "-")}.json`, JSON.stringify({ name: draft.name, entries: draft.entries }, null, 2));
            dialogs.toast("Book exported", { kind: "success" });
          }
        }),
        importIn
      ),
      list
    );
  };

  const saveBtn = el("button", {
    class: "btn btn-primary", type: "button", text: isNew ? "Create book" : "Save book",
    onclick: async () => {
      if (!draft.name.trim()) { dialogs.toast("Give the book a name.", { kind: "error" }); return; }
      const id = await repo.saveLorebook({
        ...(book || {}),
        name: draft.name.trim().slice(0, 80),
        character_id: draft.character_id,
        enabled: draft.enabled ? 1 : 0,
        entries: draft.entries.filter((e) => e.keys.length && e.content.trim())
      });
      dirty = false;
      dialogs.toast(isNew ? "Book created" : "Book saved", { kind: "success" });
      sheet.forceClose(id);
    }
  });

  sheet.card.append(
    body,
    el("div", { class: "dlg-actions" },
      el("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: () => sheet.requestClose() }),
      saveBtn
    )
  );
  paint();
  return sheet.promise;
}

// --- 4. Regex Rule Editor + Live Test Drive ---------------------------------

export function openRegexEditor({ rule = null, characters = [], repo, dialogs }) {
  const isNew = !rule || rule.id == null;
  const draft = {
    name: String(rule?.name || ""),
    pattern: String(rule?.pattern || ""),
    flags: String(rule?.flags || "g"),
    replacement: String(rule?.replacement || ""),
    place: String(rule?.place || "both"),
    character_id: rule?.character_id ?? null,
    enabled: rule?.enabled !== false && rule?.enabled !== 0
  };
  let sample = "She whispered, \"hello there\" *softly* [OOC: ignore].";
  let dirty = false;

  const sheet = makeSheet(isNew ? "New regex rule" : `Edit ${rule.name || "rule"}`, async (mode) => {
    if (mode !== "confirm") return dirty;
    return dialogs.sheetConfirm({ title: "Discard changes?", message: "Unsaved regex edits will be lost.", confirmLabel: "Discard", danger: true });
  });
  if (!sheet) return Promise.resolve(null);
  const markDirty = () => { dirty = true; sheet.setDirty(true); };

  const statusEl = el("p", { class: "editor-status", role: "status" });
  const testPromptOut = el("p", { class: "regex-test-out" });
  const testDisplayOut = el("p", { class: "regex-test-out" });

  const updatePreview = () => {
    const flags = cleanFlags(draft.flags || "g");
    const re = compileRule({ ...draft, enabled: 1, flags });
    if (!re) {
      statusEl.textContent = draft.pattern ? "Invalid regex pattern." : "Enter a pattern to validate.";
      statusEl.className = "editor-status is-err";
      testPromptOut.textContent = sample;
      testDisplayOut.textContent = sample;
      return;
    }
    statusEl.textContent = `Valid: /${draft.pattern}/${flags}`;
    statusEl.className = "editor-status is-ok";
    const ruleObj = [{ ...draft, id: 1, enabled: 1, flags }];
    testPromptOut.textContent = applyRules(sample, ruleObj, { place: "prompt", characterId: draft.character_id }).text;
    testDisplayOut.textContent = applyRules(sample, ruleObj, { place: "display", characterId: draft.character_id }).text;
  };

  const nameIn = el("input", { class: "input", type: "text", value: draft.name, placeholder: "e.g. Strip OOC", "aria-label": "Rule name" });
  nameIn.addEventListener("input", () => { draft.name = nameIn.value; markDirty(); });
  const patIn = el("input", { class: "input", type: "text", value: draft.pattern, placeholder: "\\[OOC:[^\\]]*\\]", autocapitalize: "none", spellcheck: "false", "aria-label": "Pattern" });
  patIn.addEventListener("input", () => { draft.pattern = patIn.value; markDirty(); updatePreview(); });
  const flagsIn = el("input", { class: "input input-num", type: "text", value: draft.flags, placeholder: "g", autocapitalize: "none", spellcheck: "false", "aria-label": "Flags" });
  flagsIn.addEventListener("input", () => { draft.flags = flagsIn.value; markDirty(); updatePreview(); });
  const repIn = el("textarea", { class: "input", rows: 2, value: draft.replacement, placeholder: "$1 (leave empty to remove)", "aria-label": "Replacement" });
  repIn.addEventListener("input", () => { draft.replacement = repIn.value; markDirty(); updatePreview(); });
  const placeSel = el("select", { class: "input", "aria-label": "Placement" },
    ...[["both", "Prompt + display"], ["display", "Display only"], ["prompt", "Prompt only"]].map(([v, label]) =>
      el("option", { value: v, text: label, selected: draft.place === v })
    )
  );
  placeSel.addEventListener("change", () => { draft.place = placeSel.value; markDirty(); updatePreview(); });
  const scopeSel = el("select", { class: "input", "aria-label": "Scope" },
    el("option", { value: "shared", text: "Global", selected: draft.character_id == null }),
    ...characters.map((c) => el("option", { value: String(c.id), text: c.name || "Character", selected: draft.character_id === c.id }))
  );
  scopeSel.addEventListener("change", () => { draft.character_id = scopeSel.value === "shared" ? null : Number(scopeSel.value); markDirty(); updatePreview(); });
  const sampleIn = el("input", { class: "input", type: "text", value: sample, "aria-label": "Test input" });
  sampleIn.addEventListener("input", () => { sample = sampleIn.value; updatePreview(); });
  const enChk = el("input", { type: "checkbox", checked: draft.enabled, "aria-label": "Enabled" });
  enChk.addEventListener("change", () => { draft.enabled = !!enChk.checked; markDirty(); });

  const saveBtn = el("button", {
    class: "btn btn-primary", type: "button", text: isNew ? "Create rule" : "Save rule",
    onclick: async () => {
      if (!draft.name.trim()) { dialogs.toast("Give the rule a name.", { kind: "error" }); return; }
      const flags = cleanFlags(draft.flags || "g");
      const re = compileRule({ ...draft, enabled: 1, flags });
      if (!re) { dialogs.toast("Fix the regex pattern first.", { kind: "error" }); return; }
      const id = await repo.saveRegexRule({
        ...(rule || {}),
        name: draft.name.trim().slice(0, 60),
        pattern: draft.pattern,
        flags,
        replacement: draft.replacement,
        place: draft.place,
        character_id: draft.character_id,
        enabled: draft.enabled ? 1 : 0
      });
      dirty = false;
      dialogs.toast(isNew ? "Rule created" : "Rule saved", { kind: "success" });
      sheet.forceClose(id);
    }
  });

  sheet.card.append(
    el("div", { class: "editor-body" },
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Name" }), nameIn),
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Pattern & flags" }), el("div", { class: "form-row-split" }, patIn, flagsIn)),
      statusEl,
      el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Replacement" }), repIn),
      el("div", { class: "form-grid-2" },
        el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Placement" }), placeSel),
        el("div", { class: "form-field" }, el("label", { class: "field-label", text: "Scope" }), scopeSel)
      ),
      el("label", { class: "check-row" }, enChk, el("span", { text: "Enabled" })),
      el("div", { class: "card regex-test-card" },
        el("p", { class: "field-label", text: "Test drive" }),
        sampleIn,
        el("p", { class: "regex-test-label", text: "Prompt path" }), testPromptOut,
        el("p", { class: "regex-test-label", text: "Display path" }), testDisplayOut
      )
    ),
    el("div", { class: "dlg-actions" },
      el("button", { class: "btn btn-ghost", type: "button", text: "Cancel", onclick: () => sheet.requestClose() }),
      saveBtn
    )
  );
  updatePreview();
  return sheet.promise;
}
