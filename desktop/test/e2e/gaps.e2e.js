// The smaller menus and pickers of the library, sidebar, calendar and tasks.
import assert from "node:assert/strict";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { app, docNamed, newDoc, onDisk, restart, saved, useApp, visible } from "./helpers.mjs";

useApp();
const shot = async (name) => { if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, `gaps-${name}.png`)); };
const shows = (what, words, where = "body") => app.waitFor(what, `document.querySelector(${JSON.stringify(where)})?.textContent.includes(${JSON.stringify(words)})`);
const menu = (label) => app.click(".menu > button", label);

test("the sidebar can show the folders or the document, and Focus Mode is in its menu", async () => {
  await newDoc("Trip");
  await app.click(".rail-top button[aria-label='Choose what the sidebar shows']");
  await menu("Folders");
  await app.waitFor("the library rail", "!!document.querySelector('.rail .space')");
  await app.click(".rail .space");
  await menu("Space Settings…");
  await shows("the page", "All Spaces", ".settings");
  await app.press("ctrl+w");
  await app.click(".rail-top button[aria-label='Choose what the sidebar shows']");
  await menu("Document");
  await app.click(".rail-top button[aria-label='Choose what the sidebar shows']");
  await menu("Focus Mode");
  await app.waitFor("no rail", "!document.querySelector('.rail')");
  await app.press("Escape");
});

test("a separator can be inserted in any style", async () => {
  await app.click(".pill button[aria-label='Insert'], button[aria-label='Insert']");
  await menu("Choose separator style…");
  await menu("Wave");
  await onDisk("the wave", () => docNamed("Trip").content.content.some((n) => n.type === "horizontalRule" && n.attrs.variant === "wave"));
});

test("the calendar grows both ways and a task's date is picked from a month", async () => {
  await newDoc("Chores");
  await app.type("[] sweep");
  await saved();
  await app.press("ctrl+alt+shift+1");
  await app.waitFor("the days", "document.querySelectorAll('.day').length === 38");
  await app.click(".lib-scroll .link", "Show earlier days");
  await app.click(".lib-scroll .link", "Show later days");
  await app.waitFor("more days", "document.querySelectorAll('.day').length === 82");
  await app.press("ctrl+alt+shift+2");
  await app.click(".segmented button", "Inbox");
  await app.click(".task:last-child .due");
  await menu("Pick a Date…");
  await app.click(".due-picker [data-day$='-15']");
  await app.click(".due-picker [role=switch]");
  await app.run("(() => { const t = document.querySelector('.due-picker input[type=time]'); t.value = '14:30'; t.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await shot("due");
  await app.click(".due-picker .button.primary", "Set");
  await onDisk("the date", () => /-15T14:30/.test(JSON.stringify(docNamed("Chores").content)));
  await app.press("ctrl+w");
});

test("a daily note leads back to today", async () => {
  await app.press("ctrl+shift+d");
  await app.click("button[aria-label='Next day']");
  await app.click(".crumbs button[aria-label='Today’s note']");
  await app.waitFor("today", "!document.querySelector(\".crumbs button[aria-label='Today’s note']\") && !!document.querySelector(\"button[aria-label='Next day']\")");
});

test("a deleted note's tab says so and can restore it; a lost one can only be closed", async () => {
  await newDoc("Gone");
  await saved();
  const { id } = docNamed("Gone"), file = path.join(app.vault, "library.json"), lost = docNamed("Chores").id;
  await app.quit();
  // Draft for Mac can leave such tabs behind.
  const lib = JSON.parse(readFileSync(file, "utf8"));
  writeFileSync(file, JSON.stringify({ ...lib, docs: { ...lib.docs, [id]: { ...lib.docs[id], deletedAt: Date.now() } }, tabs: [lib.tabs[0], { id: "t_gone", view: { kind: "doc", docId: id } }, { id: "t_lost", view: { kind: "doc", docId: lost } }], activeTabId: "t_gone" }));
  rmSync(path.join(app.vault, "docs", `${lost}.json`));
  await restart();
  await shows("what happened", "“Gone” is in Recently Deleted", ".screen");
  await app.click(".screen .button", "Restore");
  await app.waitFor("the note", "document.querySelector('.doc-title')?.value === 'Gone'");
  await app.click(".tab[title='Chores']");
  await shows("the lost one", "This note isn't available", ".screen");
  await app.click(".screen .button", "Close Tab");
  await app.click(".tab[title='Gone']");
});

test("the gallery previews a style with this note before using it", async () => {
  await app.press("ctrl+shift+s");
  await app.click(".tile", "All Styles");
  await app.click(".style-cell button[aria-label^='Ember']");
  await shows("the preview", "Text contrast", ".style-preview");
  assert.notEqual(docNamed("Gone").appearance.styleId, "ember");
  await shot("styles");
  await app.click(".style-preview .button.primary", "Apply to This Document");
  await onDisk("the style", () => docNamed("Gone").appearance.styleId === "ember");
  assert.deepEqual(app.problems, []);
});

test("the library's menu and its empty views", async () => {
  await app.click("[role=tab].tab");
  await app.click(".lib-head button[aria-label='More']");
  for (const label of ["New Folder", "Export All as Markdown…", "Show Data Folder in Files", "Stats"]) assert.ok((await visible(".menu")).includes(label), label);
  await app.press("Escape");
  await app.click(".rail .row", "Shared with Me");
  await shows("why it is empty", "Nothing shared", ".library");
});

test("with a second display the presentation is shown there and keeps the notes on the first", async () => {
  await app.click(".tab[title='Gone']");
  await app.main.run("(() => { const { screen } = require('electron'), all = screen.getAllDisplays(); screen.getAllDisplays = () => [...all, { ...all[0], id: 99, bounds: { x: 5000, y: 0, width: 800, height: 600 } }]; })()");
  await app.press("ctrl+alt+p");
  const there = (code) => `((page) => (${code}))(window.open("", "draft-present").document)`;
  await app.waitFor("the slide", there("page.querySelector('.present h1')?.textContent === 'Gone'"));
  assert.equal(await app.run("!!document.querySelector('.present') || !document.querySelector('.ProseMirror')"), false);
  await app.run(there("page.querySelector('.present').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))"));
  for (let i = 0; i < 40 && await app.main.run("require('electron').BrowserWindow.getAllWindows().length") > 1; i++) await app.run("new Promise((r) => setTimeout(r, 50))");
  assert.equal(await app.main.run("require('electron').BrowserWindow.getAllWindows().length"), 1);
  assert.deepEqual(app.problems, []);
});
