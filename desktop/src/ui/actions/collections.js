// Changes to a collection block, each one undo step of the collection's screen. Item pages follow their items.
import { findBlock, updateBlock } from "../../core/blocks.js";
import * as C from "../../core/collections.js";
import { newId } from "../../core/ids.js";
import { restoreDoc, titleOf, trashDoc } from "../../core/library.js";
import { getState } from "../store.js";
import { attempt, toast } from "./feedback.js";
import { createChildPage } from "./library.js";
import { changeDoc, flushDocs, setLibrary } from "./save.js";

const UNDO_LIMIT = 100;
const histories = new Map(); // "document:block" → { undo: [data], redo: [data] }; kept for this session only
const keyOf = ({ docId, blockId }) => `${docId}:${blockId}`;
const historyOf = (ref) => histories.get(keyOf(ref)) ?? { undo: [], redo: [] };

export const pageTitle = (id) => titleOf(getState().library.docs[id]);
export const collectionAt = ({ docId, blockId }) => { const doc = getState().docs[docId]; return C.collectionOf(doc && findBlock(doc.content, blockId)); };

function write({ docId, blockId }, data) {
  const content = updateBlock(getState().docs[docId].content, blockId, (n) => ({ ...n, attrs: { ...n.attrs, data } }));
  if (content) changeDoc(docId, { content });
  flushDocs();
}

export function updateCollection(ref, change) {
  const why = getState().readOnly, old = collectionAt(ref);
  if (why) { toast(why); return; }
  const next = old && change(old);
  if (!next || next === old) return;
  histories.set(keyOf(ref), { undo: [...historyOf(ref).undo, old].slice(-UNDO_LIMIT), redo: [] });
  write(ref, next);
}
export const updateView = (ref, id, patch) => updateCollection(ref, (c) => C.patchView(c, id, patch));

/** Pages of items that went away move to Recently Deleted; pages of items that came back are restored. */
function followPages(target, current) {
  const keep = new Set(target.items.map((i) => i.docId)), now = new Set(current.items.map((i) => i.docId));
  setLibrary((lib) => {
    const back = [...keep].filter((id) => !now.has(id)).reduce(restoreDoc, lib);
    return [...now].filter((id) => !keep.has(id)).reduce((l, id) => trashDoc(l, id), back);
  });
}
function step(ref, from, to) {
  const history = historyOf(ref), target = history[from].at(-1), current = collectionAt(ref);
  if (!target || !current) return;
  histories.set(keyOf(ref), { [from]: history[from].slice(0, -1), [to]: [...history[to], current] });
  followPages(target, current);
  write(ref, target);
}
export const undoCollection = (ref) => step(ref, "undo", "redo");
export const redoCollection = (ref) => step(ref, "redo", "undo");

const newItem = (ref, title, values) => { const page = createChildPage(ref.docId, { title, blocks: null }); return page && { id: newId("i_"), docId: page.id, values }; };
export function addItem(ref, { title = "", values = {} } = {}) {
  const item = newItem(ref, title, values);
  if (item) updateCollection(ref, (c) => ({ ...c, items: [...c.items, item] }));
  return item;
}
export function deleteItem(ref, itemId) {
  const old = collectionAt(ref);
  updateCollection(ref, (c) => ({ ...c, items: c.items.filter((i) => i.id !== itemId) }));
  const now = collectionAt(ref);
  if (now === old) return;
  followPages(now, old);
  toast("Item moved to Recently Deleted", { label: "Undo", run: () => undoCollection(ref) });
}

export const exportCSV = (ref) => attempt("Could not export", async () => {
  const c = collectionAt(ref);
  if (await window.draft.saveText(c.name || "Collection", "csv", C.toCSV(c, pageTitle))) toast("Exported");
});
export const importCSV = (ref) => attempt("Could not import", async () => {
  const [file] = (await window.draft.pickText("csv")) ?? [];
  if (!file) return;
  const items = C.itemsFromCSV(collectionAt(ref), file.text).map(({ title, values }) => newItem(ref, title, values)).filter(Boolean);
  updateCollection(ref, (c) => ({ ...c, items: [...c.items, ...items] }));
  toast(`${items.length} item${items.length === 1 ? "" : "s"} imported`);
});
