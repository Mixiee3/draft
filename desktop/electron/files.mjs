// File dialogs, exports and printing for the main process.
import { app, BrowserWindow, dialog, shell } from "electron";
import { promises as fs } from "node:fs";
import path from "node:path";
import { siteFiles } from "./site.mjs";
import { safeFileName } from "../src/core/markdown.js";
import { writeAtomic } from "../src/core/vault.js";
import { t } from "./texts.mjs";

const IMAGE_EXT = ["png", "jpg", "jpeg", "gif", "webp", "avif", "bmp", "svg"];
const MAX_ASSET = 200 * 1024 * 1024;
const RISKY = /\.(sh|bash|desktop|appimage|run|exe|bat|cmd|com|msi|ps1|vbs|js|jar|py|scr|lnk)$/i;
const PAGE_LOAD_MS = 20_000;

async function readForVault(file) {
  const { size } = await fs.stat(file);
  if (size > MAX_ASSET) throw new Error(`“${path.basename(file)}” is larger than 200 MB.`);
  return { data: await fs.readFile(file), name: path.basename(file), size };
}

async function pick(win, options) {
  const { canceled, filePaths } = await dialog.showOpenDialog(win, options);
  return canceled ? [] : filePaths;
}

export async function pickImage(win, vault) {
  const [file] = await pick(win, { title: t("Choose an image"), properties: ["openFile"], filters: [{ name: t("Images"), extensions: IMAGE_EXT }] });
  if (!file) return null;
  const { data, name, size } = await readForVault(file);
  return { assetId: await vault.putAsset(data, path.extname(file)), name, size };
}

export async function pickFiles(win, vault) {
  const out = [];
  for (const file of await pick(win, { title: t("Attach files"), properties: ["openFile", "multiSelections"] })) {
    const { data, name, size } = await readForVault(file);
    const ext = path.extname(file).slice(1).toLowerCase();
    out.push({ assetId: await vault.putAsset(data, ext), name, size, isImage: IMAGE_EXT.includes(ext) });
  }
  return out;
}

/** Opens a copy, so other programs never edit the stored original. Programs and scripts are only shown in their folder. */
export async function openAsset(vault, assetId, name) {
  const stored = vault.assetPath(assetId); // refuses anything that is not an asset name
  const dir = await fs.mkdtemp(path.join(app.getPath("temp"), "draft-attachment-")); // readable by this user only
  const copy = path.join(dir, safeFileName(name || assetId));
  await fs.copyFile(stored, copy);
  if (RISKY.test(copy)) return shell.showItemInFolder(copy);
  const problem = await shell.openPath(copy);
  if (problem) throw new Error(problem);
  return null;
}

export async function exportFiles(win, vault, name, bundle) {
  const [parent] = await pick(win, { title: t("Export to folder"), buttonLabel: t("Export"), properties: ["openDirectory", "createDirectory"] });
  return parent ? vault.writeExport(parent, safeFileName(name, "Draft export"), bundle) : null;
}

const TEXT_KINDS = {
  csv: { title: "Import CSV", properties: ["openFile"], filters: [{ name: "CSV", extensions: ["csv", "txt"] }] },
};
export async function pickText(win, kind) {
  if (!Object.hasOwn(TEXT_KINDS, kind)) throw new Error("Invalid argument");
  const files = await pick(win, { ...TEXT_KINDS[kind], title: t(TEXT_KINDS[kind].title) });
  return Promise.all(files.map(async (f) => ({ name: path.basename(f, path.extname(f)), text: await fs.readFile(f, "utf8") })));
}

const NOTE_TYPES = ["md", "markdown", "txt", "html", "htm", "opml", "json"], NOTE_LIMIT = 100 * 1024 * 1024;
let importedFrom = []; // folders of the files picked last: a Draft export has its attachments beside it
export async function pickNotes(win) {
  const picked = await pick(win, { title: t("Import notes"), properties: ["openFile", "multiSelections"], filters: [{ name: t("Notes"), extensions: NOTE_TYPES }] });
  importedFrom = [...new Set(picked.map((f) => path.dirname(f)))];
  return Promise.all(picked.map(async (f) => {
    if ((await fs.stat(f)).size > NOTE_LIMIT) throw new Error(`“${path.basename(f)}” is larger than 100 MB.`);
    return { name: path.basename(f, path.extname(f)), type: path.extname(f).slice(1).toLowerCase(), text: await fs.readFile(f, "utf8") };
  }));
}
/** Takes the named attachments in from the export's assets folder; returns how many are missing. A name is its content's checksum, so a wrong file can't pass as one. */
export async function importAssets(vault, names) {
  let missing = 0;
  for (const name of new Set(names)) {
    vault.assetPath(name); // refuses anything that is not an asset name
    const found = (await Promise.all(importedFrom.map((dir) => fs.readFile(path.join(dir, "assets", name)).catch(() => null)))).find(Boolean);
    if (!found || (await vault.putAsset(found, path.extname(name))) !== name) missing++;
  }
  return missing;
}

async function saveAs(win, name, ext) {
  const { canceled, filePath } = await dialog.showSaveDialog(win, { defaultPath: `${safeFileName(name)}.${ext}`, filters: [{ name: ext.toUpperCase(), extensions: [ext] }] });
  return canceled ? null : filePath || null;
}
export async function saveText(win, name, ext, text) {
  if (ext !== "csv") throw new Error("Invalid argument");
  const file = await saveAs(win, name, ext);
  if (file) await writeAtomic(file, text);
  return file;
}

/** The website: pages that share one stylesheet, its fonts, and the images they show. */
export async function exportSite(win, { vault, dist }, name, pages) {
  const [parent] = await pick(win, { title: t("Export website to folder"), buttonLabel: t("Export"), properties: ["openDirectory", "createDirectory"] });
  if (!parent) return null;
  const { files, assets } = await siteFiles(pages, dist);
  return vault.writeExport(parent, safeFileName(`${name} site`, "Draft site"), { files, assets });
}

/** Runs `use` with a hidden, script-free window that shows `html`. */
async function withPage(html, use, { offscreen = false } = {}) {
  const file = path.join(app.getPath("temp"), `draft-print-${process.pid}-${Date.now()}.html`);
  await fs.writeFile(file, html, { mode: 0o600, flag: "wx" });
  const page = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { sandbox: true, javascript: false, partition: "draft-export", offscreen } });
  try {
    await Promise.race([page.loadFile(file), new Promise((_, no) => setTimeout(() => no(new Error("The page took too long to render.")), PAGE_LOAD_MS))]);
    return await use(page.webContents);
  } finally {
    page.destroy();
    await fs.rm(file, { force: true });
  }
}

const PICTURE_WIDTH = 900, PICTURE_MAX = 30_000;
/** The whole page as one picture. It is taller than any window, so the page's debugger takes it; a hidden window only paints offscreen. */
async function picture(wc) {
  wc.debugger.attach("1.3");
  try {
    const { cssContentSize } = await wc.debugger.sendCommand("Page.getLayoutMetrics");
    const height = Math.min(PICTURE_MAX, Math.ceil(cssContentSize.height));
    const { data } = await wc.debugger.sendCommand("Page.captureScreenshot", { format: "png", captureBeyondViewport: true, clip: { x: 0, y: 0, width: PICTURE_WIDTH, height, scale: 1 } });
    return Buffer.from(data, "base64");
  } finally { wc.debugger.detach(); }
}

const PDF_OPTIONS = { printBackground: true, preferCSSPageSize: true, pageSize: "A4" };

export async function exportHtml(win, name, kind, html) {
  const filePath = await saveAs(win, name, kind);
  if (!filePath) return null;
  const data = kind === "html" ? html : kind === "pdf" ? await withPage(html, (wc) => wc.printToPDF(PDF_OPTIONS)) : await withPage(html, picture, { offscreen: true });
  await writeAtomic(filePath, data);
  return filePath;
}

export const printHtml = (html) => withPage(html, (wc) => new Promise((ok, no) => {
  wc.print({ printBackground: true }, (done, reason) => (done || /cancel/i.test(reason) ? ok(done) : no(new Error(reason))));
}));
