/* Static guard tests for promoted root Polyglot v2.0.0.
   Scans root index.html, manifest.json, sw.js, css/*.css, and the v2 JS
   modules (excluding legacy v1 app.js / stages.js / supervisor.js / game-frame.js).
   Run with: node tools/v2-guards.test.mjs */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEGACY_V1_JS = new Set([
  "js/app.js", "js/stages.js", "js/supervisor.js", "js/game-frame.js",
  "js/api-client.js", "js/db.js", "js/minigames.js", "js/config.js",
  "js/diagnostics.js", "js/model-catalog.js", "js/png-parser.js",
  "js/prompt-engine.js", "js/reasoning-modes.js", "js/regex-engine.js",
  "js/sse-streamer.js", "js/st-preset.js", "js/rich-render.js", "js/chat-tree.js"
]);

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  failures.push(`${name}${extra ? " :: " + extra : ""}`);
}
function readText(p) { return fs.readFileSync(p, "utf8"); }
function rel(p) { return path.relative(ROOT, p).replace(/\\/g, "/"); }
function walk(dir, filter = () => true) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(full, filter));
    else if (filter(full)) out.push(full);
  }
  return out;
}

function stripComments(src) {
  let out = "";
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === "/" && next === "/") { while (i < n && src[i] !== "\n") i++; continue; }
    if (c === "/" && next === "*") {
      i += 2;
      while (i < n && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") out += "\n"; i++; }
      i += 2;
      continue;
    }
    if (c === "'" || c === '"' || c === "`") {
      const q = c; out += c; i++;
      while (i < n) {
        const ch = src[i]; out += ch;
        if (ch === "\\" && i + 1 < n) { out += src[i + 1]; i += 2; continue; }
        if (ch === q) { i++; break; }
        i++;
      }
      continue;
    }
    out += c; i++;
  }
  return out;
}

function parseImports(src) {
  const code = stripComments(src);
  const found = [];
  const reFrom = /(?:^|\n)[ \t]*(?:import|export)\s+(?:[^;"']*?\s+)?from\s*["']([^"']+)["']/g;
  const reSide = /(?:^|\n)[ \t]*import\s*["']([^"']+)["']/g;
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

const v2JsFiles = walk(path.join(ROOT, "js"), (f) => f.endsWith(".js") && !LEGACY_V1_JS.has(rel(f)));
const cssFiles = walk(path.join(ROOT, "css"), (f) => f.endsWith(".css"));
const swPath = path.join(ROOT, "sw.js");
const htmlPath = path.join(ROOT, "index.html");
const manifestPath = path.join(ROOT, "manifest.json");
const versionPath = path.join(ROOT, "js", "version.js");
const configPath = path.join(ROOT, "js", "config.js");

const html = readText(htmlPath);
const sw = readText(swPath);
const manifest = JSON.parse(readText(manifestPath));
const versionSrc = readText(versionPath);
const configSrc = readText(configPath);

// 1. Exact CSP meta & no inline styles
const WANT_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; font-src 'self'; connect-src https: http:; object-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'; manifest-src 'self'; worker-src 'self'";
const cspMatch = html.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
ok("root CSP meta present and exact", cspMatch && cspMatch[1] === WANT_CSP, cspMatch ? cspMatch[1] : "missing");
ok("root CSP has no unsafe-inline/unsafe-eval", cspMatch && !/unsafe-(inline|eval)/i.test(cspMatch[1]));
ok("root index.html has no inline style attributes", !/\sstyle\s*=/i.test(html));
ok("root index.html has no inline script bodies", !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
ok("root index.html has no third-party URLs", !/(?:href|src)=["']https?:\/\//i.test(html));

// 2. Version & manifest consistency across version.js, config.js, sw.js
const v2Cache = versionSrc.match(/export\s+const\s+V2_CACHE\s*=\s*["']([^"']+)["']/)?.[1];
const cfgCache = configSrc.match(/export\s+const\s+CACHE_NAME\s*=\s*["']([^"']+)["']/)?.[1];
const swCache = sw.match(/const\s+CACHE\s*=\s*["']([^"']+)["']/)?.[1];
ok("sw.js CACHE matches version.js V2_CACHE", v2Cache && swCache && v2Cache === swCache, `${v2Cache} vs ${swCache}`);
ok("config.js CACHE_NAME matches version.js V2_CACHE", v2Cache && cfgCache && v2Cache === cfgCache, `${v2Cache} vs ${cfgCache}`);
ok("manifest start_url is ./", manifest.start_url === "./", manifest.start_url);
ok("manifest scope is ./", manifest.scope === "./", manifest.scope);
ok("manifest icons resolve on disk", Array.isArray(manifest.icons) && manifest.icons.every((ic) => fs.existsSync(path.resolve(ROOT, ic.src))));

// 3. Static scan across promoted v2 JS + SW
const scanFiles = [...v2JsFiles, swPath];
const EXCLUDED_CORE = ["stages.js", "supervisor.js", "game-frame.js", "app.js"];
const ALLOWED_HTML_SINK = new Set(["js/components/message.js"]);
const ALLOWED_DB_IMPORT = new Set(["js/repo.js"]);

for (const file of scanFiles) {
  const r = rel(file);
  const raw = readText(file);
  const code = stripComments(raw);
  ok(`${r}: no native prompt/confirm/alert`, !/(?<![.\w$])(?:window\.)?(?:prompt|confirm|alert)\s*\(/.test(code));
  ok(`${r}: no eval/new Function`, !/(?<![.\w$])eval\s*\(|\bnew\s+Function\b/.test(code));
  ok(`${r}: no outerHTML/insertAdjacentHTML/document.write`, !/\b(?:outerHTML|insertAdjacentHTML)\b|\bdocument\.write\b/.test(code));
  if (!ALLOWED_HTML_SINK.has(r)) {
    ok(`${r}: no innerHTML`, !/\.innerHTML\b/.test(code));
  } else {
    const hits = code.match(/\.innerHTML\b/g) || [];
    ok(`${r}: single innerHTML sink`, hits.length === 1, `found ${hits.length}`);
  }
  if (r !== "sw.js") {
    ok(`${r}: no fetch() outside allowlist`, !/(?<![.\w$])fetch\s*\(/.test(code));
  }
  ok(`${r}: no inline style= attribute`, !/\bstyle\s*=\s*["']/.test(code));
  ok(`${r}: no third-party font/cdn URLs`, !/https?:\/\/(?:fonts\.googleapis|cdn\.|unpkg\.com|jsdelivr)/i.test(raw));
  const imports = parseImports(raw);
  if (!ALLOWED_DB_IMPORT.has(r)) {
    ok(`${r}: does not import db.js directly`, !imports.some((s) => s.endsWith("/db.js") || s === "./db.js"));
  }
  for (const ex of EXCLUDED_CORE) {
    ok(`${r}: does not import ${ex}`, !imports.some((s) => s.endsWith(`/${ex}`) || s === `./${ex}`));
  }
}

for (const file of cssFiles) {
  const r = rel(file);
  const raw = readText(file);
  ok(`${r}: no remote @import or url(http...)`, !/@import\s+["']?https?:|url\(\s*["']?https?:/i.test(raw));
}

// 4. Import graph resolves & matches root sw.js ASSETS
const assets = parseSwAssets(sw);
ok("sw.js ASSETS list parsed", Array.isArray(assets) && assets.length > 0);
const assetSet = new Set((assets || []).map((a) => path.resolve(ROOT, a)));
for (const ex of EXCLUDED_CORE) {
  ok(`sw.js does not precache ${ex}`, !(assets || []).some((a) => a.includes(ex)));
}
for (const a of (assets || [])) {
  ok(`sw.js asset exists: ${a}`, fs.existsSync(path.resolve(ROOT, a)));
}

const visited = new Set();
const missingImports = [];
const uncachedImports = [];
function visitJs(file) {
  const norm = path.resolve(file);
  if (visited.has(norm)) return;
  visited.add(norm);
  if (!assetSet.has(norm)) uncachedImports.push(rel(norm));
  for (const spec of parseImports(readText(norm))) {
    if (!spec.startsWith(".")) { missingImports.push(`${rel(norm)} -> ${spec}`); continue; }
    const resolved = path.resolve(path.dirname(norm), spec);
    if (!fs.existsSync(resolved)) missingImports.push(`${rel(norm)} -> ${spec}`);
    else if (resolved.endsWith(".js")) visitJs(resolved);
  }
}
visitJs(path.join(ROOT, "js", "main.js"));
ok("import graph resolves completely", missingImports.length === 0, missingImports.join("; "));
ok("every transitively imported module is in sw.js ASSETS", uncachedImports.length === 0, uncachedImports.join(", "));
for (const css of cssFiles) ok(`CSS precached: ${rel(css)}`, assetSet.has(path.resolve(css)));
for (const js of v2JsFiles) {
  if (path.basename(js) === "types.js") continue;
  ok(`JS precached: ${rel(js)}`, assetSet.has(path.resolve(js)));
}

// 5. localStorage key allowlist
const storeSrc = readText(path.join(ROOT, "js", "store.js"));
const storageBlock = storeSrc.match(/export\s+const\s+STORAGE\s*=\s*\{([\s\S]*?)\};/);
const storageKeys = storageBlock ? [...storageBlock[1].matchAll(/:\s*["'](polyglot\.[^"']+)["']/g)].map((m) => m[1]) : [];
ok("store.js declares STORAGE keys", storageKeys.length >= 10);
ok("store.js keys are all under polyglot.*", storageKeys.every((k) => k.startsWith("polyglot.")));
for (const file of v2JsFiles) {
  const r = rel(file);
  const code = stripComments(readText(file));
  ok(`${r}: never writes localStorage polyglot.view`, !/setItem\s*\(\s*(?:STORAGE\.view|["']polyglot\.view["'])/.test(code));
  if (r !== "js/store.js") ok(`${r}: no direct localStorage literal keys`, !/localStorage\.(?:getItem|setItem|removeItem)\s*\(\s*["']/.test(code));
}

// 6. Rollback safety files present
ok("v1.html rollback fallback exists", fs.existsSync(path.join(ROOT, "v1.html")));
ok("v2/ redirect exists", fs.existsSync(path.join(ROOT, "v2", "index.html")));

console.log(`v2-guards: ${pass} passed, ${fail} failed`);
if (failures.length) {
  for (const f of failures) console.log("FAIL:", f);
  process.exitCode = 1;
} else {
  console.log("V2_GUARDS_OK");
}
