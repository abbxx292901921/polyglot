/* Tests for js/services/card-import.js (regression guard for V2/V3 PNG & JSON
   character card metadata + embedded lorebook extraction).
   Run with: node tools/card-import.test.mjs */

import { parseSingleCardFile, importCharacterFiles } from "../js/services/card-import.js";

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

// Build a minimal valid PNG containing a tEXt chunk with keyword + base64 JSON.
function makeCardPng(keyword, cardObj) {
  const sig = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const chunk = (type, dataBytes) => {
    const out = new Uint8Array(12 + dataBytes.length);
    const dv = new DataView(out.buffer);
    dv.setUint32(0, dataBytes.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(dataBytes, 8);
    // CRC is not enforced by png-parser.js
    return out;
  };
  const ihdr = new Uint8Array(13);
  ihdr[3] = 1; ihdr[7] = 1; ihdr[8] = 8; ihdr[9] = 6;
  const jsonStr = JSON.stringify(cardObj);
  const b64 = Buffer.from(jsonStr, "utf8").toString("base64");
  const textPayload = new TextEncoder().encode(`${keyword}\0${b64}`);
  const parts = [sig, chunk("IHDR", ihdr), chunk("tEXt", textPayload), chunk("IEND", new Uint8Array(0))];
  const total = parts.reduce((n, p) => n + p.length, 0);
  const merged = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { merged.set(p, off); off += p.length; }
  return merged.buffer;
}

const v2Card = {
  spec: "chara_card_v2",
  spec_version: "2.0",
  data: {
    name: "Captain Vesper",
    description: "Weathered skyship captain with a compass tattoo.",
    personality: "Blunt, loyal, quietly superstitious.",
    scenario: "Stormy dock above the cloudline.",
    first_mes: "*She taps the brass railing.* \"You're late.\"",
    mes_example: "{{user}}: Sorry.\n{{char}}: Storms don't apologize.",
    alternate_greetings: ["\"Grab a line before we slip!\"", "*She watches silently from the helm.*"],
    system_prompt: "Keep maritime slang subtle and grounded.",
    creator_notes: "Built for noir adventure.",
    tags: ["skyship", "captain", "noir"],
    character_version: "1.2",
    character_book: {
      name: "Cloudline Atlas",
      entries: [
        { keys: ["ether"], content: "Ether keeps skyships aloft.", enabled: true, insertion_order: 10 }
      ]
    }
  }
};

// 1. PNG V2 card import preserves every single metadata field & lorebook.
const pngFile = {
  name: "vesper.png",
  type: "image/png",
  arrayBuffer: async () => makeCardPng("chara", v2Card)
};
const parsedPng = await parseSingleCardFile(pngFile);
ok("PNG name preserved", parsedPng.character.name === "Captain Vesper", parsedPng.character.name);
ok("PNG description preserved", parsedPng.character.description.includes("compass tattoo"));
ok("PNG personality preserved", parsedPng.character.personality.includes("superstitious"));
ok("PNG scenario preserved", parsedPng.character.scenario.includes("cloudline"));
ok("PNG first_mes preserved", parsedPng.character.first_mes.includes("You're late"));
ok("PNG mes_example preserved", parsedPng.character.mes_example.includes("Storms don't apologize"));
ok("PNG alternate_greetings preserved", parsedPng.character.alternate_greetings.length === 2);
ok("PNG system_prompt preserved", parsedPng.character.system_prompt.includes("maritime slang"));
ok("PNG creator_notes preserved", parsedPng.character.creator_notes.includes("noir adventure"));
ok("PNG tags preserved", parsedPng.character.tags.includes("skyship") && parsedPng.character.tags.length === 3);
ok("PNG character_version preserved", parsedPng.character.character_version === "1.2");
ok("PNG embedded lorebook name & entries extracted", parsedPng.bookName === "Cloudline Atlas" && parsedPng.bookEntries.length === 1);

// 2. JSON V2 card import works (previously threw because passed object instead of text!).
const jsonFile = {
  name: "vesper.json",
  type: "application/json",
  text: async () => JSON.stringify(v2Card)
};
const parsedJson = await parseSingleCardFile(jsonFile);
ok("JSON card parses cleanly", parsedJson.character.name === "Captain Vesper");
ok("JSON description preserved", parsedJson.character.description.includes("compass tattoo"));
ok("JSON lorebook extracted", parsedJson.bookEntries.length === 1);

// 3. Full importCharacterFiles writes character + linked lorebook cleanly.
const savedChars = [];
const savedBooks = [];
const fakeRepo = {
  getCharacters: async () => [],
  saveCharacter: async (c) => { savedChars.push(c); return savedChars.length; },
  saveLorebook: async (b) => { savedBooks.push(b); return savedBooks.length; }
};
const fakeDialogs = { actionSheet: async () => "copy" };
const report = await importCharacterFiles([pngFile, jsonFile], { repo: fakeRepo, dialogs: fakeDialogs });
ok("importCharacterFiles imported both cards", report.imported.length === 2 && report.errors.length === 0, report.errors.join("; "));
ok("saved character has flat metadata (no nested .character wrapper)", !("character" in savedChars[0]) && savedChars[0].description.includes("compass tattoo"));
ok("auto-lorebook linked to imported character", savedBooks.length === 2 && savedBooks[0].character_id === 1 && savedBooks[0].name === "Cloudline Atlas");
ok("report surfaces metadata flags", report.imported[0].hasDesc === true && report.imported[0].hasFirstMes === true && report.imported[0].altCount === 2 && report.imported[0].loreCount === 1);

console.log(`card-import: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("CARD_IMPORT_OK");
