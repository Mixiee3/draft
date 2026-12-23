// One command table shared by the slash menu, the insert menu, the format panel, the selection toolbar
// and the keyboard (Commands.swift). `run(editor)` acts on the open editor; `active(state)` lights buttons.
import { toggleMark } from "prosemirror-commands";
import { schema } from "./schema.js";
import * as T from "./transforms.js";

const { nodes: N, marks: M } = schema;
const command = (cmd) => (editor) => editor.exec(cmd);
const isType = (type, test = () => true) => (s) => { const b = T.currentBlock(s.selection); return b.node.type === N[type] && !b.item && !b.wrapper && test(b.node); };
const inList = (kind) => (s) => T.currentBlock(s.selection).item?.list.type.name === T.LISTS[kind][0];
const inWrapper = (type) => (s) => T.currentBlock(s.selection).wrapper?.type === N[type];

export function markActive(state, type) {
  const { from, to, empty, $from } = state.selection;
  return empty ? !!M[type].isInSet(state.storedMarks ?? $from.marks()) : state.doc.rangeHasMark(from, to, M[type]);
}
export const markAttrs = (state, type) => {
  const { from, to, empty, $from } = state.selection;
  if (empty) return M[type].isInSet($from.marks())?.attrs ?? null;
  let found = null;
  state.doc.nodesBetween(from, to, (n) => { found ??= M[type].isInSet(n.marks)?.attrs ?? null; });
  return found;
};
/** Set a mark on the selection, or remove it with `attrs` null. */
export const setMark = (type, attrs) => (state, dispatch) => {
  const { from, to, empty } = state.selection;
  if (empty) { dispatch?.(attrs ? state.tr.addStoredMark(M[type].create(attrs)) : state.tr.removeStoredMark(M[type])); return true; }
  dispatch?.(attrs ? state.tr.addMark(from, to, M[type].create(attrs)) : state.tr.removeMark(from, to, M[type]));
  return true;
};
export const clearFormatting = (state, dispatch) => {
  const { from, to } = state.selection;
  const tr = Object.values(M).filter((m) => m !== M.unknownMark).reduce((t, m) => t.removeMark(from, to, m), state.tr);
  dispatch?.(tr);
  return true;
};

const heading = (id, title, icon, level, keywords) => ({
  id: `block.${id}`, title, icon, group: "Text", keywords: [`h${level}`, "heading", ...keywords], key: `Mod-Alt-${level}`,
  active: isType("heading", (n) => (n.attrs.level ?? 1) === level), run: command(T.setText("heading", { level })),
});
const list = (kind, title, icon, keywords, key) => ({ id: `list.${kind}`, title, icon, group: "Lists", keywords, key, active: inList(kind), run: command(T.toggleList(kind)) });
const mark = (type, title, icon, key) => ({ id: `mark.${type}`, title, icon, group: "Format", keywords: [], key, active: (s) => markActive(s, type), run: command(toggleMark(M[type])) });
const insert = (id, title, icon, keywords, run) => ({ id: `insert.${id}`, title, icon, group: "Insert", keywords, run });
const block = (id, title, icon, key, run) => ({ id: `block.${id}`, title, icon, group: "Blocks", keywords: [], key, run });

export const COMMANDS = [
  heading("title", "Title", "heading1", 1, ["title"]),
  heading("subtitle", "Subtitle", "heading2", 2, ["subtitle"]),
  heading("heading", "Heading", "heading3", 3, []),
  heading("strong", "Strong", "bold", 4, ["strong", "emphasis"]),
  { id: "block.body", title: "Body", icon: "text", group: "Text", keywords: ["paragraph", "text", "body", "normal"], key: "Mod-Alt-0", active: isType("paragraph", (n) => !n.attrs.variant), run: command(T.setText("paragraph")) },
  { id: "block.caption", title: "Caption", icon: "caption", group: "Text", keywords: ["small", "note"], active: isType("paragraph", (n) => n.attrs.variant === "caption"), run: command(T.setText("paragraph", { variant: "caption" })) },
  { id: "block.quote", title: "Quote", icon: "quote", group: "Text", keywords: ["blockquote", "citation"], active: inWrapper("blockquote"), run: command(T.setWrapper("blockquote")) },
  { id: "block.callout", title: "Callout", icon: "callout", group: "Text", keywords: ["note", "tip", "info", "box"], active: inWrapper("callout"), run: command(T.setWrapper("callout", { icon: "💡" })) },
  { id: "block.code", title: "Code Block", icon: "braces", group: "Text", keywords: ["snippet", "pre"], active: isType("codeBlock"), run: command(T.setText("codeBlock")) },
  list("bullet", "Bulleted List", "bullets", ["bullet", "ul"], "Mod-Shift-8"),
  list("ordered", "Numbered List", "numbers", ["number", "ordered", "ol"], "Mod-Shift-7"),
  list("task", "Checklist", "checklist", ["todo", "task", "check"], "Mod-Shift-9"),
  list("toggle", "Toggle List", "toggle", ["collapse", "fold"]),
  insert("page", "Page", "doc", ["subpage", "nested"], (e) => e.insertPage("page")),
  insert("card", "Card", "card", ["page"], (e) => e.insertPage("card")),
  insert("image", "Image", "image", ["picture", "photo"], (e) => e.insertImage()),
  insert("file", "File", "paperclip", ["attachment", "pdf", "document"], (e) => e.insertFiles()),
  insert("table", "Table", "table", ["grid"], command((s, d) => T.insertBlock(T.makeTable())(s, d))),
  insert("collection", "Collection", "collection", ["database", "board", "kanban", "gallery"], (e) => e.insertCollection()),
  insert("sketch", "Sketch", "pencil", ["draw", "drawing", "ink"], (e) => e.sketch()),
  insert("divider", "Separator", "minus", ["divider", "line", "hr"], command((s, d) => T.insertBlock(N.horizontalRule.create())(s, d))),
  insert("pagebreak", "Page Break", "pagebreak", ["break", "print"], command((s, d) => T.insertBlock(N.pageBreak.create())(s, d))),
  insert("date", "Date", "calendar", ["today", "due"], (e) => e.typeTrigger("@")),
  insert("doclink", "Link to Document", "link", ["backlink", "wiki"], (e) => e.typeTrigger("[[")),
  mark("bold", "Bold", "bold", "Mod-b"), mark("italic", "Italic", "italic", "Mod-i"), mark("underline", "Underline", "underline", "Mod-u"),
  mark("strike", "Strikethrough", "strike", "Mod-Shift-x"), mark("code", "Inline Code", "code", "Mod-e"),
  { id: "mark.link", title: "Link…", icon: "link", group: "Format", keywords: [], key: "Mod-k", active: (s) => markActive(s, "link"), run: (e) => e.host.openLink() },
  { id: "mark.reapply", title: "Reapply Last Color", icon: "brush", group: "Format", keywords: [], key: "Mod-Shift-b", run: (e) => e.reapplyColor() },
  block("indent", "Indent", "indent", null, command(T.indent)), block("outdent", "Outdent", "outdent", null, command(T.outdent)),
  block("moveUp", "Move Block Up", "up", "Alt-Shift-ArrowUp", command(T.moveBlocks(-1))),
  block("moveDown", "Move Block Down", "down", "Alt-Shift-ArrowDown", command(T.moveBlocks(1))),
  block("moveTop", "Move Block to Top", "top", null, command(T.moveToEdge(-1))), block("moveBottom", "Move Block to Bottom", "bottom", null, command(T.moveToEdge(1))),
  block("group", "Group into Page", "group", "Mod-g", (e) => e.groupIntoPage()), block("ungroup", "Ungroup Page", "ungroup", "Mod-Shift-g", (e) => e.ungroupPage()),
  block("duplicate", "Duplicate Block", "copy", "Mod-d", command(T.duplicateBlocks)), block("copyLink", "Copy Link to Block", "link", null, (e) => e.copyBlockLink()),
  block("delete", "Delete Block", "trash", null, command(T.deleteBlocks)),
];

const byId = new Map(COMMANDS.map((c) => [c.id, c]));
export const commandById = (id) => byId.get(id);
export const slashCommands = (query = "") => {
  const q = query.toLowerCase();
  return COMMANDS.filter((c) => ["Text", "Lists", "Insert"].includes(c.group) && (!q || c.title.toLowerCase().includes(q) || c.keywords.some((k) => k.startsWith(q))));
};
const KEY_NAMES = { Mod: "Ctrl", ArrowUp: "↑", ArrowDown: "↓" };
export const keyLabel = (key) => (key ?? "").split("-").filter(Boolean).map((k) => KEY_NAMES[k] ?? (k.length === 1 ? k.toUpperCase() : k)).join("+");
