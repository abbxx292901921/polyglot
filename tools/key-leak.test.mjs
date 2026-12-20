/* Key-leak sentinel tests: verify a fake API key never appears in
   diagnostics logs, default vault exports, or generation error strings.
   Run with: node tools/key-leak.test.mjs */

import * as diagnostics from "../js/diagnostics.js";
import { exportVaultToJSON, openDB, saveProvider } from "../js/db.js";
import { createGenerationService } from "../v2/js/services/generation.js";

const SENTINEL = "sk-POLYGLOT-SENTINEL-DO-NOT-LEAK-4242";

// Minimal IndexedDB stub for db.js export check.
globalThis.IDBKeyRange = { bound: (a, b) => ({ a, b }) };
const mem = new Map();
function req(result) { const r = { result, onsuccess: null, onerror: null }; setTimeout(() => r.onsuccess?.(), 0); return r; }
const names = ["characters", "personas", "chats", "messages", "lorebooks", "presets", "providers", "regex_rules", "stages", "chat_stage_state", "minigames"];
globalThis.indexedDB = {
  open() {
    const r = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
    setTimeout(() => {
      const stores = {};
      for (const n of names) {
        const m = new Map();
        mem.set(n, m);
        stores[n] = {
          createIndex() {},
          index: () => ({ getAll: () => req([]), get: () => req(undefined) }),
          getAll: () => req([...m.values()]),
          get: (k) => req(m.get(k)),
          put: (v) => { if (v.id == null) v.id = m.size + 1; m.set(v.id, v); return req(v.id); },
          delete: (k) => { m.delete(k); return req(undefined); },
          clear: () => { m.clear(); return req(undefined); }
        };
      }
      r.result = {
        objectStoreNames: { contains: (n) => !!stores[n] },
        createObjectStore: (n) => stores[n],
        transaction: () => {
          const tx = { oncomplete: null, onerror: null, onabort: null, _p: 0 };
          tx.objectStore = (n) => {
            const st = stores[n];
            return {
              ...st,
              put: (v) => { tx._p++; const rq = st.put(v); setTimeout(() => { tx._p--; if (tx._p === 0) tx.oncomplete?.(); }, 0); return rq; }
            };
          };
          return tx;
        },
        close() {}
      };
      r.onupgradeneeded?.();
      r.onsuccess?.();
    }, 0);
    return r;
  }
};

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

await openDB();
await saveProvider({ name: "SecretTest", base_url: "https://example.test/v1", api_key: SENTINEL });

// 1. Default vault export strips API keys.
const defExport = await exportVaultToJSON({ includeKeys: false });
ok("default vault export omits sentinel key", !JSON.stringify(defExport).includes(SENTINEL));

// 2. Opt-in export includes key when explicitly requested.
const withKeys = await exportVaultToJSON({ includeKeys: true });
ok("opt-in vault export preserves key", JSON.stringify(withKeys).includes(SENTINEL));

// 3. Generation service scrubs echoed sentinel key from upstream error & diagnostics.
diagnostics.clearLog();
const origFetch = globalThis.fetch;
globalThis.fetch = async () => new Response(`Invalid API key: ${SENTINEL}`, { status: 401, headers: { "content-type": "text/plain" } });
try {
  const fakeRepo = {
    whenReady: async () => {},
    presetModel: (p) => p?.model || "",
    getMessages: async () => [],
    getChats: async () => [{ id: 1, character_id: 1, title: "Chat", active_leaf_id: null }],
    saveMessage: async (m) => 10,
    saveChat: async () => 1,
    tables: async () => ({
      characters: [{ id: 1, name: "Mira" }],
      personas: [{ id: 1, name: "Owen", is_default: 1 }],
      chats: [{ id: 1, character_id: 1, title: "Chat", active_leaf_id: null }],
      presets: [{ id: 1, name: "P", model: "test/m", samplers: { max_tokens: 100 }, prompts: {} }],
      providers: [{ id: 1, name: "Prov", base_url: "https://example.test/v1", api_key: SENTINEL }],
      lorebooks: [],
      regex: []
    })
  };
  const fakeStore = { get: () => ({ selection: { characterId: 1, chatId: 1, personaId: 1, presetId: 1, providerId: 1 } }) };
  const gen = createGenerationService({ repo: fakeRepo, store: fakeStore });
  const res = await gen.send(1, "Hello");
  ok("upstream 401 returns error status", res.status === "error");
  ok("returned error string redacts sentinel key", !String(res.error || "").includes(SENTINEL), res.error);
  ok("diagnostics report redacts sentinel key", !diagnostics.report("test").includes(SENTINEL));
} finally {
  globalThis.fetch = origFetch;
}

console.log(`key-leak: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("KEY_LEAK_OK");
