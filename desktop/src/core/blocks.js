// The document tree: block ids, plain text, counts and the lists shown beside a note (Blocks.swift).
import { newId } from "./ids.js";
import { resolveStyle, tintOf } from "./styles.js";

export const BLOCK_TYPES = new Set([
  "paragraph", "heading", "blockquote", "codeBlock", "horizontalRule", "bulletList", "orderedList", "listItem",
  "taskList", "taskItem", "toggleList", "toggleItem", "callout", "pageBreak", "image", "file", "pageCard",
  "linkPreview", "table", "tableRow", "tableCell", "collection",
]);
const CONTAINERS = new Set(["bulletList", "orderedList", "taskList", "toggleList", "callout", "listItem", "taskItem", "toggleItem"]);
const TEXT_BLOCKS = new Set(["paragraph", "heading", "codeBlock"]);
export const SEARCH_TEXT_LIMIT = 50_000;
const EXCERPT_LIMIT = 700;

const withId = (n, id) => ({ ...n, attrs: { ...n.attrs, id } });
const mapContent = (n, fn) => (n.content ? { ...n, content: n.content.map(fn) } : n);

/** Every block gets a unique id: existing ids stay, the first use of a duplicate wins. */
export function ensureBlockIds(root) {
  const seen = new Set();
  const visit = (n) => {
    let out = n;
    if (BLOCK_TYPES.has(n.type)) {
      const id = n.attrs?.id;
      if (typeof id !== "string" || seen.has(id)) out = withId(n, newId("b_"));
      seen.add(out.attrs.id);
    }
    return mapContent(out, visit);
  };
  return visit(root);
}

/** Deep copy with a fresh id on every block. */
export function reId(root) {
  const out = BLOCK_TYPES.has(root.type) ? withId(root, newId("b_")) : root;
  return mapContent(out, reId);
}

export function walk(n, fn) {
  fn(n);
  n.content?.forEach((c) => walk(c, fn));
}

export function nodeText(n) {
  if (n.type === "text") return n.text ?? "";
  if (n.type === "hardBreak") return "\n";
  return (n.content ?? []).map(nodeText).join("");
}

export function plainText(root) {
  const lines = [];
  walk(root, (n) => {
    if (TEXT_BLOCKS.has(n.type)) lines.push(nodeText(n));
    if (n.type === "tableRow") lines.push((n.content ?? []).map(nodeText).join("\t"));
    if (n.type === "collection" && n.attrs?.data?.name) lines.push(n.attrs.data.name);
    if (n.type === "pageCard") lines.push(n.attrs?.title ?? "");
  });
  return lines.join("\n");
}

const splitWords = (s) => s.split(/\s+/u).filter(Boolean);

export function docStats(root) {
  const text = plainText(root);
  let blocks = 0;
  walk(root, (n) => { if (BLOCK_TYPES.has(n.type) && !CONTAINERS.has(n.type)) blocks++; });
  return { words: splitWords(text).length, chars: text.replaceAll("\n", "").length, blocks };
}

export function excerptOf(root, max = EXCERPT_LIMIT) {
  const t = splitWords(plainText(root)).join(" ");
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** Refresh the index fields that are derived from the document file. */
export function applyDerived(meta, doc, userStyles = []) {
  const { words, blocks } = docStats(doc.content);
  return {
    ...meta,
    title: doc.title, words, blocks,
    excerpt: excerptOf(doc.content),
    searchText: `${doc.title}\n${plainText(doc.content)}`.slice(0, SEARCH_TEXT_LIMIT),
    styleId: doc.appearance.styleId,
    tint: tintOf(resolveStyle(doc.appearance, userStyles)),
  };
}

export function outlineOf(root) {
  const items = [];
  walk(root, (n) => {
    if (n.type === "heading" && nodeText(n).trim()) items.push({ id: n.attrs?.id, kind: "heading", level: n.attrs?.level ?? 1, text: nodeText(n) });
    if (n.type === "pageCard") items.push({ id: n.attrs?.id, kind: "page", level: 9, text: n.attrs?.title || "Untitled page", docId: n.attrs?.docId });
  });
  return items;
}

export function tasksOf(root) {
  const out = [];
  walk(root, (n) => {
    if (n.type === "taskItem") out.push({ id: n.attrs?.id, text: n.content?.[0] ? nodeText(n.content[0]) : "", checked: n.attrs?.checked === true });
  });
  return out;
}

export function attachmentsOf(root) {
  const out = [], links = new Set();
  let current = null;
  walk(root, (n) => {
    if (n.attrs?.id) current = n.attrs.id;
    if (n.type === "image") out.push({ blockId: current, kind: "image", label: n.attrs?.alt || n.attrs?.caption || "Image", ref: n.attrs?.assetId ?? "" });
    if (n.type === "file") out.push({ blockId: current, kind: "file", label: n.attrs?.name || "File", ref: n.attrs?.assetId ?? "" });
    if (n.type === "linkPreview" && n.attrs?.url) out.push({ blockId: current, kind: "link", label: n.attrs.title || n.attrs.url, ref: n.attrs.url });
    const href = n.marks?.find((m) => m.type === "link")?.attrs?.href;
    if (href && !links.has(href)) { links.add(href); out.push({ blockId: current, kind: "link", label: n.text ?? href, ref: href }); }
  });
  return out;
}

/** Replace one block, found by its id; null when it is not there. */
export function updateBlock(root, id, change) {
  let found = false;
  const visit = (n) => {
    if (found) return n;
    if (n.attrs?.id === id) { found = true; return change(n); }
    return mapContent(n, visit);
  };
  const next = visit(root);
  return found ? next : null;
}
export function findBlock(root, id) {
  if (root.attrs?.id === id) return root;
  for (const c of root.content ?? []) { const hit = findBlock(c, id); if (hit) return hit; }
  return null;
}

/** Change one task in a document that is not open in an editor; null when it no longer exists. */
export function updateTask(root, id, change) {
  let found = false;
  const visit = (n) => {
    if (n.type === "taskItem" && n.attrs?.id === id) { found = true; return change(n); }
    return mapContent(n, visit);
  };
  const next = visit(root);
  return found ? next : null;
}

export const setTaskChecked = (root, id, checked) => updateTask(root, id, (n) => ({ ...n, attrs: { ...n.attrs, checked } }));

/** A date chip in the task's first paragraph, replacing any existing one; `due` null removes it. */
export function setTaskDue(root, id, due, label) {
  return updateTask(root, id, (n) => {
    const { due: _old, ...attrs } = n.attrs;
    const [first, ...rest] = n.content ?? [];
    const kept = (first?.content ?? []).filter((t) => !t.marks?.some((m) => m.type === "date"));
    const last = kept.at(-1);
    const trimmed = last?.type === "text" && last.text.endsWith(" ")
      ? [...kept.slice(0, -1), ...(last.text.trimEnd() ? [{ ...last, text: last.text.trimEnd() }] : [])] : kept;
    const chip = due ? [...(trimmed.length ? [{ type: "text", text: " " }] : []), { type: "text", text: label, marks: [{ type: "date", attrs: { date: due } }] }] : [];
    const { content: _c, ...bare } = first ?? { type: "paragraph" };
    const inline = [...trimmed, ...chip];
    return { ...n, attrs, content: [inline.length ? { ...bare, content: inline } : bare, ...rest] };
  });
}
