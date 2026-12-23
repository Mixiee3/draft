// Writes Tests/Fixtures/sync/vectors.json: what this sync makes of some inputs. The Mac app's sync must give the same.
//   node scripts/sync/vectors.mjs
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { encodeJSON } from "../../src/core/json.js";
import { merge3, mergeDocs } from "../../src/core/sync/merge.js";
import { keyToText, SyncStore } from "../../src/core/sync/store.js";

const OUT = new URL("../../../Tests/Fixtures/sync/vectors.json", import.meta.url);
const newIdFor = (id, block) => `b_${createHash("sha256").update(id).update(encodeJSON(block)).digest("hex").slice(0, 16)}`;

/* ---------- Text of values: `raw` is parsed, `text` is what gets hashed ---------- */
const RAWS = [
  '{"b":1,"a":[true,false,null,"x"],"10":1,"9":2,"01":3,"4294967295":4,"4294967294":5}',
  '[0,-0,1,-1,1.0,0.1,0.30000000000000004,123456789012,9007199254740993,1e20,1e21,1.5e21,123456789012345680000,1e-6,1e-7,1.25e-7,5e-324,1.7976931348623157e308,1734969600123.5,-2.5e-9,100,0.000001234]',
  '"quote \\" back \\\\ slash \\/ tab \\t nl \\n cr \\r bs \\b ff \\f nul \\u0000 esc \\u001b del \\u007f ls \\u2028 é e\\u0301 \\ud83d\\ude00"',
  '{"\\ud83d\\ude00":1,"\\uffee":2,"z":3,"é":4,"":5}', "{}", "[]", '{"a":{"b":{"c":[[],{}]}}}',
];
const json = RAWS.map((raw) => ({ raw, text: encodeJSON(JSON.parse(raw)) }));

/** Numbers of every size, to check that both apps write the same digits. */
const bits = new DataView(new ArrayBuffer(8));
const numbers = Array.from({ length: 300 }, (_, i) => {
  const h = createHash("sha256").update(`n${i}`).digest();
  if (i % 3 === 0) return h.readUInt32LE(0) / 10 ** (h[4] % 12);
  if (i % 3 === 1) return Math.round(h.readUInt32LE(0) * 1000) * 10 ** (h[4] % 14);
  bits.setBigUint64(0, h.readBigUInt64LE(0));
  return Number.isFinite(bits.getFloat64(0)) ? bits.getFloat64(0) : i;
});
json.push({ raw: `[${numbers.map((n) => n.toExponential()).join(",")}]`, text: encodeJSON(numbers) });

/* ---------- Merging, with inputs made at random but the same each time ---------- */
let seed = 20261223;
const pick = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };
const text = (t) => [{ type: "text", text: t }];
const block = (id) => { const kind = pick(4); return kind === 0 ? { type: "bulletList", attrs: { id }, content: [0, 1, 2].map((i) => ({ type: "listItem", attrs: { id: `${id}i${i}` }, content: text(`item ${i}`) })) } : kind === 1 ? { type: "heading", attrs: { id, level: 1 + pick(3) }, content: text(`head ${id}`) } : { type: "paragraph", attrs: { id }, content: text(`text ${id}`) }; };
function change(blocks, name) {
  let out = structuredClone(blocks);
  for (let i = 0; i <= pick(4); i++) {
    const at = pick(out.length || 1), b = out[at];
    switch (pick(6)) {
      case 0: out.splice(at, 0, block(`${name}${pick(5)}${i}`)); break;
      case 1: if (b) out.splice(at, 1); break;
      case 2: out = out.toReversed(); break;
      case 3: if (b?.type === "bulletList") b.content.splice(pick(b.content.length), 1); break;
      case 4: if (b && out.length > 1) { out.splice(at, 1); out.push({ type: "callout", attrs: { id: `${name}c${i}` }, content: [b] }); } break;
      default: if (b?.type !== "bulletList" && b) b.content = text(`${name} edit ${pick(9)}`);
    }
  }
  return out;
}
const side = (content, title, updatedAt, meta) => ({ doc: { id: "d", title, updatedAt, content: { type: "doc", content } }, meta });
const merges = Array.from({ length: 60 }, (_, i) => {
  const b = [0, 1, 2, 3].map((n) => block(`b${n}`)), base = i % 10 === 9 ? null : side(b, "T", 1, { starred: false });
  const win = side(change(b, "w"), pick(2) ? "T" : "W", 20 + pick(9), { starred: !!pick(2) }), lose = side(change(b, "l"), pick(2) ? "T" : "L", 10 + pick(9), { starred: false, folderId: "f" });
  const r = mergeDocs(base, win, lose, newIdFor);
  return { base, win, lose, text: encodeJSON(r.value), conflicts: r.conflicts };
});
const objects = [[{ a: 1, u: 1 }, { a: 2, u: 1 }, { a: 1, u: 5 }], [{ l: [1, 2] }, { l: [1, 2, 3] }, { l: [0, 1, 2] }], [null, { a: { x: 1 } }, { a: { y: 2 } }], [{ a: 1 }, {}, { a: 1 }], [{ a: 1 }, {}, { a: 2 }]]
  .map(([base, win, lose]) => { const r = merge3(base ?? undefined, win, lose); return { base, win, lose, text: encodeJSON(r.value), conflicts: r.conflicts }; });

/* ---------- Keys and an encrypted folder ---------- */
const key = Buffer.from(Array.from({ length: 32 }, (_, i) => (i * 37 + 11) % 256)), dir = mkdtempSync(path.join(os.tmpdir(), "draft-vectors-"));
const store = new SyncStore(dir, key), content = encodeJSON({ hello: "Příliš žluťoučký kůň 😀", n: 0.1 }), name = store.nameOf(content);
await store.open();
await store.write(name, content);
await store.writeDevice("dev_linux", { v: 1, device: "dev_linux", name: "Linux", seq: 3, at: 1, entries: {}, assets: [] });
const read = (...p) => readFileSync(path.join(store.dir, ...p));
const crypto = {
  key: key.toString("hex"), text: keyToText(key), content, name, asset: ["0123456789abcdef0123456789abcdef.png", store.assetName("0123456789abcdef0123456789abcdef.png")],
  vault: read("vault.json").toString("utf8"), object: read("objects", name.slice(0, 2), name).toString("base64"), device: read("devices", "dev_linux.bin").toString("base64"),
};
rmSync(dir, { recursive: true, force: true });
writeFileSync(OUT, `${JSON.stringify({ json, merges, objects, crypto }, null, 1)}\n`);
console.log(`${json.length} texts, ${merges.length + objects.length} merges, ${merges.filter((m) => m.conflicts.length).length} with conflicts`);
