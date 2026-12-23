// Draft's main process: the window, the vault on disk and the few system features the page may use.
import { app, BrowserWindow, clipboard, dialog, ipcMain, nativeTheme, net, Notification, protocol, session, shell } from "electron";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { refreshIndex } from "../src/core/vaultindex.js";
import { NewerSchemaError } from "../src/core/migrations.js";
import { emptyLibrary } from "../src/core/model.js";
import { SyncSetup } from "../src/core/sync/setup.js";
import { firstRun } from "../src/core/seed.js";
import { Vault } from "../src/core/vault.js";
import * as files from "./files.mjs";
import { agentCalls } from "./agents.mjs";
import { assistantCalls } from "./assistant.mjs";
import { allowOwnWindows, otherDisplay } from "./ownwindows.mjs";
import { prepareDictionaries, spellingCalls, watchTextMenu } from "./spelling.mjs";
import { onlineCalls } from "./online.mjs";
import { recoveryCalls } from "./recovery.mjs";
import { syncCalls } from "./sync.mjs";
import { updateCalls } from "./updates.mjs";
import { standalone } from "./standalone.mjs";
import { createSupport, linkIn, SAFE_REASON, safeModeAsked } from "./support.mjs";
import { inMemoryLibrary, startupProblems } from "../src/core/startup.js";
import { t } from "./texts.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIST = path.join(ROOT, "dist");
const ORIGIN = "draft-app://app";
const FLUSH_MS = 8000;
const EXTERNAL = /^(https?|mailto):/i;
const CSP = "default-src 'none'; script-src draft-app://app; style-src draft-app://app 'unsafe-inline'; font-src draft-app://app; img-src draft-app: data: blob:; connect-src 'none'; base-uri 'none'; form-action 'none'";

/** The platform's folder for application data. */
const dataDir = () => path.join(process.platform === "linux" ? process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local/share") : app.getPath("appData"), "Draft");
const vaultDir = () => process.env.DRAFT_DATA_DIR || path.join(dataDir(), "Vault");

app.setName("Draft");
if (process.platform === "win32") app.setAppUserModelId("app.draft.desktop"); // the installer's id: notifications and the taskbar need it
if (process.env.DRAFT_PROFILE_DIR) app.setPath("userData", process.env.DRAFT_PROFILE_DIR);
if (process.platform === "linux") {
  app.commandLine.appendSwitch("ozone-platform-hint", "auto");
  app.commandLine.appendSwitch("enable-speech-dispatcher"); // the system's voices, for Read Aloud
}
protocol.registerSchemesAsPrivileged([{ scheme: "draft-app", privileges: { standard: true, secure: true, supportFetchAPI: true } }]);

prepareDictionaries(path.join(ROOT, "assets/dictionaries"));

const safeMode = safeModeAsked();
const vault = new Vault(vaultDir(), { locked: safeMode ? SAFE_REASON : null });
const isFirst = app.requestSingleInstanceLock();
const support = isFirst ? createSupport({ window: () => win, version: () => app.getVersion(), safeMode }) : null;
const syncDir = path.join(app.getPath("userData"), "sync");
let win = null;
let flushed = false;
let link = linkIn(process.argv); // waits for the page to be ready

/* ---------- Window ---------- */

const boundsFile = () => path.join(app.getPath("userData"), "window.json");

function savedBounds() {
  try {
    const b = JSON.parse(readFileSync(boundsFile(), "utf8"));
    return ["x", "y", "width", "height"].every((k) => Number.isFinite(b[k])) ? b : {};
  } catch { return {}; } // first run or a damaged file: use the default size
}

function rememberBounds() {
  try { writeFileSync(boundsFile(), JSON.stringify(win.getNormalBounds())); } catch (e) { console.error("Could not save the window size:", e.message); }
}

const backgroundColor = () => (nativeTheme.shouldUseDarkColors ? "#1f1f20" : "#e9e7e2");

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, ...savedBounds(), minWidth: 480, minHeight: 420, frame: false, title: "Draft", show: false,
    icon: path.join(ROOT, "assets/icon.png"), backgroundColor: backgroundColor(),
    webPreferences: { preload: path.join(ROOT, "electron/preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false, spellcheck: true },
  });
  flushed = false;
  const sendState = () => win?.webContents.send("draft:window-state", { maximized: win.isMaximized(), focused: win.isFocused(), fullScreen: win.isFullScreen() });
  for (const e of ["maximize", "unmaximize", "focus", "blur", "enter-full-screen", "leave-full-screen"]) win.on(e, sendState);
  allowOwnWindows(win, { external: (url) => { if (EXTERNAL.test(url)) shell.openExternal(url); }, background: backgroundColor });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  watchTextMenu(win);
  win.once("ready-to-show", () => win.show());
  win.on("close", (e) => {
    rememberBounds();
    if (flushed || win.webContents.isCrashed()) return;
    e.preventDefault();
    win.webContents.send("draft:flush");
    setTimeout(async () => {
      if (flushed || !win) return;
      const { response } = await dialog.showMessageBox(win, { type: "warning", message: t("Draft is still saving."), detail: t("Quit anyway? The last changes may be lost."), buttons: [t("Keep Waiting"), t("Quit")], defaultId: 0, cancelId: 0 });
      if (response === 1) { flushed = true; win?.close(); }
    }, FLUSH_MS);
  });
  win.on("closed", () => { win = null; support.end(); });
  win.loadURL(`${ORIGIN}/index.html`);
}

/* ---------- Pages and assets ---------- */

function serve(request) {
  const url = new URL(request.url);
  const name = decodeURIComponent(url.pathname.slice(1));
  let file;
  try {
    file = url.host === "asset" ? vault.assetPath(name) : path.join(DIST, name);
  } catch { return new Response("Not found", { status: 404 }); }
  const allowed = url.host === "asset" || (url.host === "app" && file.startsWith(DIST + path.sep));
  if (!allowed || !existsSync(file)) return new Response("Not found", { status: 404 });
  return net.fetch(pathToFileURL(file).toString()).then((r) => {
    const headers = new Headers(r.headers);
    headers.set("Content-Security-Policy", CSP);
    headers.set("X-Content-Type-Options", "nosniff");
    return new Response(r.body, { status: r.status, headers });
  });
}

/* ---------- Calls from the page ---------- */

const str = (v, max = 4096) => { if (typeof v !== "string" || v.length > max) throw new Error("Invalid argument"); return v; };
const obj = (v) => { if (v === null || typeof v !== "object") throw new Error("Invalid argument"); return v; };

const READ_ONLY_START = "Draft opened your notes read-only because of a problem it found at launch. Nothing is written until you repair it in Settings › Recovery.";

/** The library to open. A new vault gets its first notes; one that is only read stays as it is on disk. */
async function openLibrary() {
  if (vault.readOnlyReason) {
    const found = await vault.loadLibrary().catch((e) => { if (e instanceof NewerSchemaError) throw e; return inMemoryLibrary(vault.dir); });
    return { library: found ?? emptyLibrary(), isNew: false };
  }
  await vault.prepare();
  const found = await vault.loadLibrary();
  if (found) return { library: found, isNew: false };
  const { library, docs } = firstRun();
  for (const d of docs) await vault.saveDoc(d);
  await vault.saveLibrary(library);
  return { library, isNew: true };
}

async function boot() {
  const info = { vaultDir: vault.dir, platform: process.platform, version: app.getVersion(), dark: nativeTheme.shouldUseDarkColors, safeMode };
  try {
    const startup = vault.readOnlyReason ? [] : await startupProblems(vault.dir, { synced: !!(await new SyncSetup({ dir: syncDir, vault }).config()) });
    if (startup.length) { support.log.write(`stopped at launch: ${startup.map((i) => i.kind).join(", ")}`); return { ...info, startup }; }
    const { library, isNew } = await openLibrary(), first = link;
    link = null;
    const index = await reindex(library.docs, library.settings.tagRules, await vault.loadIndex());
    return { ...info, library, index, link: first, crash: support.takeCrash(), isNew, quietStart: !!process.env.DRAFT_NO_WELCOME, readOnly: vault.readOnlyReason };
  } catch (e) {
    console.error("Could not open the vault:", e);
    support.log.write(`could not open the vault: ${e.code ?? e.name}`);
    return { ...info, error: vault.readOnlyReason ?? e.message };
  }
}

/** Notes when something was last written; a failure goes to the log by its code alone. */
const saving = (what, run) => async (...args) => {
  try { const out = await run(...args); support.saved(); return out; } catch (e) { support.log.write(`${what} failed: ${e.code ?? e.name}`); throw e; }
};

async function reindex(docs, rules, old) {
  const load = async (id) => {
    try { return await vault.loadDoc(id); } catch (e) { console.error(`Could not index ${id}:`, e.message); return null; }
  };
  const index = await refreshIndex(old, { docs, rules, load });
  await vault.saveIndex(index);
  return index;
}

const windowActions = {
  minimize: () => win.minimize(),
  maximize: () => (win.isMaximized() ? win.unmaximize() : win.maximize()),
  fullscreen: () => win.setFullScreen(!win.isFullScreen()),
  close: () => win.close(),
};

const calls = {
  boot,
  saveLibrary: saving("saving the library", (lib) => vault.saveLibrary(obj(lib))),
  loadDoc: async (id) => ({ doc: await vault.loadDoc(str(id)), readOnly: vault.readOnlyReason }),
  saveDoc: saving("saving a note", (doc) => vault.saveDoc(obj(doc))),
  openReadOnly: () => vault.openReadOnly(READ_ONLY_START),
  purgeDoc: (id) => vault.purgeDoc(str(id)),
  snapshots: (id) => vault.snapshots(str(id)),
  loadSnapshot: (id, name) => vault.loadSnapshot(str(id), str(name)),
  snapshotNow: (doc, source) => { if (!["manual", "before-restore"].includes(source)) throw new Error("Invalid argument"); return vault.snapshotNow(obj(doc), source); },
  putAsset: (data, ext) => vault.putAsset(Buffer.from(obj(data)), str(ext, 32)),
  pickImage: () => files.pickImage(win, vault),
  pickFiles: () => files.pickFiles(win, vault),
  openAsset: (id, name) => files.openAsset(vault, str(id), str(name)),
  refreshIndex: (docs, rules, old) => reindex(obj(docs), obj(rules), old),
  saveIndex: (index) => vault.saveIndex(obj(index)),
  revealVault: () => shell.openPath(vault.dir),
  vaultSize: () => vault.size(),
  openExternal: (url) => { if (!EXTERNAL.test(str(url))) throw new Error("Only web and e-mail links can be opened."); return shell.openExternal(url); },
  exportFiles: (name, bundle) => files.exportFiles(win, vault, str(name), obj(bundle)),
  exportHtml: async (name, kind, html) => { if (!["html", "pdf", "png"].includes(kind)) throw new Error("Invalid argument"); return files.exportHtml(win, str(name), kind, await standalone(str(html, Infinity), { vault, dist: DIST })); },
  printHtml: async (html) => files.printHtml(await standalone(str(html, Infinity), { vault, dist: DIST })),
  pickText: (kind) => files.pickText(win, str(kind)),
  saveText: (name, ext, text) => files.saveText(win, str(name), str(ext), str(text, Infinity)),
  exportSite: (name, pages) => files.exportSite(win, { vault, dist: DIST }, str(name), obj(pages)),
  ...syncCalls({ vault, dir: syncDir, window: () => win, companion: path.join(DIST, "draft-sync.mjs") }),
  ...agentCalls({ vault, server: path.join(DIST, "draft-mcp.mjs") }),
  ...recoveryCalls({ vault, window: () => win, version: () => app.getVersion(), syncDir }),
  ...onlineCalls(),
  ...support?.calls,
  ...(isFirst ? updateCalls({ window: () => win, version: () => app.getVersion(), log: support.log }) : {}),
  // A program outside cannot open a file inside the app's own archive.
  showNotices: () => shell.openPath(app.isPackaged ? path.join(process.resourcesPath, "licenses") : path.join(DIST, "licenses")),
  pickNotes: () => files.pickNotes(win),
  importAssets: (names) => files.importAssets(vault, obj(names)),
  reload: () => win.webContents.reload(),
  windowAction: (name) => { if (!Object.hasOwn(windowActions, name)) throw new Error("Invalid argument"); windowActions[name](); },
  hasOtherDisplay: () => otherDisplay(win) !== null,
  setTheme: (theme) => { nativeTheme.themeSource = ["light", "dark"].includes(theme) ? theme : "system"; return nativeTheme.shouldUseDarkColors; },
  notify: (title, body) => { if (Notification.isSupported()) new Notification({ title: str(title), body: str(body), icon: path.join(ROOT, "assets/icon.png") }).show(); },
  copy: (text) => clipboard.writeText(str(text, Infinity)),
  flushed: async (ok) => { await vault.drain(); if (ok) { flushed = true; win?.close(); } },
};

function registerCalls() {
  const window = () => win;
  const assistant = assistantCalls({ vault, dir: path.join(dataDir(), "Models"), engineDirs: [path.join(process.resourcesPath, "engine"), path.join(ROOT, "vendor/engine")], window });
  for (const [name, run] of Object.entries({ ...calls, ...assistant, ...spellingCalls({ window }) })) {
    ipcMain.handle(`draft:${name}`, async (event, ...args) => {
      if (event.senderFrame?.origin !== ORIGIN) throw new Error("Refused");
      return (await run(...args)) ?? null;
    });
  }
}

/* ---------- Start ---------- */

if (!isFirst) app.quit();
else {
  app.on("second-instance", (_e, argv) => {
    if (win?.isMinimized()) win.restore();
    win?.focus();
    const wanted = linkIn(argv);
    if (wanted) win?.webContents.send("draft:open-link", wanted);
  });
  // Linux learns it from the desktop entry; Windows keeps it in the user's registry.
  if (process.platform === "win32" && app.isPackaged) app.setAsDefaultProtocolClient("draft");
  app.on("window-all-closed", () => app.quit());
  app.whenReady().then(() => {
    protocol.handle("draft-app", serve);
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
    nativeTheme.on("updated", () => win?.webContents.send("draft:system-dark", nativeTheme.shouldUseDarkColors));
    registerCalls();
    createWindow();
  }).catch((e) => { dialog.showErrorBox(t("Draft could not start"), e.message); app.exit(1); });
}
