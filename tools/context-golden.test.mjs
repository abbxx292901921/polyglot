/* Golden tests for v2/js/services/context.js against js/prompt-engine.js.
   Run with: node tools/context-golden.test.mjs */

import {
  buildChatContext,
  estimateUsage,
  autoTitleFromText,
  isDefaultChatTitle,
  collectLoreEntries,
  extractSystemInstructions,
  formatForAIStudio,
  formatAsPlainPrompt
} from "../js/services/context.js";

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

const character = {
  id: 7,
  name: "Mira",
  description: "Former cartographer.",
  personality: "Dry humor, observant.",
  scenario: "Rainy harbor tavern.",
  mes_example: "{{user}}: Lost?\n{{char}}: Never.",
  system_prompt: "Speak in clipped, vivid prose.",
  lore_entries: [{ keys: ["astrolabe"], content: "Mira's brass astrolabe belonged to her sister.", enabled: true, insertion_order: 10 }]
};
const persona = { id: 2, name: "Owen", description: "Curious traveler." };
const preset = {
  id: 1,
  name: "Test",
  prompts: {
    system: "Roleplay as {{char}} with {{user}}.",
    jailbreak: "Stay grounded.",
    authors_note: "Keep tension high.",
    authors_note_depth: 1,
    reasoning_style: "brief",
    prefill_enabled: true,
    prefill_text: "*"
  },
  samplers: { context_window_limit: 4096, max_tokens: 512 }
};
const lorebooks = [
  { id: 1, name: "Shared", character_id: null, enabled: 1, entries: [{ keys: ["harbor"], content: "Harbor fog never lifts.", enabled: true, insertion_order: 5 }] },
  { id: 2, name: "Other", character_id: 99, enabled: 1, entries: [{ keys: ["harbor"], content: "WRONG CHAR LORE", enabled: true, insertion_order: 1 }] },
  { id: 3, name: "MiraBook", character_id: 7, enabled: 1, entries: [{ keys: ["lantern"], content: "Blue lanterns signal smugglers.", enabled: true, insertion_order: 8 }] }
];
const regexRules = [
  { id: 1, name: "PromptOnly", pattern: "\\[OOC:[^\\]]*\\]", replacement: "", flags: "gi", place: "prompt", character_id: null, enabled: 1 },
  { id: 2, name: "DisplayOnly", pattern: "harbor", replacement: "HARBOR", flags: "gi", place: "display", character_id: null, enabled: 1 }
];
const history = [
  { role: "assistant", content: "<think>secret plan</think>The lantern flickered over the harbor." },
  { role: "user", content: "I check the astrolabe [OOC: keep it moody]." }
];

// Lore collection isolates shared + matching char + inline entries.
const lore = collectLoreEntries(lorebooks, character);
ok("collectLoreEntries excludes other character book", !lore.some((e) => e.content.includes("WRONG CHAR")));
ok("collectLoreEntries includes shared + linked + inline", lore.length === 3, `got ${lore.length}`);

// Full buildChatContext parity.
const ctx = buildChatContext({ character, persona, preset, lorebooks, regexRules, history });
ok("system prompt macros resolved", ctx.messages[0].content.includes("Roleplay as Mira with Owen."));
ok("card system prompt included", ctx.messages[0].content.includes("Speak in clipped, vivid prose."));
ok("persona injected", ctx.messages[0].content.includes("[User Persona: Owen]"));
ok("reasoning softener applied from preset.prompts", ctx.messages[0].content.includes("keep your internal reasoning brief"));
ok("lore hits matched (harbor, lantern, astrolabe)", ctx.loreHits === 3, `got ${ctx.loreHits}`);
ok("assistant thought tag stripped", !ctx.messages.some((m) => m.content.includes("secret plan")));
ok("prompt regex stripped OOC", !ctx.messages.some((m) => m.content.includes("[OOC:")));
ok("display regex did NOT run on prompt", !ctx.messages.some((m) => m.content.includes("HARBOR")));
ok("prefill appended when enabled", ctx.messages[ctx.messages.length - 1].role === "assistant" && ctx.messages[ctx.messages.length - 1].content === "*");
const noteIdx = ctx.messages.findIndex((m) => m.content === "Keep tension high.");
ok("authors_note injected at depth 1 (before prefill)", noteIdx >= 0 && noteIdx < ctx.messages.length - 1, `noteIdx=${noteIdx}`);

// estimateUsage breakdown sums cleanly to total.
const usage = estimateUsage({ character, persona, preset, lorebooks, history, draftText: "One more line" });
const sum = usage.system + usage.character + usage.persona + usage.jailbreak + usage.note + usage.lore + usage.history + usage.draft + usage.overhead;
ok("estimateUsage breakdown sums to total", sum === usage.total, `${sum} vs ${usage.total}`);
ok("estimateUsage available = limit - maxTokens", usage.available === 4096 - 512);
ok("estimateUsage pct bounded 0..1", usage.pct >= 0 && usage.pct <= 1);
ok("estimateUsage counts 3 lore hits", usage.loreHits === 3);

// Auto-titling rules.
ok("isDefaultChatTitle detects generated titles", isDefaultChatTitle("Chat 12/19/2026 08:00 PM") === true);
ok("isDefaultChatTitle preserves custom titles", isDefaultChatTitle("Harbor mystery") === false);
ok("autoTitleFromText cleans markdown", autoTitleFromText("*Waves*   to **Mira**") === "Waves to Mira");
ok("autoTitleFromText truncates cleanly", autoTitleFromText("a".repeat(80), 44).length === 44);

// AI Studio & plain-prompt exporters.
const sysOnly = extractSystemInstructions(ctx.messages);
ok("extractSystemInstructions merges system blocks", sysOnly.includes("Roleplay as Mira") && sysOnly.includes("Stay grounded."));
const aiStudio = formatForAIStudio({ messages: ctx.messages, preset });
ok("formatForAIStudio sets systemInstruction", !!aiStudio.systemInstruction?.parts?.[0]?.text);
ok("formatForAIStudio maps assistant -> model", aiStudio.contents.some((c) => c.role === "model"));
ok("formatForAIStudio merges consecutive same-role turns cleanly", aiStudio.contents.every((c, i) => i === 0 || c.role !== aiStudio.contents[i - 1].role));
ok("formatForAIStudio includes generationConfig", aiStudio.generationConfig.maxOutputTokens === 512);
const plain = formatAsPlainPrompt(ctx.messages, { characterName: "Mira", userName: "Owen" });
ok("formatAsPlainPrompt includes system & named turns", plain.includes("### System Instructions") && plain.includes("**Mira:**") && plain.includes("**Owen:**"));

console.log(`context-golden: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("CONTEXT_GOLDEN_OK");
