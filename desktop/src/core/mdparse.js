// Markdown → Draft blocks, for pasting and importing. Covers what Draft's own export writes plus common Markdown.
const text = (s, marks) => ({ type: "text", text: s, ...(marks.length ? { marks } : {}) });
const SAFE_LINK = /^(https?:|mailto:)/i;
const INLINE = [
  { re: /^\\([\\`*_[\]#<>|~=!-])/, make: (m, marks) => [text(m[1], marks)] },
  { re: /^`([^`]+)`/, make: (m, marks) => [text(m[1], [...marks, { type: "code" }])] },
  { re: /^\*\*(?=\S)([\s\S]*?\S)\*\*/, mark: { type: "bold" } }, { re: /^__(?=\S)([\s\S]*?\S)__/, mark: { type: "bold" } },
  { re: /^\*(?=[^\s*])([\s\S]*?[^\s*])\*(?!\*)/, mark: { type: "italic" } }, { re: /^_(?=[^\s_])([^_]*[^\s_])_(?![\p{L}\d])/u, mark: { type: "italic" }, word: true },
  { re: /^~~([\s\S]+?)~~/, mark: { type: "strike" } }, { re: /^==([\s\S]+?)==/, mark: { type: "highlight", attrs: { color: "#fff3a3" } } },
  { re: /^<u>([\s\S]+?)<\/u>/, mark: { type: "underline" } },
];

export function parseInline(source, marks = []) {
  const out = [];
  let plain = "";
  const flush = () => { if (plain) out.push(text(plain, marks)); plain = ""; };
  let i = 0;
  while (i < source.length) {
    const rest = source.slice(i);
    const link = /^\[([^\]]+)\]\(<?([^)\s>]+)>?(?:\s+"[^"]*")?\)/.exec(rest);
    const bare = /^https?:\/\/[^\s<>)\]]+/.exec(rest);
    const hit = INLINE.find((r) => r.re.test(rest) && !(r.word && /[\p{L}\d]$/u.test(source.slice(0, i))));
    if (link && source[i - 1] !== "!") {
      flush();
      out.push(...parseInline(link[1], SAFE_LINK.test(link[2]) ? [...marks, { type: "link", attrs: { href: link[2] } }] : marks));
      i += link[0].length;
    } else if (bare && !marks.some((m) => m.type === "link")) {
      const href = bare[0].replace(/[.,;:!?]+$/, "");
      flush();
      out.push(text(href, [...marks, { type: "link", attrs: { href } }]));
      i += href.length;
    } else if (hit) {
      const m = hit.re.exec(rest);
      flush();
      out.push(...(hit.make ? hit.make(m, marks) : parseInline(m[1], [...marks, hit.mark])));
      i += m[0].length;
    } else if (/^ {2,}\n/.test(rest)) { flush(); out.push({ type: "hardBreak" }); i = source.indexOf("\n", i) + 1; }
    else { plain += source[i] === "\n" ? " " : source[i]; i++; }
  }
  flush();
  return out;
}

const block = (type, s, attrs) => { const content = parseInline(s); return { type, ...(attrs ? { attrs } : {}), ...(content.length ? { content } : {}) }; };
const ITEM = /^(\s*)([-*+]|\d{1,4}[.)])\s+(?:\[([ xX])\]\s+)?(.*)$/;
const indentOf = (l) => /^\s*/.exec(l)[0].replaceAll("\t", "    ").length;
const cells = (l) => l.trim().replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((c) => c.trim());
const isTableRule = (l) => l.includes("|") && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l);
const isRule = (l) => /^\s*([-*_])(\s*\1){2,}\s*$/.test(l);

function takeList(lines, start) {
  const first = ITEM.exec(lines[start]), base = indentOf(lines[start]);
  const kindOf = (m) => (m[3] !== undefined ? "taskList" : /\d/.test(m[2]) ? "orderedList" : "bulletList");
  const kind = kindOf(first), items = [];
  let i = start;
  while (i < lines.length) {
    const m = ITEM.exec(lines[i]);
    if (!m || indentOf(lines[i]) !== base || kindOf(m) !== kind) break;
    const body = [];
    for (i++; i < lines.length && (!lines[i].trim() ? indentOf(lines[i + 1] ?? "") > base : indentOf(lines[i]) > base); i++) body.push(lines[i]);
    const pad = Math.min(...body.filter((l) => l.trim()).map(indentOf), Infinity);
    const children = body.length ? parseBlocks(body.map((l) => l.replaceAll("\t", "    ").slice(Math.min(pad, 99)))) : [];
    items.push({ type: kind === "taskList" ? "taskItem" : "listItem", ...(kind === "taskList" ? { attrs: { checked: m[3] !== " " } } : {}), content: [block("paragraph", m[4]), ...children] });
  }
  const n = Number.parseInt(first[2], 10);
  return { node: { type: kind, ...(kind === "orderedList" && n > 1 ? { attrs: { start: n } } : {}), content: items }, next: i };
}

function parseBlocks(lines) {
  const out = [];
  for (let i = 0; i < lines.length;) {
    const l = lines[i], fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(l), heading = /^(#{1,6})\s+(.*?)\s*#*$/.exec(l);
    if (!l.trim()) { i++; continue; }
    if (fence) {
      const end = lines.findIndex((x, k) => k > i && x.trim().startsWith(fence[1]));
      const code = lines.slice(i + 1, end < 0 ? lines.length : end).join("\n");
      out.push({ type: "codeBlock", ...(fence[2] ? { attrs: { language: fence[2] } } : {}), ...(code ? { content: [{ type: "text", text: code }] } : {}) });
      i = end < 0 ? lines.length : end + 1;
    } else if (heading) { out.push(block("heading", heading[2], { level: Math.min(4, heading[1].length) })); i++; }
    else if (isRule(l)) { out.push({ type: "horizontalRule" }); i++; }
    else if (/^\s*>/.test(l)) {
      let j = i;
      while (j < lines.length && /^\s*>/.test(lines[j])) j++;
      out.push({ type: "blockquote", content: parseBlocks(lines.slice(i, j).map((x) => x.replace(/^\s*>\s?/, ""))) });
      if (!out.at(-1).content.length) out.at(-1).content = [{ type: "paragraph" }];
      i = j;
    } else if (ITEM.test(l)) { const { node, next } = takeList(lines, i); out.push(node); i = next; }
    else if (l.includes("|") && isTableRule(lines[i + 1] ?? "")) {
      let j = i + 2;
      while (j < lines.length && lines[j].includes("|")) j++;
      const rows = [l, ...lines.slice(i + 2, j)].map(cells), width = Math.max(...rows.map((r) => r.length));
      out.push({ type: "table", content: rows.map((r) => ({ type: "tableRow", content: Array.from({ length: width }, (_, k) => block("tableCell", r[k] ?? "")) })) });
      i = j;
    } else {
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !/^(#{1,6}\s|\s*>|\s*```)/.test(lines[j]) && !ITEM.test(lines[j]) && !isRule(lines[j])) j++;
      out.push(block("paragraph", lines.slice(i, j).join("\n").trim()));
      i = j;
    }
  }
  return out;
}

export const markdownToBlocks = (source) => parseBlocks(source.replace(/\r\n?/g, "\n").split("\n"));
/** True when pasted text is more likely Markdown than plain prose. */
export const looksLikeMarkdown = (s) => /^(#{1,6} |\s*[-*+] |\s*\d+[.)] |> |```|\|.*\|)/m.test(s) || /\*\*\S|\]\(https?:/.test(s);

/** A leading "# Heading" becomes the title; otherwise the file name does. */
export function importedDoc(source, name) {
  const blocks = markdownToBlocks(source.replace(/^\uFEFF/, "").replace(/^---\n[\s\S]*?\n---\n/, ""));
  const [first, ...rest] = blocks;
  const isTitle = first?.type === "heading" && first.attrs.level === 1;
  return { title: isTitle ? (first.content ?? []).map((n) => n.text ?? "").join("") : name, content: isTitle ? rest : blocks };
}
