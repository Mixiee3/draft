// Three-way merge of Draft's JSON. Objects merge key by key and lists merge by the id of their entries, so edits
// to different blocks, table cells, collection items or fields all survive. Where both sides changed the same
// thing, `win` stays and the place is reported. The result depends only on the three inputs.
import { isObject, sameJSON } from "../json.js";

const NEWEST = new Set(["updatedAt"]); // a time both sides moved forward: the later one, never a conflict
const EMPTY_IS_INVALID = new Set(["bulletList", "orderedList", "taskList", "toggleList", "table", "tableRow", "blockquote", "callout"]);
const idOf = (x) => (isObject(x) ? x.attrs?.id ?? x.id : undefined);
const hasIds = (list) => Array.isArray(list) && list.every((x) => typeof idOf(x) === "string") && new Set(list.map(idOf)).size === list.length;

function mergeObjects(base, win, lose, report) {
  const out = {};
  for (const key of [...new Set([...Object.keys(win), ...Object.keys(lose)])].sort()) {
    const value = NEWEST.has(key) && Number.isFinite(win[key]) && Number.isFinite(lose[key]) ? Math.max(win[key], lose[key]) : mergeValues(base?.[key], win[key], lose[key], report, key);
    if (value !== undefined) out[key] = value;
  }
  return out;
}

const orderOf = (list, among) => list.map(idOf).filter((id) => among.has(id)).join("\n");

function mergeLists(base, win, lose, report) {
  const b = new Map(base.map((x) => [idOf(x), x])), w = new Map(win.map((x) => [idOf(x), x])), l = new Map(lose.map((x) => [idOf(x), x]));
  const kept = new Map();
  for (const id of new Set([...w.keys(), ...l.keys()])) {
    if (w.has(id) && l.has(id)) kept.set(id, mergeValues(b.get(id), w.get(id), l.get(id), report, id));
    else {
      const only = w.get(id) ?? l.get(id);
      if (!b.has(id) || !sameJSON(b.get(id), only)) kept.set(id, only); // new, or edited here and deleted there: an edit is stronger
    }
  }
  // The side that reordered entries gives the order; entries only the other side has follow their old neighbour.
  const common = new Set([...b.keys()].filter((id) => w.has(id) && l.has(id)));
  const onlyLoserMoved = orderOf(win, common) === orderOf(base, common) && orderOf(lose, common) !== orderOf(base, common);
  const [first, second] = onlyLoserMoved ? [lose, win] : [win, lose];
  const order = first.map(idOf).filter((id) => kept.has(id));
  second.map(idOf).forEach((id, i, all) => {
    if (!kept.has(id) || order.includes(id)) return;
    const before = all.slice(0, i).reverse().find((x) => order.includes(x));
    order.splice(before === undefined ? 0 : order.indexOf(before) + 1, 0, id);
  });
  return order.map((id) => kept.get(id));
}

function mergeValues(base, win, lose, report, where) {
  if (sameJSON(win, lose) || sameJSON(base, lose)) return win;
  if (sameJSON(base, win)) return lose;
  if (isObject(win) && isObject(lose) && win.type === lose.type) return mergeObjects(isObject(base) ? base : {}, win, lose, report);
  if (hasIds(win) && hasIds(lose)) return mergeLists(hasIds(base) ? base : [], win, lose, report);
  report(where);
  return win;
}

/** A block can end up in two places when one side moved it and the other edited it. */
function repair(root, newIdFor) {
  const seen = new Map();
  const visit = (n) => {
    if (!isObject(n)) return n;
    const id = n.attrs?.id;
    if (id && seen.has(id)) {
      if (sameJSON(seen.get(id), n)) return null;
      return visit({ ...n, attrs: { ...n.attrs, id: newIdFor(id, n) } });
    }
    if (id) seen.set(id, n);
    if (!Array.isArray(n.content)) return n;
    const content = n.content.map(visit).filter((x) => x !== null);
    return !content.length && EMPTY_IS_INVALID.has(n.type) ? null : { ...n, content };
  };
  return visit(root);
}

/** Merges any two JSON values; `conflicts` names what both sides changed. */
export function merge3(base, win, lose) {
  const conflicts = [];
  const value = mergeValues(base, win, lose, (where) => conflicts.push(where), "");
  return { value, conflicts };
}

/** Merges a document with its library entry; `newIdFor(id, block)` must give the same answer on every computer. */
export function mergeDocs(base, win, lose, newIdFor) {
  const { value: doc, conflicts } = merge3(base?.doc, win.doc, lose.doc);
  const content = repair(doc.content, newIdFor);
  const blocks = content.content.length ? content.content : [{ type: "paragraph", attrs: { id: newIdFor("empty", content) } }];
  return { value: { doc: { ...doc, content: { ...content, content: blocks } }, meta: merge3(base?.meta, win.meta, lose.meta).value }, conflicts };
}
