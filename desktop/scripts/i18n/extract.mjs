// Wraps the texts a person reads: "Saved" becomes $T("Saved"). In English a text with values stays the code it was.
import { tokenize } from "./lexer.mjs";

const COMPARISONS = new Set(["===", "!==", "==", "!="]), CLOSING = { "(": ")", "[": "]", "{": "}" };
/** Properties whose texts are names for the page, never read by anyone. */
const NAMES = new Set(["className", "class", "type", "kind", "icon", "style", "href", "id", "key", "role", "code", "keys"]);

/** Calls that look a text up. */
const LOOKUPS = new Set(["includes", "has", "get", "startsWith", "endsWith", "indexOf", "hasOwn", "getData", "getAttribute", "matches", "closest"]);

const isMark = (t, text) => t?.type === "mark" && t.text === text;
const percent = (text) => text.replaceAll("%", "%%");
const HAS_WORDS = /\p{L}{2}/u;

/** Index of the token that closes the bracket at `i`. */
function closing(tokens, i) {
  for (let at = i, depth = 0; at < tokens.length; at += 1) {
    if (tokens[at].type !== "mark") continue;
    if (CLOSING[tokens[at].text]) depth += 1; else if (Object.values(CLOSING).includes(tokens[at].text)) depth -= 1;
    if (depth === 0) return at;
  }
  throw new Error("Unclosed bracket");
}
/** The parts between commas, as [from, to) of token indexes. */
function parts(tokens, from, to) {
  const found = [];
  let start = from;
  for (let i = from; i < to; i += 1) {
    if (tokens[i].type === "mark" && CLOSING[tokens[i].text]) i = closing(tokens, i);
    else if (isMark(tokens[i], ",")) { found.push([start, i]); start = i + 1; }
  }
  return start < to ? [...found, [start, to]] : found;
}

function isLogic(tokens, i) {
  const before = tokens[i - 1]?.text, after = tokens[i + 1]?.text;
  return COMPARISONS.has(before) || COMPARISONS.has(after) || ["case", "import", "from", "in"].includes(before) || after === "in"
    || (before === "(" && LOOKUPS.has(tokens[i - 2]?.text)) || (after === ":" && ["{", ","].includes(before)) || (before === "[" && after === "]" && tokens[i - 2] !== undefined && !["mark"].includes(tokens[i - 2].type));
}
/** The end of a stretch without texts for people that starts at `i`, or `i`. */
function skipNames(tokens, i) {
  if (tokens[i].type !== "word") return i;
  if (/^jsxs?$/.test(tokens[i].text) && isMark(tokens[i + 1], "(") && tokens[i + 2]?.type === "string") return i + 3;
  if (tokens[i].text === "cx" && isMark(tokens[i + 1], "(")) return closing(tokens, i + 1) + 1;
  if (!NAMES.has(tokens[i].text) || !isMark(tokens[i + 1], ":") || !["{", ","].includes(tokens[i - 1]?.text)) return i;
  let at = i + 2;
  while (at < tokens.length && !isMark(tokens[at], ",") && !isMark(tokens[at], "}")) at = tokens[at].type === "mark" && CLOSING[tokens[at].text] ? closing(tokens, at) + 1 : at + 1;
  return at;
}
/** `n === 1 ? "" : "s"`: the English plural, which a translation makes itself. */
const isPluralEnding = (tokens) => { const [a, colon, b] = tokens.slice(-3); return a?.type === "string" && a.value === "" && isMark(colon, ":") && b?.type === "string" && b.value === "s"; };

/** Rewrites `code`; `isText(key)` says which texts to wrap. */
export function wrapTexts(code, isText) {
  /** One text of fixed pieces and values: [{ text } | { code, plural }]. */
  const message = (pieces, original) => {
    const kept = pieces.filter((p) => !p.plural), key = pieces.map((p) => (p.plural ? "s" : p.code === undefined ? percent(p.text) : "%@")).join("");
    const trimmed = key.trim();
    if (!HAS_WORDS.test(trimmed.replaceAll("%@", "")) || !isText(trimmed)) return null;
    const [, before, after] = /^(\s*)[^]*?(\s*)$/.exec(key), values = kept.filter((p) => p.code !== undefined).map((p) => p.code);
    const call = [before && JSON.stringify(before), `$T(${[JSON.stringify(trimmed), ...values].join(", ")})`, after && JSON.stringify(after)].filter(Boolean).join(" + ");
    return pieces.length === 1 ? call : `($EN ? ${original} : ${call})`;
  };
  const template = (t, wrappable) => {
    const values = t.values.map((v) => ({ code: rewrite(v.tokens, v.start, v.end), plural: isPluralEnding(v.tokens) }));
    let original = "", at = t.start;
    t.values.forEach((v, n) => { original += code.slice(at, v.start) + values[n].code; at = v.end; });
    original += code.slice(at, t.end);
    return (wrappable && message(t.texts.flatMap((text, n) => [{ text }, ...(values[n] ? [values[n]] : [])]), original)) || original;
  };
  /** `children: ["Version ", v]` is one text, unless one of the parts is an element of its own. */
  const children = (tokens, i) => {
    const end = closing(tokens, i), list = parts(tokens, i + 1, end);
    const isWord = ([from, to]) => to - from === 1 && tokens[from].type === "string";
    const plain = list.length > 1 && list.some((p) => isWord(p) && HAS_WORDS.test(tokens[p[0]].value)) && list.some((p) => !isWord(p)) && !tokens.slice(i, end).some((t) => t.type === "word" && /^(jsxs?|map|children)$/.test(t.text));
    if (!plain) return null;
    const pieces = list.map(([from, to]) => (isWord([from, to]) ? { text: tokens[from].value } : { code: rewrite(tokens.slice(from, to), tokens[from].start, tokens[to - 1].end), plural: isPluralEnding(tokens.slice(from, to)) }));
    const original = `[${pieces.map((p) => p.code ?? JSON.stringify(p.text)).join(", ")}]`, text = message(pieces, original);
    return text && { text, end };
  };
  function rewrite(tokens, start, end) {
    let out = "", at = start;
    const put = (t, text, last = t) => { out += code.slice(at, t.start) + text; at = last.end; };
    for (let i = 0; i < tokens.length; i += 1) {
      const next = skipNames(tokens, i);
      if (next > i) { i = next - 1; continue; }
      const t = tokens[i];
      if (t.type === "string" && !isLogic(tokens, i)) { const text = message([{ text: t.value }]); if (text) put(t, text); }
      if (t.type === "template") put(t, template(t, !isLogic(tokens, i) && tokens[i - 1]?.type !== "word"));
      if (isMark(t, "[") && isMark(tokens[i - 1], ":") && tokens[i - 2]?.text === "children") {
        const merged = children(tokens, i);
        if (merged) { put(t, merged.text, tokens[merged.end]); i = merged.end; }
      }
    }
    return out + code.slice(at, end);
  }
  return rewrite(tokenize(code), 0, code.length);
}
