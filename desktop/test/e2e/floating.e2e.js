// The Assistant's own window, pinning it, and reading answers aloud.
import assert from "node:assert/strict";
import { mkdirSync, truncateSync, writeFileSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { MODELS } from "../../src/core/assistant.js";
import { app, docNamed, library, newDoc, onDisk, saved, text, useApp, visible } from "./helpers.mjs";

useApp({ DRAFT_ENGINE: fileURLToPath(new URL("../fixtures/fake-engine.mjs", import.meta.url)) });
const inFloat = (code) => app.run(`((document) => (${code}))(window.open("", "draft-assistant").document)`);
const floatHas = (what, code) => app.waitFor(what, `((document) => (${code}))(window.open("", "draft-assistant").document)`);
const windows = () => app.main.run("require('electron').BrowserWindow.getAllWindows().length");

test("the Assistant floats in its own window, works there and is pinned again", async () => {
  const models = path.join(app.dir, "models"), file = path.join(models, MODELS[0].file);
  mkdirSync(models); writeFileSync(file, ""); truncateSync(file, MODELS[0].bytes);
  await newDoc("Trip");
  await app.type("Dentist on Friday");
  await saved();
  await app.press("ctrl+j");
  await app.click(".assistant button[aria-label='Float in Its Own Window']");
  await onDisk("the choice", () => library().settings.assistantPinned === false);
  await app.waitFor("the panel gone", "!document.querySelector('.assistant')");
  assert.equal(await windows(), 2);
  await floatHas("the field", "!!document.querySelector('.ask textarea')");
  await inFloat("(() => { const f = document.querySelector('.ask textarea'); f.value = 'When is the dentist?'; f.dispatchEvent(new Event('input', { bubbles: true })); })()");
  await floatHas("the send button", "!document.querySelector('.ask button[aria-label^=Send]').disabled");
  await inFloat("document.querySelector('.ask button[aria-label^=Send]').click()");
  await floatHas("the answer", "document.querySelector('.said .answer')?.textContent.includes('Friday') && !document.querySelector('.doing')");
  assert.ok(await inFloat("getComputedStyle(document.documentElement).getPropertyValue('--accent') !== ''"));
  await inFloat("document.querySelector('button[aria-label=More]').click()");
  await floatHas("its menu", "document.querySelector('.menu')?.textContent.includes('Assistant Settings')");
  assert.equal(await app.run("!!document.querySelector('.menu')"), false);
  await inFloat("document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))");
  await inFloat("document.querySelector('button[aria-label=\"Pin to the Window\"]').click()");
  await app.waitFor("the panel", "!!document.querySelector('.assistant .said')");
  await app.waitFor("one window", "true");
  await onDisk("pinned", () => library().settings.assistantPinned === true);
  assert.equal(await windows(), 1);
});

test("closing the floating window closes the Assistant", async () => {
  await app.click(".assistant button[aria-label='Float in Its Own Window']");
  await floatHas("the field", "!!document.querySelector('.ask textarea')");
  await inFloat("document.defaultView.close()");
  await app.waitFor("the button off", "document.querySelector('[data-tour=assistant]').getAttribute('aria-pressed') === 'false'");
  assert.equal(await windows(), 1);
  await app.press("ctrl+j");
  await floatHas("it again in its window", "!!document.querySelector('.said')");
  await inFloat("document.querySelector('button[aria-label=\"Pin to the Window\"]').click()");
  await app.waitFor("the panel", "!!document.querySelector('.assistant .said')");
});

test("an answer is read aloud with a voice of this computer, without source numbers", async () => {
  await app.run("(() => { window.said = []; const s = { getVoices: () => [{ localService: false, lang: 'en-US', name: 'Cloud' }, { localService: true, lang: 'en-GB', name: 'Here' }], speak: (u) => window.said.push([u.text, u.voice?.name ?? u.wanted]), cancel: () => { window.said.push('stopped'); }, addEventListener() {}, removeEventListener() {} }; Object.defineProperty(window, 'speechSynthesis', { value: s, configurable: true }); window.SpeechSynthesisUtterance = class { constructor(t) { this.text = t; } }; })()");
  await app.click(".said-actions button", "Read Aloud");
  const [words, voice] = (await app.run("window.said"))[0];
  assert.equal(voice, "Here");
  assert.ok(words.includes("Friday") && !/\[\d/.test(words));
  await app.click(".said-actions button", "Stop");
  assert.deepEqual((await app.run("window.said")).at(-1), "stopped");
  await app.press("ctrl+j");
});
