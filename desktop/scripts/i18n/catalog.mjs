// The translations: those of Draft for Mac, in this app's words, and desktop.tsv for texts only this app has.
import { readFileSync } from "node:fs";

const HOLE = /%(?:(\d+)\$)?(lld|ld|d|@)/g, MAC = new URL("../../../Localization/Localizable.xcstrings", import.meta.url), OWN = new URL("./desktop.tsv", import.meta.url);
export const LANGUAGES = ["cs", "de"];

/** What the Mac calls things, and what they are here. */
const WORDS = {
  en: [[/\bthis Mac\b/g, "this computer"], [/\bFinder\b/g, "Files"], [/⌘(?=[A-Z])/g, "Ctrl+"]],
  cs: [[/\b(tomto|tohoto) Macu/g, (_, w) => `${w} ${w === "tomto" ? "počítači" : "počítače"}`], [/tento Mac\b/g, "tento počítač"], [/ve Finderu/g, "v souborech"], [/⌘(?=[A-Z])/g, "Ctrl+"]],
  de: [[/(diesem|diesen|dieses) Mac\b/g, (_, w) => `${w} ${w === "dieses" ? "Computers" : "Computer"}`], [/\bFinder\b/g, "Dateimanager"], [/⌘(?=[A-Z])/g, "Strg+"]],
};
const here = (language, text) => WORDS[language].reduce((t, [from, to]) => t.replace(from, to), text);
const keyOf = (text) => here("en", text).replace(HOLE, "%@");
/** Every hole numbered, so a translation can use them in any order. */
function numbered(text) { let n = 0; return text.replace(HOLE, (_, at) => `%${at ?? (n += 1)}$@`); }

function translationOf(language, key, { stringUnit, variations }) {
  const own = (unit) => numbered(here(language, unit.value));
  if (!variations) return own(stringUnit);
  const holes = [...key.matchAll(HOLE)], at = Math.max(0, holes.findIndex(([, , kind]) => kind !== "@"));
  return { at, ...Object.fromEntries(Object.entries(variations.plural).map(([form, v]) => [form, own(v.stringUnit)])) };
}
function readMac() {
  const { strings } = JSON.parse(readFileSync(MAC, "utf8"));
  return LANGUAGES.map((language) => Object.fromEntries(Object.entries(strings).flatMap(([key, { localizations }]) => (localizations?.[language] ? [[keyOf(key), translationOf(language, key, localizations[language])]] : []))));
}

/** One line per text: English, Czech, German. Plural forms are written one|few|other in Czech and one|other in German; %@ counts. */
const FORMS = { cs: ["one", "few", "other"], de: ["one", "other"] };
function ownForm(language, text) {
  const forms = text.split("|");
  return forms.length === 1 ? numbered(text) : { at: 0, ...Object.fromEntries(FORMS[language].map((f, i) => [f, numbered(forms[i])])) };
}
function readOwn() {
  const lines = readFileSync(OWN, "utf8").split(/\r?\n/).filter((l) => l && !l.startsWith("#")).map((l) => l.replaceAll("\\n", "\n").split("\t"));
  for (const l of lines) if (l.length !== 3 || l.some((t) => !t)) throw new Error(`desktop.tsv: a line needs three texts: ${l[0]}`);
  return LANGUAGES.map((language, i) => Object.fromEntries(lines.map((l) => [l[0], ownForm(language, l[i + 1])])));
}

/** "Delete column" also finds the Mac's "Delete Column", "Rename…" its "Rename". */
const loose = (key) => key.toLowerCase().replaceAll("’", "'").replace(/[….]$/, "");
function looseIndex(texts) { return new Map(Object.keys(texts).map((k) => [loose(k), k])); }

export function readCatalog() {
  const mac = readMac(), own = readOwn();
  return Object.fromEntries(LANGUAGES.map((language, i) => [language, { ...mac[i], ...own[i] }]));
}
/** The translation of each key, for the keys there is one for. */
export function pick(texts, keys) {
  const index = looseIndex(texts);
  return Object.fromEntries(keys.flatMap((key) => {
    if (Object.hasOwn(texts, key)) return [[key, texts[key]]];
    const near = texts[index.get(loose(key))];
    if (typeof near !== "string") return [];
    const first = /^\p{Lu}/u.test(key) ? near[0].toUpperCase() + near.slice(1) : near, end = /[….]$/.exec(key)?.[0] ?? "";
    return [[key, first.replace(/[….]$/, "") + end]];
  }));
}
