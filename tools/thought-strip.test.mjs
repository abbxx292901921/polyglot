/* Chat history must not send reasoning traces back to the API.
   Guards: inline thought tags stripped from assistant history and assistant
   payload messages, reasoning_content/reasoning/thought fields removed,
   thought-only replies dropped, user content untouched, and normal prose
   that merely mentions a tag kept.

   Run: node tools/thought-strip.test.mjs */

import { stripThoughtTags, buildMessages } from "../js/prompt-engine.js";
import { buildPayload } from "../js/api-client.js";

let failures = 0;
function check(ok, label) {
  if (ok) {
    console.log("ok   " + label);
  } else {
    failures++;
    console.log("FAIL " + label);
  }
}

// 1. Helper strips complete thought blocks, any case, both tag spellings.
{
  const out = stripThoughtTags("Hello " + "<thinking>secret plan</thinking>" + " world.");
  check(!out.includes("secret plan"), "strips  thinking... response");
  check(out.includes("Hello") && out.includes("world."), "keeps surrounding reply");

  const caps = stripThoughtTags("<THINKING>plan</THINKING>Visible.");
  check(caps === "Visible.", "strips <THINKING> case-insensitively");

  const alt = stripThoughtTags("<thought>a</thought>Hello <reasoning>b</reasoning>there");
  check(alt === "Hello there", "strips <thought> and <reasoning> blocks");

  const tagged = stripThoughtTags("<thinking>secret</thinking>");
  check(tagged === "", "thought-only content becomes empty");

  const ctrl = stripThoughtTags("<|begin_of_thought|>secret<|end_of_thought|>Hello.");
  check(ctrl === "Hello.", "strips <|begin_of_thought|> block + tokens");

  const stray = stripThoughtTags("Visible.<|end_of_thought|>");
  check(stray === "Visible.", "strips stray thought control token");

  const open = stripThoughtTags("<thinking>cut off mid-thought");
  check(open === "", "strips unclosed leading thought block");

  const mention = "She said <thinking> is a tag.";
  check(stripThoughtTags(mention) === mention, "keeps a non-leading unclosed tag mention");

  const plain = "A perfectly ordinary reply.";
  check(stripThoughtTags(plain) === plain, "leaves ordinary prose byte-identical");
}

// 2. buildMessages sanitizes assistant history before budget/token estimates.
{
  const built = buildMessages({
    history: [
      { role: "user", content: "Keep <thinking>literal</thinking> for me" },
      { role: "assistant", content: "Visible\n<thinking>secret plan</thinking>\nReply" }
    ],
    budget: { limit: 8192, maxTokens: 512 }
  });
  const assistant = built.messages.find((m) => m.role === "assistant");
  check(!!assistant && !assistant.content.includes("secret plan"), "buildMessages strips assistant history thought");
  check(!!assistant && assistant.content.includes("Visible") && assistant.content.includes("Reply"), "buildMessages keeps assistant reply text");
  check(assistant.content === "Visible\n\nReply", "buildMessages normalizes blank lines after strip");
  const user = built.messages.find((m) => m.role === "user");
  check(!!user && user.content.includes("<thinking>literal</thinking>"), "buildMessages leaves user tags intact");
}

const preset = {
  model: "test/model",
  samplers: { temperature: 0.5, top_p: 1, max_tokens: 64 },
  reasoning_mode: "off"
};

// 3. buildPayload strips assistant content, drops reasoning fields, notes it.
{
  const r = buildPayload(preset, [
    { role: "user", content: "hi" },
    { role: "assistant", content: "Hello\n<thinking>hidden</thinking>\nThere", reasoning_content: "secret trace" },
    { role: "user", content: "next" }
  ]);
  const a = r.body.messages[1];
  check(a.content === "Hello\n\nThere", "buildPayload strips inline thought from assistant message");
  check(!("reasoning_content" in a), "buildPayload removes reasoning_content field");
  check(r.notes.some((n) => n.includes("E_THOUGHT_STRIP")), "buildPayload reports E_THOUGHT_STRIP");
  check(r.body.messages[0].content === "hi" && r.body.messages[2].content === "next", "buildPayload leaves other turns intact");
}

// 4. A thought-only assistant message is empty after strip and dropped.
{
  const r = buildPayload(preset, [
    { role: "user", content: "hi" },
    { role: "assistant", content: "<thinking>only thoughts</thinking>", reasoning_content: "trace" },
    { role: "user", content: "again" }
  ]);
  check(r.body.messages.length === 2, "thought-only assistant message dropped");
  check(!r.body.messages.some((m) => String(m.content || "").includes("only thoughts")), "dropped thought text not sent");
  check(r.notes.some((n) => n.includes("E_EMPTY_MSG")), "empty-message note fires after strip");
}

// 5. Stored reasoning fields never accompany a clean assistant reply.
{
  const r = buildPayload(preset, [
    { role: "assistant", content: "Clean reply", reasoning_content: "should never be sent", reasoning: "also hidden", thought: "hidden too" },
    { role: "user", content: "ok" }
  ]);
  const a = r.body.messages[0];
  check(a.content === "Clean reply", "clean assistant content preserved");
  check(!("reasoning_content" in a) && !("reasoning" in a) && !("thought" in a), "all reasoning fields removed");
  check(!JSON.stringify(r.body).includes("should never be sent"), "serialized payload has no reasoning trace");
}

// 6. User messages are never rewritten.
{
  const text = "I wrote <thinking>literal</thinking> in my note";
  const r = buildPayload(preset, [{ role: "user", content: text }]);
  check(r.body.messages[0].content === text, "buildPayload does not strip user message");
}

// 7. The caller's message objects are not mutated.
{
  const input = [{ role: "assistant", content: "A <thinking>x</thinking> B", reasoning_content: "r" }];
  buildPayload(preset, input);
  check(input[0].content.includes("<thinking>"), "input content not mutated");
  check(input[0].reasoning_content === "r", "input reasoning field not mutated");
}

if (failures) {
  console.log(`THOUGHT_STRIP_FAIL ${failures}`);
  process.exit(1);
}
console.log("THOUGHT_STRIP_OK");
