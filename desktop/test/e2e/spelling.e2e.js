// Spell checking in the running app: dictionaries come with Draft, corrections from the right-click menu.
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { test } from "node:test";
import { sleep } from "./driver.mjs";
import { app, docNamed, newDoc, onDisk, saved, text, useApp } from "./helpers.mjs";

useApp();
const rightClick = async (word) => {
  await app.waitFor("no menu", "!document.querySelector('.menu')");
  const spot = await app.run(`(() => { const w = document.createTreeWalker(document.querySelector(".ProseMirror"), NodeFilter.SHOW_TEXT); for (let n; (n = w.nextNode());) { const i = n.data.indexOf(${JSON.stringify(word)}); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${word.length}); const b = r.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; } } })()`);
  for (const t of ["mousePressed", "mouseReleased"]) await app.pointer(t, ...spot, { button: "right" });
  await app.waitFor("the menu", "document.querySelector('.menu')");
  return app.run("[...document.querySelectorAll('.menu [role=menuitem] span')].map((e) => e.textContent).join('|')");
};

/** The system checks new text a moment after it was typed, on Windows a longer one: its menu knows the word only then. */
const misspelled = async (word) => {
  for (let tries = 20; ; tries--) {
    const menu = await rightClick(word);
    if (!tries || /Add to Dictionary/.test(menu)) return menu;
    await app.press("Escape");
    await sleep(300);
  }
};

test("a misspelled word is corrected from the menu; Czech and English are both known", async () => {
  await newDoc("Words");
  await app.type("Hello wrold and dobrý den and qwrtzk here ");
  await saved();
  const menu = await misspelled("wrold");
  assert.match(menu, /world/);
  assert.match(menu, /Add to Dictionary/);
  if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, "spelling.png"));
  await app.click(".menu button", "world");
  await onDisk("the correction", () => text(docNamed("Words").content).startsWith("Hello world and"));
  if (process.platform === "win32") return; // known gap: Windows checks with its own languages, see docs/PLATFORMS.md
  assert.doesNotMatch(await rightClick("dobrý"), /Dictionary/);
  await app.press("Escape");
});
test("an added word is right from then on, and Off marks nothing", async () => {
  assert.match(await misspelled("qwrtzk"), /Add to Dictionary/);
  await app.click(".menu button", "Add to Dictionary");
  await app.click(".ProseMirror p"); await app.press("End"); await app.type("qwrtzk mistke ");
  assert.doesNotMatch(await rightClick("qwrtzk"), /Dictionary/);
  await app.press("Escape");
  assert.match(await misspelled("mistke"), /mistake/);
  await app.press("Escape");
  await app.press("ctrl+,");
  await app.click(".settings-tabs button, .row", "Editor");
  await app.click(".settings button[aria-label='Check spelling'], .settings [role=switch][aria-label='Check spelling']");
  await app.waitFor("off", "window.draft.spelling(null).then((s) => s.on === false)");
});
test("no dictionary was fetched", () => {
  assert.deepEqual(readdirSync(path.join(app.dir, "profile/Dictionaries")).sort(), ["cs-CZ-3-0.bdic", "en-US-10-1.bdic"]);
  assert.deepEqual(app.problems, []);
});
