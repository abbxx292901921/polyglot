/* Gemini provider preset + SillyTavern prompt-preset import.
   Guards:
   - the one-tap Gemini definition points at Google's OpenAI-compatible base URL;
   - the Gemini reasoning catalog matches the published per-model effort table
     and always-thinking / shared-max_tokens wire flags;
   - buildPayload normalizes roles for Gemini, bumps a too-small max_tokens
     even in "off" mode (thinking counts toward max_tokens), validates effort
     per model, and leaves non-thinking "off" models untouched;
   - fetchReasoningModes resolves non-NVIDIA providers from the catalog
     without any network request;
   - SillyTavern preset JSON maps onto Polyglot prompts + samplers without
     being mistaken for a Polyglot preset.
   Run: node tools/gemini-st.test.mjs */

import { buildPayload, fetchReasoningModes } from "../js/api-client.js";
import { catalogLookup } from "../js/reasoning-modes.js";
import { convertSillyTavernPreset, isSillyTavernPreset } from "../js/st-preset.js";
import { PROVIDER_PRESETS, PROMPT_TEMPLATES, DEFAULT_SAMPLERS, DEFAULT_PROMPTS } from "../js/config.js";

let failures = 0;
function check(ok, label) {
  if (ok) console.log("ok   " + label);
  else {
    failures++;
    console.log("FAIL " + label);
  }
}

// 1. One-tap Gemini provider preset.
{
  const g = PROVIDER_PRESETS.gemini;
  check(!!g, "config carries a gemini provider preset");
  check(g?.base_url === "https://generativelanguage.googleapis.com/v1beta/openai", "gemini base URL is the OpenAI-compatible endpoint");
  check(g?.model === "gemini-3.8-flash", "gemini starter model is gemini-3.8-flash");
  check(/AIza/.test(g?.key_hint || ""), "gemini key hint is AIza…");
  check((g?.samplers?.max_tokens ?? 0) >= 4096, "gemini starter max_tokens leaves room for thinking");
}

// 2. Catalog entries.
{
  const g38 = catalogLookup("gemini-3.8-flash");
  check(g38?.strict_roles === true, "gemini-3.8-flash: strict role normalization");
  check(g38?.always_thinks === true, "gemini-3.8-flash: always thinks");
  check(g38?.reasoning_in_max_tokens === true, "gemini-3.8-flash: thinking counts toward max_tokens");
  check(catalogLookup("models/gemini-3.8-flash")?.model === "models/gemini-3.8-flash", "models/ prefix still matches the catalog");
  const helium = catalogLookup("gemini-helium");
  check(helium?.effort?.values?.includes("minimal") && helium?.effort?.values?.includes("xhigh"), "gemini-helium offers minimal..xhigh");
  const carbon = catalogLookup("gemini-4-carbon");
  check(carbon && !carbon.effort.values.includes("minimal"), "gemini-4-carbon does not offer minimal");
  check(carbon && !carbon.effort.values.includes("xhigh"), "gemini-4-carbon does not offer xhigh");
  const neon = catalogLookup("gemini-4-neon");
  check(neon?.effort?.values?.includes("xhigh") && !neon.effort.values.includes("minimal"), "gemini-4-neon offers xhigh but not minimal");
  const g25 = catalogLookup("gemini-2.5-flash");
  check(g25?.effort?.values?.includes("none") && g25?.always_thinks === undefined, "gemini-2.5 can disable reasoning");
  check(g25?.thinks_by_default === true, "gemini-2.5 is marked thinking-by-default");
  check(catalogLookup("gemini-future")?.always_thinks === true, "generic gemini fallback assumes always-thinking");
}

const basePreset = {
  model: "gemini-3.8-flash",
  samplers: { temperature: 0.9, top_p: 1, max_tokens: 800 },
  reasoning_mode: "off",
  agentic_format: "auto"
};

// 3. Off mode still bumps max_tokens and normalizes roles.
{
  const messages = [
    { role: "system", content: "sys one" },
    { role: "system", content: "sys two" },
    { role: "user", content: "Hello" },
    { role: "user", content: "Are you there?" },
    { role: "assistant", content: "Yes." },
    { role: "assistant", content: "What do you need?" },
    { role: "user", content: "Talk." },
    { role: "system", content: "late note" }
  ];
  const { body, notes } = buildPayload(basePreset, messages);
  check(body.max_tokens === 16384, "gemini off mode bumps max_tokens 800 → 16384");
  check(notes.some((n) => n.includes("E_BUDGET_BUMP")), "bump is reported as E_BUDGET_BUMP");
  check(!("reasoning_effort" in body), "off mode sends no reasoning_effort");
  check(Array.isArray(body.messages) && body.messages.length === 4, "strict roles collapse systems + consecutive turns");
  check(body.messages[0]?.role === "system" && body.messages[0].content.includes("sys one") && body.messages[0].content.includes("late note"), "all system blocks merge into one leading system");
  check(body.messages.map((m) => m.role).join(",") === "system,user,assistant,user", "roles alternate user/assistant ending on user");
}

// 4. Already-large max_tokens is untouched.
{
  const { body, notes } = buildPayload(
    { ...basePreset, samplers: { ...basePreset.samplers, max_tokens: 8192 } },
    [{ role: "user", content: "hi" }]
  );
  check(body.max_tokens === 8192, "gemini 8192 max_tokens is kept");
  check(!notes.some((n) => n.includes("E_BUDGET_BUMP")), "no bump note when budget is already large");
}

// 5. Per-model effort validation.
{
  const neon = buildPayload(
    { ...basePreset, model: "gemini-4-neon", samplers: { ...basePreset.samplers, max_tokens: 8192 }, reasoning_mode: "effort", reasoning_value: "xhigh" },
    [{ role: "user", content: "hi" }]
  );
  check(neon.body.reasoning_effort === "xhigh", "gemini-4-neon accepts xhigh");
  const carbon = buildPayload(
    { ...basePreset, model: "gemini-4-carbon", samplers: { ...basePreset.samplers, max_tokens: 8192 }, reasoning_mode: "effort", reasoning_value: "minimal" },
    [{ role: "user", content: "hi" }]
  );
  check(carbon.body.reasoning_effort === "medium", "gemini-4-carbon falls back from minimal to its default");
  check(carbon.notes.some((n) => n.includes("E_MODE_INVALID")), "invalid effort is reported");
}

// 6. Gemini 2.5 thinks by default even when mode is off.
{
  const { body } = buildPayload(
    { ...basePreset, model: "gemini-2.5-flash" },
    [{ role: "user", content: "hi" }]
  );
  check(body.max_tokens === 16384, "gemini-2.5 off mode still bumps max_tokens");
  check(!("reasoning_effort" in body), "gemini-2.5 off mode sends no reasoning key");
}

// 7. Non-reasoning "off" models are not bumped (Mistral stays as-is).
{
  const { body } = buildPayload(
    { model: "mistral-large-4", samplers: { temperature: 0.7, top_p: 1, max_tokens: 800 }, reasoning_mode: "off", agentic_format: "auto" },
    [{ role: "user", content: "hi" }]
  );
  check(body.max_tokens === 800, "mistral large 4 off mode keeps 800 max_tokens");
}

// 8. fetchReasoningModes never hits the network for non-NVIDIA providers.
{
  let fetched = false;
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => { fetched = true; throw new Error("network should not be called"); };
  try {
    const res = await fetchReasoningModes({
      model: "gemini-3.8-flash",
      base_url: "https://generativelanguage.googleapis.com/v1beta/openai"
    });
    check(!fetched, "gemini modes fetch skips the NVIDIA docs page");
    check(res.source === "catalog" && res.descriptor?.always_thinks === true, "gemini modes resolve from the built-in catalog");
    const none = await fetchReasoningModes({ model: "mystery-model", base_url: "https://example.test/v1" });
    check(!fetched && none.descriptor === null && none.source === "none", "unknown non-NVIDIA model resolves cleanly to none");
  } finally {
    globalThis.fetch = prevFetch;
  }
}

// 9. SillyTavern preset detection + conversion.
const stSample = {
  temperature: 0.72,
  top_p: 0.95,
  top_k: 40,
  min_p: 0.05,
  openai_max_tokens: 2400,
  openai_max_context: 64000,
  frequency_penalty: 0.1,
  presence_penalty: 0.2,
  reasoning_effort: "high",
  stop: ["</s>", "<|end|>", "</s>"],
  prompts: [
    { identifier: "main", name: "Main", system_prompt: true, role: "system", content: "MAIN SYSTEM PROMPT", injection_position: 0, injection_depth: 4 },
    { identifier: "charDescription", name: "Char", marker: true, system_prompt: true, content: "" },
    { identifier: "chatHistory", name: "Chat", marker: true, system_prompt: true, content: "" },
    { identifier: "jailbreak", name: "Post", role: "system", content: "POST HISTORY NOTE", injection_depth: 2 },
    { identifier: "disabledBlock", name: "Off", system_prompt: true, role: "system", content: "TURNED OFF", injection_position: 0 },
    { identifier: "charPersonality", name: "Persona", marker: true, system_prompt: true, content: "MARKER CONTENT SHOULD BE SKIPPED" }
  ],
  prompt_order: [
    { character_id: 100001, order: [
      { identifier: "main", enabled: true },
      { identifier: "charDescription", enabled: true },
      { identifier: "disabledBlock", enabled: false },
      { identifier: "chatHistory", enabled: true },
      { identifier: "jailbreak", enabled: true },
      { identifier: "charPersonality", enabled: true }
    ] }
  ]
};
{
  check(isSillyTavernPreset(stSample), "SillyTavern sample detected");
  check(!isSillyTavernPreset({ prompts: { system: "x" }, samplers: {} }), "Polyglot preset is not mistaken for SillyTavern");
  check(!isSillyTavernPreset({ prompts: ["not-a-preset"] }), "plain string array is not detected");
  check(!isSillyTavernPreset([stSample]), "top-level array is not a SillyTavern preset");
  check(!isSillyTavernPreset(null), "null is not a SillyTavern preset");

  const conv = convertSillyTavernPreset(stSample, "Freaky Frankenstein 4 MAX+.json");
  check(conv.preset.name === "Freaky Frankenstein 4 MAX+", "name falls back to a cleaned file name");
  check(conv.preset.prompts.system === "MAIN SYSTEM PROMPT", "pre-history block becomes the system prompt");
  check(conv.preset.prompts.authors_note === "POST HISTORY NOTE", "post-history block becomes the author's note");
  check(conv.preset.prompts.authors_note_depth === 2, "author's-note depth comes from injection_depth");
  check(!conv.preset.prompts.system.includes("TURNED OFF"), "disabled block is skipped");
  check(!conv.preset.prompts.system.includes("MARKER CONTENT"), "marker content is skipped");
  check(conv.preset.samplers.temperature === 0.72, "temperature mapped");
  check(conv.preset.samplers.top_p === 0.95, "top_p mapped");
  check(conv.preset.samplers.top_k === 40, "top_k mapped");
  check(conv.preset.samplers.min_p === 0.05, "min_p mapped");
  check(conv.preset.samplers.max_tokens === 2400, "openai_max_tokens → max_tokens");
  check(conv.preset.samplers.context_window_limit === 64000, "openai_max_context → context_window_limit");
  check(conv.preset.samplers.frequency_penalty === 0.1, "frequency_penalty mapped");
  check(conv.preset.samplers.presence_penalty === 0.2, "presence_penalty mapped");
  check(Array.isArray(conv.preset.samplers.stop) && conv.preset.samplers.stop.length === 2, "stop list deduped");
  check(conv.preset.reasoning_mode === "effort" && conv.preset.reasoning_value === "high", "reasoning_effort maps to effort mode");
  check(conv.stats.systemBlocks === 1 && conv.stats.noteBlocks === 1 && conv.stats.droppedBlocks === 1, "stats count kept and disabled blocks");
  check(conv.preset.model === "", "imported preset carries no provider/model guess");
}

// 10. Order-less SillyTavern preset + empty-content rejection.
{
  const noOrder = {
    prompts: [
      { identifier: "main", content: "A" },
      { identifier: "chatHistory", marker: true, content: "" },
      { identifier: "note", content: "B" }
    ]
  };
  const conv = convertSillyTavernPreset(noOrder, "my_preset.json");
  check(conv.preset.prompts.system === "A" && conv.preset.prompts.authors_note === "B", "order-less preset splits on the chatHistory marker");
  check(conv.preset.name === "my preset", "underscores in file names become spaces");
  let threw = false;
  try {
    convertSillyTavernPreset({ prompts: [{ identifier: "main", marker: true, content: "" }] }, "empty.json");
  } catch (e) {
    threw = /E_ST_PRESET/.test(e.message);
  }
  check(threw, "preset with no enabled content is rejected");
}

// 11. Prompt templates + defaults shape.
{
  check(Array.isArray(PROMPT_TEMPLATES) && PROMPT_TEMPLATES.length >= 3, "prompt templates exist");
  let ok = true;
  for (const t of PROMPT_TEMPLATES) {
    if (!t?.id || !t?.name || !t?.blurb || typeof t?.prompts?.system !== "string" || !t.prompts.system.trim()) ok = false;
  }
  check(ok, "every prompt template has id, name, blurb and system text");
  check(typeof DEFAULT_PROMPTS.system === "string" && DEFAULT_PROMPTS.system.includes("{{char}}"), "default system prompt uses character macro");
  check((DEFAULT_SAMPLERS.max_tokens ?? 0) > 0, "default samplers intact");
}

if (failures) {
  console.log(`\n${failures} failure(s)`);
  process.exit(1);
}
console.log("\nGEMINI_ST_OK");
