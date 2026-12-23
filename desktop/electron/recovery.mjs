// Vault Check, repairs and backup archives, as calls the page may make.
import { app, dialog, shell } from "electron";
import { existsSync, promises as fs } from "node:fs";
import path from "node:path";
import { createArchive, restoreArchive } from "../src/core/archive.js";
import { assetList, backupHealth, cleanupCandidates, listBackups, planRestore, previewBackup, trashPaths } from "../src/core/backups.js";
import { rollbackPlan, validateMigration } from "../src/core/migrationcheck.js";
import { checkVault, journals, movedAssetDirs } from "../src/core/vaultcheck.js";
import { applyRepair, planLibraryRebuild, planRepair, undoRepair } from "../src/core/vaultrepair.js";
import { SyncSetup } from "../src/core/sync/setup.js";
import { t } from "./texts.mjs";

const isInside = (dir, folder) => `${path.resolve(folder)}${path.sep}`.startsWith(`${path.resolve(dir)}${path.sep}`);

async function chooseFolder(window, title, buttonLabel) {
  const { canceled, filePaths: [folder] } = await dialog.showOpenDialog(window(), { title: t(title), buttonLabel: t(buttonLabel), defaultPath: app.getPath("documents"), properties: ["openDirectory", "createDirectory"] });
  return canceled || !folder ? null : folder;
}

const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const shown = ({ steps, skipped, files }) => ({ steps, skipped, files: Object.keys(files) });
const names = (v) => { if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) throw new Error("Invalid argument"); return v; };
const ROLLED_BACK = "This vault was rolled back to an older format. Draft opened it read-only so it isn't updated again until you relaunch.";

/** Settings › Recovery › Attachments, Backups and Migration. */
function backupCalls({ vault }) {
  const find = async (dir, wanted) => { const item = (await listBackups(dir)).find((i) => i.path === wanted); if (!item) throw new Error("That backup is gone."); return item; };
  return {
    assets: () => vault.exclusive(assetList),
    backups: () => vault.exclusive(async (dir) => { const items = await listBackups(dir); return { items, health: await backupHealth(dir, items), old: cleanupCandidates(items).map((i) => i.path) }; }),
    previewBackup: (wanted) => vault.exclusive(async (dir) => previewBackup(dir, await find(dir, wanted))),
    showBackup: async (wanted) => { const item = await vault.exclusive((dir) => find(dir, wanted)); shell.showItemInFolder(path.join(vault.dir, ...item.path.split("/"))); },
    /** Moves backups to the system's trash, from where the person can take them back. */
    trashBackups: (chosen) => vault.exclusive(async (dir) => { const files = trashPaths(dir, await listBackups(dir), names(chosen)); for (const f of files) await shell.trashItem(f); return files.length; }),
    /** Puts a copy from before an update, or moved attachments, back. Returns the new backup's name for Undo. */
    restoreBackup: async (wanted) => {
      const done = await vault.exclusive(async (dir) => { const item = await find(dir, wanted); return applyRepair(dir, await planRestore(dir, item), { kind: "restore", summary: `Restore from ${path.posix.basename(item.path)}` }); });
      if (done) vault.reopen();
      return done;
    },
    validateMigration: () => vault.exclusive(validateMigration),
    previewRollback: () => vault.exclusive(async (dir) => shown(await rollbackPlan(dir))),
    rollBack: async () => {
      const done = await vault.exclusive(async (dir) => applyRepair(dir, await rollbackPlan(dir), { kind: "rollback", summary: "Roll back the last migration" }));
      vault.reopen();
      vault.openReadOnly(ROLLED_BACK);
      return done;
    },
  };
}

/** Attachments a version uses that are not in assets/ any more; those moved out as unused can come back. */
function assetCalls({ vault }) {
  const gone = (wanted) => names(wanted).filter((n) => !existsSync(vault.assetPath(n)));
  const copies = async (wanted) => {
    const dirs = await movedAssetDirs(vault.dir);
    return gone(wanted).map((name) => ({ name, from: dirs.map((d) => path.join(d, name)).find((f) => existsSync(f)) }));
  };
  return {
    checkAssets: async (wanted) => { const all = await copies(wanted), recoverable = all.filter((a) => a.from).length; return { recoverable, missing: all.length - recoverable }; },
    recoverAssets: (wanted) => vault.exclusive(async () => {
      if (vault.readOnlyReason) return 0;
      const found = (await copies(wanted)).filter((a) => a.from);
      for (const { name, from } of found) await fs.copyFile(from, vault.assetPath(name), fs.constants.COPYFILE_EXCL);
      return found.length;
    }),
  };
}

export function recoveryCalls({ vault, window, version, syncDir }) {
  const setup = new SyncSetup({ dir: syncDir, vault });
  let made = null; // the last archive or restored copy, for "Show"
  const synced = async () => !!(await setup.config());
  const planFor = async (dir, ids, on) => planRepair(dir, (await checkVault(dir, { synced: on })).issues.filter((i) => ids.includes(i.id)), { synced: on });
  const rebuild = async (use) => { const on = await synced(); return vault.exclusive(async (dir) => use(dir, await planLibraryRebuild(dir, { synced: on }))); };
  return {
    ...backupCalls({ vault }), ...assetCalls({ vault }),
    showMade: () => { if (made) shell.showItemInFolder(made); },
    previewRepair: async (ids) => { const on = await synced(); return shown(await vault.exclusive((dir) => planFor(dir, names(ids), on))); },
    previewRebuild: () => rebuild((_dir, plan) => shown(plan)),
    rebuildLibrary: async () => { const done = await rebuild((dir, plan) => applyRepair(dir, plan, { summary: "Rebuild library.json from notes" })); if (done) vault.reopen(); return done; },
    checkVault: async () => { const on = await synced(); return vault.exclusive((dir) => checkVault(dir, { synced: on })); },
    /** Repairs the chosen problems; returns the backup's name, or null when there was nothing to change. */
    repairVault: async (ids) => {
      const on = await synced();
      const done = await vault.exclusive(async (dir) => { const plan = await planFor(dir, names(ids), on); return applyRepair(dir, plan, { summary: `Repair of ${plural(plan.steps.length, "problem")}` }); });
      if (done) vault.reopen();
      return done;
    },
    undoRepair: async (name) => { if (typeof name !== "string") throw new Error("Invalid argument"); await vault.exclusive((dir) => undoRepair(dir, name)); vault.reopen(); },
    lastRepair: async () => { const last = (await vault.exclusive(journals)).filter((j) => j.journal.kind === "repair" && j.journal.state === "done").at(-1); return last ? { name: last.folder, summary: last.journal.summary, at: last.journal.startedAt } : null; },
    createArchive: async () => {
      const folder = await chooseFolder(window, "Save the backup archive in", "Create Backup");
      if (!folder) return null;
      if (isInside(vault.dir, folder)) throw new Error("Choose a folder outside the vault.");
      const archive = await vault.exclusive((dir) => createArchive(dir, folder, { appVersion: version() }));
      made = archive.file;
      return archive;
    },
    restoreArchive: async () => {
      const { canceled, filePaths: [zip] } = await dialog.showOpenDialog(window(), { title: t("Choose a Draft backup archive"), properties: ["openFile"], filters: [{ name: t("Draft backup"), extensions: ["zip"] }] });
      if (canceled || !zip || !existsSync(zip)) return null;
      const folder = await chooseFolder(window, "Restore a copy into", "Restore Here");
      if (!folder) return null;
      if (isInside(vault.dir, folder)) throw new Error("Choose a folder outside the vault.");
      const { dir, check } = await restoreArchive(zip, folder);
      made = dir;
      return { dir, notes: check.notes, problems: check.issues.filter((i) => i.severity !== "info").length };
    },
  };
}
