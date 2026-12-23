// Spell checking with dictionaries that come with Draft. Chromium would fetch them from Google by itself;
// here that happens only when the user picks another language and agrees.
import { app, session } from "electron";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pickLanguages } from "../src/core/spelling.js";

const NOWHERE = "http://127.0.0.1:9/", GOOGLE = "https://redirector.gvt1.com/edgedl/chrome/dict/";
const DOWNLOAD_MS = 60_000, MAX_WORD = 100;
const folder = () => path.join(app.getPath("userData"), "Dictionaries"), choiceFile = () => path.join(app.getPath("userData"), "spelling.json");

/** Must run before the first session exists: a dictionary that is already there is not downloaded. */
export function prepareDictionaries(bundled) {
  try {
    mkdirSync(folder(), { recursive: true });
    for (const name of readdirSync(bundled).filter((n) => n.endsWith(".bdic"))) {
      const target = path.join(folder(), name);
      if (!existsSync(target)) writeFileSync(target, readFileSync(path.join(bundled, name)));
    }
  } catch (e) { console.error("Could not prepare the spelling dictionaries:", e.message); }
}
function isOn() {
  try { return JSON.parse(readFileSync(choiceFile(), "utf8")).on !== false; } catch { return true; } // no choice made yet
}

function download(checker, language) {
  return new Promise((done, fail) => {
    const settle = (run, value) => { clearTimeout(timer); checker.off("spellcheck-dictionary-initialized", ready); checker.off("spellcheck-dictionary-download-failure", failed); checker.setSpellCheckerDictionaryDownloadURL(NOWHERE); run(value); };
    const ready = (_e, code) => { if (code.split("-")[0] === language.split("-")[0]) settle(done); };
    const failed = () => settle(fail, new Error("The dictionary could not be downloaded."));
    const timer = setTimeout(failed, DOWNLOAD_MS);
    checker.on("spellcheck-dictionary-initialized", ready);
    checker.on("spellcheck-dictionary-download-failure", failed);
    checker.setSpellCheckerDictionaryDownloadURL(GOOGLE);
    checker.setSpellCheckerLanguages([language]);
  });
}

export function spellingCalls({ window }) {
  const checker = session.defaultSession;
  const installed = () => { const files = readdirSync(folder()); return checker.availableSpellCheckerLanguages.filter((l) => files.some((f) => f.startsWith(`${l}-`))); };
  const use = (choice) => {
    checker.setSpellCheckerDictionaryDownloadURL(NOWHERE);
    const languages = pickLanguages(choice, installed(), app.getSystemLocale());
    checker.setSpellCheckerLanguages(languages);
    checker.setSpellCheckerEnabled(isOn() && languages.length > 0);
    return { on: isOn(), using: languages, installed: installed(), available: checker.availableSpellCheckerLanguages };
  };
  use(null);
  const edit = { cut: "cut", copy: "copy", paste: "paste", plain: "pasteAndMatchStyle" };
  return {
    spelling: (choice) => use(typeof choice === "string" ? choice : null),
    spellingOn: (on) => { writeFileSync(choiceFile(), JSON.stringify({ on: on === true })); checker.setSpellCheckerEnabled(on === true); },
    spellingDownload: async (language) => {
      if (!checker.availableSpellCheckerLanguages.includes(language)) throw new Error("Invalid argument");
      if (!installed().includes(language)) await download(checker, language);
    },
    spellingFix: (word) => { if (typeof word !== "string" || word.length > MAX_WORD) throw new Error("Invalid argument"); window().webContents.replaceMisspelling(word); },
    spellingLearn: (word) => { if (typeof word !== "string" || !word || word.length > MAX_WORD) throw new Error("Invalid argument"); return checker.addWordToSpellCheckerDictionary(word); },
    editAction: (name) => { if (!Object.hasOwn(edit, name)) throw new Error("Invalid argument"); window().webContents[edit[name]](); },
  };
}

/** Right-clicks in text fields that the page has no menu of its own for. */
export function watchTextMenu(win) {
  win.webContents.on("context-menu", (_e, p) => {
    if (!p.isEditable && !p.selectionText) return;
    win.webContents.send("draft:text-menu", { x: p.x, y: p.y, editable: p.isEditable, selected: !!p.selectionText, word: p.misspelledWord, suggestions: p.dictionarySuggestions });
  });
}
