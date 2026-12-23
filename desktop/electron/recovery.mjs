// Vault Check, repairs, backup archives and the update check, as calls the page may make.
import { app, dialog, net } from "electron";
import { existsSync } from "node:fs";
import path from "node:path";
import { createArchive, restoreArchive } from "../src/core/archive.js";
import { newerRelease } from "../src/core/updates.js";
import { checkVault, journals } from "../src/core/vaultcheck.js";
import { applyRepair, planRepair, undoRepair } from "../src/core/vaultrepair.js";
import { SyncSetup } from "../src/core/sync/setup.js";

const RELEASES = process.env.DRAFT_RELEASES_URL || "https://api.github.com/repos/Mixiee3/draft/releases?per_page=50";
const UPDATE_MS = 15_000;

const isInside = (dir, folder) => `${path.resolve(folder)}${path.sep}`.startsWith(`${path.resolve(dir)}${path.sep}`);

async function chooseFolder(window, title, buttonLabel) {
  const { canceled, filePaths: [folder] } = await dialog.showOpenDialog(window(), { title, buttonLabel, defaultPath: app.getPath("documents"), properties: ["openDirectory", "createDirectory"] });
  return canceled || !folder ? null : folder;
}

export function recoveryCalls({ vault, window, version, syncDir }) {
  const setup = new SyncSetup({ dir: syncDir, vault });
  const synced = async () => !!(await setup.config());
  return {
    checkVault: async () => { const on = await synced(); return vault.exclusive((dir) => checkVault(dir, { synced: on })); },
    /** Repairs the chosen problems; returns the backup's name, or null when there was nothing to change. */
    repairVault: async (ids) => {
      if (!Array.isArray(ids)) throw new Error("Invalid argument");
      const on = await synced();
      const done = await vault.exclusive(async (dir) => {
        const issues = (await checkVault(dir, { synced: on })).issues.filter((i) => ids.includes(i.id));
        return applyRepair(dir, await planRepair(dir, issues, { synced: on }), { summary: `Repair of ${issues.length} problem${issues.length === 1 ? "" : "s"}` });
      });
      if (done) vault.reopen();
      return done;
    },
    undoRepair: async (name) => { if (typeof name !== "string") throw new Error("Invalid argument"); await vault.exclusive((dir) => undoRepair(dir, name)); vault.reopen(); },
    lastRepair: async () => { const last = (await vault.exclusive(journals)).filter((j) => j.journal.kind === "repair" && j.journal.state === "done").at(-1); return last ? { name: last.folder, summary: last.journal.summary, at: last.journal.startedAt } : null; },
    createArchive: async () => {
      const folder = await chooseFolder(window, "Save the backup archive in", "Create Backup");
      if (!folder) return null;
      if (isInside(vault.dir, folder)) throw new Error("Choose a folder outside the vault.");
      return vault.exclusive((dir) => createArchive(dir, folder, { appVersion: version() }));
    },
    restoreArchive: async () => {
      const { canceled, filePaths: [zip] } = await dialog.showOpenDialog(window(), { title: "Choose a Draft backup archive", properties: ["openFile"], filters: [{ name: "Draft backup", extensions: ["zip"] }] });
      if (canceled || !zip || !existsSync(zip)) return null;
      const folder = await chooseFolder(window, "Restore a copy into", "Restore Here");
      if (!folder) return null;
      if (isInside(vault.dir, folder)) throw new Error("Choose a folder outside the vault.");
      const { dir, check } = await restoreArchive(zip, folder);
      return { dir, notes: check.notes, problems: check.issues.filter((i) => i.severity !== "info").length };
    },
    /** Asks GitHub which releases exist; sends nothing about this computer or its notes. */
    checkUpdate: async () => {
      const answer = await net.fetch(RELEASES, { headers: { Accept: "application/vnd.github+json", "User-Agent": "Draft" }, credentials: "omit", signal: AbortSignal.timeout(UPDATE_MS) });
      if (!answer.ok) throw new Error(`GitHub answered ${answer.status}.`);
      return newerRelease(await answer.json(), process.platform, version());
    },
  };
}
