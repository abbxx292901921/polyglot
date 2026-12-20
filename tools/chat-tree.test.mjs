/* Chat-tree tests: extracted tree math must match v1 app.js behavior.
   Run with: node tools/chat-tree.test.mjs */

import {
  groupRows, chainInfo, branchSiblings, planLeafSwitch, planSiblingSwitch,
  planDeleteRepair, planRegenerate, planRetryFromUser, planContinue,
  collapseRuns, buildRuns
} from "../js/chat-tree.js";

let pass = 0;
let fail = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  fail++;
  failures.push(name + (extra ? " :: " + extra : ""));
}
function eq(name, got, want) {
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)} want ${JSON.stringify(want)}`);
}

function msg(id, role, parent, extra = {}) {
  return { id, role, parent_id: parent ?? null, content: `${role}-${id}`, timestamp: 1000 + id, ...extra };
}

// Linear chain 1(user) -> 2(assistant) -> 3(user) -> 4(assistant)
const linear = [
  msg(1, "user", null),
  msg(2, "assistant", 1),
  msg(3, "user", 2),
  msg(4, "assistant", 3)
];

// Fork after 3: 4a and 4b siblings; swipe group on 2a/2b variants.
const rows = [
  msg(1, "user", null),
  msg(2, "assistant", 1, { swipe_group_id: "g1", swipe_active: 1 }),
  msg(2.1, "assistant", 1, { swipe_group_id: "g1", swipe_active: 0 }),
  msg(3, "user", 2),
  msg(4, "assistant", 3),
  msg(5, "assistant", 4),
  msg(6, "assistant", 4)
];

// --- chainInfo -----------------------------------------------------------
{
  const info = chainInfo(linear, { active_leaf_id: null });
  eq("linear chain", info.chain.map((m) => m.id), [1, 2, 3, 4]);
  eq("linear leaf", info.leafId, 4);
  eq("linear latest", info.latestId, 4);
  eq("linear hidden", info.hidden, 0);
  ok("linear pathIds", info.pathIds instanceof Set && info.pathIds.has(3));

  const forked = chainInfo(rows, { active_leaf_id: 5 });
  eq("forked chain", forked.chain.map((m) => m.id), [1, 2, 3, 4, 5]);
  eq("forked hidden", forked.hidden, 2);
  eq("forked latest", forked.latestId, 6);

  const fallback = chainInfo(rows, { active_leaf_id: 999 });
  eq("unknown leaf falls back to latest", fallback.chain[fallback.chain.length - 1].id, 6);

  const empty = chainInfo([], {});
  eq("empty chain", [empty.chain.length, empty.leafId, empty.latestId, empty.hidden], [0, null, null, 0]);
}

// --- groupRows -----------------------------------------------------------
{
  const info = chainInfo(rows, { active_leaf_id: 5 });
  const items = groupRows(info.chain, rows, info.pathIds);
  eq("groupRows kinds", items.map((i) => i.kind), ["user", "group", "user", "solo", "solo"]);
  const g = items[1];
  eq("group holds off-chain variant", g.msgs.map((m) => m.id), [2, 2.1]);
  eq("group active via path", g.active.id, 2);
  eq("group id", g.groupId, "g1");

  // No pathIds: falls back to swipe_active then last row.
  const altRows = [
    msg(2, "assistant", 1, { swipe_group_id: "g1", swipe_active: 0 }),
    msg(2.1, "assistant", 1, { swipe_group_id: "g1", swipe_active: 1 })
  ];
  const byFlag = groupRows([altRows[0], altRows[1]], altRows, null);
  eq("group active via swipe_active", byFlag[0].active.id, 2.1);
  const noFlag = altRows.map((m) => ({ ...m, swipe_active: 0 }));
  const byLast = groupRows([noFlag[0], noFlag[1]], noFlag, null);
  eq("group active via last", byLast[0].active.id, 2.1);

  // Only the first group row on the chain appears once.
  const chainBoth = [rows[0], rows[1], rows[2], rows[3]];
  const once = groupRows(chainBoth, rows, new Set(chainBoth.map((m) => m.id)));
  eq("group appears once", once.filter((i) => i.kind === "group").length, 1);
  eq("duplicate group active via path", once[1].active.id, 2);

  // A group whose rows are all off-chain is not shown.
  const noGroup = groupRows([rows[0], rows[3]], rows, new Set([1, 3]));
  eq("off-chain group hidden", noGroup.map((i) => i.kind), ["user", "user"]);
}

// --- branchSiblings ------------------------------------------------------
{
  const leafFork = branchSiblings(rows, 4);
  ok("fork at leaf", leafFork && leafFork.point === 4);
  eq("fork siblings", leafFork.siblings.map((m) => m.id), [5, 6]);
  eq("fork index -1 when leaf has children", leafFork.index, -1);

  const above = branchSiblings(rows, 5);
  eq("nearest fork point", above.point, 4);
  eq("nearest fork index", above.index, 0);

  eq("linear no fork", branchSiblings(linear, 4), null);
  eq("empty rows null", branchSiblings([], 1), null);
  eq("null leaf null", branchSiblings(rows, null), null);
}

// --- planLeafSwitch ------------------------------------------------------
eq("leaf switch existing", planLeafSwitch(rows, 5), { activeLeafId: 5 });
eq("leaf switch missing", planLeafSwitch(rows, 123), { activeLeafId: null });
eq("leaf switch null", planLeafSwitch(rows, null), { activeLeafId: null });

// --- planSiblingSwitch ---------------------------------------------------
{
  const r1 = [
    msg(2, "assistant", 1, { swipe_group_id: "g1", swipe_active: 1 }),
    msg(2.1, "assistant", 1, { swipe_group_id: "g1", swipe_active: 0 }),
    msg(9, "assistant", 1, { swipe_group_id: "g2", swipe_active: 1 })
  ];
  const plan = planSiblingSwitch(r1, "g1", 2.1);
  eq("sibling leaf", plan.activeLeafId, 2.1);
  eq("sibling updates", plan.rowUpdates.map((r) => [r.id, r.swipe_active]), [[2, 0], [2.1, 1]]);
  ok("sibling other groups untouched", plan.rowUpdates.every((r) => r.swipe_group_id === "g1"));
  ok("sibling original rows not mutated", r1[0].swipe_active === 1 && r1[1].swipe_active === 0);

  const same = planSiblingSwitch(r1, "g1", 2);
  eq("sibling already active no updates", same.rowUpdates.length, 0);
  eq("sibling already active leaf", same.activeLeafId, 2);
}

// --- planDeleteRepair ----------------------------------------------------
{
  const p = planDeleteRepair(rows, 4, 5);
  eq("delete parent of children", p.parent, 3);
  eq("delete promotes children", p.parentUpdates.map((r) => [r.id, r.parent_id]), [[5, 3], [6, 3]]);
  eq("delete leaf elsewhere unchanged", p.activeLeafId, 5);

  const leafDel = planDeleteRepair(rows, 5, 5);
  eq("delete active leaf moves to parent", leafDel.activeLeafId, 4);
  eq("delete leaf no children", leafDel.parentUpdates.length, 0);

  const rootDel = planDeleteRepair(rows, 1, 1);
  eq("delete root promotes to null", rootDel.parentUpdates.every((r) => r.parent_id === null), true);
  eq("delete root leaf becomes null", rootDel.activeLeafId, null);

  const mid = [msg(1, "user", null), msg(2, "assistant", 1), msg(3, "user", 2), msg(4, "assistant", 3)];
  const mp = planDeleteRepair(mid, 2, 4);
  eq("delete middle promotes child to parent", mp.parentUpdates.map((r) => [r.id, r.parent_id]), [[3, 1]]);
  eq("delete middle leaf unchanged", mp.activeLeafId, 4);
}

// --- planRetryFromUser ---------------------------------------------------
{
  const chain2 = [
    msg(1, "user", null),
    msg(2, "assistant", 1, { swipe_group_id: "gA", swipe_active: 1 }),
    msg(3, "user", 2),
    msg(4, "assistant", 3, { swipe_group_id: "gB", swipe_active: 1 }),
    msg(5, "user", 4)
  ];
  const p1 = planRetryFromUser(chain2, 1, 900);
  eq("retry-from-user keeps existing group", p1.groupId, "gA");
  eq("retry-from-user anchor", p1.anchorId, 1);
  eq("retry from first user", p1.history.map((m) => m.id), [1]);

  const p2 = planRetryFromUser(chain2, 3, 900);
  eq("retry from later user keeps next group", p2.groupId, "gB");
  eq("retry from later user history", p2.history.map((m) => m.id), [1, 2, 3]);

  const p3 = planRetryFromUser(chain2, 5, 900);
  eq("retry from last user mints group", p3.groupId, "g900");
  eq("retry from last user history", p3.history.map((m) => m.id), [1, 2, 3, 4, 5]);

  const p4 = planRetryFromUser(chain2, 999, 900);
  eq("retry unknown user keeps full chain", p4.history.map((m) => m.id), [1, 2, 3, 4, 5]);
  eq("retry unknown user mints seed group", p4.groupId, "g900");
}

// --- planRegenerate ------------------------------------------------------
{
  const info = chainInfo(rows, { active_leaf_id: 5 });
  const items = groupRows(info.chain, rows, info.pathIds);
  const groupItem = items[1];
  const plan = planRegenerate(info.chain, groupItem, 500);
  eq("regenerate group id", plan.groupId, "g1");
  eq("regenerate group anchor", plan.anchorId, 2);
  eq("regenerate group history", plan.history.map((m) => m.id), [1]);
  eq("regenerate group no solo promote", plan.promoteSolo, null);

  const solo = items[3]; // msg 4 solo
  const sp = planRegenerate(info.chain, solo, 500);
  eq("regenerate solo id", sp.groupId, "g500");
  eq("regenerate solo anchor", sp.anchorId, 4);
  eq("regenerate solo history", sp.history.map((m) => m.id), [1, 2, 3]);
  eq("regenerate solo promotes row", sp.promoteSolo && sp.promoteSolo.swipe_group_id, "g500");
  ok("regenerate solo does not mutate", solo.msg.swipe_group_id === undefined);

  const offChain = planRegenerate(info.chain, { kind: "solo", msg: msg(99, "assistant", 4) }, 500);
  eq("regenerate off-chain history is full chain", offChain.history.length, info.chain.length);

  eq("regenerate invalid item", planRegenerate(info.chain, null), null);
  eq("regenerate user item", planRegenerate(info.chain, { kind: "user", msg: {} }), null);
}

// --- planContinue --------------------------------------------------------
{
  eq("continue after assistant", planContinue(linear), { mode: "append", lastId: 4, seedText: "assistant-4" });
  const afterUser = planContinue(linear.slice(0, 3));
  eq("continue after user", afterUser, { mode: "generate", lastId: 3, seedText: "" });
  eq("continue empty", planContinue([]), null);
}

// --- collapseRuns / buildRuns -------------------------------------------
{
  const linearRows = [msg(1, "user", null), msg(2, "assistant", 1), msg(3, "user", 2), msg(4, "assistant", 3)];
  eq("linear collapses to one run", collapseRuns(linearRows), [{ ids: [1, 2, 3, 4], role: "user", count: 4 }]);

  // `rows` has a swipe variant off the main leaf: rows 2 and 2.1 share parent
  // 1, so the raw tree forks there and the run breaks after every sibling.
  const runs = collapseRuns(rows);
  eq("fork runs", runs.map((r) => r.ids), [[1], [2, 3, 4], [2.1], [5], [6]]);
  eq("fork run roles", runs.map((r) => r.role), ["user", "assistant", "assistant", "assistant", "assistant"]);

  // A plain fork after message 4: run 1->4, then 5, then 6.
  const forkAt4 = [msg(1, "user", null), msg(2, "assistant", 1), msg(3, "user", 2), msg(4, "assistant", 3), msg(5, "assistant", 4), msg(6, "assistant", 4)];
  const forkRuns = collapseRuns(forkAt4);
  eq("plain fork runs", forkRuns.map((r) => r.ids), [[1, 2, 3, 4], [5], [6]]);
  eq("plain fork run counts", forkRuns.map((r) => r.count), [4, 1, 1]);

  const built = buildRuns(forkAt4, true);
  eq("buildRuns run counts", built.map((r) => r.count), [4, 1, 1]);
  ok("buildRuns first has no parent", built[0].parent === null);
  ok("buildRuns children link to fork run", built[1].parent === built[0] && built[2].parent === built[0]);

  const expanded = buildRuns(forkAt4, false);
  eq("expanded runs one per row", expanded.length, forkAt4.length);
  eq("expanded run parent chain", expanded.map((r) => r.parent ? r.parent.ids[0] : null), [null, 1, 2, 3, 4, 4]);
}

console.log(`chat-tree.test: ${pass} passed, ${fail} failed`);
if (fail) {
  for (const f of failures) console.log("  FAIL", f);
  process.exit(1);
}
console.log("CHAT_TREE_OK");
