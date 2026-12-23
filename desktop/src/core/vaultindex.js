// Links, tags, tasks and blocks derived from the documents (Linking.swift, `VaultIndex`, version 2).
// Stored in index/index.json; deleting it is safe because it is rebuilt from the document files.
import { nodeText } from "./blocks.js";
import { findTags, rulesKey } from "./tags.js";
import { includesFolded } from "./text.js";

export const INDEX_VERSION = 2;
const BLOCK_TEXT = 1000;
const CONTEXT_TEXT = 160;
const NO_TAGS_IN = new Set(["code", "link", "docLink", "date"]);
const EMPTY_BLOCKS = new Set(["image", "file", "horizontalRule", "pageBreak"]);

export const emptyIndex = () => ({ version: INDEX_VERSION, rules: "", entries: {} });

/** `draft://open?doc=…&block=…` → { doc, block }, or null. */
export function parseDraftURL(s) {
  if (typeof s !== "string" || !s.startsWith("draft://")) return null;
  const q = new URLSearchParams(s.slice(s.indexOf("?") + 1));
  return s.includes("?") && q.get("doc") ? { doc: q.get("doc"), block: q.get("block") } : null;
}

function linkOf(marks) {
  const d = marks.find((m) => m.type === "docLink")?.attrs;
  if (d?.docId) return { doc: d.docId, block: d.blockId ?? null };
  return parseDraftURL(marks.find((m) => m.type === "link")?.attrs?.href);
}

/** Index one document. A task without its own date is due on its daily note's day. */
export function indexEntry(doc, { daily = null, rules }) {
  const e = { updatedAt: doc.updatedAt, ...(daily ? { daily } : {}), links: [], tags: [], tasks: [], blocks: [] };
  const textBlock = (n, item) => {
    const block = item?.attrs?.id ?? n.attrs?.id ?? "";
    const text = nodeText(n);
    const context = text.slice(0, CONTEXT_TEXT);
    if (text) e.blocks.push({ id: block, text: text.slice(0, BLOCK_TEXT), ...(n.type === "heading" ? { heading: true } : {}) });
    if (n.type === "codeBlock") return;
    let plain = "", firstDate = null;
    for (const t of n.content ?? []) {
      const marks = t.marks ?? [];
      const link = linkOf(marks);
      if (link) e.links.push({ block, doc: link.doc, ...(link.block ? { target: link.block } : {}), text: context });
      firstDate ??= marks.find((m) => m.type === "date")?.attrs?.date ?? null;
      const s = t.type === "text" ? t.text ?? "" : " ";
      plain += marks.some((m) => NO_TAGS_IN.has(m.type)) ? " ".repeat(s.length) : s;
    }
    for (const t of findTags(plain, rules)) e.tags.push({ tag: t.name, block, text: context });
    if (item?.type === "taskItem") {
      const due = item.attrs?.due ?? firstDate ?? daily;
      e.tasks.push({ block, text, checked: item.attrs?.checked === true, ...(due ? { due } : {}) });
    }
  };
  const visit = (n, item) => {
    if (["paragraph", "heading", "codeBlock"].includes(n.type)) return textBlock(n, item);
    if (["listItem", "taskItem", "toggleItem"].includes(n.type)) return (n.content ?? []).forEach((c, i) => visit(c, i === 0 && c.type === "paragraph" ? n : null));
    if (n.type === "pageCard" && n.attrs?.id) e.blocks.push({ id: n.attrs.id, text: n.attrs.title ?? "" });
    if (EMPTY_BLOCKS.has(n.type) && n.attrs?.id) e.blocks.push({ id: n.attrs.id, text: "" });
    return (n.content ?? []).forEach((c) => visit(c, null));
  };
  visit(doc.content, null);
  return e;
}

/** Re-index changed documents only and drop deleted ones. `load` may be async. */
export async function refreshIndex(index, { docs, rules, load }) {
  const key = rulesKey(rules);
  const usable = index?.version === INDEX_VERSION && index.rules === key;
  const old = usable ? index.entries ?? {} : {};
  const entries = {};
  for (const [id, m] of Object.entries(docs)) {
    const e = old[id];
    if (e && e.updatedAt === m.updatedAt && (e.daily ?? null) === (m.dailyDate ?? null)) { entries[id] = e; continue; }
    const doc = await load(id);
    if (doc) entries[id] = { ...indexEntry(doc, { daily: m.dailyDate, rules }), updatedAt: m.updatedAt };
  }
  return { version: INDEX_VERSION, rules: key, entries };
}

const liveEntries = (index, live) => Object.entries(index.entries).filter(([id]) => live.has(id));

export function backlinks(index, docId, live) {
  const mine = new Set(index.entries[docId]?.blocks.map((b) => b.id) ?? []);
  return liveEntries(index, live).filter(([id]) => id !== docId)
    .flatMap(([source, e]) => e.links.filter((l) => l.doc === docId || (l.target && mine.has(l.target))).map((link) => ({ source, link })));
}

export function tagCounts(index, live) {
  const counts = new Map();
  for (const [, e] of liveEntries(index, live)) {
    for (const { tag } of e.tags) {
      const k = tag.toLowerCase();
      counts.set(k, { tag: counts.get(k)?.tag ?? tag, count: (counts.get(k)?.count ?? 0) + 1 });
    }
  }
  return [...counts.values()].sort((a, b) => a.tag.toLowerCase().localeCompare(b.tag.toLowerCase()));
}

export const tagged = (index, tag, live) => liveEntries(index, live).flatMap(([doc, e]) => e.tags.filter((t) => t.tag.toLowerCase() === tag.toLowerCase()).map((t) => ({ doc, tag: t })));
export const allTasks = (index, live) => liveEntries(index, live).flatMap(([doc, e]) => e.tasks.map((task) => ({ doc, task })));

export function taskBucket(task, today) {
  if (task.checked) return "completed";
  const due = task.due?.slice(0, 10);
  if (!due) return "inbox";
  return due < today ? "overdue" : due === today ? "today" : "upcoming";
}

export function blockHits(index, query, live, limit = 20) {
  const terms = query.split(/\s+/).filter(Boolean);
  if (!terms.length) return [];
  return liveEntries(index, live)
    .flatMap(([doc, e]) => e.blocks.filter((b) => b.text && terms.every((t) => includesFolded(b.text, t))).map((block) => ({ doc, block })))
    .sort((a, b) => Number(!!b.block.heading) - Number(!!a.block.heading)).slice(0, limit);
}
