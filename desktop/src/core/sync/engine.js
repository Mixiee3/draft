// One round of sync: find what changed here, take in what other computers published, publish the result.
// Each entry carries a version vector, so "newer" and "changed on both" are facts, not guesses from clocks.
// prepare() only reads the vault. The caller writes its changes, then commit() publishes them.
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { encodeJSON } from "../json.js";
import { writeAtomic } from "../vault.js";
import { applyChanges, docEntity, libraryEntities, split } from "./entities.js";
import { merge3, mergeDocs } from "./merge.js";

const PAST_MOST = 60, DAY = 86_400_000, KEEP_UNUSED = 30 * DAY, CLEAN_EVERY = DAY, FEW = 5;
const GONE = "gone", ASSET = /[a-f0-9]{16,64}\.[a-z0-9]{1,10}/g;

export class MassDeletionError extends Error {}

const sum = (vv) => Object.values(vv).reduce((a, b) => a + b, 0);
const join = (a, b) => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map((k) => [k, Math.max(a[k] ?? 0, b[k] ?? 0)]));
const covers = (a, b) => Object.entries(b).every(([k, n]) => (a[k] ?? 0) >= n);
const later = (a, b) => a.t - b.t || (a.d < b.d ? -1 : a.d > b.d ? 1 : 0);
const newIdFor = (id, block) => `b_${createHash("sha256").update(id).update(encodeJSON(block)).digest("hex").slice(0, 16)}`;
const older = (a, b) => covers(b, a) && !covers(a, b);
const versionKey = ([rev, vv]) => `${rev} ${encodeJSON(vv)}`;
/** This version and the ones before it as [rev, vv], newest first, each once. */
const pastOf = (...lists) => {
  const all = new Map(lists.flat().map((v) => [versionKey(v), v]));
  return [...all].sort(([ka, a], [kb, b]) => sum(b[1]) - sum(a[1]) || (ka < kb ? -1 : 1)).map(([, v]) => v);
};
/** Versions older than one that every other computer already has can never be a common version again. */
function prune(past, others) {
  const known = past.filter(([, vv]) => others.every((o) => covers(o, vv)));
  return past.filter(([, vv]) => !known.some(([, k]) => older(vv, k))).slice(0, PAST_MOST);
}

export class SyncEngine {
  #state = null; #pending = null; #docs = new Map(); // id → { stamp, doc }: files that did not change are not read again
  constructor({ vault, store, stateFile, device, name }) { Object.assign(this, { vault, store, stateFile, device, name }); }

  async #load() {
    if (this.#state) return this.#state;
    const data = await fs.readFile(this.stateFile, "utf8").catch((e) => { if (e.code === "ENOENT") return null; throw e; });
    this.#state = data ? JSON.parse(data) : { seq: 0, seen: {}, entries: {}, cleaned: Date.now() };
    return this.#state;
  }
  async isFirst() { return (await this.#load()).seq === 0; }

  /** Spaces that other computers published, for joining. */
  async remoteSpaces() {
    const out = new Map();
    for (const m of await this.#manifests()) for (const [key, e] of Object.entries(m.entries)) if (key.startsWith("space:") && e.r !== GONE) {
      const value = await this.#value(e.r, new Map());
      if (value) out.set(value.id, value);
    }
    return [...out.values()];
  }

  async #manifests() {
    const ids = (await this.store.devices()).filter((id) => id !== this.device);
    return (await Promise.all(ids.map((id) => this.store.readDevice(id)))).filter((m) => m && m.v === 1);
  }

  async #doc(id) {
    const stat = await fs.stat(this.vault.docPath(id)).catch(() => null), stamp = stat && `${stat.mtimeMs}:${stat.size}`;
    const known = this.#docs.get(id);
    if (known && known.stamp === stamp) return known.doc;
    const doc = await this.vault.loadDoc(id);
    if (doc) this.#docs.set(id, { stamp, doc });
    return doc;
  }
  /** Every entry of the vault; ids of documents that cannot be read are listed apart, never taken for deleted. */
  async #scan(library) {
    const values = libraryEntities(library), unreadable = new Set();
    for (const id of [...this.#docs.keys()]) if (!library.docs[id]) this.#docs.delete(id);
    for (const [id, meta] of Object.entries(library.docs)) {
      const doc = await this.#doc(id).catch((e) => { console.error(`Sync skips ${id}:`, e.message); return null; });
      if (doc) values.set(`doc:${id}`, docEntity(doc, meta)); else unreadable.add(`doc:${id}`);
    }
    return { values, unreadable };
  }

  async #value(rev, texts) {
    const text = texts.get(rev) ?? (await this.store.read(rev))?.toString("utf8");
    return text === undefined ? null : JSON.parse(text);
  }

  /** The next version of an entry, made on this computer at `t`. */
  #next(e, rev, t) {
    const vv = { ...e?.vv, [this.device]: (e?.vv[this.device] ?? 0) + 1 };
    return { r: rev, vv, t: Math.max(t, (e?.t ?? 0) + 1), d: this.device, p: pastOf([[rev, vv]], e?.p ?? []) };
  }
  #local(values, unreadable, texts, now) {
    const old = this.#state.entries, entries = {};
    for (const [key, value] of values) {
      const text = encodeJSON(value), rev = this.store.nameOf(text);
      texts.set(rev, text);
      entries[key] = old[key]?.r === rev ? old[key] : this.#next(old[key], rev, value.doc?.updatedAt ?? now);
    }
    for (const [key, e] of Object.entries(old)) if (!entries[key]) entries[key] = e.r === GONE || unreadable.has(key) ? e : this.#next(e, GONE, now);
    return entries;
  }

  /** The newest version both sides had. After two computers merged on their own there can be several that are equally
      new; those are merged first, as git does, or an edit already taken in would look like a clash. */
  async #base(common, texts, merge) {
    const newest = common.filter(([, vv]) => !common.some(([, o]) => older(vv, o)));
    let base = null, vv = null;
    for (const [rev, itsVv] of newest) {
      const value = await this.#value(rev, texts);
      if (!value) continue;
      if (base) base = merge(await this.#base(common.filter(([, c]) => older(c, itsVv) && older(c, vv)), texts, merge), base, value).value;
      else base = value;
      vv = vv ? join(vv, itsVv) : itsVv;
    }
    return base;
  }

  async #combine(key, mine, theirs, texts, report) {
    const vv = join(mine.vv, theirs.vv), past = pastOf(mine.p, theirs.p);
    if (mine.r === theirs.r) return { ...(later(mine, theirs) >= 0 ? mine : theirs), vv, p: pastOf([[mine.r, vv]], past) };
    const [win, lose] = later(mine, theirs) > 0 ? [mine, theirs] : [theirs, mine];
    const take = (e) => ({ ...e, vv, t: win.t, p: pastOf([[e.r, vv]], past) });
    if (win.r === GONE || lose.r === GONE) return take(win.r === GONE ? lose : win); // an edit is stronger than a deletion
    const shared = new Set(theirs.p.map(versionKey)), isDoc = key.startsWith("doc:"), merge = isDoc ? (b, x, y) => mergeDocs(b, x, y, newIdFor) : merge3;
    const base = await this.#base(mine.p.filter((v) => v[0] !== GONE && shared.has(versionKey(v))), texts, merge);
    const [w, l] = await Promise.all([this.#value(win.r, texts), this.#value(lose.r, texts)]), { value, conflicts } = merge(base, w, l);
    if (isDoc) report({ id: split(key)[1], title: value.doc.title, conflict: conflicts.length > 0, versions: [w.doc, l.doc] });
    const text = encodeJSON(value), rev = this.store.nameOf(text);
    texts.set(rev, text);
    if (rev === win.r || rev === lose.r) return take(rev === win.r ? win : lose);
    const mineToo = { ...vv, [this.device]: (vv[this.device] ?? 0) + 1 };
    return { r: rev, vv: mineToo, t: win.t, d: win.d, p: pastOf([[rev, mineToo]], past) };
  }

  /** Takes in one computer's list, or nothing of it while some of its files are still on their way. */
  async #receive(manifest, entries, texts, have, reports) {
    const news = Object.entries(manifest.entries).filter(([key, e]) => !entries[key] || !covers(entries[key].vv, e.vv) || (sum(entries[key].vv) === sum(e.vv) && entries[key].r !== e.r));
    for (const [, e] of news) if (e.r !== GONE && !texts.has(e.r)) {
      const data = have.has(e.r) ? await this.store.read(e.r) : null;
      if (!data) return null;
      texts.set(e.r, data.toString("utf8"));
    }
    const next = { ...entries }, report = (r) => reports.push(r);
    for (const [key, e] of news) next[key] = next[key] && !covers(e.vv, next[key].vv) || next[key]?.r !== e.r && next[key] && sum(next[key].vv) === sum(e.vv) ? await this.#combine(key, next[key], e, texts, report) : e;
    return next;
  }

  /** Changes that clash only together (moves in a circle, two notes for one day) are settled now, so that every
      computer publishes the settled version instead of correcting the others again and again. */
  #settle(library, changes, entries, values, texts) {
    const settled = applyChanges(library, changes), docs = new Map(changes.filter(([, v]) => v?.doc).map(([k, v]) => [k, v.doc]));
    const all = [...libraryEntities(settled), ...Object.entries(settled.docs).map(([id, meta]) => [`doc:${id}`, docEntity(docs.get(`doc:${id}`) ?? values.get(`doc:${id}`)?.doc, meta)])];
    const next = { ...entries }, corrected = new Map(changes);
    for (const [key, value] of all) {
      if (key.startsWith("doc:") && !value.doc) continue; // could not be read
      const text = encodeJSON(value), rev = this.store.nameOf(text);
      if (next[key]?.r === rev) continue;
      texts.set(rev, text);
      next[key] = this.#next(next[key], rev, 0);
      corrected.set(key, value);
    }
    return { entries: next, changes: [...corrected] };
  }

  #guard(from, to, where) {
    const docs = Object.keys(from).filter((k) => k.startsWith("doc:") && from[k].r !== GONE), lost = docs.filter((k) => to[k]?.r === GONE).length;
    if (lost > Math.max(FEW, docs.length / 2)) throw new MassDeletionError(`${lost} of ${docs.length} notes would be deleted ${where}. Sync stopped and changed nothing.`);
  }

  /** What the vault has to take over: `changes` as [key, value or null], and documents both sides changed. */
  async prepare(library, { allowMassDeletion = false, now = Date.now() } = {}) {
    await this.#load();
    const texts = new Map(), { values, unreadable } = await this.#scan(library), local = this.#local(values, unreadable, texts, now);
    if (!allowMassDeletion) this.#guard(this.#state.entries, local, "on your other computers");
    const have = await this.store.list(), reports = [], waiting = [], manifests = await this.#manifests(), seen = { ...this.#state.seen };
    let entries = local;
    for (const m of manifests) {
      if (m.seq < (seen[m.device] ?? 0)) { waiting.push(m.name); continue; } // an old copy: the newer one will arrive
      const next = await this.#receive(m, entries, texts, have, reports);
      if (next) { entries = next; seen[m.device] = m.seq; } else waiting.push(m.name);
    }
    if (!allowMassDeletion) this.#guard(local, entries, "here");
    const changed = Object.keys(entries).filter((k) => entries[k].r !== local[k]?.r && !(entries[k].r === GONE && !values.has(k)));
    let changes = await Promise.all(changed.map(async (k) => [k, entries[k].r === GONE ? null : await this.#value(entries[k].r, texts)]));
    if (changes.length) ({ entries, changes } = this.#settle(library, changes, entries, values, texts));
    this.#pending = { local, entries, texts, have, manifests, seen };
    return { changes, merged: reports, waiting, devices: manifests.map((m) => ({ id: m.device, name: m.name, at: m.at })) };
  }

  /** Publishes the round. `skipped` are keys the caller did not write because they changed again meanwhile. */
  async commit({ skipped = [] } = {}) {
    if (!this.#pending) throw new Error("Nothing was prepared");
    const { local, entries, texts, have, manifests, seen } = this.#pending;
    this.#pending = null;
    const othersHave = (key) => manifests.map((m) => m.entries[key]?.vv).filter(Boolean);
    const final = Object.fromEntries(Object.entries({ ...entries, ...Object.fromEntries(skipped.map((k) => [k, local[k]])) }).filter(([, e]) => e)
      .map(([k, e]) => [k, { ...e, p: prune(e.p, othersHave(k)) }]));
    const sent = await this.#sendObjects(final, texts, have), needed = this.#assetsOf(final, texts), assets = await this.#assets(needed, have);
    const same = encodeJSON(final) === encodeJSON(this.#state.entries), mine = await this.store.readDevice(this.device);
    this.#state = { ...this.#state, seen, entries: final, seq: this.#state.seq + (same && this.#state.seq ? 0 : 1) };
    await this.#save(); // before publishing: a version number must never be used twice
    if (mine?.seq !== this.#state.seq) await this.store.writeDevice(this.device, { v: 1, device: this.device, name: this.name, seq: this.#state.seq, at: Date.now(), entries: final, assets: needed.map((id) => this.store.assetName(id)) });
    await this.#clean(manifests);
    return { sent, ...assets };
  }
  #save() { return writeAtomic(this.stateFile, JSON.stringify(this.#state)); }

  async #sendObjects(entries, texts, have) {
    let sent = 0;
    for (const e of Object.values(entries)) if (e.r !== GONE && !have.has(e.r) && texts.has(e.r)) { await this.store.write(e.r, texts.get(e.r)); have.add(e.r); sent++; }
    return sent;
  }
  /** Attachments never change, so both directions are a plain copy of what is missing. */
  #assetsOf(entries, texts) { return [...new Set(Object.entries(entries).flatMap(([key, e]) => (key.startsWith("doc:") && texts.get(e.r)?.match(ASSET)) || []))]; }
  async #assets(ids, have) {
    let received = 0, missing = 0, uploaded = 0;
    for (const id of ids) {
      const file = this.vault.assetPath(id), name = this.store.assetName(id), here = await fs.stat(file).then(() => true, () => false);
      if (here && !have.has(name)) { await this.store.write(name, await fs.readFile(file)); uploaded++; }
      if (here) continue;
      const data = have.has(name) ? await this.store.read(name) : null;
      if (data && !this.readOnly) { await writeAtomic(file, data); received++; } else missing++;
    }
    return { received, missing, uploaded };
  }
  async #clean(manifests) {
    const now = Date.now();
    if (now - this.#state.cleaned < CLEAN_EVERY) return;
    const all = [...manifests, await this.store.readDevice(this.device)];
    if (all.includes(null) || all.length < (await this.store.devices()).length) return; // a list that cannot be read may need anything
    const versions = all.flatMap((m) => Object.values(m.entries).flatMap((e) => [e.r, ...e.p.map(([rev]) => rev)]));
    await this.store.clean(new Set([...versions, ...all.flatMap((m) => m.assets ?? [])]), now - KEEP_UNUSED);
    this.#state = { ...this.#state, cleaned: now };
    await this.#save();
  }
}
