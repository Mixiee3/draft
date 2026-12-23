// Whole blocks as a selection: Esc starts it, arrows step through blocks, Shift+arrows extend it.
import { Plugin, Selection, SelectionRange, TextSelection } from "prosemirror-state";
import { Decoration, DecorationSet } from "prosemirror-view";

const ITEMS = new Set(["listItem", "taskItem", "toggleItem"]);
const LISTS = new Set(["bulletList", "orderedList", "taskList", "toggleList"]);

/** `anchor` and `head` are the positions right before the first and last chosen block; both share a parent. */
export class BlockSelection extends Selection {
  constructor(doc, anchor, head = anchor) {
    const [low, high] = anchor <= head ? [anchor, head] : [head, anchor];
    const $from = doc.resolve(low), $to = doc.resolve(high + doc.nodeAt(high).nodeSize);
    super(anchor <= head ? $from : $to, anchor <= head ? $to : $from, [new SelectionRange($from, $to)]);
    this.anchorBlock = anchor;
    this.headBlock = head;
  }
  /** The block, when only one is chosen. */
  get node() { return this.anchorBlock === this.headBlock ? this.$from.nodeAfter : null; }
  get count() { return this.$to.index() - this.$from.index(); }
  map(doc, mapping) {
    const [a, h] = [this.anchorBlock, this.headBlock].map((p) => mapping.mapResult(p, 1));
    return a.deleted || h.deleted ? Selection.near(doc.resolve(Math.min(a.pos, doc.content.size))) : (blocksAt(doc, a.pos, h.pos) ?? Selection.near(doc.resolve(a.pos)));
  }
  eq(other) { return other instanceof BlockSelection && other.anchorBlock === this.anchorBlock && other.headBlock === this.headBlock; }
  toJSON() { return { type: "blocks", anchor: this.anchorBlock, head: this.headBlock }; }
  static fromJSON(doc, json) { return new BlockSelection(doc, json.anchor, json.head); }
  getBookmark() { return new BlockBookmark(this.anchorBlock, this.headBlock); }
}
Selection.jsonID("blocks", BlockSelection);
BlockSelection.prototype.visible = false;

class BlockBookmark {
  constructor(anchor, head) { this.anchor = anchor; this.head = head; }
  map(mapping) { return new BlockBookmark(mapping.map(this.anchor, 1), mapping.map(this.head, 1)); }
  resolve(doc) { return blocksAt(doc, this.anchor, this.head) ?? Selection.near(doc.resolve(Math.min(this.anchor, doc.content.size))); }
}

export function blocksAt(doc, anchor, head = anchor) {
  if (Math.max(anchor, head) > doc.content.size) return null;
  const $a = doc.resolve(anchor), $h = doc.resolve(head);
  const ok = $a.nodeAfter?.isBlock && $h.nodeAfter?.isBlock && $a.depth === $h.depth && $a.start() === $h.start();
  return ok ? new BlockSelection(doc, anchor, head) : null;
}

/** The text inside the chosen blocks, for commands that work on text. */
export function textInside(doc, selection) {
  const first = Selection.findFrom(doc.resolve(selection.from), 1, true), last = Selection.findFrom(doc.resolve(selection.to), -1, true);
  return first && last && first.from <= last.to && first.from >= selection.from && last.to <= selection.to ? TextSelection.create(doc, first.from, last.to) : null;
}

/** Every block that can be stepped to: list items one by one, everything else as a whole. */
function units(doc) {
  const out = [];
  doc.descendants((node, pos) => {
    if (LISTS.has(node.type.name)) return true;
    const isUnit = ITEMS.has(node.type.name) || doc.resolve(pos).depth === 0;
    if (isUnit) out.push(pos);
    return isUnit && ITEMS.has(node.type.name) && node.attrs.open !== false;
  });
  return out;
}

export const stepBlocks = (dir, extend) => (state, dispatch) => {
  const { selection, doc } = state;
  if (!(selection instanceof BlockSelection)) return false;
  let { anchorBlock: anchor, headBlock: head } = selection;
  if (!extend) {
    const all = units(doc), at = all.indexOf(head);
    head = all[at + dir] ?? head;
    anchor = head;
  } else {
    const $head = doc.resolve(head), sibling = $head.index() + dir;
    if (sibling >= 0 && sibling < $head.parent.childCount) head += dir < 0 ? -$head.nodeBefore.nodeSize : $head.nodeAfter.nodeSize;
    else if ($head.depth) { head = $head.before(); anchor = head; } // past the end of a list: the whole list, then what follows it
  }
  dispatch?.(state.tr.setSelection(new BlockSelection(doc, anchor, head)).scrollIntoView());
  return true;
};

/** Back to text: the cursor goes to the end of the last chosen block. */
export const leaveBlocks = (state, dispatch) => {
  if (!(state.selection instanceof BlockSelection)) return false;
  dispatch?.(state.tr.setSelection(Selection.near(state.doc.resolve(state.selection.to - 1), -1)));
  return true;
};

export const blockSelectionPlugin = () => new Plugin({
  props: {
    // Typing must not replace whole blocks by accident.
    handleTextInput: (view) => view.state.selection instanceof BlockSelection,
    decorations({ doc, selection }) {
      if (!(selection instanceof BlockSelection)) return null;
      const out = [];
      let pos = selection.from;
      for (let i = selection.$from.index(); i < selection.$to.index(); i++) { const { nodeSize } = selection.$from.parent.child(i); out.push(Decoration.node(pos, pos + nodeSize, { class: "block-selected" })); pos += nodeSize; }
      return DecorationSet.create(doc, out);
    },
  },
});
