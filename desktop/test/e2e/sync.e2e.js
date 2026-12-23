// Sync for real: two running apps and the Mac companion on one shared folder.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, test } from "node:test";
import { promisify } from "node:util";
import { launch, sleep } from "./driver.mjs";

const root = mkdtempSync(path.join(os.tmpdir(), "draft-e2e-sync-")), shared = path.join(root, "shared"), COMPANION = fileURLToPath(new URL("../../dist/draft-sync.mjs", import.meta.url));
const run = promisify(execFile);
let one, two, key;
before(async () => { mkdirSync(shared); [one, two] = await Promise.all([launch(), launch()]); });
after(() => { for (const a of [one, two]) { a?.kill(); if (a) rmSync(a.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

const library = (a) => JSON.parse(readFileSync(path.join(a.vault, "library.json"), "utf8"));
const idOf = (a, title) => Object.values(library(a).docs).find((m) => m.title === title)?.id;
const body = (a) => a.run("document.querySelector('.ProseMirror')?.innerText ?? ''");
const note = async (a, title, text) => { await a.press("ctrl+n"); await a.waitFor("a new page", "document.querySelector('.doc-title')?.value === ''"); await a.type(`${title}\n${text}`); await sleep(700); };
const settings = async (a) => { await a.press("ctrl+,"); await a.click(".settings-tabs button, .row", "Sync"); };
const round = async (a) => {
  await settings(a);
  await a.waitFor("no round running", "![...document.querySelectorAll('.option button')].find((b) => b.textContent === 'Sync Now').disabled");
  await a.click(".option button", "Sync Now");
  await a.waitFor("the round to end", "document.querySelector('.sheet p').textContent.startsWith('Up to date')", 10_000);
};
const pick = (a) => a.main.run(`(() => { require("electron").dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [${JSON.stringify(shared)}] }); })()`);
const open = async (a, title) => { await a.press("ctrl+o"); await a.type(`${title}\n`); await a.waitFor(title, `document.querySelector('.doc-title')?.value === '${title}'`); };

test("one app starts the sync, the other joins with the key", async () => {
  await note(one, "Alpha", "from one");
  await note(two, "Beta", "from two");
  await pick(one);
  await settings(one);
  await one.click(".option button", "Choose");
  await one.click(".option button", "Start");
  await one.waitFor("sync", "document.querySelector('.sheet p').textContent.startsWith('Up to date')", 10_000);
  await one.click(".option button", "Show");
  key = await one.run("[...document.querySelectorAll('.sheet p')].map((p) => p.textContent).find((t) => /^([0-9A-Z]{5}-){10}/.test(t))");
  assert.ok(key);
  await pick(two);
  await settings(two);
  await two.click(".option button", "Choose");
  await two.click(".option input");
  await two.type(key);
  await two.click(".option button", "Join");
  await two.waitFor("sync", "document.querySelector('.sheet p').textContent.startsWith('Up to date')", 10_000);
  await round(one);
  for (const a of [one, two]) assert.ok(idOf(a, "Alpha") && idOf(a, "Beta"));
  assert.equal(library(two).spaces.length, 1);
});

test("an open document shows the other computer's edit and keeps its own", async () => {
  await open(one, "Alpha");
  await open(two, "Alpha");
  await two.click(".ProseMirror");
  await two.press("ctrl+End");
  await two.type("\nadded on two");
  await one.click(".ProseMirror");
  await one.type("ONE ");
  await round(two);
  await round(one);
  await round(two);
  for (const a of [one, two]) { await open(a, "Alpha"); const text = await body(a); assert.ok(text.includes("ONE ") && text.includes("added on two"), text); }
});

test("typing goes on during a round and nothing typed is lost", async () => {
  await open(two, "Alpha");
  await two.click(".ProseMirror");
  await two.press("ctrl+End");
  await two.type("\nsecond line");
  await round(two);
  await open(one, "Beta");
  await one.click(".ProseMirror");
  await one.press("ctrl+End");
  await one.run("window.dispatchEvent(new Event('focus'))");
  await one.type(" typed while the round is running, letter by letter");
  await sleep(1500);
  assert.ok((await body(one)).includes("typed while the round is running, letter by letter"));
  await round(one);
  await round(two);
  await open(two, "Beta");
  assert.ok((await body(two)).includes("letter by letter"));
});

test("the companion syncs a vault without the app and leaves a copy of it", async () => {
  const mac = path.join(root, "Mac Vault"), args = (...a) => [COMPANION, ...a, "--vault", mac, "--state", path.join(root, "state")];
  const seed = await launch();
  await note(seed, "Gamma", "from the Mac");
  await seed.quit();
  cpSync(seed.vault, mac, { recursive: true });
  rmSync(seed.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  await assert.rejects(run(process.execPath, args("start", shared, key.replace(/^./, (c) => (c === "A" ? "B" : "A")))), /complete sync key/);
  const { stdout } = await run(process.execPath, args("start", shared, key));
  assert.match(stdout, /change\(s\) taken in/);
  assert.ok(readdirSync(root).some((n) => n.startsWith("Mac Vault before sync")));
  await round(one);
  assert.ok(idOf(one, "Gamma"));
  await open(one, "Gamma");
  await one.click(".ProseMirror");
  await one.type("edited on Linux ");
  await round(one);
  await run(process.execPath, args("sync"));
  assert.ok(readFileSync(path.join(mac, "docs", `${idOf(one, "Gamma")}.json`), "utf8").includes("edited on Linux"));
  assert.match((await run(process.execPath, args("sync"))).stdout, /up to date/);
});

test("turning sync off keeps the notes", async () => {
  await settings(two);
  await two.click(".button", "Turn Off Sync");
  await two.click(".dialog .button", "Turn Off");
  await two.waitFor("the setup", "document.querySelector('.sheet')?.textContent.includes('Choose')");
  assert.ok(idOf(two, "Gamma") || idOf(two, "Alpha"));
  assert.deepEqual([...one.problems, ...two.problems], []);
});
