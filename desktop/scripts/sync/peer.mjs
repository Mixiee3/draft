// A computer with the sync of the Linux and Windows app, for the tests of the Mac app: one JSON command per line in,
// one JSON answer per line out.   node scripts/sync/peer.mjs <empty folder> <shared folder> <sync key> <name>
import path from "node:path";
import { createInterface } from "node:readline";
import { emptyDoc, emptyLibrary, normalizeMeta } from "../../src/core/model.js";
import { SyncEngine } from "../../src/core/sync/engine.js";
import { syncVault } from "../../src/core/sync/run.js";
import { keyFromText, SyncStore } from "../../src/core/sync/store.js";
import { Vault } from "../../src/core/vault.js";

const [dir, shared, key, name] = process.argv.slice(2);
const vault = new Vault(path.join(dir, "vault")), store = new SyncStore(shared, keyFromText(key));
const makeEngine = () => new SyncEngine({ vault, store, stateFile: path.join(dir, "state.json"), device: `dev_${name}`, name });
await vault.prepare();
await vault.saveLibrary(emptyLibrary());
await store.open();
let engine = makeEngine();

const library = async (change) => { const next = change(await vault.loadLibrary()); await vault.saveLibrary(next); };
const document = async (id, change, at = Date.now()) => { const doc = await vault.loadDoc(id); await vault.saveDoc({ ...doc, ...change(doc), updatedAt: at }); };

const commands = {
  sync: async ({ options }) => { const r = await syncVault({ vault, engine, ...options }); return { applied: r.applied, waiting: r.waiting, merged: r.merged.map((m) => [m.title, m.conflict]), missing: r.missing }; },
  restart: () => { engine = makeEngine(); },
  add: async ({ id, title, blocks, meta }) => {
    const l = await vault.loadLibrary(), doc = { ...emptyDoc({ id, title }), content: { type: "doc", content: blocks } };
    await vault.saveDoc(doc);
    await library((lib) => ({ ...lib, docs: { ...lib.docs, [id]: normalizeMeta({ title, spaceId: l.space.id, ...meta }, id) } }));
  },
  blocks: ({ id, blocks, at }) => document(id, () => ({ content: { type: "doc", content: blocks } }), at),
  change: ({ id, doc, at }) => document(id, () => doc, at),
  meta: ({ id, meta }) => library((l) => ({ ...l, docs: { ...l.docs, [id]: { ...l.docs[id], ...meta } } })),
  library: ({ patch }) => library((l) => ({ ...l, ...patch, settings: { ...l.settings, ...patch.settings } })),
  remove: async ({ id }) => { await library((l) => ({ ...l, docs: Object.fromEntries(Object.entries(l.docs).filter(([k]) => k !== id)) })); await vault.purgeDoc(id); },
  asset: async ({ text, ext }) => vault.putAsset(Buffer.from(text), ext),
  doc: ({ id }) => vault.loadDoc(id),
  view: () => vault.loadLibrary(),
};

for await (const line of createInterface({ input: process.stdin })) {
  const { do: what, ...args } = JSON.parse(line);
  let answer;
  try { answer = { ok: (await commands[what](args)) ?? null }; } catch (e) { answer = { error: e.message }; }
  process.stdout.write(`${JSON.stringify(answer)}\n`);
}
