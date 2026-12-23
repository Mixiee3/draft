// Tables, nested pages, formatting, moving and pasting.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { app, docNamed, kinds, library, newDoc, saved, text, useApp } from "./helpers.mjs";

useApp();

test("the slash menu inserts a table and a nested page", async () => {
  await newDoc("Blocks");
  await app.type("/table\nA");
  await app.press("Tab");
  await app.type("B");
  await app.click(".page-end");
  await app.type("/page\n");
  await app.waitFor("the nested page", "document.querySelector('.doc-title')?.value !== 'Blocks'");
  await app.waitFor("focus", "document.activeElement?.className === 'doc-title'");
  await app.type("Child\ninside");
  await saved();
  const parent = docNamed("Blocks"), child = Object.values(library().docs).find((m) => m.title === "Child");
  assert.equal(child?.parentDocId, parent.id);
  assert.ok(kinds(parent).includes("table"));
  const card = parent.content.content.find((n) => n.type === "pageCard");
  assert.equal(card.attrs.docId, child.id);
  await app.click(".topbar button[aria-label='Back']");
  await app.waitFor("the card shows its title", "document.querySelector('.d-pagecard')?.textContent.includes('Child')");
});

test("selected text can be formatted, linked and coloured", async () => {
  await newDoc("Style me");
  await app.type("words");
  await app.press("ctrl+a");
  await app.press("ctrl+b");
  await app.press("ctrl+k");
  await app.waitFor("link field", "document.activeElement?.getAttribute('aria-label') === 'Link address'");
  await app.type("example.com\n");
  await app.click(".sel-toolbar [aria-label='Colours']");
  await app.click(".pop .swatch");
  await saved();
  const marks = docNamed("Style me").content.content[0].content[0].marks;
  assert.deepEqual(marks.map((m) => m.type).sort(), ["bold", "highlight", "link"]);
  assert.equal(marks.find((m) => m.type === "link").attrs.href, "https://example.com");
});

test("blocks can be moved and deleted with the keyboard and the handle", async () => {
  await newDoc("Order");
  await app.type("one\ntwo\nthree");
  await app.press("alt+shift+ArrowUp");
  assert.deepEqual(await app.run("[...document.querySelectorAll('.ProseMirror > p')].map((p) => p.textContent)"), ["one", "three", "two"]);
  await app.click(".ProseMirror > p", "three");
  await app.click(".block-handle");
  await app.click(".menu button", "Delete");
  assert.deepEqual(await app.run("[...document.querySelectorAll('.ProseMirror > p')].map((p) => p.textContent)"), ["one", "two"]);
});

test("pasted Markdown becomes blocks, pasted images go into the vault", async () => {
  await newDoc("Paste");
  const paste = (setup) => app.run(`(() => { const d = new DataTransfer(); ${setup}; document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  await paste("d.setData('text/plain', '## Title\\n\\n- a\\n- b\\n\\n**bold** text')");
  await paste("d.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], 'dot.png', { type: 'image/png' }))");
  await app.waitFor("the image", "document.querySelector('.d-image img')?.naturalWidth === 1");
  await saved();
  const doc = docNamed("Paste");
  assert.deepEqual(kinds(doc).slice(0, 2), ["heading", "bulletList"]);
  const image = doc.content.content.find((n) => n.type === "image");
  assert.ok(existsSync(path.join(app.vault, "assets", image.attrs.assetId)));
});
