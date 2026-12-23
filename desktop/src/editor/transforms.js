// Block operations as ProseMirror commands: turn into, lists, move, duplicate, indent, separators, tables.
import { Fragment, NodeRange, Slice } from "prosemirror-model";
import { dropPoint } from "prosemirror-transform";
import { EditorState, NodeSelection, Selection, TextSelection } from "prosemirror-state";
import { autoJoin, lift, setBlockType, wrapIn } from "prosemirror-commands";
import { liftListItem, sinkListItem, splitListItem, wrapInList } from "prosemirror-schema-list";
import { BlockSelection, textInside } from "./blockselection.js";
import { newBlockId } from "./ids.js";
import { schema } from "./schema.js";

const N = schema.nodes;
export const LISTS = { bullet: ["bulletList", "listItem"], ordered: ["orderedList", "listItem"], task: ["taskList", "taskItem"], toggle: ["toggleList", "toggleItem"] };
const ITEMS = new Set(["listItem", "taskItem", "toggleItem"]);
const LIST_NAMES = Object.values(LISTS).map(([l]) => l);
const WRAPPERS = new Set(["blockquote", "callout"]);
const MAX_INDENT = 6;

export const isItem = (node) => ITEMS.has(node.type.name);
export const isList = (node) => LIST_NAMES.includes(node.type.name);

/** Runs several commands as one transaction (one undo step); commands that do not apply are skipped. */
export function chain(state, commands) {
  const tr = state.tr;
  let current = EditorState.create({ doc: state.doc, selection: state.selection });
  for (const command of commands) {
    let made = null;
    command(current, (t) => { made = t; });
    if (!made) continue;
    made.steps.forEach((s) => tr.step(s));
    current = current.apply(made);
  }
  return tr.setSelection(Selection.fromJSON(tr.doc, current.selection.toJSON()));
}

/** Text commands also work on whole selected blocks. */
const onText = (command) => (state, dispatch) => {
  if (!(state.selection instanceof BlockSelection)) return command(state, dispatch);
  const inside = textInside(state.doc, state.selection);
  return !!inside && command(EditorState.create({ doc: state.doc, selection: inside }), dispatch && ((made) => {
    const tr = state.tr;
    made.steps.forEach((s) => tr.step(s));
    dispatch(tr.setSelection(Selection.fromJSON(tr.doc, made.selection.toJSON())));
  }));
};

const composed = (commands) => (state, dispatch) => {
  const tr = chain(state, typeof commands === "function" ? commands(state) : commands);
  if (!tr.docChanged) return false;
  dispatch?.(tr.scrollIntoView());
  return true;
};

/** The list item whose first paragraph holds the cursor: { item, list, depth }. */
export function itemAt($pos) {
  const d = $pos.depth - 1;
  return d > 1 && isItem($pos.node(d)) && $pos.index(d) === 0 ? { item: $pos.node(d), list: $pos.node(d - 1), depth: d } : null;
}

export function currentBlock(selection) {
  if (selection.node?.isBlock) return { node: selection.node, item: null, wrapper: null };
  const { $from } = selection;
  let wrapper = null;
  for (let d = $from.depth; d > 0 && !wrapper; d--) if (WRAPPERS.has($from.node(d).type.name)) wrapper = $from.node(d);
  return { node: $from.parent, item: itemAt($from), wrapper };
}

/** Take the block out of its list, quote or callout, one level per step until it stands alone. */
const liftOut = (state, dispatch) => {
  const { $from } = state.selection;
  const at = itemAt($from);
  if (at) return liftListItem(at.item.type)(state, dispatch);
  return $from.depth > 1 && WRAPPERS.has($from.node($from.depth - 1).type.name) ? lift(state, dispatch) : false;
};
const standAlone = Array(MAX_INDENT + 2).fill(liftOut);

export const setText = (type, attrs) => onText(composed([...standAlone, setBlockType(N[type], attrs)]));

export function setWrapper(type, attrs) {
  return onText((state, dispatch) => {
    const inside = currentBlock(state.selection).wrapper?.type.name === type;
    return composed([...standAlone, setBlockType(N.paragraph), ...(inside ? [] : [wrapIn(N[type], attrs)])])(state, dispatch);
  });
}

/** Change the kind of the selected items only: the list is split around them. */
function convertItems(kind) {
  const [listName, itemName] = LISTS[kind];
  return (state, dispatch) => {
    const { $from, $to } = state.selection;
    const at = itemAt($from);
    const range = $from.blockRange($to, (n) => isList(n) && n === at?.list);
    if (!at || !range) return false;
    const { list } = at;
    const start = range.$from.before(range.depth);
    const keep = (from, to) => (to > from ? [list.type.create(from ? { ...list.attrs, id: null, start: null } : list.attrs, list.content.cutByIndex(from, to))] : []);
    const items = [];
    for (let i = range.startIndex; i < range.endIndex; i++) {
      const old = list.child(i);
      items.push(N[itemName].create({ ...pick(old.attrs), ...(kind === "task" ? { checked: false } : {}) }, old.content));
    }
    const before = keep(0, range.startIndex);
    const converted = N[listName].create({ id: before.length ? null : list.attrs.id }, items);
    const tr = state.tr.replaceWith(start, start + list.nodeSize, [...before, converted, ...keep(range.endIndex, list.childCount)]);
    const shift = before.length ? 2 : 0;
    dispatch?.(tr.setSelection(TextSelection.create(tr.doc, state.selection.anchor + shift, state.selection.head + shift)));
    return true;
  };
}
const pick = ({ id, blockColor, decoration, textAlign, font, _x }) => ({ id, blockColor, decoration, textAlign, font, _x });

export function toggleList(kind) {
  const [listName, itemName] = LISTS[kind];
  return onText(autoJoin((state, dispatch) => {
    const at = itemAt(state.selection.$from);
    if (at?.list.type.name === listName) return liftListItem(N[itemName])(state, dispatch);
    if (at) return convertItems(kind)(state, dispatch);
    return composed([...standAlone, setBlockType(N.paragraph), wrapInList(N[listName])])(state, dispatch);
  }, LIST_NAMES));
}

export const indent = onText((state, dispatch) => {
  const at = itemAt(state.selection.$from);
  if (!at) return false;
  const depth = Array.from({ length: at.depth }, (_, d) => state.selection.$from.node(d)).filter(isList).length;
  return depth <= MAX_INDENT && sinkListItem(at.item.type)(state, dispatch);
});

export const outdent = onText((state, dispatch) => {
  const at = itemAt(state.selection.$from);
  return at ? liftListItem(at.item.type)(state, dispatch) : false;
});

/** Enter inside a list: new item, or leave the list from an empty one. A closed toggle keeps its children. */
export function enterInList(state, dispatch) {
  const { $from, empty } = state.selection;
  const at = itemAt($from);
  if (!at) return false;
  if (!$from.parent.content.size && at.item.childCount === 1) return liftListItem(at.item.type)(state, dispatch);
  if (at.item.type === N.toggleItem && at.item.attrs.open === false && empty) {
    const tail = $from.parent.content.cut($from.parentOffset);
    const after = $from.after(at.depth);
    const tr = state.tr.insert(after, N.toggleItem.create({ open: true }, N.paragraph.create(null, tail)));
    if (tail.size) tr.delete($from.pos, $from.end());
    dispatch?.(tr.setSelection(TextSelection.near(tr.doc.resolve(tr.mapping.map(after, -1) + 2))).scrollIntoView());
    return true;
  }
  return splitListItem(at.item.type, at.item.type === N.taskItem ? { checked: false } : undefined)(state, dispatch);
}

/** Backspace at the start of a block first removes its list, style or quote, then joins with the block above. */
export function backspaceAtStart(state, dispatch) {
  const { $from, empty } = state.selection;
  if (!empty || $from.parentOffset > 0 || !$from.parent.isTextblock || $from.parent.type === N.tableCell) return false;
  if (itemAt($from)) return outdent(state, dispatch);
  const { type, attrs } = $from.parent;
  if (type !== N.paragraph || attrs.variant) return setBlockType(N.paragraph, { id: attrs.id })(state, dispatch);
  return $from.depth > 1 && WRAPPERS.has($from.node($from.depth - 1).type.name) && $from.index($from.depth - 1) === 0 ? lift(state, dispatch) : false;
}

/** The selected blocks as siblings: list items count as blocks, table cells as their table. */
export function unitRange(selection) {
  const { $from, $to } = selection;
  if (selection instanceof BlockSelection) return new NodeRange($from, $to, $from.depth);
  if (selection instanceof NodeSelection && $from.depth === 0) return new NodeRange($from, $to, 0);
  let range = $from.blockRange($to) ?? new NodeRange($from, $to, 0);
  const up = () => { range = new NodeRange($from, $to, range.depth - 1); };
  while (range.depth > 0 && ["table", "tableRow"].includes(range.parent.type.name)) up();
  if (range.depth > 0 && range.parent.type.name === "tableCell") while (range.depth > 0 && range.parent.type.name.startsWith("table")) up();
  if (range.depth > 0 && isItem(range.parent) && range.startIndex === 0) up();
  return range;
}

function replant(state, tr, from, delta) {
  const { selection } = state;
  if (selection instanceof BlockSelection) return tr.setSelection(new BlockSelection(tr.doc, selection.anchorBlock + delta, selection.headBlock + delta));
  if (selection instanceof NodeSelection) return tr.setSelection(NodeSelection.create(tr.doc, selection.from + delta));
  return tr.setSelection(TextSelection.create(tr.doc, selection.anchor + delta, selection.head + delta));
}

/** Items at the edge of their list leave it as a list of their own on the other side of the neighbouring block. */
function moveOutOfList(state, dispatch, range, dir) {
  const { parent: list, depth, $from } = range;
  if (!isList(list)) return false;
  const start = $from.before(depth), end = start + list.nodeSize;
  const neighbour = dir < 0 ? state.doc.resolve(start).nodeBefore : state.doc.resolve(end).nodeAfter;
  if (!neighbour) return false;
  const whole = range.startIndex === 0 && range.endIndex === list.childCount;
  const moved = list.type.create({ ...list.attrs, id: whole ? list.attrs.id : null }, state.doc.slice(range.start, range.end).content);
  const tr = state.tr;
  if (whole) tr.delete(start, end); else tr.delete(range.start, range.end);
  const target = dir < 0 ? start - neighbour.nodeSize : tr.mapping.map(end) + neighbour.nodeSize;
  tr.insert(target, moved);
  dispatch?.(replant(state, tr, range.start, target + 1 - range.start).scrollIntoView());
  return true;
}

export const moveBlocks = (dir) => (state, dispatch) => {
  const range = unitRange(state.selection);
  const { parent, startIndex, endIndex, start, end } = range;
  const next = dir < 0 ? startIndex - 1 : endIndex;
  if (next < 0 || next >= parent.childCount) return moveOutOfList(state, dispatch, range, dir);
  const size = parent.child(next).nodeSize;
  const moved = state.doc.slice(start, end).content;
  const target = dir < 0 ? start - size : start + size;
  dispatch?.(replant(state, state.tr.delete(start, end).insert(target, moved), start, target - start).scrollIntoView());
  return true;
};

export const moveToEdge = (dir) => (state, dispatch) => {
  const range = unitRange(state.selection);
  const inList = isList(range.parent);
  const content = state.doc.slice(range.start, range.end).content;
  const moved = inList ? Fragment.from(range.parent.type.create({ ...range.parent.attrs, id: null }, content)) : content;
  if (!inList && range.depth > 0) return false;
  const whole = inList && range.startIndex === 0 && range.endIndex === range.parent.childCount;
  const from = whole ? range.start - 1 : range.start, to = whole ? range.end + 1 : range.end;
  const tr = state.tr.delete(from, to);
  const at = dir < 0 ? 0 : tr.doc.content.size;
  tr.insert(at, moved);
  dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(at + 1))).scrollIntoView());
  return true;
};

const freshIds = (fragment) => {
  const out = [];
  fragment.forEach((n) => out.push(n.isText || !("id" in n.attrs) ? n : n.type.create({ ...n.attrs, id: newBlockId() }, freshIds(n.content), n.marks)));
  return Fragment.from(out);
};

/** Moves the block at `from` to the block boundary `to`, as one undo step. */
export const dropBlock = (from, to) => (state, dispatch) => {
  const node = state.doc.nodeAt(from);
  if (!node) return false;
  if (to >= from && to <= from + node.nodeSize) return true; // dropped where it was
  const slice = new Slice(Fragment.from(node), 0, 0);
  const tr = state.tr.deleteRange(from, from + node.nodeSize);
  const point = dropPoint(tr.doc, tr.mapping.map(to, to > from ? -1 : 1), slice);
  if (point === null) return false;
  tr.replaceRange(point, point, slice);
  const placed = tr.doc.nodeAt(point);
  if (placed && NodeSelection.isSelectable(placed)) tr.setSelection(NodeSelection.create(tr.doc, point));
  dispatch?.(tr);
  return true;
};

export function duplicateBlocks(state, dispatch) {
  const { start, end } = unitRange(state.selection);
  const tr = state.tr.insert(end, freshIds(state.doc.slice(start, end).content));
  dispatch?.(replant(state, tr, start, end - start).scrollIntoView());
  return true;
}

export function deleteBlocks(state, dispatch) {
  const range = unitRange(state.selection);
  const whole = isList(range.parent) && range.startIndex === 0 && range.endIndex === range.parent.childCount;
  const tr = whole ? state.tr.delete(range.start - 1, range.end + 1) : state.tr.delete(range.start, range.end);
  if (!tr.doc.childCount) tr.insert(0, N.paragraph.create());
  dispatch?.(tr.setSelection(Selection.near(tr.doc.resolve(Math.min(range.start, tr.doc.content.size)), -1)).scrollIntoView());
  return true;
}

/** Set attributes on every selected block (colour, decoration, font, alignment); null removes one. */
export const setBlockAttrs = (attrs) => (state, dispatch) => {
  const tr = state.tr;
  const { from, to } = state.selection;
  state.doc.nodesBetween(from, to, (node, pos) => {
    const isTarget = node.isTextblock || (node.isAtom && node.isBlock);
    if (isTarget && node.type !== N.unknownBlock && node.type !== N.tableCell) tr.setNodeMarkup(pos, null, { ...node.attrs, ...attrs });
    return !isTarget;
  });
  if (!tr.docChanged) return false;
  dispatch?.(restore(state, tr));
  return true;
};
const restore = (state, tr) => (state.selection instanceof BlockSelection ? replant(state, tr, 0, 0) : state.selection instanceof NodeSelection ? tr.setSelection(NodeSelection.create(tr.doc, state.selection.from)) : tr);

/** Insert a block after the current one, or in place of an empty paragraph, with a line to go on writing. */
export const insertBlock = (node, { select = false } = {}) => (state, dispatch) => {
  const { $from } = state.selection;
  const empty = $from.parent.type === N.paragraph && !$from.parent.content.size;
  const at = itemAt($from);
  const tr = state.tr;
  let pos;
  if (empty && !at) { pos = $from.before(); tr.replaceWith(pos, $from.after(), node); }
  else { pos = $from.depth ? $from.after(1) : state.selection.to; tr.insert(pos, node); }
  const after = pos + node.nodeSize;
  const cell = node.type === N.table;
  if (!select && !cell && !tr.doc.resolve(after).nodeAfter?.isTextblock) tr.insert(after, N.paragraph.create());
  const selection = select ? NodeSelection.create(tr.doc, pos) : Selection.near(tr.doc.resolve(cell ? pos + 1 : after), 1);
  dispatch?.(tr.setSelection(selection).scrollIntoView());
  return true;
};

export const makeTable = (rows = 3, cols = 3) => N.table.create(null, Array.from({ length: rows }, () => N.tableRow.create(null, Array.from({ length: cols }, () => N.tableCell.create()))));

export function tableAt(selection) {
  const { $from } = selection;
  for (let d = $from.depth; d > 1; d--) {
    if ($from.node(d).type === N.tableCell) return { table: $from.node(d - 2), pos: $from.before(d - 2), row: $from.index(d - 2), col: $from.index(d - 1) };
  }
  return null;
}

/** Rebuild the table from its rows and put the cursor in the given cell. */
function withRows(state, dispatch, t, rows, row, col) {
  if (!rows.length || !rows[0].length) {
    const only = state.doc.childCount === 1; // a page always keeps a line to type on
    dispatch?.(only ? state.tr.replaceWith(0, state.doc.content.size, N.paragraph.create()) : state.tr.delete(t.pos, t.pos + t.table.nodeSize));
    return true;
  }
  const old = (i) => (i < t.table.childCount ? t.table.child(i).attrs : null);
  const table = N.table.create(t.table.attrs, rows.map((cells, i) => N.tableRow.create(cells.rowAttrs ?? old(i), cells)));
  const tr = state.tr.replaceWith(t.pos, t.pos + t.table.nodeSize, table);
  let pos = t.pos + 1;
  const r = Math.min(row, rows.length - 1), c = Math.min(col, rows[r].length - 1);
  for (let i = 0; i < r; i++) pos += table.child(i).nodeSize;
  pos += 1;
  for (let i = 0; i < c; i++) pos += table.child(r).child(i).nodeSize;
  dispatch?.(tr.setSelection(TextSelection.create(tr.doc, pos + 1)).scrollIntoView());
  return true;
}
const rowsOf = (table) => {
  const width = Math.max(...table.children.map((r) => r.childCount));
  return table.children.map((r) => Object.assign(Array.from({ length: width }, (_, i) => r.maybeChild(i) ?? N.tableCell.create()), { rowAttrs: r.attrs }));
};

export const tableEdit = (what) => (state, dispatch) => {
  const t = tableAt(state.selection);
  if (!t) return false;
  const rows = rowsOf(t.table);
  const blankRow = () => rows[0].map(() => N.tableCell.create());
  const spliced = (list, i, remove, ...add) => Object.assign([...list.slice(0, i), ...add, ...list.slice(i + remove)], { rowAttrs: list.rowAttrs });
  const swapped = (list, i, j) => Object.assign(list.map((x, k) => (k === i ? list[j] : k === j ? list[i] : x)), { rowAttrs: list.rowAttrs });
  const moveRow = (to) => (to < 0 || to >= rows.length ? false : withRows(state, dispatch, t, swapped(rows, t.row, to), to, t.col));
  const moveCol = (to) => (to < 0 || to >= rows[0].length ? false : withRows(state, dispatch, t, rows.map((r) => swapped(r, t.col, to)), t.row, to));
  switch (what) {
    case "rowUp": return moveRow(t.row - 1);
    case "rowDown": return moveRow(t.row + 1);
    case "colPrev": return moveCol(t.col - 1);
    case "colNext": return moveCol(t.col + 1);
    case "rowAbove": return withRows(state, dispatch, t, spliced(rows, t.row, 0, Object.assign(blankRow(), { rowAttrs: {} })), t.row, t.col);
    case "rowBelow": return withRows(state, dispatch, t, spliced(rows, t.row + 1, 0, Object.assign(blankRow(), { rowAttrs: {} })), t.row + 1, t.col);
    case "colLeft": return withRows(state, dispatch, t, rows.map((r) => spliced(r, t.col, 0, N.tableCell.create())), t.row, t.col);
    case "colRight": return withRows(state, dispatch, t, rows.map((r) => spliced(r, t.col + 1, 0, N.tableCell.create())), t.row, t.col + 1);
    case "deleteRow": return withRows(state, dispatch, t, spliced(rows, t.row, 1), t.row, t.col);
    case "deleteCol": return withRows(state, dispatch, t, rows.map((r) => spliced(r, t.col, 1)), t.row, t.col);
    default: return withRows(state, dispatch, t, [], 0, 0);
  }
};

/** Tab and Shift+Tab between cells; Tab in the last cell adds a row. */
export const nextCell = (dir) => (state, dispatch) => {
  const t = tableAt(state.selection);
  if (!t) return false;
  const width = t.table.child(t.row).childCount;
  const i = t.row * width + t.col + dir;
  if (i < 0) return true;
  if (i >= t.table.childCount * width) return withRows(state, dispatch, t, [...rowsOf(t.table), Object.assign(rowsOf(t.table)[0].map(() => N.tableCell.create()), { rowAttrs: {} })], t.row + 1, 0);
  let pos = t.pos + 1;
  for (let r = 0; r < Math.floor(i / width); r++) pos += t.table.child(r).nodeSize;
  pos += 1;
  for (let c = 0; c < i % width; c++) pos += t.table.child(Math.floor(i / width)).child(c).nodeSize;
  dispatch?.(state.tr.setSelection(TextSelection.create(state.doc, pos + 1, pos + 1 + state.doc.nodeAt(pos).content.size)).scrollIntoView());
  return true;
};
