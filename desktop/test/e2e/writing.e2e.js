// Typing, undo, tasks and blocks.
import assert from "node:assert/strict";
import { test } from "node:test";
import { app, docNamed, kinds, library, newDoc, saved, useApp, visible } from "./helpers.mjs";

useApp();

test("typing is saved in the shared vault format", async () => {
  await newDoc("Plans");
  await app.type("Hello #work\n# Big\n- one\ntwo\n\n[] water plants\n\nend");
  await saved();
  const doc = docNamed("Plans");
  assert.deepEqual(kinds(doc), ["paragraph", "heading", "bulletList", "taskList", "paragraph"]);
  assert.equal(doc.schemaVersion, 1);
  assert.ok(doc.content.content.every((n) => /^b_/.test(n.attrs.id)));
});

test("undo and redo walk back through changes", async () => {
  await app.type(" EXTRA");
  await app.press("ctrl+z");
  assert.ok(!(await visible(".ProseMirror")).includes("EXTRA"));
  await app.press("ctrl+shift+z");
  assert.ok((await visible(".ProseMirror")).includes("EXTRA"));
  await app.press("ctrl+z");
});

test("undo still works after visiting another tab", async () => {
  await app.type(" STAY");
  await app.press("ctrl+shift+Tab");
  await app.press("ctrl+Tab");
  await app.waitFor("the note", "document.querySelector('.ProseMirror')?.textContent.includes('STAY')");
  await app.click(".ProseMirror > p", "end");
  await app.press("ctrl+z");
  assert.ok(!(await visible(".ProseMirror")).includes("STAY"));
});

test("a click ticks a task and the Tasks screen shows it done", async () => {
  await app.click(".d-check");
  await saved();
  assert.equal(docNamed("Plans").content.content[3].content[0].attrs.checked, true);
  await app.click("button[aria-label='Choose what the sidebar shows']");
  await app.click(".menu button", "Folders");
  await app.click(".row", "Tasks");
  await app.click(".segmented button", "Completed");
  assert.ok((await visible(".lib-scroll")).includes("water plants"));
  await app.press("ctrl+w");
});
