#!/usr/bin/env node
// Companion for Draft on the Mac (or a computer without the Linux app): syncs its vault with the shared folder.
//   node draft-sync.mjs start <folder> [key]   turn sync on; prints the key when the sync is new
//   node draft-sync.mjs sync                   one round
//   node draft-sync.mjs watch                  a round every minute, until Ctrl+C
//   node draft-sync.mjs status | stop
// While Draft is open its vault is only read. Changes from other computers go in once Draft is closed.
import { execFile } from "node:child_process";
import { cpSync, existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs, promisify } from "node:util";
import { syncVault } from "../src/core/sync/run.js";
import { SyncSetup } from "../src/core/sync/setup.js";
import { Vault } from "../src/core/vault.js";

const EVERY = 60_000, OLDEST_NODE = 20;
const run = promisify(execFile), wait = (ms) => new Promise((r) => setTimeout(r, ms));

function support() {
  if (process.platform === "darwin") return path.join(os.homedir(), "Library/Application Support/Draft");
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? os.homedir(), "Draft");
  return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local/share"), "Draft");
}
/** True when Draft runs, and also when that cannot be found out: then nothing is written. */
async function draftIsOpen() {
  if (process.platform === "win32") return (await run("tasklist", ["/FI", "IMAGENAME eq Draft.exe"])).stdout.includes("Draft.exe");
  try { await run("pgrep", ["-ix", process.platform === "darwin" ? "draft" : "draft|draft-linux"]); return true; } catch (e) { return e.code !== 1; }
}

const describe = (r) => [
  r.applied && `${r.applied} change(s) taken in`, r.sent && `${r.sent} sent`, (r.received || r.uploaded) && `${r.received + r.uploaded} attachment(s) copied`,
  r.held && `${r.held} change(s) wait until you close Draft`, r.waiting.length && `waiting for files from ${r.waiting.join(", ")}`,
  ...r.merged.filter((m) => m.conflict).map((m) => `“${m.title || "Untitled"}” was changed on two computers: the newer text stays, both versions are in its history`),
].filter(Boolean).join("; ") || "up to date";

async function round({ setup, vault, allowMassDeletion, open }) {
  // Opened anew each time: Draft itself writes the vault between rounds.
  return syncVault({ vault, engine: await setup.open(), publishOnly: await open(), allowMassDeletion });
}

async function main() {
  if (Number(process.versions.node.split(".")[0]) < OLDEST_NODE) throw new Error(`This needs Node ${OLDEST_NODE} or newer.`);
  const { values, positionals: [command, folder, key] } = parseArgs({ allowPositionals: true, options: { vault: { type: "string" }, "allow-mass-deletion": { type: "boolean", default: false }, state: { type: "string" } } });
  const vaultDir = path.resolve(values.vault ?? process.env.DRAFT_DATA_DIR ?? path.join(support(), "Vault")), vault = new Vault(vaultDir);
  const setup = new SyncSetup({ dir: path.resolve(values.state ?? path.join(support(), "Sync")), vault });
  // Another vault given by hand is not the one the app has open.
  const open = values.vault ? async () => false : draftIsOpen, options = { setup, vault, open, allowMassDeletion: values["allow-mass-deletion"] };
  switch (command) {
    case "start": {
      if (!folder) throw new Error("Which folder? Example: node draft-sync.mjs start ~/Sync");
      if (!existsSync(path.join(vaultDir, "library.json"))) throw new Error(`There is no Draft vault in ${vaultDir}. Open Draft once, or give --vault <folder>.`);
      if (await setup.config()) throw new Error("Sync is already on. Use “stop” first.");
      if (await open()) throw new Error("Close Draft first: the first sync writes to its vault.");
      const backup = `${vaultDir} before sync ${new Date().toISOString().slice(0, 19).replaceAll(":", "-")}`;
      cpSync(vaultDir, backup, { recursive: true, errorOnExist: true });
      console.log(`A copy of your vault is in ${backup}`);
      const config = await setup.start({ folder: path.resolve(folder), key, name: os.hostname().replace(/\.local$/, "").slice(0, 60) });
      if (!key) console.log(`Sync key for your other computers (keep it private):\n${config.key}`);
      console.log(describe(await round(options)));
      return;
    }
    case "sync": console.log(describe(await round(options))); return;
    case "watch":
      for (;;) {
        await round(options).then((r) => { const text = describe(r); if (text !== "up to date") console.log(new Date().toLocaleTimeString(), text); }, (e) => console.error(new Date().toLocaleTimeString(), e.message));
        await wait(EVERY);
      }
    case "status": { const c = await setup.config(); console.log(c ? `Sync is on: ${c.folder}\nVault: ${vaultDir}\nThis computer: ${c.name}\nDraft is ${(await open()) ? "open" : "closed"}` : "Sync is off."); return; }
    case "stop": await setup.stop(); console.log("Sync is off on this computer. Your notes and the shared folder are unchanged."); return;
    default: throw new Error("Use: start <folder> [key], sync, watch, status or stop");
  }
}
main().catch((e) => { console.error(e.message); process.exitCode = 1; });
