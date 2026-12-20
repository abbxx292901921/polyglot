/* Store & repo tests for Polyglot v2: selection keys, pins, drafts cap,
   vault preflight/rollback, forgetAllApiKeys, and search cancellation.
   Run with: node tools/v2-store-repo.test.mjs */

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k)
};
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.IDBKeyRange = { bound: (a, b) => ({ a, b }) };

// Fake IndexedDB with controllable write failure for rollback testing.
let failNextPutStore = null;
const dbStores = {};
function req(result) {
  const r = { result, onsuccess: null, onerror: null };
  setTimeout(() => r.onsuccess && r.onsuccess(), 0);
  return r;
}
function reqErr(msg) {
  const r = { error: new Error(msg), onsuccess: null, onerror: null };
  setTimeout(() => r.onerror && r.onerror(), 0);
  return r;
}
let nextId = 1;
const storeNames = ["characters", "personas", "chats", "messages", "lorebooks", "presets", "providers", "regex_rules", "stages", "chat_stage_state", "minigames"];

globalThis.indexedDB = {
  open() {
    const r = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
    setTimeout(() => {
      const stores = {};
      for (const n of storeNames) {
        const m = new Map();
        dbStores[n] = m;
        stores[n] = {
          createIndex() {},
          index: (idxName) => ({
            getAll: (range) => {
              if (n === "messages" && idxName === "chat_time" && range?.a) {
                const cid = range.a[0];
                return req([...m.values()].filter((row) => row.chat_id === cid));
              }
              return req([...m.values()]);
            },
            get: () => req(undefined)
          }),
          getAll: () => req([...m.values()]),
          get: (k) => req(m.get(k)),
          put(v) {
            if (failNextPutStore === n) {
              failNextPutStore = null;
              return reqErr("Injected quota failure");
            }
            if (v.id == null) v.id = nextId++;
            m.set(v.id, v);
            return req(v.id);
          },
          delete: (k) => { m.delete(k); return req(undefined); },
          clear: () => { m.clear(); return req(undefined); },
          count: () => req(m.size)
        };
      }
      r.result = {
        objectStoreNames: { contains: (n) => !!stores[n] },
        createObjectStore: (n) => stores[n],
        transaction: () => {
          const tx = { oncomplete: null, onerror: null, onabort: null, _pending: 0, _done: false, _failed: false };
          const settle = () => {
            if (tx._pending > 0 || tx._done) return;
            tx._done = true;
            setTimeout(() => {
              if (tx._failed) tx.onerror?.();
              else tx.oncomplete?.();
            }, 0);
          };
          tx.objectStore = (n) => {
            const st = stores[n];
            return {
              ...st,
              put: (v) => {
                tx._pending++;
                const rq = st.put(v);
                const origOk = rq.onsuccess;
                const origErr = rq.onerror;
                setTimeout(() => {
                  tx._pending--;
                  if (rq.error) tx._failed = true;
                  settle();
                }, 0);
                void origOk; void origErr;
                return rq;
              },
              delete: (k) => { tx._pending++; const rq = st.delete(k); setTimeout(() => { tx._pending--; settle(); }, 0); return rq; },
              clear: () => { tx._pending++; const rq = st.clear(); setTimeout(() => { tx._pending--; settle(); }, 0); return rq; }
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

const { createAppStore, updateSelection, togglePin, setComposerDraft } = await import("../v2/js/store.js");
const repo = await import("../v2/js/repo.js");

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

// --- Store tests -----------------------------------------------------------
const store = createAppStore();
updateSelection(store, { characterId: 5, chatId: 12 });
ok("selection persisted to v1 keys", ls.get("polyglot.characterId") === "5" && ls.get("polyglot.chatId") === "12");
togglePin(store, 12);
ok("pin added", store.get().prefs.pins.includes(12));
togglePin(store, 12);
ok("pin toggled off", !store.get().prefs.pins.includes(12));
for (let i = 1; i <= 25; i++) setComposerDraft(store, i, `draft-${i}`);
ok("composer drafts capped at 20", Object.keys(store.get().drafts.composer).length === 20, `got ${Object.keys(store.get().drafts.composer).length}`);

// --- Repo tests ------------------------------------------------------------
await repo.bootstrap();
const cId = await repo.saveCharacter({ name: "Mira" });
const chatId = await repo.saveChat({ character_id: cId, title: "Harbor talk" });
await repo.saveMessage({ chat_id: chatId, role: "user", content: "Meet me at the pier", timestamp: 100 });
await repo.saveProvider({ name: "Test", base_url: "https://example.test", api_key: "sk-secret-123" });

// Search finds snippet and respects AbortSignal.
const hits = await repo.searchConversations("pier");
ok("searchConversations finds message text", hits.length === 1 && hits[0].chatId === chatId);
const ab = new AbortController();
ab.abort();
const abortedHits = await repo.searchConversations("pier", { signal: ab.signal });
ok("searchConversations respects aborted signal", abortedHits.length === 0);

// Vault preflight rejects bad shapes without clearing DB.
let badShape = false;
try { repo.preflightVault({ app: "Other", tables: {} }); } catch { badShape = true; }
ok("preflight rejects wrong app marker", badShape);
let badTable = false;
try { repo.preflightVault({ app: "Polyglot", tables: { characters: "oops" } }); } catch { badTable = true; }
ok("preflight rejects non-array table", badTable);
let oversize = false;
try { repo.preflightVault({ app: "Polyglot", tables: {} }, 70 * 1024 * 1024); } catch { oversize = true; }
ok("preflight rejects >64MB vault", oversize);

// Vault import rollback restores original characters on write failure.
const beforeCount = (await repo.getCharacters()).length;
failNextPutStore = "characters";
let importThrew = false;
try {
  await repo.importVault({ app: "Polyglot", version: 5, tables: { characters: [{ id: 99, name: "BadImport" }] } });
} catch {
  importThrew = true;
}
ok("vault import throws on injected write failure", importThrew);
const afterChars = await repo.getCharacters();
ok("vault rollback restored previous library", afterChars.length === beforeCount && afterChars.some((c) => c.name === "Mira"), `got ${afterChars.map((c) => c.name).join(",")}`);

// forgetAllApiKeys blanks every key.
await repo.forgetAllApiKeys();
const provs = await repo.getProviders();
ok("forgetAllApiKeys cleared provider keys", provs.every((p) => !p.api_key));

repo.closeSync();
console.log(`v2-store-repo: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("V2_STORE_REPO_OK");
