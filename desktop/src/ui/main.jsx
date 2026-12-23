// Starts the page: loads the vault, then wires the theme, shortcuts and window events.
import "./css/document.css";
import "./css/shell.css";
import "./css/screens.css";
import "./css/overlays.css";
import "./css/collections.css";
import "./css/assistant.css";
import { render } from "preact";
import { useLayoutEffect } from "preact/hooks";
import { ensureDoc, flushAll } from "./actions/save.js";
import { attempt } from "./actions/feedback.js";
import { purgeExpired } from "./actions/library.js";
import { watchAgents } from "./actions/agents.js";
import { watchAssistant } from "./actions/assistant.js";
import { applySpelling, showTextMenu } from "./actions/spelling.js";
import { watchReminders } from "./actions/reminders.js";
import { watchSync } from "./actions/sync.js";
import { activeView } from "./actions/tabs.js";
import { getState, setState, useStore } from "./store.js";
import { handleShortcut } from "./shortcuts.js";
import { applyTheme } from "./theme.js";
import { Overlays } from "./overlays.jsx";
import { App, WindowControls } from "./shell.jsx";
import { tellAfterReload, VaultCheck } from "./views/settings-recovery.jsx";

const api = window.draft;
const FALLBACK_ACCENT = "#5b6cf0";

function StartError({ message, dir }) {
  return <div className="window no-rail"><div className="main"><div className="tabstrip"><WindowControls /><div className="drag" /></div><div className="start-error"><h1>Draft could not open your vault</h1><p>{message}</p><p>Folder: {dir}. Nothing was changed. Earlier copies are in its “backups” folder.</p><button type="button" className="button" onClick={() => attempt("Could not open the folder", api.revealVault)}>Show Vault Folder</button><VaultCheck /></div><Overlays /></div></div>;
}

function Root() {
  const error = useStore((s) => s.error), dir = useStore((s) => s.vaultDir), dark = useStore((s) => s.dark);
  const accent = useStore((s) => s.library?.settings.accent ?? FALLBACK_ACCENT), theme = useStore((s) => s.library?.settings.theme ?? "system");
  useLayoutEffect(() => applyTheme({ dark, accent }), [dark, accent]);
  useLayoutEffect(() => { attempt("Theme", () => api.setTheme(theme)).then((next) => { if (next != null) setState({ dark: next }); }); }, [theme]);
  return error ? <StartError message={error} dir={dir} /> : <App />;
}

async function start() {
  api.on("window-state", (state) => setState({ window: state }));
  api.on("system-dark", (dark) => setState({ dark }));
  api.on("text-menu", showTextMenu);
  api.on("flush", async () => { const ok = getState().library ? await flushAll().catch((e) => { console.error(e); return false; }) : true; api.flushed(ok); });
  const { error, library, ...info } = await api.boot();
  setState({ ...info, error: error ?? null, library: library ?? null, ready: true, width: innerWidth });
  if (library) {
    const view = activeView(library);
    if (view.kind === "doc") await attempt("Could not open the document", () => ensureDoc(view.docId));
    addEventListener("keydown", handleShortcut);
    purgeExpired();
    attempt("Could not start sync", watchSync);
    watchAgents();
    watchAssistant();
    applySpelling();
    watchReminders();
    if (info.isNew) setState({ overlay: { kind: "welcome" } });
  }
  addEventListener("resize", () => setState({ width: innerWidth }));
  // A file dropped outside the page must not replace the app.
  for (const type of ["dragover", "drop"]) addEventListener(type, (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  render(<Root />, document.getElementById("app"));
  tellAfterReload();
}
start().catch((e) => { console.error(e); setState({ error: e.message }); render(<Root />, document.getElementById("app")); });
