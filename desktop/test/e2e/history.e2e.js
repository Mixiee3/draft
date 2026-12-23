// Version History: what a restore would change, undoing it, and attachments that come back.
import { existsSync, mkdirSync, renameSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { app, docNamed, newDoc, onDisk, saved, text, useApp } from "./helpers.mjs";

useApp();
const shot = async (name) => { if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, `gaps-${name}.png`)); };
const shows = (what, words, where = "body") => app.waitFor(what, `document.querySelector(${JSON.stringify(where)})?.textContent.includes(${JSON.stringify(words)})`);

test("restoring a version shows what changes first and can be undone", async () => {
  await newDoc("Trip");
  await app.type("Dentist on Friday");
  await saved();
  await app.press("ctrl+alt+s");
  await app.click(".ProseMirror > p");
  await app.press("End");
  await app.type(" at noon");
  await saved();
  await app.press("ctrl+alt+y");
  await shows("the summary", "Restoring this version changes: 1 edited", ".versions");
  await shot("versions");
  await app.click(".versions .button.primary", "Restore…");
  await shows("the check", "Block ids are kept", ".versions");
  await app.click(".versions .button.primary", "Restore This Version");
  await app.waitFor("the old text", "document.querySelector('.ProseMirror').textContent === 'Dentist on Friday'");
  await app.click(".toast button", "Undo");
  await app.waitFor("the new text", "document.querySelector('.ProseMirror').textContent === 'Dentist on Friday at noon'");
  await onDisk("it", () => text(docNamed("Trip").content) === "Dentist on Friday at noon");
});

test("an attachment moved to backups comes back with the version that used it", async () => {
  await app.click(".ProseMirror > p", "", {});
  await app.run("(() => { const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))], 'dot.png', { type: 'image/png' })); document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); })()");
  await onDisk("the image", () => docNamed("Trip").content.content.some((n) => n.type === "image"));
  const asset = docNamed("Trip").content.content.find((n) => n.type === "image").attrs.assetId;
  await app.press("ctrl+alt+s");
  await app.press("ctrl+z");
  await onDisk("no image", () => !docNamed("Trip").content.content.some((n) => n.type === "image"));
  const moved = path.join(app.vault, "backups", "unused-1", asset);
  mkdirSync(path.dirname(moved), { recursive: true });
  renameSync(path.join(app.vault, "assets", asset), moved);
  await app.press("ctrl+alt+y");
  await app.click(".versions .button.primary", "Restore…");
  await shows("the note about it", "Draft puts it back", ".versions");
  await app.click(".versions .button.primary", "Restore This Version");
  await onDisk("the file", () => existsSync(path.join(app.vault, "assets", asset)));
});
