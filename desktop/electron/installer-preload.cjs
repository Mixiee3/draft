// The installer page's only way to the system.
const { contextBridge, ipcRenderer } = require("electron");
const CALLS = ["state", "install", "uninstall", "open", "close"];
contextBridge.exposeInMainWorld("installer", {
  ...Object.fromEntries(CALLS.map((name) => [name, () => ipcRenderer.invoke(`installer:${name}`)])),
  onProgress: (listener) => ipcRenderer.on("installer:progress", (_e, share) => listener(share)),
});
