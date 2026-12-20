/* Tests for v2/js/services/palette.js: deterministic name hashing,
   pixel sampling, and cache behavior.
   Run with: node tools/palette.test.mjs */

import { paletteFromName, sampleAvatarPixels, createPaletteService } from "../v2/js/services/palette.js";

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

const p1 = paletteFromName("Mira Voss");
const p2 = paletteFromName("Mira Voss");
const p3 = paletteFromName("Kael Orin");

ok("deterministic hex colors", p1.a === p2.a && p1.b === p2.b && p1.source === "hash");
ok("valid hex format", /^#[0-9a-f]{6}$/i.test(p1.a) && /^#[0-9a-f]{6}$/i.test(p1.b));
ok("different names produce distinct palettes", p1.a !== p3.a || p1.b !== p3.b);

// Build synthetic warm+cool RGBA buffer (16x16).
const rgba = new Uint8ClampedArray(16 * 16 * 4);
for (let i = 0; i < 16 * 16; i++) {
  const off = i * 4;
  if (i < 128) { rgba[off] = 230; rgba[off + 1] = 90; rgba[off + 2] = 60; rgba[off + 3] = 255; } // warm
  else { rgba[off] = 50; rgba[off + 1] = 140; rgba[off + 2] = 235; rgba[off + 3] = 255; } // cool
}
const sampled = sampleAvatarPixels(rgba);
ok("pixel sampler extracts warm + cool tones", sampled && /^#[0-9a-f]{6}$/i.test(sampled.a) && /^#[0-9a-f]{6}$/i.test(sampled.b));

// Transparent pixels yield null cleanly.
ok("transparent buffer returns null", sampleAvatarPixels(new Uint8ClampedArray(40)) === null);

// Service cache returns consistent palette for same character.
const svc = createPaletteService();
const a = svc.paletteFor({ id: 1, name: "Mira", avatar: "" });
const b = svc.paletteFor({ id: 1, name: "Mira", avatar: "" });
ok("palette service caches hash result", a.a === b.a && a.b === b.b);

console.log(`palette: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("PALETTE_OK");
