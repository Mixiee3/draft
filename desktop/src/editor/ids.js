// Stable block ids while editing (docs/FORMAT.md rule 4). New blocks without an id get one here too.
// ProseMirror copies attributes when it splits a node (Enter) or pastes, so two blocks can end up with
// the same id. This plugin keeps the id on the block that already had it and gives the copy a fresh one.
// It only looks at the part of the document a transaction changed, so cost does not grow with note size.
import { Plugin, PluginKey } from "prosemirror-state";
import { blockTypes } from "./schema.js";

export const idsKey = new PluginKey("draftIds");

export function newBlockId() {
  const hex = globalThis.crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  return `b_${hex}`;
}

function idsInRange(doc, from, to) {
  const found = [];
  doc.nodesBetween(from, to, (node, pos) => {
    if (blockTypes.has(node.type.name)) found.push({ id: node.attrs.id, pos });
  });
  return found;
}

function countAll(doc) {
  const counts = new Map();
  doc.descendants((node) => {
    if (blockTypes.has(node.type.name) && node.attrs.id) counts.set(node.attrs.id, (counts.get(node.attrs.id) ?? 0) + 1);
  });
  return counts;
}

function changedRange(before, after) {
  const start = before.content.findDiffStart(after.content);
  if (start == null) return null;
  const end = before.content.findDiffEnd(after.content);
  // findDiffEnd can return ends before start when the change is an insertion; clamp.
  return { start, endBefore: Math.max(start, end.a), endAfter: Math.max(start, end.b) };
}

export function idsPlugin() {
  return new Plugin({
    key: idsKey,
    state: {
      // `counts` is plugin-private and updated in place: copying a 20k-entry map per keystroke would
      // cost more than the edit itself. Nothing outside this plugin reads or keeps a reference to it.
      init: (_, state) => ({ counts: countAll(state.doc), duplicates: [] }),
      apply(tr, value) {
        if (!tr.docChanged) return value.duplicates.length ? { counts: value.counts, duplicates: [] } : value;
        const range = changedRange(tr.before, tr.doc);
        if (!range) return { counts: value.counts, duplicates: [] };
        const { counts } = value;
        for (const { id } of idsInRange(tr.before, range.start, range.endBefore)) {
          if (!id) continue;
          const c = (counts.get(id) ?? 1) - 1;
          if (c <= 0) counts.delete(id); else counts.set(id, c);
        }
        const duplicates = [];
        for (const { id, pos } of idsInRange(tr.doc, range.start, range.endAfter)) {
          if (!id) { duplicates.push(pos); continue; }
          const c = counts.get(id) ?? 0;
          if (c >= 1) duplicates.push(pos);
          counts.set(id, c + 1);
        }
        return { counts, duplicates };
      },
    },
    appendTransaction(_trs, _old, newState) {
      const { duplicates } = idsKey.getState(newState);
      if (!duplicates.length) return null;
      const tr = newState.tr;
      for (const pos of duplicates) {
        tr.setNodeAttribute(pos, "id", newBlockId());
        const node = tr.doc.nodeAt(pos);
        if (node.type.name === "taskItem" && node.attrs.checked === null) tr.setNodeAttribute(pos, "checked", false);
      }
      return tr.setMeta("addToHistory", false);
    },
  });
}
