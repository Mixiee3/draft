// The language of the main process's own windows and dialogs: the same translations as the page's (scripts/i18n writes them).
import { app } from "electron";
import { existsSync, readFileSync } from "node:fs";
import { makeTranslator } from "../src/core/translate.js";

const FILE = new URL("../dist/messages.json", import.meta.url);
let translator = null;

export function t(text) {
  if (!translator) {
    const all = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {}, wanted = app.getLocale().slice(0, 2).toLowerCase(), language = Object.hasOwn(all, wanted) ? wanted : "en";
    translator = makeTranslator(language, all[language] ?? {});
  }
  return translator.message(text);
}
