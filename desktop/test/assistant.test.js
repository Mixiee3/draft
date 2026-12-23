// Prompts, answer parsing, word differences, saved conversations, model downloads and spelling languages.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { ModelStore } from "../electron/models.mjs";
import { Engine, findEngine } from "../electron/engine.mjs";
import * as A from "../src/core/assistant.js";
import { matchLanguage, pickLanguages } from "../src/core/spelling.js";
import { Vault } from "../src/core/vault.js";

const dir = mkdtempSync(path.join(os.tmpdir(), "draft-assistant-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const ask = (more) => ({ action: "ask", scope: "document", question: "When?", text: "Dentist on Friday", docId: "d_1", title: "Trip", ...more });
const source = (n, text) => ({ n, docId: `d_${n}`, blockId: `b_${n}`, title: `T${n}`, text });

test("a document travels in the system turn, numbered as the only source", () => {
  const { turns, sources, share } = A.prepare(ask());
  assert.deepEqual(turns.map((t) => t.role), ["system", "user"]);
  assert.match(turns[0].text, /\[1\] Document “Trip”:\nDentist on Friday$/);
  assert.equal(turns[1].text, "When?");
  assert.deepEqual([sources[0].docId, share], ["d_1", 1]);
});
test("a rewrite marks the text and adds the user's wish", () => {
  const { turns } = A.prepare(ask({ action: "rewrite", scope: "selection", question: "Be formal" }));
  assert.match(turns[0].text, /Selected text from “Trip”, between the markers:\n<<<\nDentist on Friday\n>>>$/);
  assert.match(turns[1].text, /Return only the rewritten text\.\nAlso: Be formal$/);
});
test("text that is too long is cut at a line end and the share is known", () => {
  const { turns, share } = A.prepare(ask({ text: "0123456789\n".repeat(100) }), [], 100);
  assert.ok(share > 0.3 && share < 0.33);
  assert.match(turns[0].text, /only the first part fits.*0123456789$/s);
});
test("a Space question numbers what fits and keeps recent turns", () => {
  const r = { action: "ask", scope: "space", question: "Who?", retrieved: [source(4, "Ann"), source(9, "Bob"), source(7, "x".repeat(400))] };
  const { turns, sources } = A.prepare(r, [{ role: "user", text: "z".repeat(90) }, { role: "assistant", text: "Hi" }], 60);
  assert.deepEqual(sources.map((s) => [s.n, s.docId]), [[1, "d_4"], [2, "d_9"]]);
  assert.deepEqual(turns.map((t) => t.role), ["system", "assistant", "user"]);
  assert.match(turns[2].text, /\[1\] T4: Ann\n\n\[2\] T9: Bob\n\nWho\?$/);
  assert.match(A.prepare({ ...r, retrieved: [] }).turns[1].text, /No matching notes/);
});
test("for OpenAI only the instructions change", () => {
  const [system, user] = A.forCloud(A.prepare(ask()).turns);
  assert.ok(!system.text.includes("run on this computer") && system.text.endsWith("Dentist on Friday"));
  assert.equal(user.text, "When?");
});
test("long documents are split without losing a line", () => {
  const text = Array.from({ length: 900 }, (_, i) => `Line ${i} with some words`).join("\n"), long = `${text}\n${"y".repeat(1500)}`;
  const parts = A.splitText(long, 200);
  assert.ok(parts.length > 5 && parts.every((p) => p.length <= 700));
  assert.equal(parts.join("\n").replaceAll("\n", ""), long.replaceAll("\n", ""));
  assert.ok(A.readsInParts(ask({ text: long })) && !A.readsInParts(ask({ text: long, action: "rewrite" })) && !A.readsInParts(ask()));
  assert.match(A.partTurns(ask(), "abc", 0, 3)[0].text, /Part 1 of 3 of “Trip”:\n<<<\nabc/);
});
test("citations are real sources, once each, in order", () => assert.deepEqual(A.cited("a [2], b [1; 3][2] c [9] [x]", 3), [2, 1, 3]));

test("reasoning is told apart from the answer however the pieces fall", () => {
  const raw = "  <think>I see </b> it</think>\nYes <b> [1]";
  for (let size = 1; size <= raw.length; size++) {
    const s = new A.ThinkSplitter();
    for (let i = 0; i < raw.length; i += size) s.feed(raw.slice(i, i + size));
    s.finish();
    assert.deepEqual([s.thinking, s.answer], ["I see </b> it", "Yes <b> [1]"], `pieces of ${size}`);
  }
  const plain = new A.ThinkSplitter(); plain.feed("Just 1 <"); assert.equal(plain.finish().answer, "Just 1 <");
});
test("server events survive any split, also inside a character", async () => {
  const bytes = Buffer.from("data: příliš\r\n\r\nevent: x\ndata: a\ndata: b\n\ndata: [DONE]");
  for (const size of [1, 2, 5, 100]) {
    const got = [];
    for await (const e of A.serverEvents((function* () { for (let i = 0; i < bytes.length; i += size) yield bytes.subarray(i, i + size); })())) got.push(e);
    assert.deepEqual(got, ["příliš", "a\nb", "[DONE]"]);
  }
});
test("word differences rebuild both texts", () => {
  const a = "Pack the blue bags now", b = "Pack the red bags right now", d = A.diffWords(a, b);
  assert.equal(d.filter((p) => p.kind !== "add").map((p) => p.text).join(""), a);
  assert.equal(d.filter((p) => p.kind !== "del").map((p) => p.text).join(""), b);
  assert.ok(A.changedShare(d) > 0 && A.changedShare(d) < 0.5);
  assert.deepEqual([A.changedShare([]), A.changedShare(A.diffWords("a", "b"))], [0, 1]);
});

test("conversations are saved like on the Mac, one file for each Space and provider", async () => {
  const vault = new Vault(path.join(dir, "vault"));
  const chat = { ...A.emptyChat("s_1", "openai"), messages: [A.message("user", "Hi", { action: "ask", scope: "space" }), A.message("assistant", "No", { failed: true })] };
  await vault.saveChat(chat);
  const file = path.join(vault.dir, "assistant/s_1-openai.json");
  assert.deepEqual(JSON.parse(readFileSync(file, "utf8")), chat);
  assert.deepEqual(await vault.loadChat("s_1", "openai"), chat);
  assert.deepEqual(A.chatTurns(chat), [{ role: "user", text: "Hi" }]);
  assert.deepEqual((await vault.loadChat("s_1", "local")).messages, []);
  await vault.deleteChat("s_1", "openai");
  assert.ok(!existsSync(file));
  await assert.rejects(vault.loadChat("../x", "local"), /Invalid space/);
});
test("a damaged or foreign conversation opens empty", () => {
  assert.deepEqual(A.readChat({ spaceId: "other", messages: [] }, "s_1", "local"), A.emptyChat("s_1", "local"));
  assert.equal(A.readChat({ spaceId: "s_1", messages: [{ id: "m", role: "user", text: "ok" }, { role: "x" }, null] }, "s_1", "local").messages.length, 1);
});

test("a model is used only when the whole file has the published checksum", async (t) => {
  const data = Buffer.alloc(300_000, 7), server = createServer((q, r) => { if (q.url === "/slow") r.write(data.subarray(0, 1000)); else if (q.url === "/404") r.writeHead(404).end(); else r.end(q.url === "/short" ? data.subarray(5) : data); });
  await new Promise((ok) => server.listen(0, "127.0.0.1", ok));
  t.after(() => { server.closeAllConnections(); server.close(); });
  const store = new ModelStore(path.join(dir, "models")), model = (url, sha256 = createHash("sha256").update(data).digest("hex")) => ({ file: "m.gguf", bytes: data.length, sha256, url: `http://127.0.0.1:${server.address().port}${url}` });
  const left = () => existsSync(store.path(model("/"))) || existsSync(`${store.path(model("/"))}.partial`);
  await assert.rejects(store.download(model("/", "0".repeat(64)), () => {}), /checksum/);
  await assert.rejects(store.download(model("/short"), () => {}), /incomplete/);
  await assert.rejects(store.download(model("/404"), () => {}), /HTTP 404/);
  await assert.rejects(store.download({ ...model("/"), bytes: 10 }, () => {}), /larger/);
  assert.equal(await store.download(model("/slow"), () => store.cancel()), false);
  assert.ok(!left() && store.progress === null);
  let seen = 0;
  assert.equal(await store.download(model("/"), (p) => { seen = p; }), true);
  assert.ok(seen === 1 && store.installed(model("/")));
  await store.remove(model("/"));
  assert.ok(!left());
});
test("an engine that cannot start says so, and none is found where there is none", { skip: process.platform === "win32" && "needs a shell script" }, async () => {
  const broken = path.join(dir, "broken");
  writeFileSync(broken, "#!/bin/sh\necho no >&2\nexit 3\n", { mode: 0o755 });
  const log = console.error; console.error = () => {};
  try { await assert.rejects(new Engine(broken).load("x"), /could not be loaded: it stopped \(3\)/); } finally { console.error = log; }
  const { PATH } = process.env; process.env.PATH = dir;
  try { assert.equal(findEngine([dir]), null); } finally { process.env.PATH = PATH; }
});

test("spelling follows the system and English, or the one chosen language", () => {
  const have = ["cs", "en-US", "pt-BR"];
  assert.deepEqual(pickLanguages(null, have, "cs-CZ"), ["cs", "en-US"]);
  assert.deepEqual(pickLanguages(undefined, have, "en-GB"), ["en-US"]);
  assert.deepEqual(pickLanguages("pt_PT", have, "cs"), ["pt-BR"]);
  assert.deepEqual(pickLanguages("de", have, "cs"), ["cs", "en-US"]);
  assert.deepEqual([pickLanguages(null, [], ""), matchLanguage("en", ["en-GB", "en-US"])], [[], "en-GB"]);
});
