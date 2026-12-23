// Installs Draft for the current Linux user: no root, nothing outside the home folder, notes never touched.
import { execFile } from "node:child_process";
import nodeFs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Electron shows an .asar file as a folder; only its original file system copies it as the file it is.
const plain = process.versions.electron ? (await import("original-fs")).default : nodeFs;
const fs = plain.promises;
const ICON = path.join(path.dirname(fileURLToPath(import.meta.url)), "../assets/icon.png");
/** What an AppImage adds around the app. */
const WRAPPING = /^(AppRun|usr|\.DirIcon|draft\.png|.+\.desktop)$/;
const SPARE_BYTES = 50 * 1024 * 1024;

// Some systems (Ubuntu since 24.04) refuse the sandbox to apps installed without root; Chromium then needs to be told.
const LAUNCHER = `#!/bin/sh
dir=$(dirname "$(readlink -f "$0")")
if unshare -Ur true 2>/dev/null; then exec "$dir/draft" "$@"; fi
exec "$dir/draft" --no-sandbox "$@"
`;

export function places(home = os.homedir(), share = process.env.XDG_DATA_HOME || path.join(home, ".local/share")) {
  const target = path.join(home, ".local/opt/draft");
  return { target, launcher: path.join(target, "draft-launch"), entry: path.join(share, "applications/draft.desktop"), icon: path.join(share, "icons/hicolor/512x512/apps/draft.png"), vault: path.join(share, "Draft/Vault") };
}

/** A path inside the quotes of an Exec line. */
const quoted = (p) => `"${p.replace(/[\\"`$]/g, "\\\\$&").replaceAll("%", "%%")}"`;
const desktopEntry = ({ launcher }) => `[Desktop Entry]
Type=Application
Name=Draft
Comment=Local-first notes
Exec=${quoted(launcher)} %u
Icon=draft
Terminal=false
Categories=Office;TextEditor;
MimeType=x-scheme-handler/draft;
StartupWMClass=draft
Actions=uninstall;

[Desktop Action uninstall]
Name=Uninstall Draft…
Exec=${quoted(launcher)} --uninstall
`;

const isDraft = (dir) => plain.existsSync(path.join(dir, "draft")) && plain.existsSync(path.join(dir, "resources/app.asar"));

export function installedVersion({ target } = places()) {
  if (!isDraft(target)) return null;
  try { return JSON.parse(nodeFs.readFileSync(path.join(target, "resources/app.asar/package.json"), "utf8")).version; } catch { return "unknown"; }
}

/** True when the installed Draft runs. This process and its children do not count: the uninstaller is the installed app. */
export function isRunning({ target } = places()) {
  const parents = new Map(), running = [];
  for (const pid of plain.readdirSync("/proc").filter((n) => /^\d+$/.test(n))) {
    try {
      parents.set(pid, plain.readFileSync(`/proc/${pid}/stat`, "utf8").split(") ").pop().split(" ")[1]);
      if (plain.readlinkSync(`/proc/${pid}/exe`).startsWith(path.join(target, "draft"))) running.push(pid);
    } catch { /* ended meanwhile, or another user's */ }
  }
  const isOurs = (pid) => { for (let p = pid; p && p !== "0"; p = parents.get(p)) if (p === String(process.pid)) return true; return false; };
  return running.some((pid) => !isOurs(pid));
}
function refuseWhileRunning(where) { if (isRunning(where)) throw new Error("Draft is open. Quit it first, then try again."); }

async function listFiles(source) {
  const files = [];
  const walk = async (dir) => {
    for (const e of await fs.readdir(path.join(source, dir), { withFileTypes: true })) {
      const name = path.join(dir, e.name);
      if (!dir && WRAPPING.test(e.name)) continue;
      if (e.isDirectory()) await walk(name);
      else files.push({ name, link: e.isSymbolicLink(), size: e.isFile() ? (await fs.stat(path.join(source, name))).size : 0 });
    }
  };
  await walk("");
  return files;
}

async function copyAll(source, to, files, onProgress) {
  const total = files.reduce((n, f) => n + f.size, 0);
  let done = 0;
  for (const { name, link, size } of files) {
    const from = path.join(source, name), file = path.join(to, name);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (link) await fs.symlink(await fs.readlink(from), file); else await fs.copyFile(from, file);
    done += size;
    onProgress(done / total);
  }
}

async function checkSpace(dir, bytes) {
  const { bavail, bsize } = await fs.statfs(dir), missing = bytes + SPARE_BYTES - bavail * bsize;
  if (missing > 0) throw new Error(`There is not enough free space. ${Math.ceil(missing / 1e6)} MB more is needed.`);
}

/** Desktops that keep an index of which app opens which link need it rebuilt; the rest have no such program. */
function refreshLinks({ entry }) {
  return new Promise((resolve) => {
    execFile("update-desktop-database", [path.dirname(entry)], (e) => { if (e && e.code !== "ENOENT") console.error("Could not refresh the link index:", e.message); resolve(); });
  });
}

/** Copies the app next to its place and swaps it in at the end, so a failure leaves the installed version working. */
export async function install({ source, where = places(), onProgress = () => {} }) {
  if (!isDraft(source)) throw new Error("This copy of Draft is incomplete. Download it again.");
  refuseWhileRunning(where);
  const { target, launcher, entry, icon } = where, fresh = `${target}.new`, old = `${target}.old`;
  // A stop between the two renames of an earlier update left the only copy here.
  if (!plain.existsSync(target) && isDraft(old)) await fs.rename(old, target);
  if (plain.existsSync(target) && !isDraft(target)) throw new Error(`${target} already exists and is not Draft. Move it away first.`);
  for (const file of [target, entry, icon]) await fs.mkdir(path.dirname(file), { recursive: true });
  for (const left of [fresh, old]) await fs.rm(left, { recursive: true, force: true });
  try {
    const files = await listFiles(source);
    await checkSpace(path.dirname(target), files.reduce((n, f) => n + f.size, 0));
    await copyAll(source, fresh, files, onProgress);
    await fs.writeFile(path.join(fresh, path.basename(launcher)), LAUNCHER, { mode: 0o755 });
    refuseWhileRunning(where);
    const replaces = plain.existsSync(target);
    if (replaces) await fs.rename(target, old);
    try { await fs.rename(fresh, target); } catch (e) { if (replaces) await fs.rename(old, target); throw e; }
  } catch (e) {
    await fs.rm(fresh, { recursive: true, force: true });
    throw e;
  }
  await fs.rm(old, { recursive: true, force: true });
  await fs.writeFile(icon, nodeFs.readFileSync(ICON));
  await fs.writeFile(entry, desktopEntry(where));
  await refreshLinks(where);
}

export async function uninstall({ where = places() } = {}) {
  refuseWhileRunning(where);
  const { target, entry, icon } = where;
  if (plain.existsSync(target) && !isDraft(target)) throw new Error(`${target} is not Draft, so nothing was removed.`);
  for (const file of [entry, icon, target]) await fs.rm(file, { recursive: true, force: true });
  await refreshLinks(where);
}

/** The environment without what the AppImage put in: its folders are gone once the installer closes. */
export function cleanEnv(env) {
  const { APPDIR } = env;
  const kept = Object.entries(env).filter(([k]) => !/^(APPDIR|APPIMAGE.*|ARGV0|OWD)$/.test(k));
  if (!APPDIR) return Object.fromEntries(kept);
  const strip = (v) => (v.includes(APPDIR) ? v.split(":").filter((p) => p && !p.startsWith(APPDIR)).join(":") : v);
  return Object.fromEntries(kept.map(([k, v]) => [k, strip(v)]).filter(([, v]) => v !== ""));
}
