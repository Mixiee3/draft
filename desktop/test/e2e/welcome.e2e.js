// The first launch: a few choices, then never again.
import assert from "node:assert/strict";
import path from "node:path";
import { rmSync } from "node:fs";
import { after, test } from "node:test";
import { launch } from "./driver.mjs";
import { fileURLToPath } from "node:url";

const extraEnv = { DRAFT_NO_WELCOME: "", DRAFT_ENGINE: fileURLToPath(new URL("../fixtures/fake-engine.mjs", import.meta.url)) };
let app;
after(async () => { app?.kill(); await app?.exited; if (app) rmSync(app.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); });

test("a new vault opens with the welcome choices, which are saved", async () => {
  app = await launch({ extraEnv });
  await app.waitFor("the welcome", "document.querySelector('.welcome')?.textContent.includes('Download · 1.59 GB')");
  if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, "welcome.png"));
  await app.click(".welcome .segmented button", "Dark");
  await app.click(".welcome button", "Set Up Sync");
  await app.waitFor("the sync settings", "!document.querySelector('.welcome') && document.querySelector('.settings').textContent.includes('Shared folder')");
  await app.quit();
});
test("the second launch goes straight to the notes", async () => {
  app = await launch({ dir: app.dir, extraEnv });
  assert.equal(await app.run("!!document.querySelector('.welcome')"), false);
  assert.match(await app.run("window.draft.boot().then((b) => b.library.settings.theme)"), /dark/);
  assert.deepEqual(app.problems, []);
});
