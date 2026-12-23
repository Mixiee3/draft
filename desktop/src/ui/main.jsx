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
import { activeView, openDoc } from "./actions/tabs.js";
import { watchUpdates } from "./actions/updates.js";
import { getState, setState, useStore } from "./store.js";
import { handleEarly, handleShortcut } from "./shortcuts.js";
import { applyTheme } from "./theme.js";
import { Overlays } from "./overlays.jsx";
import { App, WindowControls } from "./shell.jsx";
import { StartupRecovery } from "./startup.jsx";
import { greet } from "./actions/tour.js";
import { tellAfterReload } from "./actions/recovery.js";
import { VaultCheck } from "./views/settings-recovery.jsx";
import { setDayLocale } from "../core/days.js";
import { language, locale, reasonOf } from "./i18n.js";

const api = window.draft;
const FALLBACK_ACCENT = "#5b6cf0";

const Bare = ({ children }) => <div className="window no-rail"><div className="main"><div className="tabstrip"><WindowControls /><div className="drag" /></div><div className="bare">{children}</div><Overlays /></div></div>;
const StartError = ({ message, dir }) => <Bare><div className="start-error"><h1>Draft could not open your vault</h1><p>{message}</p><p>Folder: {dir}. Nothing was changed. Earlier copies are in its “backups” folder.</p><button type="button" className="button" onClick={() => attempt("Could not open the folder", api.revealVault)}>Show Vault Folder</button><VaultCheck /></div></Bare>;

function Root() {
  const error = useStore((s) => s.error), startup = useStore((s) => s.startup), dir = useStore((s) => s.vaultDir), dark = useStore((s) => s.dark);
  const accent = useStore((s) => s.library?.settings.accent ?? FALLBACK_ACCENT), theme = useStore((s) => s.library?.settings.theme ?? "system");
  useLayoutEffect(() => applyTheme({ dark, accent }), [dark, accent]);
  useLayoutEffect(() => { attempt("Theme", () => api.setTheme(theme)).then((next) => { if (next != null) setState({ dark: next }); }); }, [theme]);
  if (startup) return <Bare><StartupRecovery issues={startup} /></Bare>;
  return error ? <StartError message={error} dir={dir} /> : <App />;
}

async function start() {
  api.on("window-state", (state) => setState({ window: state }));
  api.on("system-dark", (dark) => setState({ dark }));
  api.on("text-menu", showTextMenu);
  api.on("flush", async () => { const ok = getState().library ? await flushAll().catch((e) => { console.error(e); return false; }) : true; api.flushed(ok); });
  const { error, library, link, quietStart, ...info } = await api.boot();
  setState({ ...info, error: error ?? null, library: library ?? null, ready: true, width: innerWidth });
  if (library) {
    const view = activeView(library);
    if (view.kind === "doc") await attempt("Could not open the document", () => ensureDoc(view.docId));
    addEventListener("keydown", handleEarly, true);
    addEventListener("keydown", handleShortcut);
    purgeExpired();
    attempt("Could not start sync", watchSync);
    watchAgents();
    watchAssistant();
    applySpelling();
    watchReminders();
    watchUpdates();
    const follow = ({ doc, block }) => openDoc(doc, block);
    api.on("open-link", follow);
    if (link) follow(link);
    greet({ quietStart, readOnly: info.readOnly });
  }
  addEventListener("resize", () => setState({ width: innerWidth }));
  // A file dropped outside the page must not replace the app.
  for (const type of ["dragover", "drop"]) addEventListener(type, (e) => { if (e.dataTransfer?.types.includes("Files")) e.preventDefault(); });
  render(<Root />, document.getElementById("app"));
  tellAfterReload();
}
document.documentElement.lang = language;
setDayLocale(locale);
start().catch((e) => { console.error(e); setState({ error: reasonOf(e) }); render(<Root />, document.getElementById("app")); });
