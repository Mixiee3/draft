// The only bridge between the page and the system: a fixed list of calls, no Node access.
const { contextBridge, ipcRenderer } = require("electron");

const CALLS = [
  "boot", "saveLibrary", "loadDoc", "saveDoc", "purgeDoc", "snapshots", "loadSnapshot", "snapshotNow", "putAsset", "pickImage", "pickFiles",
  "openAsset", "refreshIndex", "saveIndex", "revealVault", "vaultSize", "openExternal", "exportFiles", "exportHtml", "printHtml", "pickText", "saveText", "exportSite",
  "syncStatus", "syncPickFolder", "syncStart", "syncStop", "syncCompanion", "syncSpaces", "syncPrepare", "syncCommit",
  "agentPending", "agentRevisions", "agentSettle", "agentTakeFile", "agentActivity", "agentClearActivity", "agentServer",
  "assistantInfo", "assistantDownload", "assistantCancelDownload", "assistantRemoveModel", "assistantShowModels", "assistantAsk", "assistantAskOpenAI", "assistantStop", "assistantUnload",
  "assistantSaveKey", "assistantRemoveKey", "loadChat", "saveChat", "deleteChat",
  "spelling", "spellingOn", "spellingDownload", "spellingFix", "spellingLearn", "editAction",
  "openReadOnly", "checkVault", "previewRepair", "repairVault", "previewRebuild", "rebuildLibrary", "undoRepair", "lastRepair", "createArchive", "restoreArchive", "checkUpdate", "downloadUpdate", "cancelUpdate", "installUpdate", "pickNotes", "importAssets", "reload",
  "assets", "backups", "previewBackup", "showBackup", "trashBackups", "restoreBackup", "checkAssets", "recoverAssets", "showMade", "validateMigration", "previewRollback", "rollBack",
  "restartSafe", "showNotices", "showLog", "reportText", "reportScreenshot", "saveReport", "showReport",
  "searchImages", "webImage", "linkPreview",
  "windowAction", "hasOtherDisplay", "setTheme", "notify", "copy", "flushed",
];
const EVENTS = ["flush", "window-state", "system-dark", "assistant", "text-menu", "open-link", "update"];

contextBridge.exposeInMainWorld("draft", {
  ...Object.fromEntries(CALLS.map((name) => [name, (...args) => ipcRenderer.invoke(`draft:${name}`, ...args)])),
  on: (event, listener) => {
    if (!EVENTS.includes(event)) throw new Error(`Unknown event ${event}`);
    ipcRenderer.on(`draft:${event}`, (_e, ...args) => listener(...args));
  },
});
