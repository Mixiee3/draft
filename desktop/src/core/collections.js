// The data of a `collection` block: fields, views and items, where every item is a page (Structure.swift).
// Every function that changes something returns new data.
import { newId } from "./ids.js";

export const FIELD_TYPES = ["text", "number", "select", "multiSelect", "date", "checkbox", "relation", "url"];
export const VIEW_TYPES = ["table", "gallery", "kanban"];
export const CALCULATIONS = ["count", "empty", "filled", "sum", "average", "min", "max", "checked"];
export const FILTER_OPS = [["is", "is"], ["isNot", "is not"], ["contains", "contains"], ["isEmpty", "is empty"], ["isNotEmpty", "is not empty"], ["gt", ">"], ["lt", "<"], ["before", "before"], ["after", "after"], ["checked", "is checked"], ["unchecked", "is unchecked"]];
export const TITLE = "title";
const LISTED = new Set(["select", "multiSelect"]);

export const makeField = (name, type = "text", options) => ({ id: newId("c_"), name, type, ...(LISTED.has(type) ? { options: options ?? [] } : {}) });
export const makeView = (name, type, more = {}) => ({ id: newId("v_"), name, type, sort: [], filters: [], match: "all", calc: {}, ...more });

export function starterCollection(name = "Collection") {
  const status = makeField("Status", "select", ["To do", "Doing", "Done"]), table = makeView("Table", "table");
  return { name, fields: [status, makeField("Date", "date"), makeField("Tags", "multiSelect")], views: [table, makeView("Gallery", "gallery"), makeView("Board", "kanban", { groupBy: status.id })], activeView: table.id, items: [] };
}

export function collectionOf(node) {
  const d = node?.attrs?.data;
  return node?.type === "collection" || node?.type?.name === "collection" ? (d && Array.isArray(d.fields) && Array.isArray(d.items) ? d : null) : null;
}

export const activeViewOf = (c) => c.views?.find((v) => v.id === c.activeView) ?? c.views?.[0] ?? { id: "", name: "Table", type: "table" };
export const fieldOf = (c, id) => c.fields.find((f) => f.id === id) ?? null;
export const visibleFields = (c, view) => (view.visible ?? c.fields.map((f) => f.id)).map((id) => fieldOf(c, id)).filter(Boolean);

/* ---------- Values ---------- */

const listOf = (v) => (Array.isArray(v) ? v.filter((x) => typeof x === "string") : []);
const number = (s) => { const n = Number.parseFloat(String(s).replace(",", ".")); return Number.isFinite(n) ? n : null; };

export function display(c, item, fieldId, title) {
  if (fieldId === TITLE) return title(item.docId);
  const field = fieldOf(c, fieldId), v = item.values?.[fieldId];
  if (!field) return "";
  if (field.type === "checkbox") return v === true ? "Yes" : "No";
  if (v == null) return "";
  if (field.type === "relation") return listOf(v).map(title).join("; ");
  if (field.type === "multiSelect") return listOf(v).join("; ");
  return typeof v === "string" || typeof v === "number" ? String(v) : "";
}

/* ---------- Filter, sort, group, calculate ---------- */

const folded = (s) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

function matches(c, item, rule, title) {
  const text = display(c, item, rule.field, title), value = rule.value ?? "", raw = item.values?.[rule.field];
  const isBox = fieldOf(c, rule.field)?.type === "checkbox", is = () => text.toLowerCase() === value.toLowerCase() || listOf(raw).includes(value);
  switch (rule.op) {
    case "is": return is();
    case "isNot": return !is();
    case "contains": return folded(text).includes(folded(value));
    case "isEmpty": return isBox ? raw !== true : !text;
    case "isNotEmpty": return isBox ? raw === true : !!text;
    case "gt": return (number(text) ?? -Infinity) > (number(value) ?? Infinity);
    case "lt": return (number(text) ?? Infinity) < (number(value) ?? -Infinity);
    case "before": return !!text && text < value;
    case "after": return !!text && text > value;
    case "checked": return raw === true;
    case "unchecked": return raw !== true;
    default: return true;
  }
}

function compare(c, a, b, { field, ascending = true }, title) {
  const type = fieldOf(c, field)?.type, sign = ascending ? 1 : -1;
  if (type === "number" || type === "checkbox") {
    const [x, y] = [a, b].map((it) => { const v = it.values?.[field]; return type === "checkbox" ? Number(v === true) : typeof v === "number" ? v : null; });
    return x === null || y === null ? Number(x === null) - Number(y === null) : (x - y) * sign;
  }
  const [x, y] = [a, b].map((it) => display(c, it, field, title).toLowerCase());
  if (x === y) return 0;
  if (!x || !y) return x ? -1 : 1; // empty values stay last
  return (x < y ? -1 : 1) * sign;
}

export function rowsOf(c, view, title) {
  const rules = view.filters ?? [], sort = view.sort ?? [];
  const test = (it) => (view.match === "any" ? rules.some((r) => matches(c, it, r, title)) : rules.every((r) => matches(c, it, r, title)));
  const rows = rules.length ? c.items.filter(test) : [...c.items];
  return sort.length ? rows.sort((a, b) => sort.reduce((order, rule) => order || compare(c, a, b, rule, title), 0)) : rows;
}

/** Board columns: one per option in order, then "No value" (key null). */
export function groupsOf(c, view, title) {
  const rows = rowsOf(c, view, title), field = fieldOf(c, view.groupBy);
  if (!field) return [{ key: null, items: rows }];
  const text = (it) => display(c, it, field.id, title);
  const extra = field.type === "multiSelect" ? [] : rows.map(text).filter(Boolean);
  const keys = [...new Set([...(field.type === "checkbox" ? ["Yes", "No"] : field.options ?? []), ...extra])];
  return [...keys.map((key) => ({ key, items: rows.filter((it) => text(it) === key || listOf(it.values?.[field.id]).includes(key)) })), { key: null, items: rows.filter((it) => !text(it)) }];
}

const rounded = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(2));
export function calculate(c, kind, field, rows, title) {
  const values = rows.map((r) => r.values?.[field]), texts = rows.map((r) => display(c, r, field, title));
  const nums = values.filter((v) => typeof v === "number"), isBox = fieldOf(c, field)?.type === "checkbox", ticked = values.filter((v) => v === true).length;
  switch (kind) {
    case "count": return String(rows.length);
    case "empty": return String(isBox ? rows.length - ticked : texts.filter((t) => !t).length);
    case "filled": return String(isBox ? ticked : texts.filter(Boolean).length);
    case "sum": return rounded(nums.reduce((a, b) => a + b, 0));
    case "average": return nums.length ? rounded(nums.reduce((a, b) => a + b, 0) / nums.length) : "";
    case "min": case "max": return nums.length ? rounded(nums.reduce((a, b) => Math[kind](a, b))) : "";
    case "checked": return rows.length ? `${Math.round((ticked / rows.length) * 100)}%` : "";
    default: return "";
  }
}

/* ---------- Changes ---------- */

const omit = (obj, key) => Object.fromEntries(Object.entries(obj ?? {}).filter(([k]) => k !== key));
export const patchField = (c, id, patch) => ({ ...c, fields: c.fields.map((f) => (f.id === id ? { ...f, ...patch } : f)) });
export const patchView = (c, id, patch) => ({ ...c, views: c.views.map((v) => (v.id === id ? Object.fromEntries(Object.entries({ ...v, ...patch }).filter(([, x]) => x !== undefined)) : v)) });
export const setValue = (c, itemId, field, value) => ({ ...c, items: c.items.map((it) => (it.id === itemId ? { ...it, values: value == null ? omit(it.values, field) : { ...it.values, [field]: value } } : it)) });

export function removeField(c, id) {
  const clean = (v) => ({ ...v, sort: (v.sort ?? []).filter((s) => s.field !== id), filters: (v.filters ?? []).filter((f) => f.field !== id), calc: omit(v.calc, id), ...(v.visible ? { visible: v.visible.filter((x) => x !== id) } : {}) });
  return { ...c, fields: c.fields.filter((f) => f.id !== id), items: c.items.map((it) => ({ ...it, values: omit(it.values, id) })), views: c.views.map(clean).map((v) => (v.groupBy === id ? omit(v, "groupBy") : v)) };
}

/** The stored value for a board column, or for text typed into a cell; null clears. */
export function valueFor(field, key) {
  if (key == null || key === "") return null;
  if (field.type === "checkbox") return /^(yes|true|1|x)$/i.test(key);
  if (field.type === "number") return number(key);
  return field.type === "multiSelect" || field.type === "relation" ? key.split(";").map((s) => s.trim()).filter(Boolean) : key;
}
export const moveCard = (c, itemId, groupBy, key) => { const f = fieldOf(c, groupBy); return f ? setValue(c, itemId, groupBy, f.type === "checkbox" ? key === "Yes" : f.type === "multiSelect" ? (key == null ? null : [key]) : key) : c; };

/* ---------- CSV and frontmatter ---------- */

const csvField = (s) => (/[,"\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
export function toCSV(c, title) {
  const cell = (it, f) => (f.type === "relation" ? listOf(it.values?.[f.id]).join("; ") : display(c, it, f.id, title));
  return `${[["Name", ...c.fields.map((f) => f.name)], ...c.items.map((it) => [title(it.docId), ...c.fields.map((f) => cell(it, f))])].map((r) => r.map(csvField).join(",")).join("\n")}\n`;
}
export function parseCSV(text) {
  const rows = [];
  let row = [], cell = "", quoted = false;
  const source = text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n");
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (quoted) { if (ch !== '"') cell += ch; else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n") { rows.push([...row, cell]); row = []; cell = ""; }
    else cell += ch;
  }
  return cell || row.length ? [...rows, [...row, cell]] : rows;
}
/** CSV rows as { title, values }; columns are matched to fields by name. */
export function itemsFromCSV(c, text) {
  const [header = [], ...rows] = parseCSV(text);
  const fields = header.map((h, i) => (i ? c.fields.find((f) => f.name === h) : null));
  return rows.filter((r) => r.some(Boolean)).map((r) => ({
    title: r[0] ?? "", values: Object.fromEntries(fields.map((f, i) => [f?.id, f && valueFor(f, r[i] ?? "")]).filter(([id, v]) => id && v != null)),
  }));
}

const yaml = (s) => (!s || /[:#[\]{},"'\n]/.test(s) || s !== s.trim() ? `"${s.replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n")}"` : s);
export function frontmatter(c, item, title) {
  const line = (f) => {
    const v = item.values?.[f.id];
    if (v == null) return [];
    const value = f.type === "multiSelect" || f.type === "relation" ? `[${listOf(v).map((x) => yaml(f.type === "relation" ? title(x) : x)).join(", ")}]` : f.type === "checkbox" ? String(v === true) : f.type === "number" ? String(v) : yaml(display(c, item, f.id, title));
    return [`${yaml(f.name)}: ${value}`];
  };
  return ["---", `collection: ${yaml(c.name ?? "")}`, ...c.fields.flatMap(line), "---", ""].join("\n");
}
