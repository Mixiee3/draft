// Finds the text literals in JavaScript that esbuild has printed, so the build can offer them for translation.

const OPERATORS = ["===", "!==", "...", "=>", "==", "!=", "?.", "??", "&&", "||", "++", "--"];
/** After these a slash starts a regular expression although a word came before it. */
const WORDS_BEFORE_VALUE = new Set(["return", "typeof", "case", "in", "of", "delete", "void", "throw", "new", "else", "do", "await", "yield"]);
const WORD = /[\p{L}\p{N}_$]/u;

const endsValue = (t) => !!t && (["string", "template", "regex"].includes(t.type) || (t.type === "word" ? !WORDS_BEFORE_VALUE.has(t.text) : [")", "]", "}"].includes(t.text)));

function skipQuoted(code, at) {
  const quote = code[at];
  let i = at + 1;
  while (code[i] !== quote) { if (i >= code.length) throw new Error(`Unclosed string at ${at}`); i += code[i] === "\\" ? 2 : 1; }
  return i + 1;
}
function skipRegex(code, at) {
  let i = at + 1, inClass = false;
  while (inClass || code[i] !== "/") {
    if (i >= code.length || code[i] === "\n") throw new Error(`Unclosed regular expression at ${at}`);
    if (code[i] === "\\") i += 1; else if (code[i] === "[") inClass = true; else if (code[i] === "]") inClass = false;
    i += 1;
  }
  i += 1;
  while (/[a-z]/.test(code[i] ?? "")) i += 1;
  return i;
}
const cooked = (raw) => new Function(`return \`${raw}\``)(); // `raw` is a piece of our own source without any ${}

/** A template: its texts and, between them, the token lists of its expressions. */
function readTemplate(code, at) {
  const texts = [], values = [];
  let i = at + 1, from = i;
  for (;;) {
    if (i >= code.length) throw new Error(`Unclosed template at ${at}`);
    if (code[i] === "\\") { i += 2; continue; }
    if (code[i] === "`") { texts.push(cooked(code.slice(from, i))); return { type: "template", start: at, end: i + 1, texts, values }; }
    if (code[i] === "$" && code[i + 1] === "{") {
      texts.push(cooked(code.slice(from, i)));
      const { tokens, end } = readTokens(code, i + 2, true);
      values.push({ start: i + 2, end, tokens });
      i = end + 1; from = i;
      continue;
    }
    i += 1;
  }
}

function readTokens(code, at, inTemplate) {
  const tokens = [];
  let i = at, depth = 0;
  const add = (type, end) => { tokens.push({ type, start: i, end, text: code.slice(i, end) }); i = end; };
  while (i < code.length) {
    const c = code[i];
    if (/\s/.test(c)) { i += 1; continue; }
    if (c === "/" && code[i + 1] === "/") { const end = code.indexOf("\n", i); i = end < 0 ? code.length : end; continue; }
    if (c === "/" && code[i + 1] === "*") { i = code.indexOf("*/", i + 2) + 2; continue; }
    if (c === '"' || c === "'") { const end = skipQuoted(code, i); tokens.push({ type: "string", start: i, end, value: new Function(`return ${code.slice(i, end)}`)() }); i = end; continue; }
    if (c === "`") { const t = readTemplate(code, i); tokens.push(t); i = t.end; continue; }
    if (c === "/" && !endsValue(tokens.at(-1))) { add("regex", skipRegex(code, i)); continue; }
    if (WORD.test(c)) { let end = i + 1; while (WORD.test(code[end] ?? "")) end += 1; add("word", end); continue; }
    if (c === "{") depth += 1;
    if (c === "}") { if (inTemplate && depth === 0) return { tokens, end: i }; depth -= 1; }
    add("mark", i + (OPERATORS.find((o) => code.startsWith(o, i))?.length ?? 1));
  }
  return { tokens, end: i };
}

export const tokenize = (code) => readTokens(code, 0, false).tokens;
