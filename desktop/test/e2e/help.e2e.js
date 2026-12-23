// Help, privacy, problem reports, templates and tags in Settings, the app menu and What's New.
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { app, choose, library, newDoc, onDisk, saved, useApp } from "./helpers.mjs";

useApp();
const shot = (name) => (process.env.SHOTS ? app.screenshot(path.join(process.env.SHOTS, `${name}.png`)) : null);
const settings = async (pane) => { await app.press("ctrl+,"); await app.click(".rail .row", pane); };
const shows = (what, text, where = ".settings") => app.waitFor(what, `document.querySelector(${JSON.stringify(where)})?.textContent.includes(${JSON.stringify(text)})`);

test("help is searched, and a topic leads to its page", async () => {
  await settings("Help");
  await shows("the topics", "Where your notes are");
  await shot("help");
  await app.click(".settings input");
  await app.type("migration");
  assert.equal(await app.run("document.querySelectorAll('.topic').length"), 1);
  await app.click(".topic .button", "Data & Storage");
  await shows("the page", "Where your notes live");
});

test("privacy lists what may leave the computer, all of it off", async () => {
  await settings("Privacy");
  await shows("telemetry", "Telemetry");
  const text = await app.run("document.querySelector('.settings').textContent");
  for (const part of ["Only when you ask", "Online image search", "Link previews", "On this computer", "Not saved"]) assert.ok(text.includes(part), part);
  await shot("privacy");
});

test("a problem report shows what it saves, without titles, and sends nothing", async () => {
  await newDoc("Very private title");
  await saved();
  const out = path.join(app.dir, "reports");
  mkdirSync(out);
  await settings("Help");
  await app.click(".topic .button", "Report a Problem");
  await app.click(".report textarea");
  await app.type("It broke near the end");
  await shows("the preview", "It broke near", ".report pre");
  assert.equal(await app.run("document.querySelector('.report pre').textContent.includes('Very private title')"), false);
  await shot("report");
  await choose(out);
  await app.click(".report .button.primary", "Save Report");
  await shows("the message", "Nothing was sent", ".toast");
  const [folder] = readdirSync(out);
  assert.deepEqual(readdirSync(path.join(out, folder)), ["report.md"]);
  assert.match(readFileSync(path.join(out, folder, "report.md"), "utf8"), /It broke near/);
});

test("the menu holds the commands of the Mac's menu bar", async () => {
  await app.press("F10");
  for (const name of ["File", "Edit", "Format", "Table", "Insert", "Go", "View", "Help"]) assert.ok(await app.run(`[...document.querySelectorAll('.menu button')].some((b) => b.textContent.trim() === ${JSON.stringify(name)})`), name);
  await app.click(".menu button", "Go");
  await app.click(".menu button", "Tasks");
  await shows("the tasks", "Tasks", ".lib-head");
  await app.press("ctrl+alt+shift+1");
  await shows("the calendar", "Calendar", ".lib-head");
});

test("templates and tags have their pages", async () => {
  await newDoc("Tagged");
  await app.type("about #soup today");
  await saved();
  await settings("Templates");
  await shows("the built-in ones", "Meeting notes");
  await settings("Tags");
  await shows("the tag", "#soup");
  await app.click(".settings .option .button", "Show");
  await shows("the tag's page", "soup", ".lib-head");
});

test("a settings switch that was missing is stored", async () => {
  await settings("Advanced");
  await app.click("button[role=switch][aria-label^='Previews for pasted']");
  await onDisk("the setting", () => library().settings.linkPreviews === true);
  assert.deepEqual(app.problems, []);
});
