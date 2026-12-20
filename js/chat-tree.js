// Pure message-tree logic shared by the v2 chat UI. No DOM, no DB, no state:
// callers read rows, ask these helpers what to display or what to write.
// v1 carries the same rules inline in app.js; these copies must stay
// behavior-identical (covered by tools/chat-tree.test.mjs).
//
// A swipe variant and a branch are the same shape: two rows sharing a parent.
// The chat's active_leaf_id names the row the transcript, context and graph
// agree on.

import { activeChain, parentMap, childrenMap } from "./prompt-engine.js";

// Ordered display items for the active chain, resolving swipe groups against
// every row of the chat so off-chain variants stay reachable.
export function groupRows(chain, allRows = chain, pathIds = null) {
  const items = [];
  const groupOf = new Map();
  for (const m of (allRows || [])) {
    if (m.role !== "assistant" || m.swipe_group_id == null) continue;
    if (!groupOf.has(m.swipe_group_id)) groupOf.set(m.swipe_group_id, []);
    groupOf.get(m.swipe_group_id).push(m);
  }
  for (const g of groupOf.values()) {
    g.sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
  }
  const seen = new Set();
  for (const m of chain) {
    if (m.role !== "assistant" || m.swipe_group_id == null) {
      items.push({ kind: m.role === "user" ? "user" : "solo", msg: m });
      continue;
    }
    const gid = m.swipe_group_id;
    if (seen.has(gid)) continue;
    seen.add(gid);
    items.push({ kind: "group", groupId: gid, msgs: (groupOf.get(gid) || [m]).slice() });
  }
  for (const it of items) {
    if (it.kind === "group") {
      it.active = (pathIds && it.msgs.find((m) => pathIds.has(m.id)))
        || it.msgs.find((m) => m.swipe_active === 1)
        || it.msgs[it.msgs.length - 1];
    }
  }
  return items;
}

// Full chain summary for a chat's rows: active chain, path ids, effective
// leaf, latest row id and how many newer rows sit on other branches.
export function chainInfo(rows, chat = null) {
  const list = Array.isArray(rows) ? rows : [];
  const sorted = [...list].sort((a, b) => a.timestamp - b.timestamp || a.id - b.id);
  const latestId = sorted.length ? sorted[sorted.length - 1].id : null;
  const leafIdRequested = chat?.active_leaf_id ?? null;
  const chain = activeChain(list, leafIdRequested);
  const pathIds = new Set(chain.map((m) => m.id));
  const leafId = chain.length ? chain[chain.length - 1].id : null;
  return { rows: list, chain, pathIds, chat, leafId, latestId, hidden: list.length - chain.length };
}

// The chat's active_leaf_id change for a leaf jump (branchFrom / newest).
// A missing target becomes null, exactly like clearing the leaf.
export function planLeafSwitch(rows, msgId) {
  const exists = Array.isArray(rows) && rows.some((m) => m.id === msgId);
  return { activeLeafId: exists ? msgId : null };
}

// Sibling branches at the nearest fork above (or at) the current leaf.
// Returns { point, siblings, index } where siblings are the first rows of each
// continuation, or null when the path never forked.
export function branchSiblings(rows, leafId) {
  if (leafId == null || !rows.length) return null;
  const pmap = parentMap(rows);
  const kids = childrenMap(rows);
  const own = kids.get(leafId) || [];
  if (own.length > 1) return { point: leafId, siblings: own, index: -1 };
  let cur = leafId;
  for (;;) {
    const p = pmap.get(cur);
    if (p == null) return null;
    const sibs = kids.get(p) || [];
    if (sibs.length > 1) {
      return { point: p, siblings: sibs, index: sibs.findIndex((s) => s.id === cur) };
    }
    cur = p;
  }
}

// Flip the active variant inside a swipe group. Returns the leaf to persist
// plus only the rows whose swipe_active flag actually changes.
export function planSiblingSwitch(rows, groupId, msgId) {
  const sibs = (rows || []).filter((m) => m.swipe_group_id === groupId);
  const rowUpdates = [];
  for (const s of sibs) {
    if ((s.id === msgId) !== (s.swipe_active === 1)) {
      rowUpdates.push({ ...s, swipe_active: s.id === msgId ? 1 : 0 });
    }
  }
  return { activeLeafId: msgId, rowUpdates };
}

// Delete a row and keep the tree connected: children are promoted to the
// deleted row's parent, and the active leaf moves to that parent if it named
// the deleted row. The caller deletes msgId after applying parentUpdates.
export function planDeleteRepair(rows, msgId, activeLeafId = null) {
  const list = Array.isArray(rows) ? rows : [];
  const parent = parentMap(list).get(msgId) ?? null;
  const parentUpdates = [];
  for (const row of list) {
    if (row.id !== msgId && row.parent_id === msgId) {
      parentUpdates.push({ ...row, parent_id: parent });
    }
  }
  const currentLeaf = activeLeafId ?? null;
  return {
    parent,
    parentUpdates,
    activeLeafId: currentLeaf === msgId ? parent : currentLeaf
  };
}

// Regenerate an assistant item (solo or swipe group): returns the history to
// send (everything before the reply's position on the chain), the swipe group
// to write into, and for a solo row the flag promotion to apply first.
export function planRegenerate(chain, item, seed = Date.now()) {
  if (!item || (item.kind !== "group" && item.kind !== "solo")) return null;
  const sibs = item.kind === "group" ? (item.msgs || []) : [item.msg];
  const anchorId = (item.kind === "group" ? item.active?.id : item.msg.id) ?? sibs[0]?.id ?? null;
  const groupId = item.kind === "group" ? item.groupId : `g${seed}`;
  const onPath = chain.find((m) => m.swipe_group_id === groupId)
    || chain.find((m) => m.id === anchorId);
  const pos = onPath ? chain.findIndex((m) => m.id === onPath.id) : -1;
  const history = pos === -1 ? chain.slice() : chain.slice(0, pos);
  const promoteSolo = item.kind === "solo" ? { ...item.msg, swipe_group_id: groupId } : null;
  return { groupId, anchorId, history, promoteSolo };
}

// Retry from a user message: history ends at that user message; if the next
// reply already owns a swipe group, reuse it so variants share one slot.
export function planRetryFromUser(chain, userMsgId, seed = Date.now()) {
  const pos = chain.findIndex((m) => m.id === userMsgId);
  const history = pos === -1 ? chain.slice() : chain.slice(0, pos + 1);
  const next = pos >= 0 ? chain[pos + 1] : null;
  const groupId = next && next.role === "assistant" && next.swipe_group_id != null
    ? next.swipe_group_id
    : `g${seed}`;
  return { anchorId: userMsgId, groupId, history };
}

// Continue: append to the last assistant message when the chain ends on one,
// otherwise behave like a fresh assistant generation after the last user row.
export function planContinue(rows) {
  const list = Array.isArray(rows) ? rows : [];
  if (!list.length) return null;
  const last = list[list.length - 1];
  if (last.role === "assistant") {
    return { mode: "append", lastId: last.id, seedText: String(last.content || "") };
  }
  return { mode: "generate", lastId: last.id, seedText: "" };
}

// Collapse straight message runs into pills so long linear chats stay
// readable: [{ids, role, count}]. Fork nodes always stand alone.
export function collapseRuns(rows) {
  const kids = childrenMap(rows);
  const pmap = parentMap(rows);
  const orderedKids = (id) => [...(kids.get(id) || [])]
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || a.id - b.id);
  const roots = rows
    .filter((m) => pmap.get(m.id) == null)
    .sort((a, b) => (a.timestamp || 0) - (b.timestamp || 0) || a.id - b.id);
  const runs = [];
  const consumed = new Set();
  const queue = [...(roots.length ? roots : [...rows].sort((a, b) => a.id - b.id).slice(0, 1))];
  const seen = new Set(queue.map((m) => m.id));
  while (queue.length) {
    const m = queue.shift();
    for (const k of orderedKids(m.id)) {
      if (!seen.has(k.id)) { seen.add(k.id); queue.push(k); }
    }
    if (consumed.has(m.id)) continue;
    const p = pmap.get(m.id);
    if (p != null && orderedKids(p).length === 1) continue;
    const run = [m];
    consumed.add(m.id);
    let cur = m;
    for (;;) {
      const ck = orderedKids(cur.id);
      if (ck.length !== 1) break;
      const nxt = ck[0];
      run.push(nxt);
      consumed.add(nxt.id);
      cur = nxt;
      if ((kids.get(nxt.id) || []).length !== 1) break;
    }
    runs.push(run);
  }
  // Orphan rows unreachable from any root still render rather than drop.
  for (const m of rows) {
    if (!consumed.has(m.id)) runs.push([m]);
  }
  return runs.map((ids) => ({ ids: ids.map((m) => m.id), role: ids[0].role, count: ids.length }));
}

// Graph runs: either collapsed straight runs or one run per message, each
// linked to the run its first row hangs off.
export function buildRuns(rows, collapsed) {
  const pmap = parentMap(rows);
  const runs = collapsed
    ? collapseRuns(rows)
    : rows.map((m) => ({ ids: [m.id], role: m.role, count: 1 }));
  const owner = new Map();
  for (const r of runs) for (const id of r.ids) owner.set(id, r);
  for (const r of runs) {
    const p = pmap.get(r.ids[0]) ?? null;
    const pr = p != null && owner.has(p) ? owner.get(p) : null;
    r.parent = pr && pr !== r ? pr : null;
  }
  return runs;
}
