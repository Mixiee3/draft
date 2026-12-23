// Applies reviewed agent edits with the editor's own commands, on a copy: either every edit works or none is kept.
import { EditorState, TextSelection } from "prosemirror-state";
import { ensureBlockIds, findBlock, nodeText, setTaskDue, updateBlock, walk } from "../core/blocks.js";
import { collectionOf, starterCollection } from "../core/collections.js";
import { chipLabel } from "../core/days.js";
import { newId } from "../core/ids.js";
import { allStyles } from "../core/styles.js";
import { applyCollectionEdit } from "../core/agents/collections.js";
import { COLLECTION_ACTIONS, isPhrase, parseBackdrop, parseEffect, refuse, TABLE_ACTIONS, validateEdit } from "../core/agents/edits.js";
import { applyTableEdit } from "../core/agents/tables.js";
import { markdownToBlocks, parseInline } from "../core/mdparse.js";
import { draftToPM, pmToDraft } from "./adapter.js";
import { currentBlock, isItem, isList, itemAt, setBlockAttrs, setText, setWrapper, toggleList } from "./transforms.js";
import { idsPlugin } from "./ids.js";
import { schema } from "./schema.js";

const { nodes: N, marks: M } = schema;
const HEADINGS = { title: 1, subtitle: 2, heading: 3, strong: 4 }, LISTS = { bullet: "bullet", numbered: "ordered", task: "task" };
const RULES = new Set([N.horizontalRule, N.pageBreak]);
const stateOf = (content) => EditorState.create({ doc: draftToPM(content), plugins: [idsPlugin()] });
const toNodes = (blocks) => { const { content } = draftToPM(ensureBlockIds({ type: "doc", content: blocks })); return Array.from({ length: content.childCount }, (_, i) => content.child(i)); };

function posOf(doc, id) {
  let found = null;
  doc.descendants((n, pos) => { if (found === null && n.attrs.id === id && !n.isInline) found = pos; return found === null; });
  return found;
}
/** The block with this id; for a list item also its first paragraph, and the other way round. */
function locate(state, id) {
  const pos = posOf(state.doc, id);
  if (pos === null) return refuse(`Block ${id} is missing.`);
  const node = state.doc.nodeAt(pos), $pos = state.doc.resolve(pos);
  if (isItem(node)) return { pos, node, item: { pos, node }, text: { pos: pos + 1, node: node.firstChild } };
  if (["tableRow", "tableCell"].includes(node.type.name)) return refuse(`${id} is part of a table. Use the table actions.`);
  const inItem = isItem($pos.parent) && $pos.index() === 0;
  return { pos, node, item: inItem ? { pos: $pos.before(), node: $pos.parent } : null, text: node.isTextblock ? { pos, node } : null };
}
const textBlock = (state, id) => { const at = locate(state, id); return at.text ? at : refuse(`Block ${id} cannot be formatted as text.`); };
const run = (state, command) => { let next = state; command(state, (tr) => { next = state.apply(tr); }); return next; };
const select = (state, pos) => state.apply(state.tr.setSelection(TextSelection.create(state.doc, pos + 1)));

/** Runs a command with the cursor in the block; a list item that becomes plain text hands its id on. */
function onBlock(state, id, command) {
  const next = run(select(state, textBlock(state, id).text.pos), command);
  if (posOf(next.doc, id) !== null) return next;
  const { $from } = next.selection;
  return next.apply(next.tr.setNodeAttribute($from.before(itemAt($from)?.depth ?? $from.depth), "id", id));
}

/* ---------- Text ---------- */

const plain = (node) => node.textBetween(0, node.content.size, null, (n) => (n.type === N.hardBreak ? "\n" : "\ufffc"));
function phraseRange(state, e) {
  const { text } = textBlock(state, e.blockId), all = plain(text.node), at = all.indexOf(e.text);
  if (at < 0 || all.indexOf(e.text, at + 1) >= 0) refuse(`The phrase “${e.text}” must occur exactly once in block ${e.blockId}.`);
  if (text.node.type === N.codeBlock) refuse(`Block ${e.blockId} is a code block; its text has no formatting.`);
  return [text.pos + 1 + at, text.pos + 1 + at + e.text.length];
}
const MARKS = {
  highlight: (e) => M.highlight.create({ color: e.value }), text_color: (e) => M.textStyle.create({ color: e.value }), link: (e) => M.link.create({ href: e.value }), link_note: (e) => M.docLink.create({ docId: e.value }),
  text_effect: (e) => (e.value === "none" ? null : M.effect.create(parseEffect(e.value))), unlink: () => null,
};
const MARK_TYPES = { unlink: M.link, text_effect: M.effect };
function phrase(state, e) {
  const [from, to] = phraseRange(state, e), mark = MARKS[e.action] ? MARKS[e.action](e) : M[e.action].create();
  return state.apply(mark ? state.tr.addMark(from, to, mark) : state.tr.removeMark(from, to, MARK_TYPES[e.action]));
}
function replaceText(state, e) {
  const { text } = textBlock(state, e.blockId);
  if (nodeText(pmToDraft(text.node)) !== e.expectedText) refuse(`Text in block ${e.blockId} changed. Read the note again.`);
  const code = text.node.type === N.codeBlock, inline = code ? (e.text ? [{ type: "text", text: e.text }] : []) : parseInline(e.text);
  const { content } = draftToPM({ type: "doc", content: [{ type: code ? "codeBlock" : "paragraph", ...(inline.length ? { content: inline } : {}) }] }).firstChild;
  return state.apply(state.tr.replaceWith(text.pos + 1, text.pos + 1 + text.node.content.size, content));
}
function tag(state, e) {
  const { text } = textBlock(state, e.blockId), all = plain(text.node), end = text.pos + 1 + text.node.content.size;
  const found = new RegExp(`(^|\\s)${e.value.replace(/[/-]/g, "\\$&")}(?=\\s|$|[.,;:!?])`, "iu").exec(all);
  if (e.action === "add_tag") return found ? state : state.apply(state.tr.insert(end, schema.text(`${all ? " " : ""}${e.value}`)));
  return found ? state.apply(state.tr.delete(text.pos + 1 + found.index, text.pos + 1 + found.index + found[0].length)) : state;
}

/* ---------- Whole blocks ---------- */

/** Puts blocks next to another one. Between items of a list the list is split, unless they are items of the same kind. */
function place(state, id, nodes, position) {
  const at = locate(state, id), before = position === "before", tr = state.tr;
  if (!at.item) return state.apply(tr.insert(before ? at.pos : at.pos + at.node.nodeSize, nodes));
  const { pos, node } = at.item, $pos = state.doc.resolve(pos), list = $pos.parent, index = $pos.index() + (before ? 0 : 1), between = before ? pos : pos + node.nodeSize;
  if (nodes.every((n) => n.type === list.type)) return state.apply(tr.insert(between, nodes.flatMap((n) => Array.from({ length: n.childCount }, (_, i) => n.child(i)))));
  if (index === 0) return state.apply(tr.insert(between - 1, nodes));
  if (index === list.childCount) return state.apply(tr.insert(between + 1, nodes));
  return state.apply(tr.split(between).insert(between + 1, nodes));
}
function append(state, e) {
  const { doc } = state, last = doc.lastChild, nodes = toNodes(markdownToBlocks(e.text));
  const typing = last?.type === N.paragraph && !last.content.size; // a note ends with an empty line to type into
  return state.apply(state.tr.insert(doc.content.size - (typing ? last.nodeSize : 0), nodes));
}
function remove(state, { pos, node, item }) {
  const from = item?.pos ?? pos, size = (item?.node ?? node).nodeSize, tr = state.tr.deleteRange(from, from + size);
  return state.apply(tr.doc.childCount ? tr : tr.insert(0, N.paragraph.create()));
}
function deleteBlock(state, e) {
  const at = locate(state, e.blockId);
  if (!at.text && !RULES.has(at.node.type)) refuse(`Block ${e.blockId} holds an image, file, page, table or other blocks; Draft won't delete it from a proposal.`);
  if (at.item?.node.childCount > 1) refuse(`Block ${e.blockId} has blocks nested under it. Move or delete those first.`);
  return remove(state, at);
}
function moveBlock(state, e) {
  const at = locate(state, e.blockId), { node } = at.item ?? at, from = at.item?.pos ?? at.pos, to = locate(state, e.target).pos;
  if (to >= from && to < from + node.nodeSize) refuse("A block can't move into itself.");
  const list = at.item && state.doc.resolve(from).parent;
  return place(remove(state, at), e.target, [list ? list.type.create({ ...list.attrs, id: null }, node) : node], e.position);
}
function separator(state, e) {
  const variant = ["default", "page_break"].includes(e.value) ? null : e.value, type = e.value === "page_break" ? N.pageBreak : N.horizontalRule;
  if (e.action === "insert_separator") return place(state, e.blockId, [type.create({ variant })], "after");
  const { pos, node } = locate(state, e.blockId);
  if (!RULES.has(node.type)) refuse("Only a separator can change separator style.");
  return state.apply(state.tr.setNodeMarkup(pos, type, { ...node.attrs, variant }));
}
function kind(state, e) {
  const wrapper = { quote: "blockquote", callout: "callout" }[e.value];
  if (!wrapper) return onBlock(state, e.blockId, setText(e.value === "code" ? "codeBlock" : "paragraph"));
  const inside = currentBlock(select(state, textBlock(state, e.blockId).text.pos).selection).wrapper?.type.name === wrapper;
  return inside ? state : onBlock(state, e.blockId, setWrapper(wrapper, wrapper === "callout" ? { icon: "💡" } : null));
}
function list(state, e) {
  const { item } = textBlock(state, e.blockId), now = item && state.doc.resolve(item.pos).parent.type.name;
  if (e.value === "none") return item ? onBlock(state, e.blockId, setText("paragraph")) : state;
  return now === { bullet: "bulletList", numbered: "orderedList", task: "taskList" }[e.value] ? state : onBlock(state, e.blockId, toggleList(LISTS[e.value]));
}
function look(state, e) {
  const attrs = { decoration: { decoration: e.value === "none" ? null : e.value }, block_color: { blockColor: e.value }, font: { font: e.value === "document" ? null : e.value }, align: { textAlign: e.value } }[e.action];
  return onBlock(state, e.blockId, setBlockAttrs(attrs));
}
function task(state, e, today) {
  const { item } = locate(state, e.blockId);
  if (item?.node.type !== N.taskItem) refuse(`Block ${e.blockId} is not a task.`);
  if (e.action === "task_checked") return state.apply(state.tr.setNodeAttribute(item.pos, "checked", e.value === "true"));
  const due = e.value === "none" ? null : e.value;
  return stateOf(setTaskDue(ensureBlockIds(pmToDraft(state.doc)), item.node.attrs.id, due, due && chipLabel(due, today)));
}
function image(state, e) {
  const { pos, node } = locate(state, e.blockId);
  if (node.type !== N.image) refuse(`Block ${e.blockId} is not an image.`);
  return state.apply(state.tr.setNodeAttribute(pos, e.action === "image_alt" ? "alt" : "caption", e.text || (e.action === "image_alt" ? "" : null)));
}
function table(state, e) {
  const { pos, node } = locate(state, e.blockId);
  if (node.type !== N.table) refuse(`Block ${e.blockId} isn't a table.`);
  return state.apply(state.tr.replaceWith(pos, pos + node.nodeSize, draftToPM({ type: "doc", content: [applyTableEdit(e, pmToDraft(node))] }).firstChild));
}
/** By now Draft has copied the file: `value` is its asset id, and for a file `expectedText` its size. */
function file(state, e) {
  if (/[/\\]/.test(e.value)) refuse("Files are copied by Draft before they're inserted.");
  const node = e.action === "insert_image" ? N.image.create({ assetId: e.value, alt: e.text ?? "", caption: e.text || null }) : N.file.create({ assetId: e.value, name: e.text || e.value, size: Number(e.expectedText) || 0 });
  return place(state, e.blockId, [node], e.position);
}

function step(state, e, today) {
  validateEdit(e);
  if (isPhrase(e.action)) return phrase(state, e);
  if (TABLE_ACTIONS.has(e.action)) return table(state, e);
  switch (e.action) {
    case "replace_text": return replaceText(state, e);
    case "append": return append(state, e);
    case "insert_blocks": return place(state, e.blockId, toNodes(markdownToBlocks(e.text)), e.position);
    case "delete_block": return deleteBlock(state, e);
    case "move_block": return moveBlock(state, e);
    case "heading": return onBlock(state, e.blockId, HEADINGS[e.value] ? setText("heading", { level: HEADINGS[e.value] }) : setText("paragraph", e.value === "caption" ? { variant: "caption" } : null));
    case "block_kind": return kind(state, e);
    case "list": return list(state, e);
    case "decoration": case "block_color": case "font": case "align": return look(state, e);
    case "task_checked": case "task_due": return task(state, e, today);
    case "image_caption": case "image_alt": return image(state, e);
    case "insert_separator": case "separator_style": return separator(state, e);
    case "add_tag": case "remove_tag": return tag(state, e);
    case "insert_image": case "insert_file": return file(state, e);
    case "collection_create": return place(state, e.blockId, [N.collection.create({ data: starterCollection(e.text.trim()) })], e.position);
    default: return refuse(`${e.action} isn't an edit of a note's text.`);
  }
}

/* ---------- Whole note ---------- */

const isText = (n) => ["paragraph", "heading", "codeBlock"].includes(n.type);
/** Text blocks in order; a list item stands for its first paragraph. */
function units(root) {
  const out = [];
  const visit = (n, item) => {
    if (isText(n)) { out.push({ id: item?.attrs?.id ?? n.attrs?.id, text: nodeText(n), node: n }); return; }
    const own = /^(list|task|toggle)Item$/.test(n.type);
    (n.content ?? []).forEach((c, i) => visit(c, own && i === 0 ? n : null));
  };
  visit(root, null);
  return out;
}
/** Blocks whose text survives keep their id and formatting; others take the id of the block in the same place. */
function replaceDocument(content, source) {
  const holds = (root) => { let found = false; walk(root, (n) => { found ||= ["image", "file", "table", "pageCard", "collection", "linkPreview"].includes(n.type); }); return found; };
  if (holds(content)) refuse("This note has images, files, tables or page cards. Use block edits so those objects stay intact.");
  const next = ensureBlockIds({ type: "doc", content: markdownToBlocks(source) });
  if (holds(next)) refuse("Whole-note replacement supports text, headings and lists. Use block edits for tables or files.");
  const old = units(content), fresh = units(next), used = new Set(), match = new Map();
  const pair = (u, o, inline) => { if (o?.id && !used.has(o.id) && !match.has(u.id)) { used.add(o.id); match.set(u.id, { id: o.id, inline }); } };
  for (const u of fresh) { const same = old.find((o) => !used.has(o.id) && o.text === u.text); pair(u, same, same?.node.content); }
  fresh.forEach((u, i) => pair(u, old[i])); // only then by place, so a new block never takes a surviving block's id
  const visit = (n, given) => {
    const own = match.get(n.attrs?.id), hit = own ?? given, item = /^(list|task|toggle)Item$/.test(n.type);
    const out = own ? { ...n, attrs: { ...n.attrs, id: own.id } } : n;
    if (isText(n)) return hit?.inline && n.type !== "codeBlock" ? { ...out, content: hit.inline } : out;
    return n.content ? { ...out, content: n.content.map((c, i) => visit(c, item && i === 0 ? own : null)) } : out;
  };
  return ensureBlockIds(visit(next, null));
}

/** The note's content after all edits; throws an AgentError when one of them does not fit. */
export function applyAgentEdits(content, edits, { today }) {
  if (edits[0].action === "replace_document") { validateEdit(edits[0]); return replaceDocument(content, edits[0].text); }
  const done = edits.reduce((state, e) => step(state, e, today), stateOf(content));
  done.doc.check();
  return ensureBlockIds(pmToDraft(done.doc));
}

/* ---------- Everything a proposal can do to one note ---------- */

function changeCollections(content, edits) {
  const out = { content, pages: [], titles: [], trashed: [] };
  const newPage = (title) => { const id = newId("d_"); out.pages.push({ id, title }); return id; };
  for (const e of edits) {
    validateEdit(e);
    const block = findBlock(out.content, e.blockId), data = block?.type === "collection" ? collectionOf(block) : null;
    if (!data) refuse(`Block ${e.blockId} isn't a collection.`);
    const page = data.items.find((i) => i.id === e.target)?.docId, next = applyCollectionEdit(e, data, newPage);
    if (e.action === "collection_delete_item") out.trashed.push(page);
    if (e.action === "collection_update_item" && e.text !== undefined) out.titles.push({ id: page, title: e.text });
    out.content = updateBlock(out.content, e.blockId, (n) => ({ ...n, attrs: { ...n.attrs, data: next } }));
  }
  return out;
}

/** The note after a proposal: `content` or `appearance`, and for collections the pages to make, rename or trash. */
export function changeNote(doc, edits, { today, userStyles = [] }) {
  const [first] = edits;
  if (first.action === "document_style") {
    if (!allStyles(userStyles).some((s) => s.id === first.value)) refuse(`There is no style ${first.value}. Read draft_formatting_guide for the style IDs.`);
    return { appearance: { ...doc.appearance, styleId: first.value, overrides: {} } };
  }
  if (first.action === "document_backdrop") return { appearance: { ...doc.appearance, overrides: { ...doc.appearance.overrides, backdrop: parseBackdrop(first.value) } } };
  return COLLECTION_ACTIONS.has(first.action) ? changeCollections(doc.content, edits) : { content: applyAgentEdits(doc.content, edits, { today }) };
}
