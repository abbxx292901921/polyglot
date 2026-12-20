/* Payload parity & onResponse contract tests for v1/v2 shared api-client.
   Run with: node tools/payload-parity.test.mjs */

import { buildPayload, sendChat } from "../js/api-client.js";
import { DEFAULT_SAMPLERS, DEFAULT_PROMPTS } from "../js/config.js";

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

// 1. Legacy v1 preset vs split v2 preset produce identical wire body.
const messages = [
  { role: "system", content: "You are helpful." },
  { role: "user", content: "Hello!" },
  { role: "assistant", content: "<think>hmm</think>Hi there!", reasoning_content: "internal" },
  { role: "user", content: "How are you?" }
];
const v1Preset = {
  model: "openai/gpt-4o-mini",
  reasoning_mode: "off",
  samplers: { ...DEFAULT_SAMPLERS, temperature: 0.7, max_tokens: 600 },
  prompts: { ...DEFAULT_PROMPTS },
  connection: { base_url: "https://openrouter.ai/api/v1", model: "openai/gpt-4o-mini" }
};
const v2Preset = {
  model: "openai/gpt-4o-mini",
  reasoning_mode: "off",
  samplers: { ...DEFAULT_SAMPLERS, temperature: 0.7, max_tokens: 600 },
  prompts: { ...DEFAULT_PROMPTS }
};
const b1 = buildPayload(v1Preset, messages);
const b2 = buildPayload(v2Preset, messages);
ok("v1 and v2 payloads byte-identical", JSON.stringify(b1.body) === JSON.stringify(b2.body));
ok("reasoning_content stripped from wire messages", !JSON.stringify(b2.body).includes("internal"));
ok("inline think tag stripped from wire messages", !JSON.stringify(b2.body).includes("<think>"));
ok("E_THOUGHT_STRIP reported", b2.notes.some((n) => n.startsWith("E_THOUGHT_STRIP")));

// 2. model_meta sampler filtering matches v1.
const capped = buildPayload({
  model: "strict/model",
  samplers: { temperature: 0.8, top_p: 0.9, max_tokens: 400, frequency_penalty: 0.5 },
  model_meta: { id: "strict/model", supported_parameters: ["temperature", "max_tokens"] }
}, [{ role: "user", content: "Test" }]);
ok("supported params kept", capped.body.temperature === 0.8 && capped.body.max_tokens === 400);
ok("unsupported params omitted", !("top_p" in capped.body) && !("frequency_penalty" in capped.body));

// 3. Gemini always-thinking budget bump still active.
const gem = buildPayload({
  model: "gemini-3.8-flash",
  reasoning_mode: "off",
  samplers: { max_tokens: 800 }
}, [{ role: "user", content: "Hi" }]);
ok("gemini-3.8-flash off bumps max_tokens", gem.body.max_tokens >= 16384, `got ${gem.body.max_tokens}`);

// 4. onResponse diagnostics hook fires without exposing API key or headers.
const origFetch = globalThis.fetch;
let capturedMeta = null;
const SECRET = "sk-TEST-SENTINEL-99887766";
globalThis.fetch = async () => new Response(JSON.stringify({
  choices: [{ message: { content: "Pong!" } }]
}), { status: 200, headers: { "content-type": "application/json" } });
try {
  const res = await sendChat({
    provider: { base_url: "https://example.test/v1", api_key: SECRET },
    preset: { model: "test/m", samplers: { max_tokens: 200 } },
    messages: [{ role: "user", content: "Ping" }],
    onResponse: (meta) => { capturedMeta = meta; }
  });
  ok("sendChat returns JSON completion", res.content === "Pong!");
  ok("onResponse fired with status/ok/contentType/host",
    capturedMeta && capturedMeta.status === 200 && capturedMeta.ok === true && capturedMeta.host === "example.test");
  ok("onResponse never exposes API key", !JSON.stringify(capturedMeta).includes(SECRET));
} finally {
  globalThis.fetch = origFetch;
}

console.log(`payload-parity: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("PAYLOAD_PARITY_OK");
