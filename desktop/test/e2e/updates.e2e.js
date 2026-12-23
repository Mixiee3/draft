// An update from the list to the installer: checked, downloaded, compared to its checksum and started when Draft quits.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { app, library, onDisk, restart, useApp } from "./helpers.mjs";

const isWindows = process.platform === "win32";
const marker = path.join(os.tmpdir(), `draft-update-${process.pid}`);
const program = Buffer.from(`#!/bin/sh\necho installed > "${marker}"\n`), name = isWindows ? "Draft-Setup-9.2.0.exe" : "Draft-Installer-9.2.0.AppImage";
let digest = createHash("sha256").update(program).digest("hex");
const env = {};
const server = createServer((req, res) => {
  if (req.url.endsWith(name)) { res.setHeader("Content-Length", program.length); res.end(program); return; }
  const tag = `${isWindows ? "windows" : "linux"}-v9.2.0`;
  res.end(JSON.stringify([{ tag_name: tag, html_url: `https://github.com/Mixiee3/draft/releases/tag/${tag}`, published_at: "2026-12-24T10:00:00Z", body: "# Draft\n\n- **Faster** search\n", assets: [{ name, size: program.length, digest: `sha256:${digest}`, browser_download_url: `${env.DRAFT_RELEASES_FILES}${name}` }] }]));
});
before(async () => { await new Promise((ok) => server.listen(0, "127.0.0.1", ok)); env.DRAFT_RELEASES_URL = `http://127.0.0.1:${server.address().port}/list`; env.DRAFT_RELEASES_FILES = `http://127.0.0.1:${server.address().port}/files/`; });
after(() => { server.close(); rmSync(marker, { force: true }); });
useApp(env);

const shows = (what, text) => app.waitFor(what, `document.querySelector('.modal.update')?.textContent.includes(${JSON.stringify(text)})`);
const check = async () => { await app.press("ctrl+,"); await app.click(".rail .row", "Updates"); await app.click(".settings .button", "Check for Updates"); await shows("the update", "Draft 9.2.0 is available"); };

test("a file that does not match its checksum is refused", async () => {
  const right = digest;
  digest = "0".repeat(64);
  await check();
  await shows("what is new in it", "Faster search");
  await app.click(".update .button.primary", "Download");
  await shows("the refusal", "did not match the published checksum");
  await app.click(".update .button", "Close");
  digest = right;
});

test("the channel changes only after a warning", async () => {
  await app.run("(() => { const s = document.querySelector('select[aria-label=\"Update channel\"]'); s.value = 'beta'; s.dispatchEvent(new Event('change', { bubbles: true })); })()");
  await app.click(".dialog .button", "Cancel");
  assert.equal(await app.run("document.querySelector('select[aria-label=\"Update channel\"]').value"), "stable");
  assert.equal(library().settings.updateChannel, "stable");
});

test("the installer starts when Draft quits, not before", async () => {
  await check();
  await app.click(".update .button.primary", "Download");
  await shows("the download", "matches the checksum");
  if (process.env.SHOTS) await app.screenshot(path.join(process.env.SHOTS, "update.png"));
  await app.click(".update .button", "Install on Quit");
  await app.waitFor("the message", "document.querySelector('.toast')?.textContent.includes('when you quit')");
  assert.equal(existsSync(marker), false);
  assert.deepEqual(app.problems, []);
  if (isWindows) return; // a program made up here cannot run there
  await app.quit();
  await onDisk("the installer's mark", () => readFileSync(marker, "utf8") === "installed\n");
  await restart();
  assert.deepEqual(readdirSync(path.join(app.dir, "profile", "Updates")), [name]);
});
