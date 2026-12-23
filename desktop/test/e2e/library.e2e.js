// Trash, daily notes and search.
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, docNamed, library, newDoc, saved, text, useApp } from "./helpers.mjs";

useApp();

test("a document can be deleted, restored and deleted for good", async () => {
  await newDoc("Order");
  await saved();
  const { id } = docNamed("Order");
  await app.click(".tab.home");
  await app.click(".card", "Order", { button: "right" });
  await app.click(".menu button", "Move to Recently Deleted");
  await app.click(".row", "Recently Deleted");
  await app.click(".card", "Order", { button: "right" });
  await app.click(".menu button", "Restore");
  await sleep(700);
  assert.equal(library().docs[id].deletedAt ?? null, null);
  await app.click(".row", "All Docs");
  await app.click(".card", "Order", { button: "right" });
  await app.click(".menu button", "Move to Recently Deleted");
  await app.click(".row", "Recently Deleted");
  await app.click(".card", "Order", { button: "right" });
  await app.click(".menu button", "Delete Permanently");
  await app.click(".dialog .button", "Delete");
  await sleep(700);
  assert.equal(library().docs[id], undefined);
  assert.equal(existsSync(path.join(app.vault, "docs", `${id}.json`)), false);
});

test("today's note takes a task from the calendar", async () => {
  await app.click(".row", "Calendar");
  await app.click(".day.today .add-task input");
  await app.type("call home\n");
  await app.waitFor("the note", "!!document.querySelector('.day.today .day-note:not(.faint)')");
  await sleep(700);
  const daily = Object.values(library().docs).find((m) => m.dailyDate);
  assert.ok(readFileSync(path.join(app.vault, "docs", `${daily.id}.json`), "utf8").includes("call home"));
});

test("search and Quick Open find text", async () => {
  await app.press("ctrl+o");
  await app.type("call ho");
  await app.waitFor("a hit", "document.querySelector('.quick-list')?.textContent.includes('call home')");
  await app.press("Enter");
  await app.waitFor("the document", "document.querySelector('.doc-title')?.value.includes('202')");
});
