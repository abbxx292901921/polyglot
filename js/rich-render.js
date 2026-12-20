// Rich-text rendering shared by v1's app.js and the v2 UI.
// Pure DOM-only: no app state, no storage, no network. Escape-first ordering
// is the XSS boundary — untrusted text is escaped before any markup rule runs.
// renderRich() and createLiveRenderer() produce byte-identical paragraph HTML.

export function escapeHtml(s) {
  return String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

// Only hex colors or CSS named colors may pass through a card's font tag.
// Anything else (style injection attempts, malformed values) is dropped.
const SAFE_FONT_COLOR = /^(?:#[0-9a-fA-F]{3,8}|[a-zA-Z]{3,20})$/;

// Light markdown on one already-escaped paragraph:
// **bold**, *action* (muted italic), _italic_, "dialogue" (bright), `code`,
// ~~strike~~, [[choices]], [links](url), bare URLs, <font color> passthrough.
function renderParagraphInner(p) {
  const codes = [];
  let h = p.replace(/\n/g, "<br>");
  h = h.replace(/`([^`\n]+)`/g, (_, code) => {
    codes.push(code);
    return `\u0000${codes.length - 1}\u0000`;
  });
  h = h.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
  h = h.replace(/(^|[\s(])\*([^*\n]+)\*/g, '$1<em class="action">*$2*</em>');
  h = h.replace(/(^|[\s(])_([^_\n]+)_(?![a-zA-Z0-9_])/g, "$1<em>$2</em>");
  h = h.replace(/~~([^~]+)~~/g, "<del>$1</del>");
  h = h.replace(/\[\[([^\[\]]+)\]\]/g, '<span class="choice">[[$1]]</span>');
  h = h.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
  h = h.replace(/(^|[\s(])((?:https?:\/\/)[^\s<]+)/g, '$1<a href="$2" target="_blank" rel="noopener noreferrer">$2</a>');
  // Card font tags: only a quoted color attribute with a strict safe value
  // survives. Everything else stays escaped plain text. Runs before the
  // dialogue rule so color="#ff8800" is not mistaken for spoken text.
  let openFonts = 0;
  h = h.replace(/&lt;font\s+color=(?:&quot;([^&]*)&quot;|&#39;([^&]*)&#39;)&gt;/gi, (m, dq, sq) => {
    const c = dq !== undefined ? dq : sq;
    if (!SAFE_FONT_COLOR.test(c)) return m;
    openFonts++;
    return `<font color="${c}">`;
  });
  h = h.replace(/&lt;\/font&gt;/gi, (m) => {
    if (!openFonts) return m;
    openFonts--;
    return "</font>";
  });
  h = h.replace(/&quot;([^&\n]+)&quot;/g, '<span class="dialogue">&quot;$1&quot;</span>');
  h = h.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  return h;
}

function renderParagraph(p) {
  return `<p>${renderParagraphInner(p)}</p>`;
}

export function renderRich(text) {
  return escapeHtml(text)
    .split(/\n{2,}/)
    .map(renderParagraph)
    .join("");
}

// Live-stream renderer.
//
// renderRich() is O(text length), so re-running it for every streamed token
// is O(n^2) AND re-parses the whole bubble each time — by far the biggest
// CPU/battery cost while generating on a phone. renderRich() already maps
// per paragraph, and no markdown rule spans a paragraph boundary, so we
// commit each FINISHED paragraph to the DOM exactly once and only re-render
// the trailing partial paragraph. The resulting DOM is identical to
// innerHTML = renderRich(whole text).
export function createLiveRenderer(target) {
  let text = "";        // raw content of the paragraph being written
  let node = null;      // <p> holding `text` (always the last child)
  let shown = "";       // inner HTML currently written into `node`
  let pendingNl = 0;    // trailing newlines inside `text`
  let sepRun = 0;       // newlines in the separator run we are inside
  const ready = [];     // finished paragraphs waiting to be painted

  function freshNode() {
    const n = document.createElement("p");
    target.appendChild(n);
    return n;
  }

  // A run of two or more newlines ends a paragraph — the same separator
  // renderRich() splits on. The run may still grow afterwards, so the
  // paragraph is committed as soon as the run reaches two, and any extra
  // newlines are swallowed as part of that same separator.
  function commit() {
    ready.push(renderParagraphInner(escapeHtml(text.slice(0, text.length - pendingNl))));
    text = "";
    pendingNl = 0;
    sepRun = 2;
  }

  function plain(t) {
    if (!t) return;
    if (sepRun > 0) {
      // The separator just ended: this opens a new paragraph.
      text = t;
      sepRun = 0;
    } else {
      text += t;
    }
    pendingNl = 0;
  }

  function newline() {
    if (sepRun > 0) { sepRun++; return; }
    text += "\n";
    pendingNl++;
    if (pendingNl === 2) commit();
  }

  return {
    push(chunk) {
      const s = String(chunk ?? "");
      let i = 0;
      while (i < s.length) {
        const nl = s.indexOf("\n", i);
        if (nl === -1) { plain(s.slice(i)); break; }
        plain(s.slice(i, nl));
        newline();
        i = nl + 1;
      }
    },
    draw() {
      while (ready.length) {
        const html = ready.shift();
        if (node) {
          node.innerHTML = html;
          node = freshNode();
          shown = "";
        } else {
          const n = freshNode();
          n.innerHTML = html;
        }
      }
      if (!node) node = freshNode();
      const html = renderParagraphInner(escapeHtml(text));
      if (html !== shown) {
        shown = html;
        node.innerHTML = html;
      }
    },
    reset() {
      target.innerHTML = "";
      text = "";
      node = null;
      shown = "";
      pendingNl = 0;
      sepRun = 0;
      ready.length = 0;
    }
  };
}

// Coalesce high-frequency work to one call per animation frame. Streaming
// tokens, viewport events and pointer moves all fire far faster than the
// screen refreshes, so batching them removes most of the redundant work.
export function frameOnce(fn) {
  let pending = false;
  let raf = 0;
  let timer = 0;
  const run = () => {
    if (!pending) return;
    pending = false;
    if (raf) { window.cancelAnimationFrame?.(raf); raf = 0; }
    if (timer) { window.clearTimeout(timer); timer = 0; }
    fn();
  };
  const schedule = () => {
    if (pending) return;
    pending = true;
    if (window.requestAnimationFrame) raf = window.requestAnimationFrame(run);
    // Safety net: rAF is paused in a backgrounded tab, so a timer still runs.
    timer = window.setTimeout(run, 120);
  };
  schedule.cancel = () => {
    pending = false;
    if (raf) { window.cancelAnimationFrame?.(raf); raf = 0; }
    if (timer) { window.clearTimeout(timer); timer = 0; }
  };
  return schedule;
}
