// Collections against the rules of Draft for macOS (Structure.swift): values, filters, sorting, boards, CSV.
import assert from "node:assert/strict";
import { test } from "node:test";
import * as C from "../src/core/collections.js";

const titles = { p1: "Alpha", p2: "beta", p3: "Čeština" };
const title = (id) => titles[id] ?? "Untitled";
const fields = [
  { id: "st", name: "Status", type: "select", options: ["To do", "Done"] }, { id: "n", name: "Cost", type: "number" }, { id: "ok", name: "Paid", type: "checkbox" },
  { id: "tag", name: "Tags", type: "multiSelect", options: ["a", "b"] }, { id: "d", name: "Date", type: "date" }, { id: "rel", name: "Link", type: "relation" },
];
const items = [
  { id: "1", docId: "p1", values: { st: "Done", n: 10, ok: true, tag: ["a", "b"], d: "2026-03-01", rel: ["p2"] } },
  { id: "2", docId: "p2", values: { st: "To do", n: 2.5, d: "2026-01-01" } }, { id: "3", docId: "p3", values: { st: "Later" } },
];
const views = [{ id: "v", name: "Table", type: "table", sort: [], filters: [], match: "all", calc: {} }];
const data = { name: "Things", fields, items, views, activeView: "v" };
const ids = (view) => C.rowsOf(data, { ...views[0], ...view }, title).map((i) => i.id).join("");
const filter = (field, op, value) => ids({ filters: [{ field, op, value }] });

test("a new collection has the fields and views of the Mac app", () => {
  const c = C.starterCollection("Books");
  assert.deepEqual(c.fields.map((f) => [f.name, f.type]), [["Status", "select"], ["Date", "date"], ["Tags", "multiSelect"]]);
  assert.deepEqual(c.fields[0].options, ["To do", "Doing", "Done"]);
  assert.deepEqual(c.views.map((v) => v.type), ["table", "gallery", "kanban"]);
  assert.equal(c.views[2].groupBy, c.fields[0].id);
  assert.equal(C.activeViewOf(c), c.views[0]);
});

test("values are shown as text", () => {
  assert.deepEqual(["title", "tag", "ok", "rel", "n", "nope"].map((f) => C.display(data, items[0], f, title)), ["Alpha", "a; b", "Yes", "beta", "10", ""]);
  assert.equal(C.display(data, items[1], "ok", title), "No");
});

test("every filter condition", () => {
  assert.equal(filter("st", "is", "done"), "1");
  assert.equal(filter("tag", "is", "a"), "1");
  assert.equal(filter("st", "isNot", "Done"), "23");
  assert.equal(filter("title", "contains", "cest"), "3");
  assert.equal(filter("n", "isEmpty"), "3");
  assert.equal(filter("ok", "isEmpty"), "23");
  assert.equal(filter("ok", "isNotEmpty"), "1");
  assert.equal(filter("n", "isNotEmpty"), "12");
  assert.equal(filter("n", "gt", "2,5"), "1");
  assert.equal(filter("n", "lt", "5"), "2");
  assert.equal(filter("d", "before", "2026-02-01"), "2");
  assert.equal(filter("d", "after", "2026-02-01"), "1");
  assert.equal(filter("ok", "checked"), "1");
  assert.equal(filter("ok", "unchecked"), "23");
  assert.equal(ids({ match: "any", filters: [{ field: "st", op: "is", value: "Later" }, { field: "n", op: "is", value: "10" }] }), "13");
});

test("sorting by several fields keeps empty values last both ways", () => {
  assert.equal(ids({ sort: [{ field: "n", ascending: true }] }), "213");
  assert.equal(ids({ sort: [{ field: "n", ascending: false }] }), "123");
  assert.equal(ids({ sort: [{ field: "d", ascending: false }] }), "123");
  assert.equal(ids({ sort: [{ field: "ok", ascending: true }, { field: "title", ascending: false }] }), "321");
});

test("board columns follow the options, then other values, then none", () => {
  const board = (groupBy) => C.groupsOf(data, { ...views[0], groupBy }, title).map((g) => [g.key, g.items.map((i) => i.id).join("")]);
  assert.deepEqual(board("st"), [["To do", "2"], ["Done", "1"], ["Later", "3"], [null, ""]]);
  assert.deepEqual(board("ok"), [["Yes", "1"], ["No", "23"], [null, ""]]);
  assert.deepEqual(board("tag"), [["a", "1"], ["b", "1"], [null, "23"]]);
  assert.deepEqual(board(undefined), [[null, "123"]]);
  const moved = (field, key) => C.moveCard(data, "1", field, key).items[0].values[field];
  assert.equal(moved("st", "To do"), "To do");
  assert.equal(moved("st", null), undefined);
  assert.equal(moved("ok", "No"), false);
  assert.deepEqual(moved("tag", "b"), ["b"]);
  assert.equal(data.items[0].values.st, "Done", "the old data is untouched");
});

test("calculations", () => {
  const calc = (kind, field = "n") => C.calculate(data, kind, field, items, title);
  assert.deepEqual(["count", "empty", "filled", "sum", "average", "min", "max"].map((k) => calc(k)), ["3", "1", "2", "12.50", "6.25", "2.50", "10"]);
  assert.equal(calc("checked", "ok"), "33%");
  assert.equal(calc("empty", "ok"), "2");
  assert.equal(C.calculate(data, "average", "n", [], title), "");
});

test("deleting a field removes its values, sorting, filters and grouping", () => {
  const full = { ...data, views: [{ ...views[0], groupBy: "st", sort: [{ field: "st" }], filters: [{ field: "st", op: "is" }], calc: { st: "count", n: "sum" }, visible: ["st", "n"] }] };
  const c = C.removeField(full, "st");
  assert.deepEqual(c.views[0], { ...views[0], sort: [], filters: [], calc: { n: "sum" }, visible: ["n"] });
  assert.equal(c.items.some((i) => "st" in i.values), false);
});

test("typed text becomes the field's value", () => {
  const as = (type, text) => C.valueFor({ type }, text);
  assert.deepEqual([as("number", "1,5"), as("number", "x"), as("checkbox", "Yes"), as("multiSelect", "a; b;"), as("text", ""), as("date", "2026-01-01")], [1.5, null, true, ["a", "b"], null, "2026-01-01"]);
});

test("CSV: quotes, line breaks and round trip", () => {
  assert.deepEqual(C.parseCSV('\uFEFFName,x\r\n"a ""b"", c","1\n2"\n'), [["Name", "x"], ['a "b", c', "1\n2"]]);
  const csv = C.toCSV(data, title);
  assert.equal(csv.split("\n")[1], "Alpha,Done,10,Yes,a; b,2026-03-01,p2");
  const [first] = C.itemsFromCSV(data, csv);
  assert.equal(first.title, "Alpha");
  assert.deepEqual({ st: first.values.st, n: first.values.n, ok: first.values.ok, tag: first.values.tag }, { st: "Done", n: 10, ok: true, tag: ["a", "b"] });
  assert.deepEqual(first.values.rel, ["p2"], "relations are written as page ids, so they come back");
  assert.equal(C.itemsFromCSV(data, "Name,Unknown\n,\nx,1\n").length, 1);
});
