// Finds a translation by its English text: %1$@ is the first value, and a plural is chosen by the value it counts.

const text = (value) => (value === null || value === undefined || value === false || value === true ? "" : Array.isArray(value) ? value.map(text).join("") : String(value));
const fill = (pattern, values) => pattern.replace(/%%|%(\d+)\$@/g, (all, at) => (all === "%%" ? "%" : text(values[at - 1])));
const escaped = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const numberIn = (value) => Number(String(value).replace(/[^\d.-]/g, ""));

export function makeTranslator(language, messages) {
  const plurals = new Intl.PluralRules(language);
  const translate = (key, ...values) => {
    const found = Object.hasOwn(messages, key) ? messages[key] : null;
    if (found === null) { let n = 0; return key.replace(/%%|%@/g, (hole) => (hole === "%%" ? "%" : text(values[(n += 1) - 1]))); }
    return fill(typeof found === "string" ? found : found[plurals.select(numberIn(values[found.at]))] ?? found.other, values);
  };
  // Longest first: the most exact pattern wins.
  let patterns = null;
  const allPatterns = () => Object.keys(messages).filter((k) => k.includes("%@") && /\p{L}{2}/u.test(k.replaceAll("%@", ""))).sort((a, b) => b.length - a.length)
    .map((key) => [key, new RegExp(`^${key.split("%@").map((t) => escaped(t.replaceAll("%%", "%"))).join("([^]*?)")}$`)]);
  /** A finished English message, as the app's other half sends them. */
  const message = (said) => {
    if (Object.hasOwn(messages, said)) return translate(said);
    patterns ??= allPatterns();
    for (const [key, pattern] of patterns) { const values = pattern.exec(said); if (values) return translate(key, ...values.slice(1)); }
    return said;
  };
  return { text: translate, message };
}
