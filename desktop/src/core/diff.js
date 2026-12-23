// Documents as lines, and the differences between two versions.
import { nodeText } from "./blocks.js";

const DIFF_LIMIT = 1500;
const TEXT = ["paragraph", "heading", "codeBlock"], NAMED = ["pageCard", "image", "file"];

export function linesOf(doc) {
  const out = [doc.title || "Untitled"];
  const visit = (n) => {
    if (n.type === "tableRow") out.push((n.content ?? []).map(nodeText).join("  |  "));
    else if (TEXT.includes(n.type)) out.push(nodeText(n));
    else if (NAMED.includes(n.type)) out.push(`▤ ${n.attrs?.title ?? n.attrs?.name ?? n.attrs?.alt ?? n.type}`);
    else n.content?.forEach(visit);
  };
  visit(doc.content);
  return out;
}

/** Line differences between two versions (longest common subsequence). */
export function diffLines(a, b) {
  if (a.length > DIFF_LIMIT || b.length > DIFF_LIMIT) return b.map((text) => ({ text, kind: a.includes(text) ? "same" : "add" }));
  const t = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) { out.push({ text: a[i], kind: "same" }); i++; j++; } else if (j < b.length && (i >= a.length || t[i][j + 1] > t[i + 1][j])) out.push({ text: b[j++], kind: "add" }); else out.push({ text: a[i++], kind: "del" });
  }
  return out;
}
