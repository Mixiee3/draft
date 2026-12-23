// The installer window: shown when Draft starts from its downloaded AppImage, and for "Uninstall Draft".
import { app, BrowserWindow, dialog, ipcMain, nativeTheme, session } from "electron";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanEnv, install, installedVersion, isRunning, places, uninstall } from "./install.mjs";
import { t } from "./texts.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const removing = process.argv.includes("--uninstall"), where = places();
let win = null, busy = false;

app.setName("Draft Installer");
// A profile of its own: the app's settings stay as they are. Chromium writes to it until the very end, so it stays in the cache.
app.setPath("userData", path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), ".cache"), "draft-installer"));
app.commandLine.appendSwitch("ozone-platform-hint", "auto");

/** One job at a time; the window cannot be closed in the middle of it. */
async function exclusively(job) {
  if (busy) throw new Error("The installer is already working.");
  busy = true;
  try { await job(); } finally { busy = false; }
}
const calls = {
  state: () => ({ removing, version: app.getVersion(), installed: installedVersion(where), running: isRunning(where), vault: where.vault }),
  install: () => exclusively(() => install({ source: path.dirname(process.execPath), where, onProgress: (p) => win?.webContents.send("installer:progress", p) })),
  uninstall: () => exclusively(() => uninstall({ where })),
  open: () => new Promise((done, fail) => {
    const child = spawn(where.launcher, [], { env: cleanEnv(process.env), cwd: os.homedir(), detached: true, stdio: "ignore" });
    child.once("error", fail);
    child.once("spawn", () => { child.unref(); done(); app.quit(); });
  }),
  close: () => win?.close(),
};

function createWindow() {
  win = new BrowserWindow({
    width: 440, height: 500, resizable: false, maximizable: false, frame: false, show: false, title: t(removing ? "Uninstall Draft" : "Install Draft"),
    icon: path.join(ROOT, "assets/icon.png"), backgroundColor: nativeTheme.shouldUseDarkColors ? "#1f1f20" : "#e9e7e2",
    webPreferences: { preload: path.join(ROOT, "electron/installer-preload.cjs"), contextIsolation: true, sandbox: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.once("ready-to-show", () => win.show());
  win.on("close", (e) => { if (busy) e.preventDefault(); });
  win.on("closed", () => { win = null; });
  win.loadFile(path.join(ROOT, "dist/installer.html"));
}

app.on("window-all-closed", () => app.quit());
app.on("second-instance", () => win?.focus());
if (!app.requestSingleInstanceLock()) app.quit();
else app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_wc, _permission, allow) => allow(false));
  for (const [name, run] of Object.entries(calls)) {
    ipcMain.handle(`installer:${name}`, async (event) => {
      if (event.sender !== win?.webContents || event.senderFrame !== win.webContents.mainFrame) throw new Error("Refused");
      return (await run()) ?? null;
    });
  }
  createWindow();
}).catch((e) => { dialog.showErrorBox(t("The installer could not start"), e.message); app.exit(1); });
