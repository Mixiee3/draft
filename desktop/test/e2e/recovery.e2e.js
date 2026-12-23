// Settings › Recovery's tabs, a damaged library at launch, Safe Mode, a crash and draft:// links.
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { launch } from "./driver.mjs";
import { app, docNamed, library, newDoc, onDisk, restart, saved, useApp } from "./helpers.mjs";

useApp();
const shot = (name) => (process.env.SHOTS ? app.screenshot(path.join(process.env.SHOTS, `${name}.png`)) : null);
const recovery = async (tab) => { await app.press("ctrl+,"); await app.click(".rail .row", "Recovery"); await app.click(".settings .segmented button", tab); };
const shows = (what, text, where = ".settings") => app.waitFor(what, `document.querySelector(${JSON.stringify(where)})?.textContent.includes(${JSON.stringify(text)})`, 9000);

test("unused attachments are listed and moved to backups, and Undo puts them back", async () => {
  const stray = path.join(app.vault, "assets", "stray.png");
  writeFileSync(stray, "not used by any note");
  await recovery("Attachments");
  await shows("the unused file", "stray.png");
  await shot("recovery-attachments");
  await app.click(".settings .button", "Move Unused");
  await app.click(".dialog .button.primary", "Move to Backups");
  await shows("the page again", "Moved 1 unused", ".toast");
  assert.equal(existsSync(stray), false);
  await app.click(".toast button", "Undo");
  await shows("the undo", "from before the change", ".toast");
  assert.equal(existsSync(stray), true);
  rmSync(stray);
});

test("a version is found under Backups with a preview, and restored", async () => {
  await newDoc("Kept");
  await app.type("first");
  await saved();
  await app.press("ctrl+alt+s");
  await app.type(" second");
  await saved();
  await recovery("Backups");
  await shows("the version", "“Kept”");
  await app.click(".backup .option", "“Kept”");
  await shows("its preview", "first", ".backup-body");
  await shot("recovery-backups");
  await app.click(".backup-body .button", "Restore");
  await app.click(".dialog .button.primary", "Restore");
  await onDisk("the first version", () => !JSON.stringify(docNamed("Kept")).includes("second"));
});

test("Migration checks a copy and says what it found", async () => {
  await recovery("Migration");
  await app.click(".settings .button", "Validate");
  await shows("the result", "nothing lost");
  await shot("recovery-migration");
});

test("a damaged library stops the start: read-only changes nothing, recovery rebuilds it", async () => {
  await app.quit();
  const file = path.join(app.vault, "library.json"), before = library();
  writeFileSync(file, "{ damaged");
  await restart();
  await shows("the problem", "Draft found a problem before opening your notes", "body");
  await shot("startup-recovery");
  await app.click(".startup .button", "Open Read-Only");
  await shows("the notes", "Draft opened your notes read-only", ".banner");
  assert.equal(readFileSync(file, "utf8"), "{ damaged");
  await app.quit();
  await restart();
  await app.click(".startup .button.primary", "Review Recovery");
  await app.click(".startup .button.primary", "Recover");
  await shows("the notes again", "Recovered.", ".toast");
  assert.deepEqual(Object.keys(library().docs).sort(), Object.keys(before.docs).sort());
  assert.ok(readdirSync(path.join(app.vault, "backups")).length > 0);
});

test("Safe Mode opens the notes read-only and writes nothing", async () => {
  await app.quit();
  const file = path.join(app.vault, "library.json"), before = readFileSync(file, "utf8");
  const safe = await launch({ dir: app.dir, args: ["--safe-mode"] });
  await safe.waitFor("the banner", "/Safe Mode/.test(document.querySelector('.banner')?.textContent)");
  await safe.press("ctrl+n");
  await safe.quit();
  assert.equal(readFileSync(file, "utf8"), before);
  await restart();
});

test("after a crash Draft says so once and offers the vault check", async () => {
  app.kill();
  await app.exited;
  await restart();
  await shows("the card", "Draft quit unexpectedly last time", ".crash");
  await shot("crash");
  await app.click(".crash .button", "Check Vault");
  await shows("the check", "No problems");
  assert.equal(await app.run("!!document.querySelector('.crash')"), false);
  assert.deepEqual(app.problems, []);
});

test("a draft:// link given at the start opens its note", async () => {
  const { id } = docNamed("Kept");
  await app.quit();
  const linked = await launch({ dir: app.dir, args: [`draft://open?doc=${id}`] });
  await linked.waitFor("the note", "document.querySelector('.doc-title')?.value === 'Kept'");
  await linked.quit();
  await restart();
});
