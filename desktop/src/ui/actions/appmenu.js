// The Mac's menu bar as one menu (DraftApp.swift). The button is in the tab strip; F10 opens it.
import { addDays } from "../../core/days.js";
import { liveDocs } from "../../core/library.js";
import { COMMANDS, keyLabel } from "../../editor/commands.js";
import { tableAt, tableEdit } from "../../editor/transforms.js";
import { getState, setState } from "../store.js";
import { reviewWaiting, undoAgentChange } from "./agents.js";
import { toggleAssistant } from "./assistant.js";
import { exportMarkdown, printDoc } from "./export.js";
import { attempt, openMenu } from "./feedback.js";
import { chooseImport } from "./import.js";
import { createDoc, createFolder, openDaily, saveVersion } from "./library.js";
import { activeEditor, setSettings } from "./save.js";
import { openReport, restartSafe } from "./support.js";
import { activeView, canGoBack, canGoForward, closeTab, goBack, goForward, openView } from "./tabs.js";
import { showWelcome, startTour } from "./tour.js";
import { checkNow } from "./updates.js";
import { present } from "../sheets.jsx";
import { toggleRail } from "../shell.jsx";
import { showSettings } from "../views/settings-parts.jsx";

const overlay = (kind, more) => () => setState({ overlay: { kind, ...more } });
const openId = () => { const v = activeView(getState().library); return v.kind === "doc" ? v.docId : null; };
/** The document shown last, for places that cover it. */
export const lastDocId = () => liveDocs(getState().library).sort((a, b) => b.viewedAt - a.viewedAt)[0]?.id ?? null;
export const togglePanel = (name) => { if (openId()) setState((s) => ({ panel: s.panel === name ? null : name })); };
export const toggleFocus = () => { if (openId() || getState().focusMode) setState((s) => ({ focusMode: !s.focusMode, panel: null })); };
export const exportAll = () => exportMarkdown(liveDocs(getState().library).map((m) => m.id), "Draft export", true);
export const exportOpen = () => { const id = openId(); if (id) exportMarkdown([id], getState().library.docs[id].title); };
export const setLayout = (libraryView) => setSettings({ libraryView });
/** From a daily note to the day before or after it, in the same tab. */
export function stepDay(days) { const day = getState().library.docs[openId()]?.dailyDate; if (day) openDaily(addDays(day, days), { inPlace: true }); }
export function findAgain(step) {
  const editor = activeEditor()?.editor, { current = 0, count = 0, term = "" } = editor?.findState() ?? {};
  if (!count) { setState({ railPane: "find" }); return; }
  const { match } = editor.find(term, (current + step + count) % count);
  if (match) editor.view.domAtPos(match.from).node.parentElement?.scrollIntoView({ block: "center" });
}

function fileMenu(id) {
  const { readOnly } = getState();
  return [
    { label: "New Document", icon: "docPlus", hint: "Ctrl+N", run: () => createDoc() }, { label: "New Folder", icon: "folderPlus", hint: "Ctrl+Shift+N", run: () => createFolder() }, { label: "New from Template…", icon: "template", hint: "Ctrl+Alt+N", run: overlay("templates") }, { label: "Import…", icon: "upload", hint: "Ctrl+Shift+I", run: () => chooseImport() }, "-",
    { label: "Quick Open…", icon: "search", hint: "Ctrl+O", run: overlay("quickOpen") }, { label: "Today’s Daily Note", icon: "today", hint: "Ctrl+Shift+D", run: () => openDaily() }, { label: "Close Tab", icon: "close", hint: "Ctrl+W", run: () => closeTab() }, "-",
    { label: "Export Document as Markdown…", icon: "markdown", hint: "Ctrl+Shift+E", disabled: !id, run: exportOpen }, { label: "Export All Documents…", icon: "share", run: exportAll }, { label: "Show Data Folder in Files", icon: "folder", run: () => attempt("Could not open the folder", window.draft.revealVault) }, "-",
    { label: "Version History…", icon: "history", hint: "Ctrl+Alt+Y", disabled: !id, run: overlay("history", { docId: id }) }, { label: "Save Version Now", icon: "download", hint: "Ctrl+Alt+S", disabled: !id || !!readOnly, run: () => saveVersion(id) }, { label: "Check Vault…", icon: "restore", run: () => showSettings("recovery", { recoveryTab: "check", checkNow: true }) }, "-",
    { label: "Print…", icon: "print", hint: "Ctrl+P", disabled: !id, run: () => printDoc(id) }, { label: "Quit Draft", icon: "close", hint: "Ctrl+Q", run: () => attempt("Window", () => window.draft.windowAction("close")) },
  ];
}
function editMenu(id, editor) {
  const { agents } = getState();
  return [
    { label: "Undo", icon: "undo", hint: "Ctrl+Z", disabled: !editor, run: () => editor.undo() }, { label: "Redo", icon: "redo", hint: "Ctrl+Shift+Z", disabled: !editor, run: () => editor.redo() }, "-",
    { label: "Find in Page", icon: "findDoc", hint: "Ctrl+F", disabled: !id, run: () => setState({ railPane: "find", focusMode: false }) }, { label: "Find Next", icon: "down", hint: "F3", disabled: !id, run: () => findAgain(1) }, { label: "Find Previous", icon: "up", hint: "Shift+F3", disabled: !id, run: () => findAgain(-1) }, "-",
    { label: agents.undo ? `Undo Agent Change: ${agents.undo.text}` : "Undo Agent Change", icon: "undo", disabled: !agents.undo, run: undoAgentChange }, { label: agents.waiting ? `Review Agent Proposals (${agents.waiting})` : "Review Agent Proposals", icon: "bot", disabled: !agents.waiting, run: reviewWaiting },
  ];
}
const commandItems = (editor, groups) => COMMANDS.filter((c) => groups.includes(c.group)).map((c) => ({ label: c.title, icon: c.icon, hint: keyLabel(c.key), disabled: !editor, checked: !!editor && !!c.active?.(editor.state), run: () => { editor.view.focus(); c.run(editor); } }));
const formatMenu = (editor) => [...commandItems(editor, ["Format"]), "-", ...commandItems(editor, ["Text"]), "-", ...commandItems(editor, ["Lists"]), "-", ...commandItems(editor, ["Blocks"]), "-", { label: "Formatting Panel", icon: "type", disabled: !editor, run: () => togglePanel("format") }, { label: "Style Panel", icon: "brush", hint: "Ctrl+Shift+S", disabled: !editor, run: () => togglePanel("style") }];
const TABLE = [["colPrev", "Move Column Left", "back", "Ctrl+Alt+Shift+←"], ["colNext", "Move Column Right", "forward", "Ctrl+Alt+Shift+→"], ["rowUp", "Move Row Up", "up", "Ctrl+Alt+Shift+↑"], ["rowDown", "Move Row Down", "down", "Ctrl+Alt+Shift+↓"], "-", ["rowBelow", "Add Row Below", "plus", "Ctrl+Alt+↓"], ["colRight", "Add Column After", "plus", "Ctrl+Alt+→"], ["deleteRow", "Delete Row", "minus"], ["deleteCol", "Delete Column", "minus"]];
const tableMenu = (editor) => { const inTable = !!editor && !!tableAt(editor.state.selection); return TABLE.map((x) => (x === "-" ? x : { label: x[1], icon: x[2], hint: x[3], disabled: !inTable || !tableEdit(x[0])(editor.state), run: () => { editor.exec(tableEdit(x[0])); editor.view.focus(); } })); };
function goMenu(id) {
  const day = getState().library.docs[id]?.dailyDate;
  return [
    { label: "Back", icon: "back", hint: "Ctrl+[", disabled: !canGoBack(), run: goBack }, { label: "Forward", icon: "forward", hint: "Ctrl+]", disabled: !canGoForward(), run: goForward }, "-", { label: "Today’s Daily Note", icon: "today", hint: "Ctrl+Shift+D", run: () => openDaily() },
    { label: "Previous Day", icon: "back", hint: "Ctrl+Alt+Shift+←", disabled: !day, run: () => stepDay(-1) }, { label: "Next Day", icon: "forward", hint: "Ctrl+Alt+Shift+→", disabled: !day, run: () => stepDay(1) }, "-",
    { label: "Assistant", icon: "effects", hint: "Ctrl+J", run: toggleAssistant }, { label: "Calendar", icon: "calendar", hint: "Ctrl+Alt+Shift+1", run: () => openView({ kind: "calendar" }) }, { label: "Tasks", icon: "tasks", hint: "Ctrl+Alt+Shift+2", run: () => openView({ kind: "tasks" }) },
  ];
}
function viewMenu(id) {
  const { focusMode, library } = getState(), { railCollapsed, libraryView } = library.settings;
  return [
    { label: "Present", icon: "present", hint: "Ctrl+Alt+P", disabled: !id, run: () => present(id) }, { label: focusMode ? "Leave Focus Mode" : "Focus Mode", icon: "cursor", hint: "Ctrl+Shift+F", disabled: !id && !focusMode, run: toggleFocus }, { label: railCollapsed ? "Show Sidebar" : "Hide Sidebar", icon: "sidebar", hint: "Ctrl+\\", run: toggleRail }, { label: "Full Screen", icon: "present", hint: "F11", run: () => attempt("Window", () => window.draft.windowAction("fullscreen")) }, "-",
    ...[["gallery", "Gallery"], ["grid", "Grid"], ["list", "List"]].map(([v, label], i) => ({ label, icon: v === "list" ? "listView" : v, checked: libraryView === v, hint: `Ctrl+Shift+${i + 1}`, run: () => setLayout(v) })),
  ];
}
const helpMenu = () => [
  { label: "Draft Help", icon: "help", hint: "F1", run: () => showSettings("help") }, { label: "Keyboard Shortcuts", icon: "keyboard", hint: "Ctrl+/", run: overlay("shortcuts") }, "-", { label: "Show Welcome…", icon: "effects", run: showWelcome }, { label: "Take the Tour", icon: "forward", run: startTour }, "-",
  { label: "Check for Updates…", icon: "download", run: checkNow }, { label: "Report a Problem…", icon: "warning", run: openReport }, { label: "Restart in Safe Mode", icon: "wrench", run: () => restartSafe() }, "-", { label: "About Draft", icon: "info", run: () => showSettings("about") },
];
export function openAppMenu(at = document.querySelector("[data-app-menu]")) {
  const id = openId(), editor = getState().readOnly ? null : activeEditor()?.editor ?? null;
  openMenu(at, [
    { label: "File", icon: "doc", items: fileMenu(id) }, { label: "Edit", icon: "pencil", items: editMenu(id, editor) }, { label: "Format", icon: "type", items: formatMenu(editor) }, { label: "Table", icon: "table", items: tableMenu(editor) },
    { label: "Insert", icon: "plus", items: commandItems(editor, ["Insert"]) }, { label: "Go", icon: "forward", items: goMenu(id) }, { label: "View", icon: "gallery", items: viewMenu(id) }, { label: "Help", icon: "help", items: helpMenu() }, "-", { label: "Settings…", icon: "settings", hint: "Ctrl+,", run: () => openView({ kind: "settings" }) },
  ]);
}
