// Block selection, sketches, templates and the picture and website exports.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, choose, docNamed, kinds, library, newDoc, saved, text, useApp, visible } from "./helpers.mjs";

useApp();
const lines = () => app.run("[...document.querySelectorAll('.ProseMirror > *')].map((p) => p.textContent)");

test("Esc selects blocks; arrows extend, Delete removes them, Ctrl+Z brings them back", async () => {
  await newDoc("Blocks");
  await app.type("one\ntwo\nthree\nfour");
  await app.press("Escape");
  await app.press("shift+ArrowUp");
  assert.equal(await app.run("document.querySelectorAll('.block-selected').length"), 2);
  assert.ok((await visible(".block-bar")).startsWith("2 blocks"));
  await app.type("x");
  assert.deepEqual(await lines(), ["one", "two", "three", "four"], "typing does not replace blocks");
  await app.press("ctrl+d");
  assert.deepEqual(await lines(), ["one", "two", "three", "four", "three", "four"]);
  await app.press("Delete");
  assert.deepEqual(await lines(), ["one", "two", "three", "four"]);
  await app.press("ctrl+z");
  await app.press("ctrl+z");
  assert.deepEqual(await lines(), ["one", "two", "three", "four"]);
  assert.equal(await app.run("document.querySelectorAll('.block-selected').length"), 2, "undo brings the block selection back too");
  await app.press("Escape");
  await app.type("!");
  assert.equal((await lines()).join("").includes("!"), true);
});

test("a sketch is drawn, stored as strokes and picture, and can be edited", async () => {
  await newDoc("Drawing");
  await app.type("/sketch");
  await app.waitFor("the menu", "!!document.querySelector('.suggest')");
  await app.press("Enter");
  await app.waitFor("the sheet", "!!document.querySelector('.sk-canvas')");
  const draw = async (dy) => {
    const [x, y] = await app.run("(() => { const b = document.querySelector('.sk-canvas').getBoundingClientRect(); return [b.x + 60, b.y + 60]; })()");
    await app.pointer("mousePressed", x, y + dy, { buttons: 1 });
    for (let i = 1; i < 8; i++) await app.pointer("mouseMoved", x + i * 30, y + dy + (i % 2) * 20, { buttons: 1 });
    await app.pointer("mouseReleased", x + 210, y + dy);
    await sleep(60);
  };
  await draw(0);
  await app.press("ctrl+Enter");
  await app.waitFor("the drawing", "!!document.querySelector('.d-image canvas, .d-image-box canvas')");
  await saved();
  const sketch = () => docNamed("Drawing").content.content.find((n) => n.type === "image").attrs;
  assert.equal(sketch().sketch.strokes.length, 1);
  assert.ok(sketch().sketch.strokes[0].p.length >= 15);
  const first = sketch().assetId;
  assert.deepEqual([...readFileSync(path.join(app.vault, "assets", first)).subarray(1, 4)], [80, 78, 71]);
  await app.click(".d-image-box canvas", "", { clickCount: 2 });
  await app.waitFor("the sheet again", "!!document.querySelector('.sk-canvas')");
  await draw(90);
  await app.click(".sketch .button", "Done");
  await saved();
  assert.equal(sketch().sketch.strokes.length, 2);
  assert.notEqual(sketch().assetId, first);
});

test("a document becomes a template and new documents start from it", async () => {
  await newDoc("Recipe");
  await app.type("## Ingredients\nflour");
  await saved();
  await app.click(".topbar button[aria-label=Info]");
  await app.click(".action", "Save as Template");
  await app.press("ctrl+a");
  await app.type("Food\n");
  await sleep(300);
  await app.press("ctrl+alt+n");
  await app.type("reci\n");
  await app.waitFor("the copy", "document.querySelector('.ProseMirror')?.textContent.includes('flour')");
  await saved();
  const metas = Object.values(library().docs).filter((m) => m.title === "Recipe");
  assert.equal(metas.length, 3);
  assert.equal(metas.filter((m) => m.template === "Food").length, 1);
  await app.press("ctrl+alt+n");
  await app.type("meeting\n");
  await app.waitFor("the built-in", "document.querySelector('.doc-title')?.value === 'Meeting notes'");
  await saved();
  assert.ok(kinds(docNamed("Meeting notes")).includes("taskList"));
});

test("PNG and website exports hold the pages and work offline", async () => {
  await newDoc("Site");
  await app.type("hello web\n/page");
  await app.press("Enter");
  await app.waitFor("the page", "document.querySelector('.doc-title')?.value === ''");
  await app.type("Child\ninside");
  await saved();
  await app.click(".topbar button[aria-label=Back]");
  await app.waitFor("the parent", "document.querySelector('.doc-title')?.value === 'Site'");
  await app.click(".topbar button", "Share");
  const png = path.join(app.dir, "page.png");
  await choose(png);
  await app.click(".action", "Picture");
  await app.waitFor("the picture", "document.querySelector('.toast')?.textContent.includes('PNG')", 15000);
  const head = readFileSync(png);
  assert.equal(head.readUInt32BE(16), 900);
  assert.ok(head.readUInt32BE(20) > 200);
  const dir = path.join(app.dir, "out");
  mkdirSync(dir);
  await choose(dir);
  await app.click(".action", "Website");
  await app.waitFor("the website", "document.querySelector('.toast')?.textContent.includes('Website')", 15000);
  const site = path.join(dir, "Site site");
  assert.ok(["index.html", "Site.html", "Child.html", "document.css"].every((f) => readdirSync(site).includes(f)));
  const page = readFileSync(path.join(site, "Site.html"), "utf8");
  assert.ok(page.includes('href="Child.html"') && page.includes("hello web"));
  assert.ok(!/draft-app:|src="https?:/.test(page));
  assert.ok(text(docNamed("Child").content).includes("inside"));
  assert.deepEqual(app.problems, []);
});
