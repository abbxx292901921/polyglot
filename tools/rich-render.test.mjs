/* Rich-render tests: extraction equivalence, streaming/full parity, and the
   XSS boundary (escape-first, link rel, font-color allowlist).
   Run with: node tools/rich-render.test.mjs */

function mkEl(tag) {
  return {
    tagName: String(tag).toUpperCase(),
    innerHTML: "",
    textContent: "",
    children: [],
    style: { setProperty() {} },
    dataset: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    setAttribute() {},
    getAttribute() { return null; },
    addEventListener() {},
    removeEventListener() {},
    appendChild(c) { this.children.push(c); c.parent = this; return c; },
    remove() {},
    querySelector() { return null; },
    querySelectorAll() { return []; }
  };
}
globalThis.document = {
  documentElement: mkEl("html"),
  body: mkEl("body"),
  createElement: (t) => mkEl(t),
  createElementNS: (ns, t) => mkEl(t),
  getElementById: () => null,
  querySelector: () => null,
  querySelectorAll: () => []
};
globalThis.window = {
  addEventListener: () => {},
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  cancelAnimationFrame: (id) => clearTimeout(id),
  setTimeout,
  clearTimeout
};

const { renderRich, createLiveRenderer, escapeHtml, frameOnce } = await import("../js/rich-render.js");

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra || "");
}
function has(name, html, needle) { ok(name, html.includes(needle), html); }
function lacks(name, html, needle) { ok(name, !html.includes(needle), html); }

// --- escape-first / markup basics --------------------------------------
ok("escapeHtml quotes", escapeHtml(`<a href="x">'&`).length > 0);
const base = renderRich('Hello **world**\n\n*action* and "dialogue"\n\n`code` [[choice]] ~~gone~~ _em_');
has("bold", base, "<strong>world</strong>");
has("action", base, '<em class="action">*action*</em>');
has("dialogue", base, '<span class="dialogue">&quot;dialogue&quot;</span>');
has("code", base, "<code>code</code>");
has("choice", base, '<span class="choice">[[choice]]</span>');
has("strike", base, "<del>gone</del>");
has("em", base, "<em>em</em>");
ok("paragraph count", (base.match(/<p>/g) || []).length === 3, base);

// --- links ---------------------------------------------------------------
const link = renderRich("[site](https://example.com/a?b=1&c=2) and https://bare.example/x");
has("md link", link, '<a href="https://example.com/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">site</a>');
has("bare link", link, '<a href="https://bare.example/x" target="_blank" rel="noopener noreferrer">https://bare.example/x</a>');
lacks("javascript md link not linkified", renderRich("[x](javascript:alert(1))"), "<a ");
has("javascript link stays text", renderRich("[x](javascript:alert(1))"), "javascript:alert(1)");

// --- XSS boundary --------------------------------------------------------
const evil = renderRich('<script>alert(1)</script>\n\n<img src=x onerror=alert(1)>\n\n&lt;b&gt;nested');
lacks("script tag", evil, "<script>");
lacks("img tag", evil, "<img");
has("script escaped", evil, "&lt;script&gt;alert(1)&lt;/script&gt;");
has("img escaped", evil, "&lt;img src=x onerror=alert(1)&gt;");
has("double escaped input", evil, "&amp;lt;b&amp;gt;nested");
ok("quote stays escaped", renderRich('" onmouseover="alert(1)').includes("&quot; onmouseover=&quot;"));
ok("no injected attribute", !/<[^>]*onmouseover/.test(renderRich('" onmouseover="alert(1)')));

// --- font color allowlist ------------------------------------------------
has("font hex", renderRich('<font color="#ff8800">hi</font>'), '<font color="#ff8800">hi</font>');
has("font hex short", renderRich('<font color="#f80">hi</font>'), '<font color="#f80">');
has("font named", renderRich('<font color="crimson">hi</font>'), '<font color="crimson">hi</font>');
lacks("font rgb() rejected", renderRich('<font color="rgb(255,0,0)">hi</font>'), '<font color="rgb');
lacks("font expression rejected", renderRich('<font color="expression(alert(1))">hi</font>'), "<font color=\"expression");
lacks("font with space rejected", renderRich('<font color="red onmouseover">hi</font>'), "<font");
lacks("font with space stays escaped", renderRich('<font color="red onmouseover">hi</font>'), 'font color="red onmouseover"');
has("dropped font keeps text", renderRich('<font color="rgb(1,2,3)">hi</font>'), "hi");
ok("font closing pair for safe color", renderRich('<font color="red">x</font>').includes("</font>"));
lacks("font extra attr not emitted", renderRich('<font color="red" onclick="alert(1)">x</font>'), "<font");
lacks("font extra attr closing stays escaped", renderRich('<font color="red" onclick="alert(1)">x</font>'), "</font>");
has("font extra attr open stays escaped", renderRich('<font color="red" onclick="alert(1)">x</font>'), "&lt;font color=");
has("font extra attr close stays escaped", renderRich('<font color="red" onclick="alert(1)">x</font>'), "&lt;/font&gt;");
lacks("unsafe font never emitted", renderRich("<font color='red onmouseover=x'>x</font>"), "<font");
has("unsafe font text survives", renderRich("<font color='red onmouseover=x'>x</font>"), "&lt;font color=&#39;red onmouseover=x&#39;&gt;");
has("font text kept when tag dropped", renderRich('<font color="rgb(1,2,3)">hi</font>'), "hi");
lacks("unmatched close stays escaped", renderRich("hi </font> there"), "</font>");
has("unmatched close text kept", renderRich("hi </font> there"), "&lt;/font&gt;");

// --- live renderer equivalence ------------------------------------------
let seed = 0x5eed1234;
function rnd() {
  seed ^= seed << 13; seed >>>= 0;
  seed ^= seed >> 17;
  seed ^= seed << 5; seed >>>= 0;
  return seed / 0xffffffff;
}
function pick(a) { return a[Math.floor(rnd() * a.length)]; }
const FRAGS = [
  "Hello.", "**bold**", "*act*", "_em_", "~~del~~", "`code`", "[[go]]",
  "[l](https://e.test/a)", "https://bare.test/p", '"speech"', "plain & <x>",
  '<font color="#0af">c</font>', '<font color="bad value">c</font>',
  "line", " ", "\t", "**open", "`open", "a", "b"
];
function randomText(maxParas) {
  const paras = [];
  const n = 1 + Math.floor(rnd() * maxParas);
  for (let p = 0; p < n; p++) {
    const parts = [];
    const lines = 1 + Math.floor(rnd() * 3);
    for (let l = 0; l < lines; l++) parts.push(pick(FRAGS));
    paras.push(parts.join(rnd() < 0.5 ? " " : "\n"));
  }
  return paras.join(rnd() < 0.5 ? "\n\n" : "\n\n\n");
}
function liveHtml(target) {
  return target.children.map((c) => `<p>${c.innerHTML}</p>`).join("");
}
let compared = 0;
for (let i = 0; i < 1200; i++) {
  const text = randomText(4);
  const target = mkEl("div");
  const live = createLiveRenderer(target);
  live.reset();
  live.draw();
  let pos = 0;
  let guard = 0;
  while (pos < text.length && guard++ < 200) {
    const size = 1 + Math.floor(rnd() * 7);
    live.push(text.slice(pos, pos + size));
    pos += size;
    live.draw();
    compared++;
    const want = renderRich(text.slice(0, pos));
    const got = liveHtml(target);
    if (want !== got) {
      ok("stream equivalence", false, `pos=${pos} want=${want} got=${got}`);
      break;
    }
  }
}
ok("stream equivalence compared > 0", compared > 1000);

// Full-document compare on a long input.
{
  const text = randomText(15).repeat(2);
  const target = mkEl("div");
  const live = createLiveRenderer(target);
  live.reset();
  live.draw();
  live.push(text);
  live.draw();
  ok("full doc equivalence", renderRich(text) === liveHtml(target));
}

// --- frameOnce coalesces to one call per frame ---------------------------
{
  let calls = 0;
  const fn = frameOnce(() => { calls++; });
  fn(); fn(); fn();
  await new Promise((r) => setTimeout(r, 30));
  ok("frameOnce coalesces", calls === 1, "calls=" + calls);
  fn();
  fn.cancel();
  await new Promise((r) => setTimeout(r, 150));
  ok("frameOnce cancel", calls === 1, "calls=" + calls);
}

console.log(`rich-render.test: ${pass} passed, ${fail} failed, ${compared} stream comparisons`);
if (fail) process.exit(1);
console.log("RICH_RENDER_OK");
