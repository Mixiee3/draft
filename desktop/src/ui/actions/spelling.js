// Spell checking: the language, and the menu for a right-click in text.
import { language } from "../i18n.js";
import { getState, setState } from "../store.js";
import { attempt, confirm, openMenu, toast } from "./feedback.js";
import { setSettings } from "./save.js";

const api = window.draft;
export const languageName = (code) => { try { return new Intl.DisplayNames([language], { type: "language" }).of(code.replaceAll("_", "-")) ?? code; } catch { return code; } };

export async function applySpelling() {
  const spelling = await attempt("Could not set up spell checking", () => api.spelling(getState().library.settings.spellingLanguage ?? null));
  if (spelling) setState({ spelling });
}
export async function setSpellingOn(on) { await attempt("Could not change spell checking", () => api.spellingOn(on)); await applySpelling(); }

export async function chooseSpelling(code) {
  if (code && !getState().spelling.installed.includes(code)) {
    const name = languageName(code);
    if (!(await confirm({ title: `Download the ${name} dictionary?`, text: "It comes from Google, which keeps the dictionaries for Chromium. Nothing from your notes is sent.", action: "Download" }))) return;
    toast(`Downloading the ${name} dictionary…`);
    if ((await attempt("Could not get the dictionary", async () => { await api.spellingDownload(code); return true; })) !== true) { await applySpelling(); return; }
    toast(`${name} is ready`);
  }
  setSettings({ spellingLanguage: code || undefined });
  await applySpelling();
}

/** `at` comes from the system's own context menu event: the word under the pointer and what can be done there. */
export function showTextMenu({ x, y, editable, selected, word, suggestions }) {
  if (getState().dialog) return;
  const field = document.activeElement;
  const act = (what, run) => () => attempt(what, async () => { field?.focus({ preventScroll: true }); await run(); });
  const fixes = word ? [...suggestions.map((s) => ({ label: s, icon: "check", run: act("Could not correct the word", () => api.spellingFix(s)) })), ...(suggestions.length ? [] : [{ label: "No suggestions", disabled: true }]),
    { label: "Add to Dictionary", icon: "plus", run: act("Could not add the word", async () => { await api.spellingLearn(word); toast(`“${word}” was added to your dictionary`); }) }, "-"] : [];
  const edit = (label, icon, hint, name, on = true) => on && { label, icon, hint, run: act(label, () => api.editAction(name)) };
  openMenu({ clientX: x, clientY: y }, [...(editable ? fixes : []), edit("Cut", "tape", "Ctrl+X", "cut", editable && selected), edit("Copy", "copy", "Ctrl+C", "copy", selected), edit("Paste", "paperclip", "Ctrl+V", "paste", editable), edit("Paste as Plain Text", "text", "Ctrl+Shift+V", "plain", editable)]);
}
