// Markdown as you type (EditorController.swift, `markdownTriggers` and `separators`).
// Each rule is its own undo step, so Undo brings back what was typed.
import { closeHistory } from "prosemirror-history";
import { InputRule, inputRules } from "prosemirror-inputrules";
import { TextSelection } from "prosemirror-state";
import { schema } from "./schema.js";
import { chain, insertBlock, itemAt, setText, setWrapper, toggleList } from "./transforms.js";

const { nodes: N, marks: M } = schema;
const DEFAULT_HIGHLIGHT = "#fff3a3";

function blockRule(pattern, commandsFor) {
  return new InputRule(pattern, (state, match, start, end) => {
    const { $from } = state.selection;
    if (![N.paragraph, N.heading].includes($from.parent.type)) return null;
    const commands = commandsFor(match, state);
    if (!commands) return null;
    const tr = chain(state, [(s, d) => { d(s.tr.delete(start, end)); return true; }, ...commands]);
    return closeHistory(tr);
  });
}

const listRule = (pattern, kind, after = []) => blockRule(pattern, (_m, state) => {
  const [list] = { bullet: ["bulletList"], ordered: ["orderedList"], task: ["taskList"], toggle: ["toggleList"] }[kind];
  return itemAt(state.selection.$from)?.list.type.name === list ? null : [toggleList(kind), ...after];
});
const patchItem = (attrs, depth) => (state, dispatch) => {
  const { $from } = state.selection;
  const d = $from.depth - depth;
  if (d < 1) return false;
  dispatch(state.tr.setNodeMarkup($from.before(d), null, { ...$from.node(d).attrs, ...attrs }));
  return true;
};
const separator = (pattern, type, attrs) => blockRule(pattern, (_m, state) => (itemAt(state.selection.$from) ? null : [insertBlock(N[type].create(attrs))]));

/** **bold** and friends: the closing mark was just typed. */
function markRule(pattern, type, attrs = null) {
  return new InputRule(pattern, (state, match, start, end) => {
    const [, lead, inner] = match;
    const from = start + lead.length;
    const width = (match[0].length - lead.length - inner.length) / 2;
    if (!inner.trim() || state.doc.rangeHasMark(from, end, M.code)) return null;
    const mark = M[type].create(attrs);
    const tr = state.tr.delete(from + width + inner.length, end).delete(from, from + width).addMark(from, from + inner.length, mark);
    return closeHistory(tr.setSelection(TextSelection.create(tr.doc, from + inner.length)).removeStoredMark(mark));
  });
}

const linkRule = new InputRule(/(?:^|\s)(https?:\/\/[^\s<>"]+)\s$/, (state, match, start, end) => {
  const from = end - match[1].length;
  if (state.doc.rangeHasMark(from, end, M.link)) return null;
  return state.tr.addMark(from, end, M.link.create({ href: match[1].replace(/[.,;:!?)]+$/, "") })).insertText(" ", end);
});

export const markdownRules = () => inputRules({
  rules: [
    blockRule(/^(#{1,4})\s$/, (m) => [setText("heading", { level: m[1].length })]),
    listRule(/^[-*]\s$/, "bullet"),
    listRule(/^\+\s$/, "toggle", [patchItem({ open: true }, 1)]),
    listRule(/^(?:\[ ?\]|x)\s$/, "task"),
    listRule(/^\[x\]\s$/i, "task", [patchItem({ checked: true }, 1)]),
    blockRule(/^(\d{1,3})\.\s$/, (m, state) => (itemAt(state.selection.$from)?.list.type === N.orderedList ? null
      : [toggleList("ordered"), ...(Number(m[1]) > 1 ? [patchItem({ start: Number(m[1]) }, 2)] : [])])),
    blockRule(/^[>|]\s$/, () => [setWrapper("blockquote")]),
    blockRule(/^```$/, () => [setText("codeBlock")]),
    separator(/^---$/, "horizontalRule"),
    separator(/^=--$/, "horizontalRule", { variant: "strong" }),
    separator(/^\.--$/, "horizontalRule", { variant: "dotted" }),
    separator(/^\.\.-$/, "horizontalRule", { variant: "dots" }),
    separator(/^===$/, "pageBreak"),
    markRule(/(^|[^*])\*\*([^*]+)\*\*$/, "bold"),
    markRule(/(^|[^*])\*([^*\s][^*]*)\*$/, "italic"),
    markRule(/(^|[^~])~~([^~]+)~~$/, "strike"),
    markRule(/(^|[^=])==([^=]+)==$/, "highlight", { color: DEFAULT_HIGHLIGHT }),
    markRule(/(^|[^`])`([^`]+)`$/, "code"),
    linkRule,
  ],
});
