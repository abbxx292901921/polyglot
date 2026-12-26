/* Tests for v2/js/services/story-brain.js: canonical world truth,
   knowledge boundaries, <world> delta parsing/stripping, off-screen clocks,
   pacing phases, craft anti-repetition analyzer, and branch-synced snapshots.
   Run with: node tools/story-brain.test.mjs */

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k)
};

const {
  createInitialWorldState,
  parseWorldDelta,
  applyWorldDelta,
  analyzeCraft,
  buildDirectorBlock,
  saveWorldSnapshot,
  getWorldState
} = await import("../js/services/story-brain.js");

let pass = 0;
let fail = 0;
function ok(name, cond, extra = "") {
  if (cond) { pass++; return; }
  fail++;
  console.log("FAIL:", name, extra);
}

// 1. <world> parser strips hidden JSON cleanly & preserves prose.
const raw = `Rain hammered the tin roof.\n\n<world>{"location":"Old Pier","mood":"rain","tensionDelta":20,"addFacts":[{"fact":"The manifest is forged","knownBy":["Mira"]}],"addThreads":["Find who paid the captain"],"tickClocks":[{"label":"Ferry","by":2}]}</world>`;
const parsed = parseWorldDelta(raw);
ok("parseWorldDelta strips <world> block", !parsed.cleanText.includes("<world>") && parsed.cleanText.includes("Rain hammered"));
ok("parseWorldDelta parses structured JSON", parsed.delta && parsed.delta.location === "Old Pier" && parsed.delta.mood === "rain");

// Corrupt <world> tag still gets stripped cleanly without throwing.
const bad = parseWorldDelta("Quiet street.<world>{broken json</world>");
ok("corrupt <world> stripped safely", bad.cleanText === "Quiet street." && bad.delta === null);

// 2. Default state is OFF (opt-in) and applyWorldDelta advances when enabled.
const defaultWs = createInitialWorldState();
ok("Story Brain defaults to off (unobtrusive)", defaultWs.enabled === false && buildDirectorBlock(defaultWs) === "");
let ws = createInitialWorldState({ enabled: true, location: "Tavern", mood: "quiet", cast: ["Mira", "Owen"] });
ws.clocks.push({ id: "c1", label: "Ferry departs", current: 2, max: 4, onFull: "Last boat leaves" });
ws = applyWorldDelta(ws, parsed.delta);
ok("location & mood updated", ws.scene.location === "Old Pier" && ws.scene.mood === "rain");
ok("tension & turn incremented", ws.turn === 1 && ws.tension === 45);
ok("fact knowledge boundary preserved", ws.facts[0].knownBy.length === 1 && ws.facts[0].knownBy[0] === "Mira");
ok("thread added", ws.threads.some((t) => t.text.includes("harbor") || t.text.includes("captain")));
ok("clock ticked to full", ws.clocks[0].current === 4);

// 3. Director block surfaces due clock event & dramatic irony scope.
const block = buildDirectorBlock(ws, { history: [] });
ok("director block names canonical location", block.includes("Old Pier"));
ok("director block marks private fact scope", block.includes("[known only by: Mira]"));
ok("director block fires DUE EVENT when clock full", block.includes("DUE EVENT:") && block.includes("Last boat leaves"));

// 4. Craft analyzer flags repeated openers & clichés.
const craft = analyzeCraft([
  { role: "assistant", content: "She smiles softly and her breath catches as she leans in close." },
  { role: "assistant", content: "She smiles again, her breath catches once more as she leans in close." }
]);
ok("craft analyzer flags repeated opener", craft.repeatedOpeners.includes("she smiles"));
ok("craft analyzer flags cliché phrases", craft.clichés.includes("breath catches"));
ok("craft analyzer produces actionable warnings", craft.warnings.length >= 2);

// 5. Branch-synced snapshots rewind world truth cleanly.
saveWorldSnapshot(7, 10, { ...ws, scene: { ...ws.scene, location: "Branch A Pier" } });
saveWorldSnapshot(7, 20, { ...ws, scene: { ...ws.scene, location: "Branch B Alley" } });
const stateA = getWorldState(7, [{ id: 1 }, { id: 10 }]);
const stateB = getWorldState(7, [{ id: 1 }, { id: 20 }]);
ok("branch A snapshot restored", stateA.scene.location === "Branch A Pier");
ok("branch B snapshot restored", stateB.scene.location === "Branch B Alley");

console.log(`story-brain: ${pass} passed, ${fail} failed`);
if (fail > 0) process.exitCode = 1;
else console.log("STORY_BRAIN_OK");
