// One reviewed edit on a table block (Structure.swift, `Tables.applying`). Rows are named by their id and columns by
// any cell in them, so an edit cannot land on the wrong cell after other changes.
import { nodeText } from "../blocks.js";
import { newId } from "../ids.js";
import { parseInline } from "../mdparse.js";
import { refuse } from "./edits.js";

const cell = (text = "") => { const content = text ? parseInline(text) : []; return { type: "tableCell", attrs: { id: newId("b_") }, ...(content.length ? { content } : {}) }; };
const texts = (e) => (e.text ?? "").split("|").map((s) => s.trim());
const move = (list, from, to) => list.toSpliced(from, 1).toSpliced(to, 0, list[from]);

export function applyTableEdit(e, table) {
  const rows = table.content ?? [], width = Math.max(0, ...rows.map((r) => r.content?.length ?? 0)), after = e.position !== "before" ? 1 : 0;
  const cells = (r) => Array.from({ length: width }, (_, i) => r.content?.[i] ?? cell());
  const row = (id) => { const i = rows.findIndex((r) => r.attrs?.id === id); return i < 0 ? refuse(`Row ${id} isn't in this table any more.`) : i; };
  const column = (id) => { for (const r of rows) { const i = (r.content ?? []).findIndex((c) => c.attrs?.id === id); if (i >= 0) return i; } return refuse(`Cell ${id} isn't in this table any more.`); };
  const withRows = (content) => ({ ...table, content });
  const eachRow = (change) => withRows(rows.map((r, i) => ({ ...r, content: change(cells(r), i) })));
  const between = (from, anchor, what) => { if (from === anchor) refuse(`A ${what} can't move next to itself.`); const to = anchor + after; return from < to ? to - 1 : to; };
  switch (e.action) {
    case "table_set_cell": {
      const c = column(e.target), r = rows.findIndex((x) => x.content?.[c]?.attrs?.id === e.target), old = rows[r].content[c];
      if (e.expectedText !== undefined && nodeText(old) !== e.expectedText) refuse(`Cell ${e.target} changed since it was read. Read the table again.`);
      return withRows(rows.with(r, { ...rows[r], content: rows[r].content.with(c, { ...cell(e.text), attrs: old.attrs }) }));
    }
    case "table_insert_row": { const t = texts(e); return withRows(rows.toSpliced(row(e.target) + after, 0, { type: "tableRow", attrs: { id: newId("b_") }, content: Array.from({ length: width }, (_, i) => cell(t[i])) })); }
    case "table_delete_row": { const i = row(e.target); return rows.length > 1 ? withRows(rows.toSpliced(i, 1)) : refuse("A table keeps at least one row."); }
    case "table_move_row": { const from = row(e.target); return withRows(move(rows, from, between(from, row(e.value), "row"))); }
    case "table_insert_column": { const at = column(e.target) + after, t = texts(e); return eachRow((list, i) => list.toSpliced(at, 0, cell(t[i]))); }
    case "table_delete_column": { const at = column(e.target); return width > 1 ? eachRow((list) => list.toSpliced(at, 1)) : refuse("A table keeps at least one column."); }
    case "table_move_column": { const from = column(e.target), to = between(from, column(e.value), "column"); return eachRow((list) => move(list, from, to)); }
    default: return refuse(`${e.action} isn't a table edit.`);
  }
}
