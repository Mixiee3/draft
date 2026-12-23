// Settings › Help: how-tos with a search, each leading to what it is about (SupportViews.swift).
import { useState } from "preact/hooks";
import { includesFolded } from "../../core/text.js";
import { getState, setState } from "../store.js";
import { attempt, toast } from "../actions/feedback.js";
import { chooseImport } from "../actions/import.js";
import { openReport } from "../actions/support.js";
import { lastDocId } from "../actions/appmenu.js";
import { activeView, openDoc } from "../actions/tabs.js";
import { Icon } from "../icons.jsx";
import { showSettings, Small } from "./settings-parts.jsx";

/** Settings is open now, so "the document" is the one shown last. */
function inDocument(patch) {
  const { library } = getState(), view = activeView(library), id = view.kind === "doc" ? view.docId : lastDocId();
  if (!id) { toast("Open a document first."); return; }
  openDoc(id);
  setState(patch(id));
}

const TOPICS = [
  ["keyboard", "Keyboard shortcuts", "Every editor command has a shortcut; the Format, Insert and Table menus list them. Ctrl+O opens Quick Open for documents, blocks and commands.", "Show Shortcuts", () => setState({ overlay: { kind: "shortcuts" } })],
  ["type", "Formatting", "Select text to bring up the formatting bar. Type / for blocks, # for headings, [] for tasks and [[ to link a note. Effects and block decorations are in the Format panel.", "Open the Format Panel", () => inDocument(() => ({ panel: "format" }))],
  ["bot", "Agents (Codex, Claude Code) and permissions", "Agents connect with the command shown in Agents Settings. They read notes and propose changes; nothing changes until you apply a proposal, and one Undo reverses it. Destructive changes need your permission per agent.", "Agents Settings", () => showSettings("agents")],
  ["effects", "Assistant privacy", "The local model runs on this computer and sends nothing. The optional OpenAI mode shows exactly what it will send before each request and uses your own API key.", "Assistant Settings", () => showSettings("assistant")],
  ["sync", "The same notes on two computers", "Sync keeps Draft on two or more computers the same through a folder they share, for example with Syncthing or Dropbox. What it writes there is encrypted with a key only your computers have.", "Sync Settings", () => showSettings("sync")],
  ["drive", "Where your notes are", "Notes are plain files in your vault folder: library.json, docs/, assets/, history/ and backups/. You can copy the folder to keep or move your data.", "Show the Vault in Files", () => attempt("Could not open the folder", window.draft.revealVault)],
  ["package", "Backups and backup archives", "Draft keeps versions of every note and copies files before any repair or migration. Create Backup Archive saves the whole vault in one file you can restore and check.", "Data & Storage", () => showSettings("data")],
  ["history", "Version history", "Draft saves a version every 10 minutes while you edit; Save Version Now (Ctrl+Alt+S) keeps one on purpose. Version History (Ctrl+Alt+Y) shows the differences and restores with one Undo.", "Open Version History", () => inDocument((docId) => ({ overlay: { kind: "history", docId } }))],
  ["upload", "Importing and exporting", "Import Markdown, text, OPML and Draft exports; you see a preview with duplicates before anything is added. Export Markdown with assets or a lossless JSON copy of everything.", "Import…", () => chooseImport()],
  ["download", "Updates", "Check for Updates… is in the Help menu. Automatic checks are off until you turn them on. A downloaded update is compared to the checksum published with it before its installer starts.", "Update Settings", () => showSettings("updates")],
  ["wrench", "Troubleshooting", "If something looks wrong, check the vault (Settings › Recovery). Restarting in Safe Mode opens your notes read-only. Starting Draft with --safe-mode does the same.", "Check Vault", () => showSettings("recovery", { recoveryTab: "check", checkNow: true })],
  ["restore", "Recover from a damaged vault", "Recovery lists every problem with an exact repair preview. Repairs copy the files they touch to backups/ first and one Undo puts them back. If Draft can't open the vault, it offers recovery or read-only at launch.", "Open Recovery", () => showSettings("recovery")],
  ["warning", "Report a problem", "Report a Problem writes a file with what you describe, versions and counts — no note text, titles or paths. You review it and save it; Draft sends nothing.", "Report a Problem…", openReport],
];

export function HelpPane() {
  const [query, setQuery] = useState(""), q = query.trim(), topics = TOPICS.filter(([, title, text]) => !q || includesFolded(title, q) || includesFolded(text, q));
  return (
    <>
      <div className="field"><Icon name="search" size={14} /><input value={query} placeholder="Search help" aria-label="Search help" onInput={(e) => setQuery(e.currentTarget.value)} /></div>
      {topics.map(([icon, title, text, action, run]) => <section key={title} className="sheet topic"><Icon name={icon} size={18} /><div><h3>{title}</h3><p>{text}</p><Small onClick={run}>{action}</Small></div></section>)}
      {!topics.length && <p className="panel-note">No help topic matches “{q}”.</p>}
    </>
  );
}
