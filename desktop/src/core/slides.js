// Present mode: the document's headings become slides (Slides.swift).
import { nodeText } from "./blocks.js";

const LISTS = new Set(["bulletList", "orderedList", "taskList"]);
const LINES = { blockquote: "quote", callout: "quote", codeBlock: "code", paragraph: "text" };

function listLines(list, depth = 0) {
  return (list.content ?? []).flatMap((item) => {
    const kind = list.type !== "taskList" ? "bullet" : item.attrs?.checked === true ? "done" : "task";
    return (item.content ?? []).flatMap((c) => (LISTS.has(c.type) ? listLines(c, depth + 1) : [{ kind, text: nodeText(c), depth }]));
  });
}

function linesOf(block) {
  if (LISTS.has(block.type)) return listLines(block);
  if (block.type === "heading") return [{ kind: "subheading", text: nodeText(block), depth: 0 }];
  return LINES[block.type] ? [{ kind: LINES[block.type], text: nodeText(block), depth: 0 }] : []; // images, tables and cards stay in the document
}

/** A title slide with what comes before the first heading, then one slide for each heading of level 1 or 2. */
export function slidesOf(root, title) {
  return (root.content ?? []).reduce((slides, block) => {
    if (block.type === "heading" && (block.attrs?.level ?? 1) <= 2) return [...slides, { title: nodeText(block), lines: [] }];
    const last = slides.at(-1);
    return [...slides.slice(0, -1), { ...last, lines: [...last.lines, ...linesOf(block).filter((l) => l.text)] }];
  }, [{ title, lines: [] }]);
}
