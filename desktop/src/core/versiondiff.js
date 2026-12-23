// What changes from one version of a note to another, block by block, matched by block id (VersionDiff.swift).
import { diffWords } from "./assistant.js";
import { BLOCK_TYPES, nodeText, walk } from "./blocks.js";
import { assetNames } from "./importing.js";
import { styleById } from "./styles.js";

const LISTS = new Set(["bulletList", "orderedList", "taskList", "toggleList"]);
const NAMES = {
  paragraph: "Text", heading: "Heading", blockquote: "Quote", codeBlock: "Code", horizontalRule: "Separator", listItem: "List item", taskItem: "Task", toggleItem: "Toggle", callout: "Callout",
  pageBreak: "Page break", image: "Image", file: "File", pageCard: "Page", linkPreview: "Link preview", table: "Table", collection: "Collection",
};
const MARKS = { bold: "bold", italic: "italic", underline: "underline", strike: "strikethrough", code: "inline code", highlight: "highlight", textStyle: "text color", effect: "text effect", link: "link", docLink: "note link", date: "date" };
const ATTRS = { decoration: "block decoration", blockColor: "block color", align: "alignment", textAlign: "alignment", font: "font", due: "due date", width: "size", caption: "caption", alt: "alt text", language: "code language", collapsed: "folded", open: "folded" };
const MOVE_CELLS = 4_000_000;

const typeName = (n) => (n.type === "heading" ? `Heading ${n.attrs?.level ?? 1}` : NAMES[n.type] ?? n.type);
const stable = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).filter(([, y]) => y != null).sort(([a], [b]) => (a < b ? -1 : 1))) : x)) ?? "null";
const same = (a, b) => stable(a) === stable(b);
/** The blocks a reader thinks of as one unit: top-level blocks, with list items one by one. */
const units = (root) => (root.content ?? []).flatMap((n) => (LISTS.has(n.type) ? (n.content ?? []) : [n])).filter((n) => n.attrs?.id);

function label(n) {
  if (["image", "file"].includes(n.type)) return n.attrs.caption || n.attrs.name || n.attrs.assetId || "";
  return n.type === "pageCard" ? n.attrs.title ?? "" : nodeText(n);
}
function markLengths(n) {
  const out = {};
  walk(n, (t) => t.marks?.forEach((m) => { out[m.type] = (out[m.type] ?? 0) + (t.text?.length ?? 0); }));
  return out;
}
function formatNotes(a, b) {
  const notes = typeName(a) === typeName(b) ? [] : [`${typeName(a)} → ${typeName(b)}`];
  for (const k of [...new Set([...Object.keys(a.attrs ?? {}), ...Object.keys(b.attrs ?? {})])].sort()) {
    if (["id", "level"].includes(k) || same(a.attrs?.[k] ?? null, b.attrs?.[k] ?? null)) continue;
    notes.push(k === "checked" ? (b.attrs.checked ? "marked done" : "marked not done") : `${ATTRS[k] ?? k} changed`);
  }
  const [x, y] = [markLengths(a), markLengths(b)];
  for (const k of [...new Set([...Object.keys(x), ...Object.keys(y)])].sort()) if (x[k] !== y[k]) notes.push(`${MARKS[k] ?? k} ${x[k] === undefined ? "added" : y[k] === undefined ? "removed" : "changed"}`);
  return notes.length ? notes : ["formatting changed"];
}

/** Ids that keep their order; every other shared block was moved. */
function inOrder(a, b) {
  if (a.length * b.length > MOVE_CELLS) return new Set(a);
  const t = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1)), kept = new Set();
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  for (let i = 0, j = 0; i < a.length && j < b.length;) {
    if (a[i] === b[j]) { kept.add(a[i]); i++; j++; } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++;
  }
  return kept;
}

function changeOf(before, after, stays) {
  const [x, y] = [label(before), label(after)], block = { id: after.attrs.id, type: typeName(after) }, words = [{ kind: "same", text: y }];
  if (x !== y) {
    const notes = same({ ...before, content: 0 }, { ...after, content: 0 }) && same(markLengths(before), markLengths(after)) ? [] : formatNotes(before, after).filter((n) => n !== "formatting changed" && n !== "caption changed");
    return { ...block, kind: "edited", words: diffWords(x, y), notes: stays ? notes : ["moved", ...notes] };
  }
  if (!same(before, after)) return { ...block, kind: "formatted", words, notes: formatNotes(before, after) };
  return stays ? null : { ...block, kind: "moved", words, notes: ["moved"] };
}
const gone = (n) => ({ id: n.attrs.id, type: typeName(n), kind: "removed", words: [{ kind: "del", text: label(n) }], notes: [] });

function blockChanges(oldRoot, newRoot) {
  const a = units(oldRoot), b = units(newRoot), oldById = new Map(a.map((n) => [n.attrs.id, n])), ids = new Set(b.map((n) => n.attrs.id));
  const kept = inOrder(a.map((n) => n.attrs.id).filter((id) => ids.has(id)), b.map((n) => n.attrs.id).filter((id) => oldById.has(id)));
  const before = new Map(); // the next surviving id → blocks that were just above it
  let waiting = [];
  for (const n of a) if (!ids.has(n.attrs.id)) waiting = [...waiting, gone(n)]; else { before.set(n.attrs.id, waiting); waiting = []; }
  return [...b.flatMap((n) => {
    const { id } = n.attrs, old = oldById.get(id);
    const change = old ? changeOf(old, n, kept.has(id)) : { id, type: typeName(n), kind: "added", words: [{ kind: "add", text: label(n) }], notes: [] };
    return [...(before.get(id) ?? []), ...(change ? [change] : [])];
  }), ...waiting];
}

function lookNotes(a, b, userStyles) {
  const name = (id) => styleById(id, userStyles)?.name ?? id, was = (word, x, y) => (same(x ?? null, y ?? null) ? [] : [`${word} ${y == null ? "removed" : x == null ? "added" : "changed"}`]);
  const { backdrop: from, ...x } = a.overrides ?? {}, { backdrop: to, ...y } = b.overrides ?? {};
  return [...(a.styleId === b.styleId ? [] : [`Style: ${name(a.styleId)} → ${name(b.styleId)}`]), ...was("Backdrop", from, to), ...(same(x, y) ? [] : ["Colors or fonts changed"]), ...was("Cover", a.cover, b.cover)];
}

export function versionDiff(from, to, { userStyles = [] } = {}) {
  const [x, y] = [assetNames([from]), assetNames([to])];
  const d = { title: from.title === to.title ? null : [from.title, to.title], look: lookNotes(from.appearance, to.appearance, userStyles), assetsAdded: y.filter((n) => !x.includes(n)).sort(), assetsRemoved: x.filter((n) => !y.includes(n)).sort(), blocks: blockChanges(from.content, to.content) };
  return { ...d, empty: !d.title && !d.look.length && !d.assetsAdded.length && !d.assetsRemoved.length && !d.blocks.length };
}

const WORDS = [["edited", "edited"], ["added", "added"], ["removed", "removed"], ["formatted", "reformatted"], ["moved", "moved"]];
export function summaryOf(d) {
  const files = d.assetsAdded.length + d.assetsRemoved.length, count = (kind) => d.blocks.filter((b) => b.kind === kind).length;
  const parts = [d.title && "title", ...WORDS.map(([kind, word]) => count(kind) > 0 && `${count(kind)} ${word}`), d.look.length > 0 && "look", files > 0 && `${files} attachment${files === 1 ? "" : "s"}`].filter(Boolean);
  return parts.join(", ") || "No changes";
}

/** Blocks of `current` that `restored` lacks although other notes link to them. */
export function lostLinkTargets(current, restored, index) {
  const ids = (doc) => { const out = new Set(); walk(doc.content, (n) => { if (BLOCK_TYPES.has(n.type) && n.attrs?.id) out.add(n.attrs.id); }); return out; };
  const kept = ids(restored), wanted = new Set(Object.entries(index.entries).flatMap(([id, e]) => (id === current.id ? [] : e.links.map((l) => l.target))).filter(Boolean));
  return [...ids(current)].filter((id) => !kept.has(id) && wanted.has(id));
}
export function brokenLinks(doc, docs) {
  let n = 0;
  walk(doc.content, (t) => t.marks?.forEach((m) => { if (m.type === "docLink" && m.attrs?.docId && !docs[m.attrs.docId]) n += 1; }));
  return n;
}
