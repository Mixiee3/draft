// Finds the blocks that best match a question (Assistant.swift, `Retrieval`): BM25 over block text, with the title counted in every block.
import { fold } from "./text.js";

const STOP = new Set("the a an and or of to in on for is are was were be it this that with as at by from what which who how when where why do does did my i me we our you your about can should there have has had not no any all der die das und".split(" "));
const K1 = 1.2, B = 0.75, EACH_EXTRA_TERM = 0.25;

/** Plural and third-person "s": fixes → fix, boxes → box, notes → note; not pass or glass. */
const stem = (w) => (w.length <= 3 || !w.endsWith("s") || w.endsWith("ss") ? w : /(x|ch|sh|ss|z)es$/.test(w) ? w.slice(0, -2) : w.slice(0, -1));
export const terms = (s) => fold(s.normalize("NFC")).split(/[^\p{L}\p{N}]+/u).filter((w) => w.length > 1 && !STOP.has(w)).map(stem);

function countedBlocks(asked, entries, titles) {
  return Object.entries(entries).flatMap(([doc, e]) => {
    const title = terms(titles[doc] ?? "");
    return e.blocks.filter((b) => b.id).map((b) => {
      const words = [...terms(b.text), ...title], found = words.filter((w) => asked.has(w));
      return { doc, id: b.id, text: b.text, length: words.length, counts: new Map([...new Set(found)].map((w) => [w, found.filter((x) => x === w).length])) };
    });
  });
}

/** `entries` are vault index entries by document id. */
export function rank(query, entries, titles, { limit = 8, perDoc = 3 } = {}) {
  const asked = new Set(terms(query)), blocks = countedBlocks(asked, entries, titles), average = Math.max(1, blocks.reduce((n, b) => n + b.length, 0) / Math.max(1, blocks.length));
  const holding = new Map([...asked].map((w) => [w, blocks.filter((b) => b.counts.has(w)).length]));
  const score = (b) => [...b.counts].reduce((sum, [w, n]) => {
    const rare = Math.log(1 + (blocks.length - holding.get(w) + 0.5) / (holding.get(w) + 0.5));
    return sum + (rare * n * (K1 + 1)) / (n + K1 * (1 - B + (B * b.length) / average));
  }, 0) * (1 + (b.counts.size - 1) * EACH_EXTRA_TERM);
  const hits = blocks.filter((b) => b.counts.size).map((b) => ({ docId: b.doc, blockId: b.id, text: b.text, score: score(b) }))
    .sort((x, y) => y.score - x.score || (`${x.docId}${x.blockId}` < `${y.docId}${y.blockId}` ? -1 : 1));
  const taken = new Map();
  return hits.filter((h) => { const n = (taken.get(h.docId) ?? 0) + 1; taken.set(h.docId, n); return n <= perDoc; }).slice(0, limit);
}
