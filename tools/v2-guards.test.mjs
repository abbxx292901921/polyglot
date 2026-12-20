/* Static guard tests for Polyglot v2 (and the v1.9.8 SW scope guard).
   Run with: node tools/v2-guards.test.mjs */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const V2 = path.join(ROOT, "v2");

let pass = 0;
let fail = 0;
const failures = [];

function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  failures.push(`${name}${extra ? " :: " + extra : ""}`);
}

function readText(p) {
  return fs.readFileSync(p, "utf8");
}

function rel(p) {
  return path.relative(ROOT, p).replace(/\\/g, "/");
}

function walk(dir, filter = () => true) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

// Strip JS comments and string literals lightly where needed, or just comments
// so checks don't trip on docstrings explaining what is forbidden.
function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      while (i < n && src[i] !== "\n") i++;
      continue;
    }
    if (c === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) {
        if (src[i] === "\n") out += "\n";
        i++;
      }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      const q = c;
      out += c;
      i++;
      while (i < n) {
        const ch = src[i];
        out += ch;
        if (ch === "\\" && i + 1 < n) {
          out += src[i + 1];
          i += 2;
          continue;
        }
        if (ch === q) { i++; break; }
        i++;
      }
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function parseImports(src) {
  const code = stripComments(src);
  const found = [];
  // Non-backtracking import/export specifier matchers:
  // 1. import/export ... from "spec" (single statement, no semicolons crossed)
  const reFrom = /(?:^|\n)[ \t]*(?:import|export)\s+(?:[^;"']*?\s+)?from\s*["']([^"']+)["']/g;
  // 2. side-effect import "spec"
  const reSide = /(?:^|\n)[ \t]*import\s*["']([^"']+)["']/g;
  // 3. dynamic import("spec")
  const reDyn = /\bimport\(\s*["']([^"']+)["']\s*\)/g;
  let m;
  while ((m = reFrom.exec(code)) !== null) found.push(m[1]);
  while ((m = reSide.exec(code)) !== null) found.push(m[1]);
  while ((m = reDyn.exec(code)) !== null) found.push(m[1]);
  return found;
}

function parseSwAssets(swSrc) {
  const m = swSrc.match(/const\s+ASSETS\s*=\s*\[([\s\S]*?)\];/);
  if (!m) return null;
  return [...m[1].matchAll(/["']([^"']+)["']/g)].map((x) => x[1]);
}

const v2JsFiles = walk(path.join(V2, "js"), (f) => f.endsWith(".js"));
const v2CssFiles = walk(path.join(V2, "css"), (f) => f.endsWith(".css"));
const v2SwPath = path.join(V2, "sw.js");
const v2HtmlPath = path.join(V2, "index.html");
const v2ManifestPath = path.join(V2, "manifest.json");
const v2VersionPath = path.join(V2, "js", "version.js");
const v1SwPath = path.join(ROOT, "sw.js");
const v1ConfigPath = path.join(ROOT, "js", "config.js");

const v2Html = readText(v2HtmlPath);
const v2Sw = readText(v2SwPath);
const v2Manifest = JSON.parse(readText(v2ManifestPath));
const v2VersionSrc = readText(v2VersionPath);
const v1Sw = readText(v1SwPath);
const v1Config = readText(v1ConfigPath);

// --- 1. Exact CSP meta & no inline styles ----------------------------------
const WANT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src https: http:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'self'; worker-src 'self'";
const cspMatch = v2Html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
ok("v2 CSP meta present and exact", cspMatch && cspMatch[1] === WANT_CSP, cspMatch ? cspMatch[1] : "missing");
ok("v2 CSP has no unsafe-inline/unsafe-eval", cspMatch && !/unsafe-(inline|eval)/i.test(cspMatch[1]));
ok("v2 index.html has no inline style attributes", !/\sstyle\s*=/i.test(v2Html));
ok("v2 index.html has no inline script bodies", !/<script(?![^>]*\bsrc=)[^>]*>/i.test(v2Html));
ok("v2 index.html has no third-party URLs", !/(?:href|src)=["']https?:\/\//i.test(v2Html));

// --- 2. Version & manifest consistency -------------------------------------
const v2CacheMatch = v2VersionSrc.match(/export\s+const\s+V2_CACHE\s*=\s*["']([^"']+)["']/);
const v2SwCacheMatch = v2Sw.match(/const\s+CACHE\s*=\s*["']([^"']+)["']/);
ok("v2 version.js exports V2_CACHE", !!v2CacheMatch);
ok("v2 sw.js CACHE matches version.js V2_CACHE", v2CacheMatch && v2SwCacheMatch && v2CacheMatch[1] === v2SwCacheMatch[1], `${v2CacheMatch?.[1]} vs ${v2SwCacheMatch?.[1]}`);
ok("v2 manifest start_url is ./", v2Manifest.start_url === "./", v2Manifest.start_url);
ok("v2 manifest scope is ./", v2Manifest.scope === "./", v2Manifest.scope);
ok("v2 manifest icons resolve on disk", Array.isArray(v2Manifest.icons) && v2Manifest.icons.every((ic) => fs.existsSync(path.resolve(V2, ic.src))));

// --- 3. v1.9.8 SW scope guard & rich-render precache -----------------------
const v1CfgCache = v1Config.match(/export\s+const\s+CACHE_NAME\s*=\s*["']([^"']+)["']/);
const v1SwCache = v1Sw.match(/const\s+CACHE\s*=\s*["']([^"']+)["']/);
ok("v1 sw.js CACHE matches config.js CACHE_NAME", v1CfgCache && v1SwCache && v1CfgCache[1] === v1SwCache[1], `${v1CfgCache?.[1]} vs ${v1SwCache?.[1]}`);
ok("v1 sw.js guards ./v2/ scope", v1Sw.includes("V2_PATH") && v1Sw.includes("startsWith(V2_PATH)"));
const v1Assets = parseSwAssets(v1Sw) || [];
ok("v1 sw.js precaches ./js/rich-render.js", v1Assets.includes("./js/rich-render.js"), "app.js imports ./rich-render.js");
ok("v1 sw.js ASSETS all exist on disk", v1Assets.every((a) => fs.existsSync(path.resolve(ROOT, a))));

// --- 4. Static scan across v2 JS + SW --------------------------------------
const scanFiles = [...v2JsFiles, v2SwPath];
const EXCLUDED_CORE = ["stages.js", "supervisor.js", "game-frame.js"];
const FORBIDDEN_FETCH = new Set(["v2/sw.js"]);
const ALLOWED_HTML_SINK = new Set(["v2/js/components/message.js"]);
const ALLOWED_DB_IMPORT = new Set(["v2/js/repo.js"]);

for (const file of scanFiles) {
  const r = rel(file);
  const raw = readText(file);
  const code = stripComments(raw);

  // Native dialogs
  ok(`${r}: no native prompt/confirm/alert`, !/(?<![.\w$])(?:window\.)?(?:prompt|confirm|alert)\s*\(/.test(code));
  // Code eval
  ok(`${r}: no eval/new Function`, !/(?<![.\w$])eval\s*\(|\bnew\s+Function\b/.test(code));
  // HTML sinks
  ok(`${r}: no outerHTML/insertAdjacentHTML/document.write`, !/\b(?:outerHTML|insertAdjacentHTML)\b|\bdocument\.write\b/.test(code));
  if (!ALLOWED_HTML_SINK.has(r)) {
    ok(`${r}: no innerHTML`, !/\.innerHTML\b/.test(code));
  } else {
    const hits = code.match(/\.innerHTML\b/g) || [];
    ok(`${r}: single innerHTML sink`, hits.length === 1, `found ${hits.length}`);
  }
  // fetch allowlist (v2 M0 only fetches inside sw.js)
  if (!FORBIDDEN_FETCH.has(r)) {
    ok(`${r}: no fetch() outside allowlist`, !/(?<![.\w$])fetch\s*\(/.test(code));
  }
  // No inline style= attribute templates or remote URLs in code
  ok(`${r}: no inline style= attribute`, !/\bstyle\s*=\s*["']/.test(code));
  // No third-party CDN/font/script requests in strings
  ok(`${r}: no third-party font/cdn URLs`, !/https?:\/\/(?:fonts\.googleapis|cdn\.|unpkg\.com|jsdelivr)/i.test(raw));
  // Balanced block comments: catch unclosed /* or accidental */ inside a comment
  let unclosedComment = false;
  let strayCloseInComment = false;
  {
    let i = 0;
    const n = raw.length;
    while (i < n) {
      const c = raw[i];
      const next = raw[i + 1];
      if (c === "/" && next === "/") { while (i < n && raw[i] !== "\n") i++; continue; }
      if (c === "/" && next === "*") {
        const end = raw.indexOf("*/", i + 2);
        if (end === -1) { unclosedComment = true; break; }
        i = end + 2;
        continue;
      }
      if (c === "'" || c === '"' || c === "`") {
        const q = c; i++;
        while (i < n) {
          if (raw[i] === "\\" && i + 1 < n) { i += 2; continue; }
          if (raw[i] === q) { i++; break; }
          i++;
        }
        continue;
      }
      if (c === "/" && next !== "/") {
        // Skip regex literal /.../ when not preceded by identifier/number/)
        const prev = raw.slice(0, i).trimEnd().slice(-1);
        if (!prev || "=(,[!&|?:;{+-*%~^".includes(prev)) {
          i++;
          while (i < n && raw[i] !== "\n") {
            if (raw[i] === "\\" && i + 1 < n) { i += 2; continue; }
            if (raw[i] === "[") { i++; while (i < n && raw[i] !== "]") { if (raw[i] === "\\" && i + 1 < n) i += 2; else i++; } }
            if (raw[i] === "/") { i++; break; }
            i++;
          }
          continue;
        }
      }
      if (c === "*" && next === "/") { strayCloseInComment = true; break; }
      i++;
    }
  }
  ok(`${r}: balanced block comments`, !unclosedComment && !strayCloseInComment, unclosedComment ? "unclosed /*" : "stray */");
  // Direct db.js import only via repo.js
  const imports = parseImports(raw);
  if (!ALLOWED_DB_IMPORT.has(r)) {
    ok(`${r}: does not import db.js directly`, !imports.some((s) => s.endsWith("/db.js") || s === "./db.js"));
  }
  // Excluded v1 modules never imported
  for (const ex of EXCLUDED_CORE) {
    ok(`${r}: does not import ${ex}`, !imports.some((s) => s.endsWith(`/${ex}`) || s === `./${ex}`));
  }
}

// CSS block comment balance & no remote @import/url
for (const file of v2CssFiles) {
  const r = rel(file);
  const raw = readText(file);
  const opens = (raw.match(/\/\*/g) || []).length;
  const closes = (raw.match(/\*\//g) || []).length;
  ok(`${r}: balanced block comments`, opens === closes, `/*=${opens} */=${closes}`);
  ok(`${r}: no remote @import or url(http...)`, !/@import\s+["']?https?:|url\(\s*["']?https?:/i.test(raw));
}

// --- 5. Import graph resolves & matches v2/sw.js ASSETS --------------------
const v2Assets = parseSwAssets(v2Sw);
ok("v2 sw.js ASSETS list parsed", Array.isArray(v2Assets) && v2Assets.length > 0);
const v2AssetSet = new Set((v2Assets || []).map((a) => path.resolve(V2, a)));

for (const ex of EXCLUDED_CORE) {
  ok(`v2 sw.js does not precache ${ex}`, !(v2Assets || []).some((a) => a.includes(ex)));
}
for (const a of (v2Assets || [])) {
  const target = path.resolve(V2, a);
  ok(`v2 sw.js asset exists: ${a}`, fs.existsSync(target), rel(target));
}

// Walk transitive JS import graph starting from v2/js/main.js
const visited = new Set();
const missingImports = [];
const uncachedImports = [];
function visitJs(file) {
  const norm = path.resolve(file);
  if (visited.has(norm)) return;
  visited.add(norm);
  if (!v2AssetSet.has(norm)) uncachedImports.push(rel(norm));
  const imports = parseImports(readText(norm));
  for (const spec of imports) {
    if (!spec.startsWith(".")) {
      missingImports.push(`${rel(norm)} -> non-relative "${spec}"`);
      continue;
    }
    const resolved = path.resolve(path.dirname(norm), spec);
    if (!fs.existsSync(resolved)) {
      missingImports.push(`${rel(norm)} -> ${spec}`);
    } else if (resolved.endsWith(".js")) {
      visitJs(resolved);
    }
  }
}
visitJs(path.join(V2, "js", "main.js"));
ok("v2 import graph resolves completely", missingImports.length === 0, missingImports.join("; "));
ok("every transitively imported module is in v2/sw.js ASSETS", uncachedImports.length === 0, uncachedImports.join(", "));

// Every CSS file in v2/css/ and JS file in v2/js/ (excluding types.js) is precached
for (const css of v2CssFiles) {
  ok(`v2 CSS precached: ${rel(css)}`, v2AssetSet.has(path.resolve(css)));
}
for (const js of v2JsFiles) {
  if (path.basename(js) === "types.js") continue;
  ok(`v2 JS precached: ${rel(js)}`, v2AssetSet.has(path.resolve(js)));
}

// --- 6. localStorage key allowlist -----------------------------------------
const storeSrc = readText(path.join(V2, "js", "store.js"));
const storageBlock = storeSrc.match(/export\s+const\s+STORAGE\s*=\s*\{([\s\S]*?)\};/);
const storageKeys = storageBlock ? [...storageBlock[1].matchAll(/:\s*["'](polyglot\.[^"']+)["']/g)].map((m) => m[1]) : [];
ok("store.js declares STORAGE keys", storageKeys.length >= 10, `found ${storageKeys.length}`);
ok("store.js keys are all under polyglot.*", storageKeys.every((k) => k.startsWith("polyglot.")));

for (const file of v2JsFiles) {
  const r = rel(file);
  const code = stripComments(readText(file));
  // Ensure no file writes directly to polyglot.view (v1 read-only key)
  ok(`${r}: never writes localStorage polyglot.view`, !/setItem\s*\(\s*(?:STORAGE\.view|["']polyglot\.view["'])/.test(code));
  if (r !== "v2/js/store.js") {
    ok(`${r}: no direct localStorage literal keys`, !/localStorage\.(?:getItem|setItem|removeItem)\s*\(\s*["']/.test(code));
  }
}

console.log(`v2-guards: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log("FAIL:", f);
  process.exitCode = 1;
} else {
  console.log("V2_GUARDS_OK");
}
