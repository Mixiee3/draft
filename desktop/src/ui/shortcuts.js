// App-wide shortcuts. The editor's own (bold, lists, moving blocks) are handled inside it first.
import { getState, setState } from "./store.js";
import { createDoc, createFolder, openDaily, saveVersion } from "./actions/library.js";
import { printDoc } from "./actions/export.js";
import { flushAll } from "./actions/save.js";
import { attempt, closeMenu } from "./actions/feedback.js";
import { activeView, closeTab, cycleTab, goBack, goForward, openView } from "./actions/tabs.js";
import { toggleAssistant } from "./actions/assistant.js";
import { chooseImport } from "./actions/import.js";
import * as M from "./actions/appmenu.js";
import { present } from "./sheets.jsx";
import { toggleRail } from "./shell.jsx";
import { showSettings } from "./views/settings-parts.jsx";

const docId = () => { const v = activeView(getState().library); return v.kind === "doc" ? v.docId : null; };
const onDoc = (run) => () => { const id = docId(); if (id) run(id); };
const quit = () => attempt("Window", () => window.draft.windowAction("close"));

function find() {
  if (docId()) {
    setState((s) => ({ railPane: "find", focusMode: false, railOpen: innerWidth < 820, library: s.library }));
    if (getState().library.settings.railCollapsed) toggleRail();
  } else if (!["settings", "tasks", "calendar", "tag"].includes(activeView(getState().library).kind)) setState({ searchOpen: true });
  else setState({ overlay: { kind: "quickOpen" } });
}

const showShortcuts = () => setState({ overlay: { kind: "shortcuts" } });
const SHORTCUTS = {
  "ctrl+n": () => createDoc(), "ctrl+t": () => createDoc(), "ctrl+alt+n": () => setState({ overlay: { kind: "templates" } }), "ctrl+shift+n": () => createFolder(), "ctrl+o": () => setState({ overlay: { kind: "quickOpen" } }), "ctrl+shift+d": () => openDaily(),
  "ctrl+w": () => { if (!closeTab()) quit(); }, "ctrl+q": quit, "ctrl+f": find, "ctrl+p": onDoc((id) => printDoc(id)), "ctrl+s": () => flushAll(), "ctrl+,": () => openView({ kind: "settings" }),
  "ctrl+shift+s": () => M.togglePanel("style"), "ctrl+shift+f": M.toggleFocus,
  "ctrl+[": goBack, "ctrl+]": goForward, "alt+arrowleft": goBack, "alt+arrowright": goForward, "ctrl+alt+y": onDoc((id) => setState({ overlay: { kind: "history", docId: id } })), "ctrl+alt+s": onDoc(saveVersion),
  "ctrl+shift+e": M.exportOpen, "f3": () => M.findAgain(1), "shift+f3": () => M.findAgain(-1), "f10": () => M.openAppMenu(), "f1": () => showSettings("help"),
  "ctrl+alt+shift+1": () => openView({ kind: "calendar" }), "ctrl+alt+shift+2": () => openView({ kind: "tasks" }), "ctrl+alt+shift+arrowleft": () => M.stepDay(-1), "ctrl+alt+shift+arrowright": () => M.stepDay(1),
  "ctrl+shift+1": () => M.setLayout("gallery"), "ctrl+shift+2": () => M.setLayout("grid"), "ctrl+shift+3": () => M.setLayout("list"),
  "ctrl+tab": () => cycleTab(1), "ctrl+shift+tab": () => cycleTab(-1), "ctrl+\\": toggleRail, "ctrl+j": toggleAssistant, "ctrl+alt+p": onDoc(present), "ctrl+shift+i": () => chooseImport(), "ctrl+/": showShortcuts, "ctrl+shift+/": showShortcuts, "f11": () => attempt("Window", () => window.draft.windowAction("fullscreen")),
};

export function shortcutOf(e) {
  // With Shift the key is a sign that depends on the keyboard; its place does not.
  const digit = e.shiftKey && /^Digit(\d)$/.exec(e.code)?.[1];
  const key = digit ? digit : e.code === "BracketLeft" ? "[" : e.code === "BracketRight" ? "]" : e.code === "Backslash" ? "\\" : e.key.toLowerCase();
  return `${e.ctrlKey || e.metaKey ? "ctrl+" : ""}${e.altKey ? "alt+" : ""}${e.shiftKey ? "shift+" : ""}${key}`;
}

function escape() {
  const s = getState();
  if (s.menu) closeMenu(); else if (s.overlay) setState({ overlay: null }); else if (s.panel) setState({ panel: null }); else if (s.focusMode) setState({ focusMode: false }); else return false;
  return true;
}

export function handleShortcut(e) {
  if (e.defaultPrevented || e.isComposing || getState().dialog) return;
  if (e.key === "Escape") { if (escape()) e.preventDefault(); return; }
  const run = SHORTCUTS[shortcutOf(e)];
  if (!run) return;
  e.preventDefault();
  closeMenu();
  run();
}
/** The editor would read these as Ctrl+Alt+1 and 2, its heading keys, wherever Shift is what types a digit. */
const BEFORE_EDITOR = new Set(["ctrl+alt+shift+1", "ctrl+alt+shift+2"]);
export const handleEarly = (e) => { if (BEFORE_EDITOR.has(shortcutOf(e))) { handleShortcut(e); if (e.defaultPrevented) e.stopPropagation(); } };
