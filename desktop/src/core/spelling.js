// Which dictionaries check the text. The library keeps Draft for Mac's setting: a code such as "cs" or "en_GB", or nothing for automatic.
const ENGLISH = "en-US";
const base = (code) => code.split("-")[0];

/** The dictionary for a language code: the same region if there is one, else the same language. */
export function matchLanguage(code, languages) {
  const wanted = code.replaceAll("_", "-").toLowerCase();
  return languages.find((l) => l.toLowerCase() === wanted) ?? languages.find((l) => l === base(wanted)) ?? languages.find((l) => base(l) === base(wanted)) ?? null;
}
/** Automatic is the system's language together with English: a word is right when either knows it. */
export function pickLanguages(choice, installed, system) {
  const chosen = choice && matchLanguage(choice, installed);
  return chosen ? [chosen] : [...new Set([matchLanguage(system || ENGLISH, installed), matchLanguage(ENGLISH, installed)])].filter(Boolean);
}
