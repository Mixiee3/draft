import Foundation

/// One version of an entry: the name of its content and who has counted what (a version vector).
struct SyncVersion: Hashable, Sendable {
    var rev: String
    var vv: [String: Int]

    init(rev: String, vv: [String: Int]) { self.rev = rev; self.vv = vv }
    init?(json: JSONValue) {
        guard let a = json.items, a.count == 2, let rev = a[0].string, let vv = SyncVersion.counts(a[1]) else { return nil }
        self.init(rev: rev, vv: vv)
    }
    var json: JSONValue { .array([.string(rev), SyncVersion.json(vv)]) }
    var sortKey: String { rev + " " + SyncJSON.text(SyncVersion.json(vv)) }

    static func json(_ vv: [String: Int]) -> JSONValue { .object(vv.mapValues { .number(Double($0)) }) }
    static func counts(_ v: JSONValue?) -> [String: Int]? {
        guard let o = v?.object else { return nil }
        let n = o.compactMapValues { $0.double.flatMap { Int(exactly: $0) } }
        return n.count == o.count ? n : nil
    }
}

/// What a computer has of one entry (a document, folder, Space or style).
struct SyncEntry: Equatable, Sendable {
    static let gone = "gone"
    var r: String
    var vv: [String: Int]
    /// When it was changed, and where: this only decides which side of a real clash is the newer one.
    var t: Double
    var d: String
    /// This version and the ones before it, newest first.
    var p: [SyncVersion]

    var isGone: Bool { r == Self.gone }

    init(r: String, vv: [String: Int], t: Double, d: String, p: [SyncVersion]) { self.r = r; self.vv = vv; self.t = t; self.d = d; self.p = p }
    init?(json: JSONValue) {
        guard let o = json.object, let r = o["r"]?.string, let vv = SyncVersion.counts(o["vv"]), let t = o["t"]?.double, let d = o["d"]?.string, let past = o["p"]?.items else { return nil }
        let p = past.compactMap(SyncVersion.init(json:))
        guard p.count == past.count else { return nil }
        self.init(r: r, vv: vv, t: t, d: d, p: p)
    }
    var json: JSONValue { .object(["r": .string(r), "vv": SyncVersion.json(vv), "t": .number(t), "d": .string(d), "p": .array(p.map(\.json))]) }

    static func read(_ v: JSONValue?) -> [String: SyncEntry]? {
        guard let o = v?.object else { return nil }
        let entries = o.compactMapValues(SyncEntry.init(json:))
        return entries.count == o.count ? entries : nil
    }
    static func json(_ entries: [String: SyncEntry]) -> JSONValue { .object(entries.mapValues(\.json)) }
}

/// The list one computer publishes.
struct SyncManifest: Equatable, Sendable {
    var device: String, name: String, seq: Int, at: Double
    var entries: [String: SyncEntry]
    var assets: [String]

    init(device: String, name: String, seq: Int, at: Double, entries: [String: SyncEntry], assets: [String]) {
        self.device = device; self.name = name; self.seq = seq; self.at = at; self.entries = entries; self.assets = assets
    }
    init?(json: JSONValue) {
        guard let o = json.object, o["v"]?.double == 1, let device = o["device"]?.string, let seq = o["seq"]?.double.flatMap({ Int(exactly: $0) }), let entries = SyncEntry.read(o["entries"]) else { return nil }
        self.init(device: device, name: o["name"]?.string ?? device, seq: seq, at: o["at"]?.double ?? 0, entries: entries, assets: o["assets"]?.items?.compactMap(\.string) ?? [])
    }
    var json: JSONValue {
        .object(["v": 1, "device": .string(device), "name": .string(name), "seq": .number(Double(seq)), "at": .number(at), "entries": SyncEntry.json(entries), "assets": .array(assets.map(JSONValue.string))])
    }
}
