// A whole sync round on a vault that no app has open: used by the companion for Mac and by the tests.
import { applyChanges, adoptSpaces, split } from "./entities.js";

export async function syncVault({ vault, engine, publishOnly = false, ...options }) {
  let library = await vault.loadLibrary();
  if (!library) throw new Error(`There is no Draft vault in ${vault.dir}.`);
  if (vault.readOnlyReason) throw new Error(vault.readOnlyReason);
  if (await engine.isFirst()) {
    const adopted = adoptSpaces(library, await engine.remoteSpaces());
    if (adopted !== library && publishOnly) throw new Error("Close Draft for the first sync.");
    if (adopted !== library) { library = adopted; await vault.saveLibrary(library); }
  }
  engine.readOnly = publishOnly; // while Draft is open its vault is only read
  const { changes, merged, waiting, devices } = await engine.prepare(library, options);
  if (publishOnly) return { applied: 0, held: changes.length, merged: [], waiting, devices, ...(await engine.commit({ skipped: changes.map(([k]) => k) })) };
  await keepVersions(vault, merged);
  for (const [key, value] of changes) if (key.startsWith("doc:") && value) await vault.saveDoc(value.doc);
  if (changes.length) await vault.saveLibrary(applyChanges(library, changes));
  for (const [key, value] of changes) if (key.startsWith("doc:") && !value) await vault.purgeDoc(split(key)[1]);
  return { applied: changes.length, held: 0, merged, waiting, devices, ...(await engine.commit()) };
}

/** Both sides of a document that was changed twice go into its version history, so nothing is ever lost. */
export async function keepVersions(vault, merged, now = Date.now()) {
  for (const { id, conflict, versions } of merged) if (conflict) for (const [i, doc] of versions.entries()) await vault.snapshotNow({ ...doc, id }, "before-restore", now + i);
}
