// Reviewed edits on a collection's data (Structure.swift, `CollectionData.applying`). Values are checked against their fields.
import * as C from "../collections.js";
import { newId } from "../ids.js";
import { isObject } from "../json.js";
import { refuse } from "./edits.js";

const fieldNamed = (c, key) => c.fields.find((f) => f.id === key) ?? c.fields.find((f) => f.name.toLowerCase() === String(key).toLowerCase());
const knownField = (c, key) => fieldNamed(c, key) ?? refuse(`The collection has no field “${key}”.`);
const view = (type) => (C.VIEW_TYPES.includes(type) ? type : refuse("A view is a table, gallery or kanban."));

function coerce(field, v) {
  const fail = () => refuse(`“${typeof v === "string" ? v : JSON.stringify(v)}” isn't a valid ${field.type} for “${field.name}”.`), options = field.options ?? [];
  if (v === null) return null;
  switch (field.type) {
    case "number": { const n = typeof v === "string" && v.trim() ? Number(v.replace(",", ".")) : v; return typeof n === "number" && Number.isFinite(n) ? n : fail(); }
    case "checkbox": return typeof v === "boolean" ? v : /^(true|yes)$/i.test(v) ? true : /^(false|no)$/i.test(v) ? false : fail();
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : fail();
    case "select": return typeof v !== "string" ? fail() : options.includes(v) ? v : refuse(`“${v}” isn't an option of “${field.name}” (${options.join(", ")}).`);
    case "multiSelect": case "relation": {
      const list = Array.isArray(v) ? v : typeof v === "string" ? v.split(";").map((s) => s.trim()).filter(Boolean) : fail();
      if (list.some((x) => typeof x !== "string")) fail();
      const bad = field.type === "multiSelect" && options.length ? list.find((x) => !options.includes(x)) : undefined;
      return bad === undefined ? list : refuse(`“${bad}” isn't an option of “${field.name}”.`);
    }
    default: return typeof v === "string" || typeof v === "number" ? String(v) : fail();
  }
}
function jsonObject(text, message) {
  try { const v = JSON.parse(text || "{}"); if (isObject(v)) return v; } catch { /* refused below */ }
  return refuse(message);
}
const values = (c, text) => Object.entries(jsonObject(text, "Values must be a JSON object of field name or ID to value.")).map(([k, v]) => { const f = knownField(c, k); return [f.id, coerce(f, v)]; });
const item = (c, id) => { const i = c.items.findIndex((x) => x.id === id); return i < 0 ? refuse(`Item ${id} isn't in the collection any more.`) : i; };
const field = (c, id) => c.fields.find((f) => f.id === id) ?? refuse(`Field ${id} isn't in the collection any more.`);
function fieldName(c, text, except) {
  const name = (text ?? "").trim(), same = fieldNamed(c, name);
  if (!name || name.length > 80) refuse("A field needs a name of 1–80 characters.");
  if ((same && same.id !== except) || name.toLowerCase() === C.TITLE) refuse(`The collection already has a field “${name}”.`);
  return name;
}

function setView(c, e) {
  const old = c.views.find((v) => v.id === e.target) ?? refuse(`View ${e.target} isn't in the collection any more.`);
  const spec = jsonObject(e.value, "View settings must be a JSON object."), id = (key) => (key === C.TITLE ? key : knownField(c, key ?? "").id), ops = C.FILTER_OPS.map(([op]) => op);
  const list = (key, make) => (Array.isArray(spec[key]) ? { [key]: spec[key].map(make) } : {});
  const next = {
    ...old, ...(typeof spec.name === "string" && spec.name.trim() ? { name: spec.name } : {}), ...(spec.type === undefined ? {} : { type: view(spec.type) }),
    ...list("sort", (s) => ({ field: id(s?.field), ascending: s?.ascending !== false })),
    ...list("filters", (f) => ({ id: newId("r_"), field: id(f?.field), op: ops.includes(f?.op) ? f.op : refuse(`Filter op must be one of ${ops.join(", ")}.`), ...(f.value == null ? {} : { value: String(f.value) }) })),
    ...(spec.match === undefined ? {} : { match: ["all", "any"].includes(spec.match) ? spec.match : refuse("match is all or any.") }),
    ...(spec.groupBy === undefined ? {} : { groupBy: spec.groupBy === null ? undefined : id(spec.groupBy) }), ...list("visible", id),
  };
  if (next.type === "kanban" && c.fields.find((f) => f.id === next.groupBy)?.type !== "select") refuse("A kanban view groups by a select field.");
  return C.patchView(c, e.target, next);
}

/** New items get `newPage(title)` as their page id. */
export function applyCollectionEdit(e, c, newPage) {
  const items = (list) => ({ ...c, items: list });
  switch (e.action) {
    case "collection_add_item": { const v = values(c, e.value).filter(([, x]) => x !== null); return items([...c.items, { id: newId("i_"), docId: newPage(e.text ?? ""), values: Object.fromEntries(v) }]); }
    case "collection_update_item": item(c, e.target); return values(c, e.value).reduce((d, [id, v]) => C.setValue(d, e.target, id, v), c);
    case "collection_delete_item": return items(c.items.toSpliced(item(c, e.target), 1));
    case "collection_move_item": {
      const from = item(c, e.target);
      if (from === item(c, e.value)) refuse("An item can't move next to itself.");
      const rest = c.items.toSpliced(from, 1);
      return items(rest.toSpliced(rest.findIndex((x) => x.id === e.value) + (e.position === "before" ? 0 : 1), 0, c.items[from]));
    }
    case "collection_add_field": {
      const type = e.value ?? "text", name = fieldName(c, e.text);
      if (!C.FIELD_TYPES.includes(type)) refuse(`Field type must be one of ${C.FIELD_TYPES.join(", ")}.`);
      return { ...c, fields: [...c.fields, C.makeField(name, type, (e.expectedText ?? "").split("|").map((s) => s.trim()).filter(Boolean))] };
    }
    case "collection_rename_field": field(c, e.target); return C.patchField(c, e.target, { name: fieldName(c, e.text, e.target) });
    case "collection_delete_field": field(c, e.target); return C.removeField(c, e.target);
    case "collection_add_view": {
      const type = view(e.value ?? "table"), group = c.fields.find((f) => f.type === "select")?.id;
      return { ...c, views: [...c.views, C.makeView(e.text || type[0].toUpperCase() + type.slice(1), type, type === "kanban" && group ? { groupBy: group } : {})] };
    }
    case "collection_set_view": return setView(c, e);
    default: return refuse(`${e.action} isn't a collection edit.`);
  }
}
