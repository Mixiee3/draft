// Sync as the page sees it. The page owns the open documents, so it writes what prepare() returns and then commits.
import { dialog } from "electron";
import { existsSync, promises as fs } from "node:fs";
import os from "node:os";
import { keepVersions } from "../src/core/sync/run.js";
import { MassDeletionError } from "../src/core/sync/engine.js";
import { SyncSetup } from "../src/core/sync/setup.js";
import { writeAtomic } from "../src/core/vault.js";
import { SyncStore } from "../src/core/sync/store.js";
import { t } from "./texts.mjs";

export function syncCalls({ vault, dir, window, companion }) {
  const setup = new SyncSetup({ dir, vault });
  const status = async () => { const c = await setup.config(); return c && { folder: c.folder, name: c.name, key: c.key }; };
  return {
    syncStatus: status,
    syncPickFolder: async () => {
      const { canceled, filePaths: [folder] } = await dialog.showOpenDialog(window(), { title: t("Choose the shared folder"), buttonLabel: t("Use This Folder"), properties: ["openDirectory", "createDirectory"] });
      return canceled || !folder ? null : { folder, exists: await SyncStore.exists(folder) };
    },
    syncStart: async (folder, key) => {
      if (typeof folder !== "string" || !existsSync(folder) || (key != null && typeof key !== "string")) throw new Error("Invalid argument");
      await setup.start({ folder, key, name: os.hostname().slice(0, 60) || "Computer" });
      return status();
    },
    /** The companion for a Mac: one file that runs with Node. */
    syncCompanion: async () => {
      const { canceled, filePath } = await dialog.showSaveDialog(window(), { title: t("Save the companion for Mac"), defaultPath: "draft-sync.mjs" });
      if (canceled || !filePath) return null;
      await writeAtomic(filePath, await fs.readFile(companion));
      return filePath;
    },
    syncStop: () => setup.stop(),
    /** Before the first round: the Spaces of the other computers, so equal ones can become one. */
    syncSpaces: async () => { const engine = await setup.open(); return (await engine.isFirst()) ? engine.remoteSpaces() : null; },
    syncPrepare: async (allowMassDeletion) => {
      const engine = await setup.open(), library = await vault.loadLibrary();
      try {
        const { merged, ...round } = await engine.prepare(library, { allowMassDeletion: allowMassDeletion === true });
        await keepVersions(vault, merged);
        return { ...round, merged: merged.map(({ id, title, conflict }) => ({ id, title, conflict })) };
      } catch (e) {
        if (e instanceof MassDeletionError) return { stopped: e.message };
        throw e;
      }
    },
    syncCommit: async (skipped) => {
      if (!Array.isArray(skipped) || skipped.some((k) => typeof k !== "string")) throw new Error("Invalid argument");
      return (await setup.open()).commit({ skipped });
    },
  };
}
