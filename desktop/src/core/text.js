// Case- and accent-insensitive matching with positions that stay valid in the original text.
const COMBINING = /\p{M}/gu;

/** Folds each character to one lower-case base character, so the result has the same length. */
export function fold(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c < "\u0080") { out += c.toLowerCase(); continue; }
    const base = c.normalize("NFD").replace(COMBINING, "").toLowerCase();
    out += base.length === 1 ? base : c;
  }
  return out;
}

const foldTerm = (t) => fold(t.normalize("NFC"));
export const includesFolded = (text, term) => fold(text).includes(foldTerm(term));

/** Start and end of every occurrence of `term` in `text`. */
export function findAll(text, term) {
  const hay = fold(text), needle = foldTerm(term), out = [];
  if (!needle) return out;
  for (let i = hay.indexOf(needle); i >= 0; i = hay.indexOf(needle, i + needle.length)) out.push({ from: i, to: i + needle.length });
  return out;
}
