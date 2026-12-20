/* Boot smoke test for Polyglot v2: imports the REAL v2/js/main.js against
   DOM + IndexedDB stubs and asserts:
   - listeners/chrome/router wire synchronously BEFORE IndexedDB resolves
   - boot completes cleanly and default seeds land in IndexedDB
   - zero console.error calls, zero unhandled rejections, zero native dialogs
   Run with: node tools/v2-boot.test.mjs */

const winListeners = new Map();
const docListeners = new Map();
const elsById = new Map();
const errors = [];
let rejections = 0;

function record(map, type, fn) {
  if (!map.has(type)) map.set(type, []);
  map.get(type).push(fn);
}

function mkEl(tag = "div", id = "") {
  const el = {
    tagName: String(tag).toUpperCase(),
    id,
    innerHTML: "",
    textContent: "",
    value: "",
    checked: false,
    hidden: false,
    disabled: false,
    open: false,
    className: "",
    dataset: {},
    options: [],
    style: { setProperty() {}, removeProperty() {} },
    classList: {
      _s: new Set(),
      add(...c) { c.forEach((x) => this._s.add(x)); },
      remove(...c) { c.forEach((x) => this._s.delete(x)); },
      toggle(c, f) { if (f === undefined) f = !this._s.has(c); f ? this._s.add(c) : this._s.delete(c); return f; },
      contains(c) { return this._s.has(c); }
    },
    children: [],
    files: [],
    _attrs: new Map(),
    _listeners: new Map(),
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
    removeAttribute(k) { this._attrs.delete(k); },
    addEventListener(type, fn) { record(this._listeners, type, fn); },
    removeEventListener() {},
    appendChild(c) { this.children.push(c); if (c && typeof c === "object") c.parent = this; return c; },
    append(...c) { c.forEach((x) => this.appendChild(x)); },
    prepend(...c) { this.children.unshift(...c); },
    replaceChildren(...c) { this.children = []; this.append(...c); },
    remove() {},
    replaceWith() {},
    contains(node) { return this.children.includes(node); },
    focus() {},
    click() {},
    select() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    setPointerCapture() {},
    releasePointerCapture() {},
    getBoundingClientRect() { return { left: 0, top: 0, right: 390, bottom: 844, width: 390, height: 844, x: 0, y: 0 }; },
    closest() { return null; },
    querySelector(sel) {
      if (typeof sel === "string" && sel.startsWith("#")) return getById(sel.slice(1));
      return null;
    },
    querySelectorAll() { return []; },
    get scrollHeight() { return 1000; },
    set scrollTop(v) { this._scrollTop = v; },
    get scrollTop() { return this._scrollTop || 0; },
    get clientHeight() { return 844; },
    get clientWidth() { return 390; }
  };
  return el;
}

function getById(id) {
  if (!elsById.has(id)) elsById.set(id, mkEl("div", id));
  return elsById.get(id);
}

// Pre-seed the IDs present in v2/index.html so views/router find real nodes.
const staticIds = [
  "app", "banners", "preview-banner", "update-banner", "reload-btn",
  "offline-banner", "error-banner", "error-dismiss", "main",
  "view-home", "view-chars", "view-detail", "chat-pane",
  "chat-bg", "chat-header", "chat-scroll", "chat", "chat-jump", "composer-dock",
  "view-library", "view-settings", "view-lab",
  "tabbar", "dialog-host", "toast-region", "status-region", "privacy-shield"
];
for (const id of staticIds) getById(id);

globalThis.localStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); }
};
globalThis.sessionStorage = {
  _m: new Map(),
  getItem(k) { return this._m.has(k) ? this._m.get(k) : null; },
  setItem(k, v) { this._m.set(k, String(v)); },
  removeItem(k) { this._m.delete(k); }
};

globalThis.document = {
  documentElement: mkEl("html"),
  body: mkEl("body"),
  head: mkEl("head"),
  readyState: "complete",
  visibilityState: "visible",
  hidden: false,
  createElement: (t) => mkEl(t),
  createElementNS: (_ns, t) => mkEl(t),
  createTextNode: (t) => ({ nodeType: 3, textContent: String(t) }),
  createDocumentFragment: () => mkEl("fragment"),
  getElementById: (id) => elsById.get(id) || null,
  querySelector: (sel) => (typeof sel === "string" && sel.startsWith("meta") ? mkEl("meta") : null),
  querySelectorAll: () => [],
  addEventListener: (t, fn) => record(docListeners, t, fn),
  removeEventListener: () => {},
  execCommand: () => true
};

globalThis.window = {
  addEventListener: (t, fn) => record(winListeners, t, fn),
  removeEventListener: () => {},
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id),
  setInterval: () => 0,
  clearInterval: () => {},
  matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
  innerHeight: 844,
  innerWidth: 390,
  scrollTo: () => {},
  location: { reload() {}, href: "http://localhost/polyglot/v2/", search: "", pathname: "/polyglot/v2/", hash: "" },
  history: { state: null, pushState(s) { this.state = s; }, replaceState(s) { this.state = s; }, back() {} },
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  visualViewport: null,
  navigator: { vibrate: null },
  prompt() { throw new Error("FORBIDDEN window.prompt called"); },
  confirm() { throw new Error("FORBIDDEN window.confirm called"); },
  alert() { throw new Error("FORBIDDEN window.alert called"); }
};
globalThis.prompt = globalThis.window.prompt;
globalThis.confirm = globalThis.window.confirm;
globalThis.alert = globalThis.window.alert;
globalThis.history = globalThis.window.history;
globalThis.location = globalThis.window.location;
globalThis.matchMedia = globalThis.window.matchMedia;
globalThis.requestAnimationFrame = globalThis.window.requestAnimationFrame;
globalThis.cancelAnimationFrame = globalThis.window.cancelAnimationFrame;

try {
  Object.defineProperty(globalThis, "navigator", {
    value: {
      vibrate: null,
      onLine: true,
      serviceWorker: null,
      clipboard: null,
      storage: null,
      userAgent: "node-v2-test"
    },
    configurable: true,
    writable: true
  });
} catch { /* node provides a non-configurable navigator */ }

globalThis.CSS = { supports: () => false };
globalThis.IDBKeyRange = { bound: (a, b) => ({ a, b }) };

// --- Minimal IndexedDB with delayed open so pre-IDB wiring is proved --------
function req(result) {
  const r = { result, onsuccess: null, onerror: null };
  setTimeout(() => r.onsuccess && r.onsuccess(), 0);
  return r;
}
function makeStore() {
  const m = new Map();
  return {
    _m: m,
    createIndex() {},
    index() { return { getAll: () => req([]), get: () => req(undefined) }; },
    getAll: () => req([...m.values()]),
    get: (k) => req(m.get(k)),
    put(v) {
      if (v.id == null) v.id = ++makeStore._n;
      m.set(v.id, v);
      return req(v.id);
    },
    delete: (k) => { m.delete(k); return req(undefined); },
    clear: () => { m.clear(); return req(undefined); },
    count: () => req(m.size)
  };
}
makeStore._n = 0;

const objectStoreNames = [
  "characters", "personas", "chats", "messages", "lorebooks",
  "presets", "providers", "regex_rules", "stages", "chat_stage_state", "minigames"
];
const dbStores = {};
let openCalls = 0;

globalThis.indexedDB = {
  open() {
    openCalls++;
    const r = { onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null, result: null };
    setTimeout(() => {
      const stores = {};
      for (const n of objectStoreNames) {
        stores[n] = makeStore();
        dbStores[n] = stores[n]._m;
      }
      r.result = {
        objectStoreNames: { contains: (n) => !!stores[n] },
        createObjectStore: (n) => makeStore(n),
        transaction: () => {
          const tx = { oncomplete: null, onerror: null, onabort: null, _pending: 0, _done: false };
          const settle = () => {
            if (tx._pending > 0 || tx._done) return;
            tx._done = true;
            setTimeout(() => tx.oncomplete && tx.oncomplete(), 0);
          };
          tx.objectStore = (n) => {
            const st = stores[n] || makeStore();
            for (const op of ["put", "delete", "clear"]) {
              const orig = st[op].bind(st);
              st[op] = (...args) => {
                tx._pending++;
                const rq = orig(...args);
                setTimeout(() => { tx._pending--; settle(); }, 0);
                return rq;
              };
            }
            return st;
          };
          return tx;
        },
        close() {}
      };
      if (r.onupgradeneeded) r.onupgradeneeded();
      if (r.onsuccess) r.onsuccess();
    }, 20);
    return r;
  }
};

process.on("unhandledRejection", (e) => {
  rejections++;
  console.log("UNHANDLED REJECTION:", e && e.message ? e.message : e);
});

const realErr = console.error;
console.error = (...a) => { errors.push(a.map(String).join(" ")); realErr(...a); };

const mod = await import("../v2/js/main.js");
const marker = globalThis.__V2_BOOT__;

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra || "");
}

// Synchronous assertions immediately after import (BEFORE 20ms IDB open resolves)
ok("boot marker exists", !!marker);
ok("shell wired synchronously before IDB resolves", marker && marker.wired === true);
ok("boot not yet ready synchronously", marker && marker.ready === false);
ok("window error listener wired synchronously", (winListeners.get("error") || []).length > 0);
ok("window unhandledrejection listener wired synchronously", (winListeners.get("unhandledrejection") || []).length > 0);
ok("reload button wired synchronously", (getById("reload-btn")._listeners.get("click") || []).length > 0);
ok("tabbar populated synchronously", getById("tabbar").children.length > 0);
ok("indexedDB open kicked off", openCalls >= 1);

// Await full async hydration
const result = await mod.booted;
await new Promise((r) => setTimeout(r, 80));

ok("booted resolved ok", result && result.ok === true && result.error == null, result?.error?.message || "");
ok("boot marker ready after hydration", marker && marker.ready === true);
ok("boot marker error is null", marker && marker.error === null, String(marker?.error || ""));

// Seeds landed in IndexedDB
for (const storeName of ["personas", "presets", "providers", "stages"]) {
  ok(`seeded ${storeName}`, dbStores[storeName] && dbStores[storeName].size > 0);
}

// Clean runtime
ok("zero console.error calls", errors.length === 0, errors.join(" | "));
ok("zero unhandled rejections", rejections === 0, `count=${rejections}`);

console.log(`v2-boot: ${pass} passed, ${fail} failed`);
if (fail > 0) {
  process.exitCode = 1;
} else {
  console.log("V2_BOOT_OK");
}
