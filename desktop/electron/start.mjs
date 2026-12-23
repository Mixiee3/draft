// Which window to open: the installer when Draft runs from its AppImage or is asked to go, else the app.
import { app } from "electron";

const wantsInstaller = process.platform === "linux" && app.isPackaged && (Boolean(process.env.APPIMAGE) || process.argv.includes("--uninstall"));
await import(wantsInstaller ? "./installer.mjs" : "./main.mjs");
