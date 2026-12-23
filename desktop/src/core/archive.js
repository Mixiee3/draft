// A whole vault in one .zip with a checksummed manifest, in the Mac app's layout (BackupArchive.swift).
// Restoring writes a new folder and checks every file; it never writes over a vault.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { encodeJSON, isObject } from "./json.js";
import { DOC_SCHEMA, LIBRARY_SCHEMA } from "./model.js";
import { writeAtomic } from "./vault.js";
import { checkVault, listDir } from "./vaultcheck.js";
import { stampOf } from "./vaultrepair.js";
import { openZip, writeZip } from "./zip.js";

const INCLUDED = ["library.json", "docs", "assets", "history", "backups", "agent-requests", "assistant"];
const MANIFEST_LIMIT = 64 * 1024 * 1024, FILE_LIMIT = 1024 * 1024 * 1024;
const NOT_OURS = "This isn't a Draft backup archive (no manifest).";
const digest = (data) => createHash("sha256").update(data).digest("hex");

/** The vault's files that belong in an archive, with "/" on every system. The index is left out: it is rebuilt. */
async function filesOf(dir) {
  const out = [];
  for (const top of INCLUDED) {
    const stat = await fs.stat(path.join(dir, top)).catch((e) => { if (e.code === "ENOENT") return null; throw e; });
    if (stat?.isFile()) out.push(top);
    if (!stat?.isDirectory()) continue;
    for (const e of await fs.readdir(path.join(dir, top), { recursive: true, withFileTypes: true })) if (e.isFile() && !e.name.startsWith(".") && !e.name.endsWith(".tmp")) out.push(path.relative(dir, path.join(e.parentPath, e.name)).split(path.sep).join("/"));
  }
  return out.sort();
}

export async function createArchive(dir, folder, { appVersion, now = Date.now() }) {
  const name = `Draft Backup ${stampOf(now)}`, file = path.join(folder, `${name}.zip`), partial = `${file}.partial`;
  const files = [];
  async function* entries() {
    for (const rel of await filesOf(dir)) {
      const data = await fs.readFile(path.join(dir, rel));
      files.push({ path: rel, size: data.length, sha256: digest(data) });
      yield { name: `${name}/vault/${rel}`, data };
    }
    const manifest = { format: 1, appVersion, librarySchema: LIBRARY_SCHEMA, docSchema: DOC_SCHEMA, createdAt: new Date(now).toISOString().replace(/\.\d+Z$/, "Z"), files };
    yield { name: `${name}/manifest.json`, data: Buffer.from(encodeJSON(manifest, { pretty: true })) };
  }
  await fs.mkdir(folder, { recursive: true });
  try { await writeZip(partial, entries(), now); await fs.rename(partial, file); } finally { await fs.rm(partial, { force: true }); }
  return { file, count: files.length };
}

const isSafe = (p) => typeof p === "string" && p !== "" && !/[\\:\0]/.test(p) && p.split("/").every((part) => part && part !== "." && part !== "..");
function readManifest(data) {
  let m;
  try { m = JSON.parse(data.toString("utf8")); } catch (e) { throw new Error(NOT_OURS, { cause: e }); }
  if (!isObject(m) || m.format !== 1 || !Array.isArray(m.files) || !m.files.every((f) => isSafe(f?.path) && Number.isSafeInteger(f.size) && typeof f.sha256 === "string")) throw new Error(NOT_OURS);
  return m;
}

/** Unpacks an archive into a new folder next to others in `folder` and checks the vault in it. */
export async function restoreArchive(zipFile, folder) {
  const target = path.join(folder, `${path.basename(zipFile, path.extname(zipFile))} (restored)`), partial = `${target}.partial`;
  if ((await listDir(folder)).includes(path.basename(target))) throw new Error(`A restored copy is already there: ${path.basename(target)}.`);
  const zip = await openZip(zipFile);
  try {
    const at = zip.names.find((n) => /^[^/]+\/manifest\.json$/.test(n));
    if (!at) throw new Error(NOT_OURS);
    const manifest = readManifest(await zip.read(at, MANIFEST_LIMIT)), root = at.slice(0, -"manifest.json".length);
    await fs.rm(partial, { recursive: true, force: true });
    for (const f of manifest.files) {
      const data = await zip.read(`${root}vault/${f.path}`, FILE_LIMIT).catch(() => null);
      if (!data || digest(data) !== f.sha256) throw new Error(`The archive is damaged: ${f.path} is missing or changed. Nothing was restored.`);
      await writeAtomic(path.join(partial, ...f.path.split("/")), data);
    }
    await fs.rename(partial, target);
  } finally { await zip.close(); await fs.rm(partial, { recursive: true, force: true }); }
  return { dir: target, check: await checkVault(target) };
}
