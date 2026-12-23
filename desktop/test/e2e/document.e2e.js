// Find, style, versions and exports of one document.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { app, docNamed, newDoc, saved, text, useApp, visible } from "./helpers.mjs";

useApp();

test("find and replace changes the text", async () => {
  await newDoc("Replace");
  await app.type("cat dog cat");
  await app.press("ctrl+f");
  await app.waitFor("find field", "document.activeElement?.getAttribute('aria-label') === 'Find'");
  await app.type("cat");
  await app.click("input[aria-label='Replace with']");
  await app.type("fox");
  await app.click(".find button", "Replace All");
  assert.equal(await visible(".ProseMirror"), "fox dog fox");
});

test("style changes are stored with the document", async () => {
  await app.press("ctrl+shift+s");
  await app.click(".tile", "All Styles");
  await app.click(".style-cell button[aria-label='Ember']");
  await app.click(".style-preview .button.primary");
  await saved();
  assert.equal(docNamed("Replace").appearance.styleId, "ember");
  await app.press("Escape");
});

test("a version can be saved and restored", async () => {
  await app.press("ctrl+alt+s");
  await app.click(".ProseMirror > p");
  await app.press("End");
  await app.type(" later");
  await saved();
  await app.press("ctrl+alt+y");
  await app.click(".versions-list button");
  await app.click(".modal .button", "Restore");
  await app.click(".modal .button", "Restore This Version");
  await app.waitFor("the old text", "document.querySelector('.ProseMirror')?.textContent === 'fox dog fox'");
  await saved();
  assert.equal(text(docNamed("Replace").content), "fox dog fox");
});

test("HTML, PDF and Markdown exports hold the document", async () => {
  const out = path.join(app.dir, "out");
  mkdirSync(out);
  await app.main.run(`(() => { const { dialog } = require('electron'); dialog.showSaveDialog = async (_w, o) => ({ canceled: false, filePath: ${JSON.stringify(out)} + '/' + o.defaultPath }); dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(out)}] }); })()`);
  await app.click(".pill button", "Share");
  await app.click(".action", "Web page");
  await app.waitFor("HTML", "document.querySelector('.toast')?.textContent === 'Saved HTML'");
  await app.click(".action", "PDF");
  await app.waitFor("PDF", "document.querySelector('.toast')?.textContent === 'Saved PDF'", 25_000);
  await app.click(".action", "Markdown");
  await app.waitFor("Markdown", "document.querySelector('.toast')?.textContent.startsWith('Exported')");
  const html = readFileSync(path.join(out, "Replace.html"), "utf8");
  assert.ok(html.includes("fox dog fox") && html.includes("data:font/woff2") && !/<script|draft-app:/.test(html));
  assert.equal(readFileSync(path.join(out, "Replace.pdf")).subarray(0, 5).toString(), "%PDF-");
  const files = readdirSync(out, { recursive: true });
  assert.ok(files.some((f) => f.endsWith("Replace.md")) && files.some((f) => f.endsWith("draft-export.json")));
});
