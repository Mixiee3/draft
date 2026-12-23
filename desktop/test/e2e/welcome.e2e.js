// The first launch: the welcome, the tour with its own note, then never again. After an update: what's new, once.
import assert from "node:assert/strict";
import path from "node:path";
import { readdirSync, readFileSync, rmSync } from "node:fs";
import { after, test } from "node:test";
import { launch, sleep } from "./driver.mjs";
import { fileURLToPath } from "node:url";

const extraEnv = { DRAFT_NO_WELCOME: "", DRAFT_ENGINE: fileURLToPath(new URL("../fixtures/fake-engine.mjs", import.meta.url)) };
const TITLES = ["Your sidebar and Spaces", "Start a note", "Write, then format", "Make it look yours", "A private Assistant"];
let app;
after(async () => { app?.kill(); await app?.exited; if (app) rmSync(app.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });
const library = () => JSON.parse(readFileSync(path.join(app.vault, "library.json"), "utf8"));
const shot = (name) => (process.env.SHOTS ? app.screenshot(path.join(process.env.SHOTS, `${name}.png`)) : null);
const step = (i) => app.waitFor(TITLES[i], `document.querySelector('.tour-card')?.textContent.includes(${JSON.stringify(TITLES[i])})`);

test("a new vault opens with the welcome, which leads into the tour", async () => {
  app = await launch({ extraEnv });
  await app.waitFor("the welcome", "document.querySelector('.welcome')?.textContent.includes('Plain files you own')");
  await sleep(300);
  await shot("welcome");
  await app.click(".welcome button", "Take the 1-minute Tour");
  await step(0);
  await sleep(300);
  await shot("tour-1");
  await app.press("ArrowRight");
  await step(1);
  await app.press("Enter");
  await step(2);
  await app.waitFor("the tour's note", "document.querySelector('.doc-title')?.value === 'Draft tour' && document.querySelector('.tour-spot')");
  await sleep(300);
  await shot("tour-3");
  await app.press("ArrowLeft");
  await step(1);
  for (const i of [2, 3, 4]) { await app.click(".tour-card .button.primary", "Next"); await step(i); }
  await sleep(300);
  await shot("tour-5");
  await app.press("Escape");
  await app.waitFor("the end", "!document.querySelector('.tour-card')");
  await sleep(900);
  assert.equal(Object.values(library().docs).some((m) => m.title === "Draft tour"), false, "the note goes when it was not changed");
  assert.equal(readdirSync(path.join(app.vault, "docs")).length, Object.keys(library().docs).length);
  assert.equal(library().settings.onboardingSeen, 1);
  assert.deepEqual(app.problems, []);
  await app.quit();
});

test("the second launch goes straight to the notes; a newer version shows what is new once", async () => {
  app = await launch({ dir: app.dir, extraEnv });
  assert.equal(await app.run("!!document.querySelector('.welcome, .whats-new')"), false);
  await app.run("localStorage.setItem('draft-seen-version', '0.0.1')");
  await app.quit();
  app = await launch({ dir: app.dir, extraEnv });
  await app.waitFor("what is new", "document.querySelector('.whats-new')?.textContent.includes(\"What's New in Draft\")");
  await shot("whats-new");
  await app.click(".whats-new .button.primary", "Continue");
  await app.quit();
  app = await launch({ dir: app.dir, extraEnv });
  assert.equal(await app.run("!!document.querySelector('.whats-new')"), false);
  assert.deepEqual(app.problems, []);
});
