// Saving under pressure, files changed by another program, import and the settings pages.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, docNamed, kinds, library, newDoc, restart, saved, text, useApp, visible } from "./helpers.mjs";

useApp();

test("a file another program changed is kept as a copy before it is replaced", async () => {
  await newDoc("Shared");
  await app.type("mine");
  await saved();
  const file = path.join(app.vault, "docs", `${docNamed("Shared").id}.json`);
  const theirs = readFileSync(file, "utf8").replace("mine", "written on the Mac");
  writeFileSync(file, theirs);
  await app.type(" more");
  await app.waitFor("the notice", "document.querySelector('.toast')?.textContent.includes('Another program changed')");
  const copies = readdirSync(path.join(app.vault, "backups")).filter((f) => f.includes("conflict"));
  assert.equal(copies.length, 1);
  assert.equal(readFileSync(path.join(app.vault, "backups", copies[0]), "utf8"), theirs);
  assert.equal(text(docNamed("Shared").content), "mine more");
});

test("Markdown files are imported as documents", async () => {
  const dir = path.join(app.dir, "in");
  mkdirSync(dir);
  writeFileSync(path.join(dir, "Recipe.md"), "# Soup\n\n- [x] onions\n- [ ] salt\n\n| a | b |\n| - | - |\n| 1 | 2 |\n");
  await app.main.run(`(() => { require('electron').dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(path.join(dir, "Recipe.md"))}] }); })()`);
  await app.click(".tab.home");
  await app.click(".lib-head button[aria-label*='ore']");
  await app.click(".menu button", "Import");
  await app.click(".import .button.primary", "Import 1");
  await sleep(1200);
  const imported = Object.values(library().docs).find((m) => ["Recipe", "Soup"].includes(m.title));
  assert.ok(imported);
  const blocks = kinds(docNamed(imported.title));
  assert.ok(blocks.includes("taskList") && blocks.includes("table"), blocks.join());
});

test("every settings page opens and a changed setting is stored", async () => {
  await app.press("ctrl+,");
  for (const pane of ["Appearance", "Editor", "Space", "Daily Notes", "Tags", "Templates", "Sync", "Assistant", "Agents", "Advanced", "Data", "Recovery", "Privacy", "Updates", "Help", "Stats", "About"]) {
    await app.click(".rail .row", pane);
    assert.ok((await visible(".main")).length > 40, pane);
  }
  await app.click(".rail .row", "Appearance");
  await app.click(".themes button", "Light");
  await sleep(700);
  assert.equal(library().settings.theme, "light");
});

test("closing during a slow save of several documents loses none of them", async () => {
  await newDoc("First");
  await app.type("a");
  await newDoc("Second");
  await app.type("b");
  await saved();
  // Make every write slow, as on a busy or network disk.
  await app.main.run(`(() => { const { promises: fs } = require('node:fs'), rename = fs.rename; fs.rename = async (...a) => { await new Promise((r) => setTimeout(r, 400)); return rename(...a); }; })()`);
  await app.type("b2");
  await app.press("ctrl+shift+Tab");
  await app.waitFor("the first note", "document.querySelector('.doc-title')?.value === 'First'");
  await app.click(".ProseMirror > p");
  await app.press("End");
  await app.type("a2");
  await sleep(300);
  await app.quit();
  assert.equal(text(docNamed("First").content), "aa2");
  assert.equal(text(docNamed("Second").content), "bb2");
  assert.deepEqual(app.problems, []);
  await restart();
});
