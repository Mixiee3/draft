// Updates: asks GitHub which versions exist, downloads the installer the user chose, checks it and starts it.
import { app, net } from "electron";
import { spawn } from "node:child_process";
import { chmod, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { FILES, newerRelease } from "../src/core/updates.js";
import { cleanEnv } from "./install.mjs";
import { ModelStore } from "./models.mjs";

const RELEASES = process.env.DRAFT_RELEASES_URL || "https://api.github.com/repos/Mixiee3/draft/releases?per_page=50";
const SOURCE = process.env.DRAFT_RELEASES_FILES || FILES;
const CHECK_MS = 15_000, PROGRESS_MS = 200, CHANNELS = ["stable", "beta", "development"];
/** A copy started from the source folder has nothing an installer could replace. */
const canInstall = () => app.isPackaged || !!process.env.DRAFT_RELEASES_FILES;

export function updateCalls({ window, version, log }) {
  const store = new ModelStore(path.join(app.getPath("userData"), "Updates"));
  let found = null, ready = null;
  app.on("will-quit", () => store.cancel());
  const send = (progress) => { const w = window(); if (w && !w.isDestroyed()) w.webContents.send("draft:update", { progress }); };
  const model = ({ file }) => ({ file: file.name, bytes: file.size, sha256: file.sha256, url: file.url });
  return {
    /** Sends nothing about this computer or its notes. */
    checkUpdate: async (channel = "stable", skipped = null) => {
      if (!CHANNELS.includes(channel) || (skipped !== null && typeof skipped !== "string")) throw new Error("Invalid argument");
      const answer = await net.fetch(RELEASES, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Draft" }, credentials: "omit", signal: AbortSignal.timeout(CHECK_MS) }).catch((e) => { throw new Error("Draft couldn't reach the update server. Check your connection and try again.", { cause: e }); });
      if (!answer.ok) throw new Error(`GitHub answered ${answer.status}.`);
      found = newerRelease(await answer.json(), process.platform, version(), { channel, skipped, files: SOURCE });
      return found && { version: found.version, url: found.url, date: found.date, notes: found.notes, size: found.file?.size ?? null, canInstall: !!found.file && canInstall() };
    },
    /** Downloads the installer of the version last found and compares it to its published checksum. False when cancelled. */
    downloadUpdate: async () => {
      if (!found?.file || !canInstall()) throw new Error("Check for updates first.");
      const wanted = found;
      let last = 0;
      await rm(store.dir, { recursive: true, force: true });
      ready = null;
      if (!(await store.download(model(wanted), (p) => { if (Date.now() - last > PROGRESS_MS) { last = Date.now(); send(p); } }))) return false;
      await chmod(store.path(model(wanted)), 0o755);
      ready = store.path(model(wanted));
      log.write(`downloaded update ${wanted.version}`);
      return true;
    },
    cancelUpdate: () => store.cancel(),
    /** Starts the installer once Draft has saved and quit, at once or whenever that is: it replaces the files Draft runs from. */
    installUpdate: (now) => {
      if (!ready) throw new Error("The update isn't downloaded yet.");
      const program = ready;
      ready = null; // once is enough, however often it is asked for
      log.write("installing an update");
      app.once("will-quit", () => { spawn(program, [], { env: cleanEnv(process.env), cwd: os.homedir(), detached: true, stdio: "ignore" }).unref(); });
      if (now === true) window().close();
    },
  };
}
