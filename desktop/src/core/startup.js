// What stops Draft from opening normally, found before the first write: an interrupted change or a damaged library.
import path from "node:path";
import { migrateLibrary, NewerSchemaError } from "./migrations.js";
import { checkVault, journals, readFileOrNull, readVault } from "./vaultcheck.js";
import { rebuiltLibrary } from "./vaultrepair.js";

export async function startupProblems(dir, { synced = false } = {}) {
  const data = await readFileOrNull(path.join(dir, "library.json"));
  let damaged = false;
  if (data) try { migrateLibrary(data.toString("utf8")); } catch (e) { if (e instanceof NewerSchemaError) return []; damaged = true; }
  if (!damaged && !(await journals(dir)).some((j) => j.journal.state === "writing")) return [];
  return (await checkVault(dir, { synced })).issues.filter((i) => i.severity === "critical");
}

/** The library as far as the note files and the newest readable backup tell; nothing is written. */
export const inMemoryLibrary = async (dir) => rebuiltLibrary(await readVault(dir), true);
