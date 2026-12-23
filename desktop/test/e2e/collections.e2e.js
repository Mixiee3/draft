// Collections: items as pages, values, views, undo, fields, filters and CSV.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { app, choose, docNamed, library, newDoc, onDisk, useApp } from "./helpers.mjs";

useApp();
const collection = () => docNamed("Plan").content.content.find((n) => n.type === "collection").attrs.data;

test("a collection gets items, values and views, and Ctrl+Z undoes", async () => {
  await newDoc("Plan");
  await app.type("/collection");
  await app.waitFor("the menu", "!!document.querySelector('.suggest')");
  await app.press("Enter");
  await app.click(".d-collection-open");
  await app.waitFor("the screen", "!!document.querySelector('.collection')");
  await app.click(".c-head .button", "New Item");
  await app.click(".c-name input");
  await app.type("Buy paint\n");
  await app.click("td .c-value");
  await app.click(".menu button", "Doing");
  await onDisk("the value", () => collection().items[0].values[collection().fields[0].id] === "Doing");
  const [status] = collection().fields, [item] = collection().items;
  await onDisk("the item's name", () => library().docs[item.docId].title === "Buy paint");
  assert.equal(library().docs[item.docId].parentDocId, docNamed("Plan").id);
  await app.click(".c-tools .segmented button[title='Board']");
  await app.waitFor("the board", "document.querySelectorAll('.c-column').length === 4");
  await app.run("(() => { const d = new DataTransfer(), o = { bubbles: true, cancelable: true, dataTransfer: d }; document.querySelector('.c-tile').dispatchEvent(new DragEvent('dragstart', o)); document.querySelector('.c-column[aria-label=Done]').dispatchEvent(new DragEvent('drop', o)); })()");
  await onDisk("the moved card", () => collection().items[0].values[status.id] === "Done");
  await app.press("ctrl+z");
  await onDisk("the undone move", () => collection().items[0].values[status.id] === "Doing");
});

test("deleting an item trashes its page, and undo restores both", async () => {
  const [{ docId }] = collection().items;
  await app.click(".c-tile", "Buy paint", { button: "right" });
  await app.click(".menu button", "Delete Item");
  await onDisk("the deletion", () => collection().items.length === 0 && library().docs[docId].deletedAt);
  await app.press("ctrl+z");
  await onDisk("the restored item", () => collection().items.length === 1 && library().docs[docId].deletedAt === undefined);
});

test("fields and filters change what is shown, and CSV goes out and in", async () => {
  await app.click(".c-tools .segmented button[title='Table']");
  await app.click(".c-tools button", "Fields");
  await app.click(".c-editor .link", "Add field");
  await app.click(".menu button", "Number");
  await app.press("Escape");
  await app.click(".c-tools button", "Filter");
  await app.click(".c-editor .link", "Add condition");
  await app.waitFor("the popover inside the window", "(() => { const r = document.querySelector('.popover').getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth; })()");
  await app.click(".c-editor input[aria-label=Value]");
  await app.type("Done\n");
  await app.waitFor("the filter", "document.querySelector('.c-head small').textContent === '0 of 1'");
  await app.click(".c-editor button[aria-label='Remove condition']");
  await app.press("Escape");
  const csv = path.join(app.dir, "in.csv");
  writeFileSync(csv, "Name,Status,Number\nTiles,Done,40\nLamp,To do,\n");
  await choose(csv);
  await app.click(".c-head button[aria-label=More]");
  await app.click(".menu button", "Import CSV");
  await app.waitFor("the items", "document.querySelectorAll('.c-table tbody tr').length === 3");
  await onDisk("the imported value", () => collection().items[1].values[collection().fields.at(-1).id] === 40);
  const out = path.join(app.dir, "out.csv");
  await choose(out);
  await app.click(".c-head button[aria-label=More]");
  await app.click(".menu button", "Export CSV");
  await onDisk("the CSV", () => readFileSync(out, "utf8").split("\n")[2] === "Tiles,Done,,,40");
});

test("nothing went wrong along the way", () => assert.deepEqual(app.problems, []));
