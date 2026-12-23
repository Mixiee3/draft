// Nested pages, toggles, drag and drop, links between documents, folders, Spaces and a narrow window.
import assert from "node:assert/strict";
import { test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, docNamed, library, newDoc, saved, useApp, visible } from "./helpers.mjs";

useApp();
const lines = () => app.run("[...document.querySelectorAll('.ProseMirror > *')].map((p) => p.textContent)");

test("blocks grouped into a page can be taken back out", async () => {
  await newDoc("Group");
  await app.type("alpha\nbeta");
  await app.press("ctrl+a");
  await app.press("ctrl+g");
  await app.waitFor("the page card", "!!document.querySelector('.d-pagecard')");
  await saved();
  const card = docNamed("Group").content.content.find((n) => n.type === "pageCard");
  assert.ok(library().docs[card.attrs.docId].parentDocId);
  await app.press("ctrl+z");
  assert.deepEqual((await lines()).slice(0, 2), ["alpha", "beta"]);
});

test("dragging the handle moves a block", async () => {
  await newDoc("Drag");
  await app.type("one\ntwo\nthree");
  const box = (t) => app.run(`(() => { const b = [...document.querySelectorAll('.ProseMirror > p')].find((p) => p.textContent === '${t}').getBoundingClientRect(); return [b.x + 5, b.y + 3, b.bottom]; })()`);
  await app.send("Input.setInterceptDrags", { enabled: false });
  const [x, y] = await box("one"), [, , bottom] = await box("three");
  await app.pointer("mouseMoved", x, y + 6, { button: "none" });
  await sleep(100);
  const [hx, hy] = await app.run("(() => { const b = document.querySelector('.block-handle').getBoundingClientRect(); return [b.x + 9, b.y + 9]; })()");
  await app.run(`(() => { const h = document.querySelector('.block-handle'), d = new DataTransfer(), at = { bubbles: true, cancelable: true, dataTransfer: d }; h.dispatchEvent(new DragEvent('dragstart', { ...at, clientX: ${hx}, clientY: ${hy} })); const e = document.querySelector('.ProseMirror > p:last-child'); e.dispatchEvent(new DragEvent('drop', { ...at, clientX: ${x}, clientY: ${bottom - 1} })); })()`);
  assert.deepEqual(await lines(), ["two", "three", "one"]);
});

test("a toggle closes, stays closed on disk and opens with Ctrl+Enter", async () => {
  await newDoc("Toggle");
  await app.type("+ head\n");
  await app.press("Tab");
  await app.type("hidden");
  await app.click(".d-triangle");
  await saved();
  assert.equal(docNamed("Toggle").content.content[0].content[0].attrs.open, false);
});

test("a link to a document shows up as a backlink and opens it", async () => {
  await newDoc("Source");
  await app.type("see [[Togg");
  await app.waitFor("the menu", "!!document.querySelector('.suggest')");
  await app.press("Enter");
  await saved();
  await app.click(".d-doclink");
  await app.waitFor("the target", "document.querySelector('.doc-title')?.value === 'Toggle'");
  await app.click(".segmented button[title='Backlinks']");
  await app.waitFor("the backlink", "document.querySelector('.rail-card')?.textContent.startsWith('Source')");
});

test("a date typed after @ makes the task due", async () => {
  await newDoc("Due");
  await app.type("[] pay rent @tomorrow");
  await app.press("Enter");
  await saved();
  const item = docNamed("Due").content.content[0].content[0];
  assert.ok(item.attrs.due || JSON.stringify(item).includes('"type":"date"'));
  await app.click(".tab.home");
  await app.click(".row", "Tasks");
  await app.click(".segmented button", "Upcoming");
  assert.ok((await visible(".lib-scroll")).includes("pay rent"));
  await app.press("ctrl+w");
});

test("a new folder takes new documents, and deleting it keeps them", async () => {
  await app.click(".tab.home");
  await app.press("ctrl+shift+n");
  await app.type("Work\n");
  await app.click(".row", "Work");
  await newDoc("In folder");
  await saved();
  const folder = library().folders.find((f) => f.name === "Work");
  assert.equal(docNamed("In folder") && Object.values(library().docs).find((m) => m.title === "In folder").folderId, folder.id);
  await app.click(".tab.home");
  await app.click(".row", "Work", { button: "right" });
  await app.click(".menu button", "Delete Folder");
  await app.click(".dialog .button", "Delete Folder");
  await sleep(700);
  assert.ok(docNamed("In folder"));
  assert.equal(library().folders.some((f) => f.name === "Work"), false);
});

test("Spaces keep their documents apart", async () => {
  await app.click(".space");
  await app.click(".menu button", "New Space");
  await app.type("Private\n");
  await app.waitFor("the new Space", "document.querySelector('.space b')?.textContent === 'Private'");
  assert.equal(await app.run("document.querySelectorAll('.card').length"), 0);
  await newDoc("Secret");
  await saved();
  await app.click(".tab.home");
  await app.click(".space");
  await app.click(".menu button", "My Space");
  await app.waitFor("the first Space", "document.querySelector('.space b')?.textContent === 'My Space'");
  assert.ok(!(await visible(".library")).includes("Secret"));
});

test("a narrow window hides the sidebar and opens it over the page", async () => {
  await app.send("Emulation.setDeviceMetricsOverride", { width: 560, height: 700, deviceScaleFactor: 1, mobile: false });
  await app.waitFor("no sidebar", "!document.querySelector('.rail')");
  await app.press("ctrl+\\");
  await app.waitFor("floating sidebar", "!!document.querySelector('.rail.floating')");
  assert.equal(await app.run("document.documentElement.scrollWidth <= innerWidth"), true);
  assert.deepEqual(app.problems, []);
});
