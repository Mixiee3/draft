import Foundation

/// Many notes would disappear at once. That is rarely meant, so a person has to confirm it.
public struct SyncMassDeletion: LocalizedError {
    public let lost: Int, all: Int, here: Bool
    public var errorDescription: String? {
        here ? String(localized: "\(lost) of \(all) notes would be deleted here. Sync stopped and changed nothing.")
            : String(localized: "\(lost) of \(all) notes would be deleted on your other computers. Sync stopped and changed nothing.")
    }
}

/// What a round found: `changes` go into the vault, then `commit()` publishes.
public struct SyncRound: Sendable {
    public struct Merged: Sendable { public let id: String, title: String, conflict: Bool; let versions: [JSONValue] }
    public struct Computer: Sendable, Equatable, Identifiable { public let id: String, name: String, at: Double }
    public var changes: [SyncChange]
    /// Documents both sides changed.
    public var merged: [Merged]
    /// Computers whose files are still on their way.
    public var waiting: [String]
    public var computers: [Computer]
}

public struct SyncSent: Sendable, Equatable { public var sent = 0, received = 0, missing = 0, uploaded = 0 }

/// One round of sync, the same as desktop/src/core/sync/engine.js: find what changed here, take in what other computers
/// published, publish the result. Each entry carries a version vector, so "newer" and "changed on both" are facts, not
/// guesses from clocks. Not for use by two threads at once.
public final class SyncEngine: @unchecked Sendable {
    static let pastMost = 60, keepUnused = 30 * 86_400.0, cleanEvery = 86_400_000.0, few = 5

    struct State { var seq = 0, seen: [String: Int] = [:], entries: [String: SyncEntry] = [:], cleaned = nowMs() }
    /// A document file as last read; files that did not change are not read again.
    struct CachedDoc { var stamp: String, text: String, updatedAt: Double }
    /// An entry of a newer version, and what this app made of it: see `fitted`.
    struct Fit { var local: String, old: String, rev: String }
    struct Pending { var local: [String: SyncEntry], entries: [String: SyncEntry], texts: Texts, have: Set<String>, manifests: [SyncManifest], seen: [String: Int] }

    let vault: Vault, store: SyncStore, stateFile: URL, device: String, name: String
    var state: State?
    var pending: Pending?
    var docs: [String: CachedDoc] = [:]
    var fits: [String: Fit] = [:]

    public init(vault: Vault, store: SyncStore, stateFile: URL, device: String, name: String) {
        self.vault = vault; self.store = store; self.stateFile = stateFile; self.device = device; self.name = name
    }

    /// The texts of versions seen in this round, by name; others are read from the folder.
    final class Texts {
        private var known: [String: String] = [:]
        private let store: SyncStore
        init(_ store: SyncStore) { self.store = store }
        func add(_ rev: String, _ text: String) { known[rev] = text }
        func has(_ rev: String) -> Bool { known[rev] != nil }
        func text(_ rev: String) -> String? {
            if let t = known[rev] { return t }
            guard let t = store.read(rev).map({ String(decoding: $0, as: UTF8.self) }) else { return nil }
            known[rev] = t
            return t
        }
        func value(_ rev: String) -> JSONValue? { text(rev).flatMap { try? SyncJSON.parse(Data($0.utf8)) } }
    }
    struct NotHere: Error {}

    // MARK: State

    func loaded() throws -> State {
        if let s = state { return s }
        var s = State()
        if FileManager.default.fileExists(atPath: stateFile.path) {
            guard let o = try SyncJSON.parse(Data(contentsOf: stateFile)).object, let seq = o["seq"]?.int, let seen = SyncVersion.counts(o["seen"]), let entries = SyncEntry.read(o["entries"]) else {
                throw MigrationError(message: String(localized: "The sync settings on this Mac are damaged. Turn sync off and on again."))
            }
            s = State(seq: seq, seen: seen, entries: entries, cleaned: o["cleaned"]?.double ?? nowMs())
        }
        state = s
        return s
    }
    private func save(_ s: State) throws {
        let json: JSONValue = .object(["seq": .number(Double(s.seq)), "seen": SyncVersion.json(s.seen), "entries": SyncEntry.json(s.entries), "cleaned": .number(s.cleaned)])
        try Vault.writeAtomic(Data(SyncJSON.text(json).utf8), to: stateFile)
        state = s
    }
    public func isFirst() throws -> Bool { try loaded().seq == 0 }

    private func manifests() -> [SyncManifest] { store.devices().filter { $0 != device }.compactMap(store.readDevice) }

    /// Spaces that other computers published, for joining.
    public func remoteSpaces() -> [SyncSpace] {
        let texts = Texts(store)
        var out: [SyncSpace] = []
        for m in manifests() { for (key, e) in m.entries.sorted(by: { $0.key < $1.key }) where key.hasPrefix("space:") && !e.isGone {
            guard let o = texts.value(e.r)?.object, let id = o["id"]?.string, let name = o["name"]?.string, !out.contains(where: { $0.id == id }) else { continue }
            out.append(SyncSpace(id: id, name: name))
        } }
        return out
    }

    // MARK: What is here

    private func document(_ id: String) throws -> CachedDoc? {
        let url = try vault.docURL(id)
        guard let a = try? FileManager.default.attributesOfItem(atPath: url.path), let changed = a[.modificationDate] as? Date else { docs[id] = nil; return nil }
        let stamp = "\(changed.timeIntervalSince1970):\(a[.size] ?? 0)"
        if let known = docs[id], known.stamp == stamp { return known }
        var value = try SyncJSON.parse(Data(contentsOf: url))
        if value.object?["schemaVersion"]?.int != docSchemaVersion {
            guard let d = try vault.loadDoc(id) else { return nil } // an older file is updated first, a newer one refused
            value = try SyncEntities.json(d)
        }
        guard let o = value.object, o["id"]?.string == id, o["content"]?.object?["content"]?.items != nil, o["appearance"]?.object?["styleId"]?.string != nil, let at = o["updatedAt"]?.double else { throw MigrationError(message: "\(id) is damaged") }
        let doc = CachedDoc(stamp: stamp, text: SyncJSON.text(value), updatedAt: at)
        docs[id] = doc
        return doc
    }

    /// Every entry of the vault; documents that cannot be read are listed apart, never taken for deleted.
    private func scan(_ library: Library, _ now: Double) throws -> (texts: [String: String], times: [String: Double], unreadable: Set<String>) {
        let (entries, metas) = try SyncEntities.library(library)
        var texts = entries, times: [String: Double] = [:], unreadable = Set<String>()
        for id in docs.keys where library.docs[id] == nil { docs[id] = nil }
        for (id, meta) in metas {
            let key = "doc:\(id)"
            guard let doc = (try? document(id)) ?? nil else { unreadable.insert(key); continue }
            texts[key] = SyncEntities.docText(doc.text, meta)
            times[key] = doc.updatedAt
        }
        return (texts, times, unreadable)
    }

    /// The name of the version that `text` (this app's form of an entry) stands for. This app leaves out fields it does
    /// not know, so an entry that only lacks those is still the old version, and an edited one gets them back.
    private func fitted(_ key: String, _ text: String, _ old: SyncEntry?, _ texts: Texts) -> String {
        let local = store.nameOf(text)
        guard let old, !old.isGone, old.r != local else { texts.add(local, text); return local }
        if let f = fits[key], f.local == local, f.old == old.r, texts.text(f.rev) != nil { return f.rev }
        guard let value = texts.value(old.r), let form = try? SyncChange(key: key, value: value).form() else { texts.add(local, text); return local }
        var rev = local, full = text
        if form == text { rev = old.r } else if let f = try? SyncJSON.parse(Data(form.utf8)), let n = try? SyncJSON.parse(Data(text.utf8)) {
            full = SyncJSON.text(SyncMerge.graft(form: f, new: n, old: value))
            rev = store.nameOf(full)
        }
        if rev != old.r { texts.add(rev, full) }
        fits[key] = Fit(local: local, old: old.r, rev: rev)
        return rev
    }

    /// The next version of an entry, made on this computer at `t`.
    private func next(_ e: SyncEntry?, _ rev: String, _ t: Double) -> SyncEntry {
        var vv = e?.vv ?? [:]
        vv[device, default: 0] += 1
        return SyncEntry(r: rev, vv: vv, t: max(t, (e?.t ?? 0) + 1), d: device, p: Self.past([SyncVersion(rev: rev, vv: vv)], e?.p ?? []))
    }

    private func localEntries(_ library: Library, _ old: [String: SyncEntry], _ texts: Texts, _ now: Double) throws -> (entries: [String: SyncEntry], present: Set<String>) {
        let here = try scan(library, now)
        var entries: [String: SyncEntry] = [:]
        for (key, text) in here.texts {
            let rev = fitted(key, text, old[key], texts)
            if let e = old[key], e.r == rev { entries[key] = e } else { entries[key] = next(old[key], rev, here.times[key] ?? now) }
        }
        for (key, e) in old where entries[key] == nil { entries[key] = e.isGone || here.unreadable.contains(key) ? e : next(e, SyncEntry.gone, now) }
        return (entries, Set(here.texts.keys))
    }

    // MARK: Taking in

    /// The newest version both sides had. After two computers merged on their own there can be several that are equally
    /// new; those are merged first, as git does, or an edit already taken in would look like a clash.
    private func base(_ common: [SyncVersion], _ texts: Texts, _ isDoc: Bool) throws -> JSONValue? {
        var found: JSONValue?, vv: [String: Int] = [:]
        for v in common where !common.contains(where: { Self.older(v.vv, $0.vv) }) {
            guard let value = texts.value(v.rev) else { continue }
            if let b = found {
                let before = common.filter { Self.older($0.vv, v.vv) && Self.older($0.vv, vv) }
                found = try merge(try base(before, texts, isDoc), b, value, isDoc).value
                vv = Self.join(vv, v.vv)
            } else { found = value; vv = v.vv }
        }
        return found
    }
    private func merge(_ base: JSONValue?, _ win: JSONValue, _ lose: JSONValue, _ isDoc: Bool) throws -> (value: JSONValue, conflicts: [String]) {
        if isDoc { return try SyncMerge.docs(base: base, win: win, lose: lose) }
        let r = SyncMerge.merge3(base: base, win: win, lose: lose)
        return (r.value ?? win, r.conflicts)
    }

    private func combine(_ key: String, _ mine: SyncEntry, _ theirs: SyncEntry, _ texts: Texts, _ merged: inout [SyncRound.Merged]) throws -> SyncEntry {
        let vv = Self.join(mine.vv, theirs.vv), past = Self.past(mine.p, theirs.p), mineIsLater = Self.isLater(mine, theirs)
        let (win, lose) = mineIsLater ? (mine, theirs) : (theirs, mine)
        func take(_ e: SyncEntry) -> SyncEntry { SyncEntry(r: e.r, vv: vv, t: win.t, d: e.d, p: Self.past([SyncVersion(rev: e.r, vv: vv)], past)) }
        if mine.r == theirs.r { return take(win) }
        if win.isGone || lose.isGone { return take(win.isGone ? lose : win) } // an edit is stronger than a deletion
        let shared = Set(theirs.p), isDoc = key.hasPrefix("doc:")
        guard let w = texts.value(win.r), let l = texts.value(lose.r) else { throw NotHere() }
        let (value, conflicts) = try merge(try base(mine.p.filter { $0.rev != SyncEntry.gone && shared.contains($0) }, texts, isDoc), w, l, isDoc)
        if isDoc {
            merged.append(.init(id: SyncEntities.split(key).id, title: value.object?["doc"]?.object?["title"]?.string ?? "", conflict: !conflicts.isEmpty, versions: [w, l].compactMap { $0.object?["doc"] }))
        }
        let text = SyncJSON.text(value), rev = store.nameOf(text)
        texts.add(rev, text)
        if rev == win.r || rev == lose.r { return take(rev == win.r ? win : lose) }
        var counted = vv
        counted[device, default: 0] += 1
        return SyncEntry(r: rev, vv: counted, t: win.t, d: win.d, p: Self.past([SyncVersion(rev: rev, vv: counted)], past))
    }

    /// Takes in one computer's list, or nothing of it while some of its files are still on their way.
    private func receive(_ m: SyncManifest, _ entries: [String: SyncEntry], _ texts: Texts, _ have: Set<String>, _ merged: inout [SyncRound.Merged]) -> [String: SyncEntry]? {
        func sameAge(_ a: SyncEntry, _ b: SyncEntry) -> Bool { a.r != b.r && Self.sum(a.vv) == Self.sum(b.vv) }
        let news = m.entries.filter { key, e in SyncEntities.isKnown(key) && (entries[key].map { !Self.covers($0.vv, e.vv) || sameAge($0, e) } ?? true) }.sorted { $0.key < $1.key }
        for (_, e) in news where !e.isGone && !texts.has(e.r) { guard have.contains(e.r), texts.text(e.r) != nil else { return nil } }
        var next = entries, found: [SyncRound.Merged] = []
        do {
            for (key, e) in news {
                if let mine = next[key], !Self.covers(e.vv, mine.vv) || sameAge(mine, e) { next[key] = try combine(key, mine, e, texts, &found) } else { next[key] = e }
            }
        } catch { return nil }
        merged += found
        return next
    }

    /// Changes that clash only together (moves in a circle, two notes for one day) are settled now, so that every
    /// computer publishes the settled version instead of correcting the others again and again.
    private func settle(_ library: Library, _ changes: [SyncChange], _ entries: inout [String: SyncEntry], _ texts: Texts) throws -> [SyncChange] {
        let settled = library.applying(changes)
        let (parts, metas) = try SyncEntities.library(settled)
        var all = parts, corrected = Dictionary(changes.map { ($0.key, $0) }, uniquingKeysWith: { $1 })
        for (id, meta) in metas {
            let key = "doc:\(id)", doc = try corrected[key]?.doc.map { SyncJSON.text(try SyncEntities.json($0)) } ?? docs[id]?.text
            if let doc { all[key] = SyncEntities.docText(doc, meta) } // else it could not be read
        }
        for (key, text) in all.sorted(by: { $0.key < $1.key }) {
            let rev = fitted(key, text, entries[key], texts)
            if entries[key]?.r == rev { continue }
            entries[key] = next(entries[key], rev, 0)
            if let value = texts.value(rev) { corrected[key] = try SyncChange(key: key, value: value) }
        }
        return corrected.values.sorted { $0.key < $1.key }
    }

    private func guardDeletions(_ from: [String: SyncEntry], _ to: [String: SyncEntry], here: Bool) throws {
        let all = from.filter { $0.key.hasPrefix("doc:") && !$0.value.isGone }.keys, lost = all.filter { to[$0]?.isGone == true }.count
        if Double(lost) > max(Double(Self.few), Double(all.count) / 2) { throw SyncMassDeletion(lost: lost, all: all.count, here: here) }
    }

    /// Finds what the vault has to take over. Writes nothing.
    public func prepare(_ library: Library, allowMassDeletion: Bool = false, now: Double = nowMs()) throws -> SyncRound {
        vault.drain()
        let state = try loaded(), texts = Texts(store), (local, present) = try localEntries(library, state.entries, texts, now)
        if !allowMassDeletion { try guardDeletions(state.entries, local, here: false) }
        let have = store.list(), others = manifests()
        var entries = local, seen = state.seen, merged: [SyncRound.Merged] = [], waiting: [String] = []
        for m in others {
            // An old copy of a list is no news: the newer one will arrive.
            if m.seq >= seen[m.device] ?? 0, let next = receive(m, entries, texts, have, &merged) { entries = next; seen[m.device] = m.seq } else { waiting.append(m.name) }
        }
        if !allowMassDeletion { try guardDeletions(local, entries, here: true) }
        var changes: [SyncChange] = []
        for (key, e) in entries.sorted(by: { $0.key < $1.key }) where e.r != local[key]?.r {
            if e.isGone { if present.contains(key) { changes.append(SyncChange(deleted: key)) } }
            else if let value = texts.value(e.r), let c = try? SyncChange(key: key, value: value) { changes.append(c) }
            else { entries[key] = local[key] } // made by a newer Draft: it stays as it is here until this one is updated
        }
        if !changes.isEmpty { changes = try settle(library, changes, &entries, texts) }
        pending = Pending(local: local, entries: entries, texts: texts, have: have, manifests: others, seen: seen)
        return SyncRound(changes: changes, merged: merged, waiting: waiting, computers: others.map { .init(id: $0.device, name: $0.name, at: $0.at) })
    }

    // MARK: Publishing

    /// Publishes the round. `skipped` are keys that were not written because they changed again meanwhile.
    @discardableResult
    public func commit(skipped: Set<String> = []) throws -> SyncSent {
        guard let p = pending, var state else { throw MigrationError(message: "Nothing was prepared") }
        pending = nil
        var result = p.entries
        for key in skipped { result[key] = p.local[key] }
        for (key, e) in result { result[key]?.p = Self.pruned(e.p, p.manifests.compactMap { $0.entries[key]?.vv }) }
        var have = p.have, sent = SyncSent()
        for e in result.values where !e.isGone && !have.contains(e.r) && p.texts.has(e.r) {
            if let text = p.texts.text(e.r) { try store.write(e.r, Data(text.utf8)); have.insert(e.r); sent.sent += 1 }
        }
        let assets = attachments(result, p.texts)
        try copy(assets, have, &sent)
        if result != state.entries || state.seq == 0 { state.seq += 1 }
        state.seen = p.seen
        state.entries = result
        try save(state) // before publishing: a version number must never be used twice
        if store.readDevice(device)?.seq != state.seq {
            try store.writeDevice(SyncManifest(device: device, name: name, seq: state.seq, at: nowMs(), entries: result, assets: assets.map(store.assetName)))
        }
        try clean(state, p.manifests)
        return sent
    }

    private static let assetPattern = try! NSRegularExpression(pattern: "[a-f0-9]{16,64}\\.[a-z0-9]{1,10}")
    private func attachments(_ entries: [String: SyncEntry], _ texts: Texts) -> [String] {
        var out = Set<String>()
        for (key, e) in entries where key.hasPrefix("doc:") && !e.isGone && texts.has(e.r) {
            guard let text = texts.text(e.r) else { continue }
            let s = text as NSString
            for m in Self.assetPattern.matches(in: text, range: NSRange(location: 0, length: s.length)) { out.insert(s.substring(with: m.range)) }
        }
        return out.sorted()
    }

    /// Attachments never change, so both directions are a plain copy of what is missing.
    private func copy(_ ids: [String], _ have: Set<String>, _ sent: inout SyncSent) throws {
        for id in ids {
            guard let file = try? vault.assetURL(id) else { continue }
            let name = store.assetName(id), there = have.contains(name)
            if FileManager.default.fileExists(atPath: file.path) {
                if !there { try store.write(name, try Data(contentsOf: file)); sent.uploaded += 1 }
            } else if there, let data = store.read(name) { try Vault.writeAtomic(data, to: file); sent.received += 1 } else { sent.missing += 1 }
        }
    }

    /// Once a day, removes old versions that nobody can need any more.
    private func clean(_ state: State, _ others: [SyncManifest]) throws {
        let now = nowMs()
        guard now - state.cleaned >= Self.cleanEvery, let mine = store.readDevice(device) else { return }
        let all = others + [mine]
        guard all.count >= store.devices().count else { return } // a list that cannot be read may need anything
        var needed = Set(all.flatMap(\.assets))
        for m in all { for e in m.entries.values { needed.insert(e.r); needed.formUnion(e.p.map(\.rev)) } }
        store.clean(needed: needed, olderThan: Date(timeIntervalSinceNow: -Self.keepUnused))
        var done = state
        done.cleaned = now
        try save(done)
    }

    // MARK: Version vectors

    static func sum(_ vv: [String: Int]) -> Int { vv.values.reduce(0, +) }
    static func join(_ a: [String: Int], _ b: [String: Int]) -> [String: Int] { a.merging(b) { max($0, $1) } }
    static func covers(_ a: [String: Int], _ b: [String: Int]) -> Bool { b.allSatisfy { k, n in (a[k] ?? 0) >= n } }
    static func older(_ a: [String: Int], _ b: [String: Int]) -> Bool { covers(b, a) && !covers(a, b) }
    private static func isLater(_ a: SyncEntry, _ b: SyncEntry) -> Bool { a.t != b.t ? a.t > b.t : a.d > b.d }

    /// This version and the ones before it, newest first, each once.
    static func past(_ a: [SyncVersion], _ b: [SyncVersion]) -> [SyncVersion] {
        Set(a + b).map { (v: $0, sum: sum($0.vv), key: $0.sortKey) }.sorted { $0.sum != $1.sum ? $0.sum > $1.sum : $0.key < $1.key }.map(\.v)
    }
    /// Versions older than one that every other computer already has can never be a common version again.
    static func pruned(_ past: [SyncVersion], _ others: [[String: Int]]) -> [SyncVersion] {
        let known = past.filter { v in others.allSatisfy { covers($0, v.vv) } }
        return Array(past.filter { v in !known.contains { older(v.vv, $0.vv) } }.prefix(pastMost))
    }
}
