// The Assistant in the running app with a stand-in for the engine: asking, sources, editing the note, OpenAI's review.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MODELS } from "../../src/core/assistant.js";
import { app, docNamed, kinds, library, newDoc, onDisk, saved, text, useApp, visible } from "./helpers.mjs";

useApp({ DRAFT_ENGINE: fileURLToPath(new URL("../fixtures/fake-engine.mjs", import.meta.url)) });
const shot = (name) => process.env.SHOTS && app.screenshot(path.join(process.env.SHOTS, `${name}.png`));
const answers = () => app.run("document.querySelectorAll('.talk .said .answer').length");
const answered = (n) => app.waitFor(`answer ${n}`, `document.querySelectorAll('.talk .said-actions, .talk .said.failed').length === ${n} && !document.querySelector('.doing')`, 15_000);
const chat = (suffix = "") => JSON.parse(readFileSync(path.join(app.vault, "assistant", `${library().space.id}${suffix}.json`), "utf8"));
const question = async (q) => { await app.click(".composer textarea"); await app.type(`${q}\n`); };
const scope = (name) => app.click(".composer .segmented button", name);

test("without a model the panel offers the download; with one it is ready", async () => {
  await newDoc("Trip");
  await app.type("Pack the **blue** bags\nDentist on Friday");
  await saved();
  await app.press("ctrl+j");
  await app.waitFor("the offer", "document.querySelector('.assistant .primary')?.textContent.includes('1.59 GB')");
  await shot("assistant-install");
  await app.press("ctrl+j");
  await app.waitFor("closed", "!document.querySelector('.assistant')");
  const models = path.join(app.dir, "models"), file = path.join(models, MODELS[0].file);
  mkdirSync(models);
  writeFileSync(file, "");
  truncateSync(file, MODELS[0].bytes); // sparse: it takes no space
  await app.press("ctrl+j");
  await app.waitFor("the question field", "document.activeElement?.closest('.ask')");
});

test("a question about the open note is answered and kept", async () => {
  await scope("Document");
  await question("When is the dentist?");
  await answered(1);
  assert.match(await visible(".said .answer"), /The dentist is on Friday \[1\]/);
  assert.ok(!(await visible(".said .answer")).includes("Looking"));
  await onDisk("the conversation", () => chat().messages.length === 2);
  const [asked, said] = chat().messages;
  assert.deepEqual([asked.text, asked.scope, said.role, said.sources[0].title], ["When is the dentist?", "document", "assistant", "Trip"]);
});

test("a question about the Space names the notes it used and opens them", async () => {
  await newDoc("Other");
  await scope("Space");
  await question("dentist Friday");
  await answered(2);
  await shot("assistant-space");
  await app.click(".sources button", "1");
  await app.waitFor("the source", "document.querySelector('.doc-title')?.value === 'Trip'");
});

test("a rewrite is previewed, replaces the selection and is undone in one step", async () => {
  await app.click(".ProseMirror p", "Pack", { clickCount: 3 });
  await scope("Selection");
  await app.click(".chips button", "Rewrite");
  await answered(3);
  assert.deepEqual(kinds(docNamed("Trip")), ["paragraph", "paragraph"]);
  await app.click(".talk .said:last-child .button", "Insert or Replace");
  await app.waitFor("the preview", "document.querySelector('.agent ins, .agent .answer')");
  await shot("assistant-preview");
  await app.click(".agent .buttons button", "Replace");
  await onDisk("the new text", () => kinds(docNamed("Trip")).join() === "paragraph,bulletList,paragraph");
  assert.match(JSON.stringify(docNamed("Trip").content), /"bold"/);
  assert.match(text(docNamed("Trip").content), /^Pack the red bags/);
  await app.click(".toast button", "Undo");
  await onDisk("the old text", () => /^Pack the blue bags/.test(text(docNamed("Trip").content)) && kinds(docNamed("Trip")).length === 2);
});

test("after the note changed, the result can only be inserted", async () => {
  await app.click(".ProseMirror p", "Dentist"); await app.press("Home"); await app.type("New: ");
  await app.click(".ProseMirror p", "Pack"); await app.press("Home"); await app.type("Do: ");
  await app.click(".talk .said:last-child .button", "Insert or Replace");
  await app.waitFor("only Insert", "document.querySelector('.agent .buttons .primary')?.textContent === 'Insert Below'");
  assert.match(await visible(".agent"), /can only be inserted/);
  await app.click(".agent .buttons button", "Insert Below");
  await onDisk("both", () => { const t = text(docNamed("Trip").content); return t.includes("Do: Pack the blue bags") && t.includes("Pack the red bags") && t.includes("New: Dentist"); });
  await app.press("ctrl+z");
  await onDisk("without it", () => !text(docNamed("Trip").content).includes("red"));
});

test("an answer can be stopped", async () => {
  await scope("Document");
  await question("Tell me slowly");
  await app.waitFor("some words", "document.querySelector('.doing') && document.querySelector('.talk .said:last-child .answer')?.textContent.includes('word5')");
  await app.click(".ask button[aria-label=Stop]");
  await answered(4);
  assert.match(await app.run("[...document.querySelectorAll('.said .answer')].at(-1).textContent"), /word5.*\(Stopped\.\)$/s);
});

test("a long document is read in parts", async () => {
  await newDoc("Long");
  await app.run(`(() => { const d = new DataTransfer(); d.setData("text/plain", Array.from({ length: 700 }, (_, i) => "Entry " + i + " of the travel diary").join("\\n")); document.querySelector(".ProseMirror").dispatchEvent(new ClipboardEvent("paste", { clipboardData: d, bubbles: true, cancelable: true })); })()`);
  await question("What happened?");
  await answered(5);
  assert.match(await app.run("[...document.querySelectorAll('.said .answer')].at(-1).textContent"), /Combined/);
  assert.match(await visible(".notice"), /in 2 parts/);
});

test("OpenAI gets only what was reviewed, and its answers are kept apart", async () => {
  await app.main.run(`(() => { const real = globalThis.fetch; globalThis.sent = []; globalThis.fetch = async (url, o) => { if (!String(url).startsWith("https:")) return real(url, o); sent.push({ url: String(url), body: JSON.parse(o.body), key: o.headers.Authorization }); return new Response('data: {"type":"response.output_text.delta","delta":"From the cloud"}\\n\\ndata: {"type":"response.completed"}\\n\\n'); }; })()`);
  await app.click(".assistant button[aria-label=More]");
  await app.click(".menu button", "OpenAI API");
  await app.click(".setup button", "Open Assistant Settings");
  await app.waitFor("the settings", "document.querySelector('.settings input[type=password]')");
  await app.click(".settings input[type=password]");
  await app.type("sk-test-only\n");
  await app.waitFor("the key", "document.querySelector('.settings').textContent.includes('API key saved')");
  await shot("assistant-settings");
  await app.press("ctrl+o"); await app.type("Trip\n");
  await app.waitFor("Trip", "document.querySelector('.doc-title')?.value === 'Trip'");
  await scope("Document");
  await question("When?");
  await app.waitFor("the review", "document.querySelector('.sent')?.textContent.includes('Dentist on Friday')");
  assert.deepEqual(await app.main.run("sent"), []);
  await app.click(".agent .buttons button", "Send to OpenAI");
  await answered(1);
  const [request] = await app.main.run("sent");
  assert.deepEqual([request.url, request.key, request.body.store, request.body.input], ["https://api.openai.com/v1/responses", "Bearer sk-test-only", false, [{ role: "user", content: "When?" }]]);
  await onDisk("the cloud conversation", () => chat("-openai").messages[1].text === "From the cloud");
  assert.equal(chat().messages.length, 10);
});

test("clearing removes the conversation; closing unloads the engine", async () => {
  await app.click(".assistant button[aria-label=More]");
  await app.click(".menu button", "On This Computer");
  await app.waitFor("the local conversation", "document.querySelectorAll('.asked').length === 5");
  await app.click(".assistant button[aria-label=More]");
  await app.click(".menu button", "Clear Conversation");
  await app.click(".dialog .buttons button", "Clear");
  await app.waitFor("empty", "document.querySelector('.hello')");
  assert.ok(!existsSync(path.join(app.vault, "assistant", `${library().space.id}.json`)));
  await app.press("ctrl+j");
  await app.waitFor("unloaded", "window.draft.assistantInfo().then((i) => i.loaded === null)");
  assert.deepEqual(app.problems, []);
});
