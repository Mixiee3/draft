// The welcome, the five-step tour and What's New (Onboarding.swift).
import { TextSelection } from "prosemirror-state";
import { nodeText } from "../../core/blocks.js";
import { getState, setState } from "../store.js";
import { downloadModel, toggleAssistant } from "./assistant.js";
import { createDoc, discardDoc } from "./library.js";
import { activeEditor, flushDocs, setSettings } from "./save.js";
import { activeView, goHome, openDoc } from "./tabs.js";

const VERSION = 1, SEEN = "draft-seen-version", TITLE = "Draft tour", SELECTED = "these words", EDITOR_MS = 2_000;
const SAMPLE = ["Select these words to see the formatting bar.", "On an empty line, type / to add a block."];
export const STEPS = [
  { target: "sidebar", title: "Your sidebar and Spaces", text: "Everything in this Space is here: all notes, Today, Calendar and Tasks. Click the Space name to make another Space for work, study or home." },
  { target: "newNote", title: "Start a note", text: "Click + or press Ctrl+N. Notes are saved as you type, as plain files in Draft's folder on this computer.", note: "Settings → Data & Storage shows the folder." },
  { target: "page", title: "Write, then format", text: "Select words to bold, highlight or link them. On an empty line, type / to add a heading, checklist, table or collection." },
  { target: "style", title: "Make it look yours", text: "Aa formats the current block. The brush opens styles: backdrops, paper, fonts and separators. Style never changes your words." },
  { target: "assistant", title: "A private Assistant, if you want one", text: "Ask about a note or your whole Space, or have it summarize and rewrite. It needs a one-time 1.6 GB download and then runs entirely on this computer.", note: "Download it now, later from Settings → Assistant, or never. Draft works fully without it." },
];

let noteId = null; // the note the tour writes in; it goes at the end unless the user kept something in it
const home = () => { if (activeView(getState().library).kind !== "all") goHome(); };

async function selectWords() {
  for (const end = Date.now() + EDITOR_MS; activeEditor()?.id !== noteId; await new Promise((r) => requestAnimationFrame(r))) if (Date.now() > end) return;
  const { view } = activeEditor().editor;
  let from = null;
  view.state.doc.descendants((n, pos) => { const at = n.isText ? n.text.indexOf(SELECTED) : -1; if (from === null && at >= 0) from = pos + at; });
  if (from !== null) view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, from, from + SELECTED.length)));
  view.focus();
}
function openNote() {
  if (!getState().library.docs[noteId]) noteId = createDoc({ title: TITLE, content: SAMPLE.map((text) => ({ type: "paragraph", content: [{ type: "text", text }] })) });
  else if (activeView(getState().library).docId !== noteId) openDoc(noteId);
}

export const startTour = () => go(0);
export function go(step) {
  if (step < 0) return;
  if (step >= STEPS.length) { finish({ write: true }); return; }
  const { target } = STEPS[step];
  if (["sidebar", "newNote"].includes(target)) home(); else if (["page", "style"].includes(target)) openNote();
  setState({ overlay: null, menu: null, tour: step });
  if (target === "page" && noteId) selectWords();
}

const isUntouched = (doc) => { const text = (doc.content.content ?? []).map(nodeText).filter(Boolean).join("\n"); return doc.title === TITLE && (!text || text === SAMPLE.join("\n")); };
/** Ends the welcome or the tour, now and for the next launches. */
export async function finish({ write = false } = {}) {
  const id = noteId;
  noteId = null;
  setState({ overlay: null, tour: null });
  setSettings({ onboardingSeen: VERSION });
  localStorage.setItem(SEEN, getState().version);
  if (id && getState().docs[id]) { await flushDocs(); if (isUntouched(getState().docs[id])) await discardDoc(id); }
  if (write) createDoc();
}
export async function finishWithDownload() {
  await finish();
  if (!getState().assistant.open) await toggleAssistant();
  await downloadModel();
}

export const showWelcome = () => setState({ overlay: { kind: "welcome" } });
export const closeWhatsNew = () => { localStorage.setItem(SEEN, getState().version); setState({ overlay: null }); };
/** The welcome once per vault; after an update, what is new, once per computer. */
export function greet({ quietStart, readOnly }) {
  if (quietStart || readOnly) return;
  if (getState().library.settings.onboardingSeen < VERSION) { showWelcome(); return; }
  const seen = localStorage.getItem(SEEN);
  if (!seen) localStorage.setItem(SEEN, getState().version); else if (seen !== getState().version) setState({ overlay: { kind: "whatsNew" } });
}
