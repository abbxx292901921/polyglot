// Keyed list patcher: reuses DOM nodes by key, runs update() in place, and
// only inserts/moves/removes the nodes whose position or existence changed.
// Views never wipe a list container with innerHTML.

import { el } from "../dom.js";

export function createKeyedList(container, {
  keyOf = (item) => item?.id,
  create,
  update = null,
  tag = "div",
  className = null
} = {}) {
  if (!container) throw new Error("createKeyedList requires a container");
  const entries = new Map(); // key -> { node, item }

  function set(items) {
    const list = Array.isArray(items) ? items : [];
    const seen = new Set();
    const ordered = [];
    for (const item of list) {
      if (item == null) continue;
      const key = keyOf(item);
      if (key == null || seen.has(key)) continue;
      seen.add(key);
      let entry = entries.get(key);
      if (!entry) {
        const node = create ? create(item) : el(tag, className ? { class: className } : null);
        entry = { node, item };
        entries.set(key, entry);
      }
      entry.item = item;
      if (update) update(entry.node, item, entry);
      ordered.push(entry.node);
    }
    for (const [key, entry] of [...entries]) {
      if (seen.has(key)) continue;
      try { entry.node.remove?.(); } catch { /* noop */ }
      entries.delete(key);
    }
    let cursor = container.firstChild || null;
    for (const node of ordered) {
      if (cursor === node) {
        cursor = cursor.nextSibling || null;
        continue;
      }
      container.insertBefore(node, cursor);
    }
  }

  function clear() {
    for (const entry of entries.values()) {
      try { entry.node.remove?.(); } catch { /* noop */ }
    }
    entries.clear();
  }

  return {
    set,
    clear,
    size: () => entries.size,
    keys: () => [...entries.keys()],
    nodeFor: (key) => entries.get(key)?.node || null,
    nodes: () => [...entries.values()].map((entry) => entry.node),
    container
  };
}
