// Closing, starting again and vaults from a newer version.
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, docNamed, library, newDoc, restart, text, useApp } from "./helpers.mjs";

useApp();

test("closing right after typing loses nothing, and the next start shows it", async () => {
  await newDoc("Last words");
  await app.type("typed just before quitting");
  await app.quit();
  assert.equal(text(docNamed("Last words").content), "typed just before quitting");
  assert.deepEqual(app.problems, []);
  await restart();
  await app.waitFor("the open tab", "document.querySelector('.ProseMirror')?.textContent === 'typed just before quitting'");
});

test("a library from a newer Draft opens read-only and is not changed", async () => {
  await app.quit();
  const file = path.join(app.vault, "library.json"), newer = JSON.stringify({ ...library(), schemaVersion: 99 });
  writeFileSync(file, newer);
  await restart();
  await app.press("ctrl+n");
  await sleep(900);
  assert.equal(readFileSync(file, "utf8"), newer);
});
