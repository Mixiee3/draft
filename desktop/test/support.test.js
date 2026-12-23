import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readdir, readFile, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { redact, report } from "../src/core/diagnostics.js";
import { DraftLog } from "../src/core/log.js";
import { Session } from "../src/core/session.js";
import { emptyDoc } from "../src/core/model.js";
import { firstRun } from "../src/core/seed.js";
import { Vault } from "../src/core/vault.js";
import { startupProblems, inMemoryLibrary } from "../src/core/startup.js";

const temp = () => mkdtemp(path.join(tmpdir(), "draft-test-"));
const all = async (dir) => Promise.all((await readdir(dir, { recursive: true, withFileTypes: true })).filter((e) => e.isFile()).map(async (e) => { const f = path.join(e.parentPath, e.name); return [path.relative(dir, f), await readFile(f, "utf8"), (await stat(f)).mtimeMs]; }));

test("a report leaves out home paths and titles, but keeps what the person wrote", () => {
  const input = { description: "Budget 2026 does not open", app: "Version 1", system: "Linux", displays: ["1x"], counts: { notes: 2, folders: 1 }, switches: { telemetry: "none" }, log: ["error in /home/kim/Draft/Budget 2026"], includeLog: true };
  const text = report(input, { titles: ["Budget 2026", "ab"], home: "/home/kim" });
  assert.match(text, /## What happened\nBudget 2026 does not open/);
  assert.match(text, /error in ~\/Draft\/‹title›/);
  assert.match(text, /folders: 1\nnotes: 2/);
  assert.match(text, /Not included: note text/);
  assert.doesNotMatch(report({ ...input, includeLog: false }, { titles: [], home: "/home/kim" }), /## Log/);
  assert.match(report({ ...input, description: "" }, { titles: [], home: "/x" }), /\(no description\)/);
});
test("Windows user folders and other people's home folders are left out too", () => {
  assert.equal(redact("C:\\Users\\Kim\\x /home/ann/y /Users/bo/z", { titles: [], home: "/root" }), "~\\x ~/y ~/z");
});

test("the log keeps one older file and gives the last lines", async () => {
  const dir = await temp(), log = new DraftLog(dir, { limit: 200 });
  for (let i = 0; i < 12; i++) log.write(`event ${i}`);
  assert.deepEqual((await readdir(dir)).sort(), ["draft.1.log", "draft.log"]);
  assert.match(log.tail(1)[0], /^\d{4}-\d\d-\d\dT.+ event 11$/);
  assert.deepEqual(new DraftLog(path.join(dir, "none")).tail(), []);
});

test("a session that did not end is told once at the next start", async () => {
  const dir = await temp(), first = new Session(dir, "1.0");
  assert.equal(first.begin(), null);
  first.saved(500);
  const { startedAt, ...left } = new Session(dir, "1.1").begin();
  assert.ok(startedAt > 0);
  assert.deepEqual(left, { lastSaveAt: 500, version: "1.0" });
  const third = new Session(dir, "1.1");
  third.begin(); third.end();
  assert.equal(new Session(dir, "1.1").begin(), null);
  await writeFile(path.join(dir, "session.json"), "{");
  assert.equal(new Session(dir, "1.1").begin(), null);
});

test("a vault in Safe Mode is read and never written, not even its format", async () => {
  const dir = path.join(await temp(), "Vault"), v = new Vault(dir), { library, docs: [doc] } = firstRun();
  await v.prepare(); await v.saveLibrary(library); await v.saveDoc(doc);
  await writeFile(path.join(dir, "library.json"), JSON.stringify({ ...library, schemaVersion: 1 }));
  await writeFile(v.docPath(doc.id), JSON.stringify({ id: doc.id, title: "Old", content: doc.content }));
  const before = await all(dir), safe = new Vault(dir, { locked: "Safe Mode" });
  await safe.prepare();
  assert.equal((await safe.loadLibrary()).schemaVersion, 2);
  assert.equal((await safe.loadDoc(doc.id)).title, "Old");
  await safe.saveIndex({});
  await assert.rejects(safe.saveDoc(doc), /Safe Mode/);
  safe.reopen();
  assert.equal(safe.readOnlyReason, "Safe Mode");
  assert.deepEqual(await all(dir), before);
  const nowhere = path.join(await temp(), "none");
  await new Vault(nowhere, { locked: "Safe Mode" }).prepare();
  await assert.rejects(stat(nowhere));
});

test("a damaged library is found before anything is written and can be opened in memory", async () => {
  const dir = path.join(await temp(), "Vault"), v = new Vault(dir), { library, docs: [doc] } = firstRun();
  await v.prepare(); await v.saveLibrary(library); await v.saveDoc(doc);
  assert.deepEqual(await startupProblems(dir), []);
  await writeFile(path.join(dir, "library.json"), "{ damaged");
  const before = await all(dir), found = await startupProblems(dir);
  assert.deepEqual(found.map((i) => i.kind), ["libraryUnreadable"]);
  assert.deepEqual(Object.keys((await inMemoryLibrary(dir)).docs), [doc.id]);
  assert.deepEqual(await all(dir), before);
  await writeFile(path.join(dir, "library.json"), JSON.stringify({ ...library, schemaVersion: 99 }));
  assert.deepEqual(await startupProblems(dir), []);
  assert.equal(emptyDoc({ id: "d_x" }).id, "d_x");
});
