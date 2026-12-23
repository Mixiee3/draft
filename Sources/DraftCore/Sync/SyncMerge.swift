import Foundation
import CryptoKit

/// Three-way merge of Draft's JSON, the same as desktop/src/core/sync/merge.js: objects merge key by key and lists by the
/// id of their entries, so edits to different blocks, table cells, collection items or fields all survive. Where both
/// sides changed the same thing, `win` stays and the place is reported. Every computer gets the same result.
public enum SyncMerge {
    /// A time both sides moved forward: the later one, never a conflict.
    private static let newest: Set<String> = ["updatedAt"]
    private static let emptyIsInvalid: Set<String> = ["bulletList", "orderedList", "taskList", "toggleList", "table", "tableRow", "blockquote", "callout"]

    private static func id(_ v: JSONValue) -> String? {
        guard let o = v.object else { return nil }
        if let a = o["attrs"]?.object?["id"], a != .null { return a.string }
        return o["id"]?.string
    }
    /// The ids of a list whose entries all have their own; nil for any other value.
    private static func ids(_ v: JSONValue?) -> [String]? {
        guard let list = v?.items else { return nil }
        let all = list.compactMap(id)
        return all.count == list.count && Set(all).count == all.count ? all : nil
    }

    /// Merges any two values; `conflicts` names what both sides changed.
    public static func merge3(base: JSONValue?, win: JSONValue?, lose: JSONValue?) -> (value: JSONValue?, conflicts: [String]) {
        var conflicts: [String] = []
        let value = merge(base, win, lose, "", &conflicts)
        return (value, conflicts)
    }

    private static func merge(_ base: JSONValue?, _ win: JSONValue?, _ lose: JSONValue?, _ place: String, _ conflicts: inout [String]) -> JSONValue? {
        if SyncJSON.same(win, lose) || SyncJSON.same(base, lose) { return win }
        if SyncJSON.same(base, win) { return lose }
        if let w = win?.object, let l = lose?.object, SyncJSON.same(w["type"], l["type"]) { return .object(objects(base?.object ?? [:], w, l, &conflicts)) }
        if let w = win, let l = lose, let wi = ids(w), let li = ids(l) {
            let b = ids(base).map { ($0, base?.items ?? []) } ?? ([], [])
            return .array(lists(base: b, win: (wi, w.items ?? []), lose: (li, l.items ?? []), &conflicts))
        }
        conflicts.append(place)
        return win
    }

    private static func objects(_ base: [String: JSONValue], _ win: [String: JSONValue], _ lose: [String: JSONValue], _ conflicts: inout [String]) -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        for key in Set(win.keys).union(lose.keys).sorted(by: SyncJSON.before) {
            if newest.contains(key), let w = win[key]?.double, let l = lose[key]?.double { out[key] = .number(max(w, l)) } else { out[key] = merge(base[key], win[key], lose[key], key, &conflicts) }
        }
        return out
    }

    private typealias Entries = (ids: [String], values: [JSONValue])

    private static func lists(base: Entries, win: Entries, lose: Entries, _ conflicts: inout [String]) -> [JSONValue] {
        let b = Dictionary(uniqueKeysWithValues: zip(base.ids, base.values)), w = Dictionary(uniqueKeysWithValues: zip(win.ids, win.values)), l = Dictionary(uniqueKeysWithValues: zip(lose.ids, lose.values))
        var kept: [String: JSONValue] = [:]
        for id in win.ids + lose.ids.filter({ w[$0] == nil }) {
            if w[id] != nil, l[id] != nil { kept[id] = merge(b[id], w[id], l[id], id, &conflicts) }
            else if let only = w[id] ?? l[id], b[id] == nil || !SyncJSON.same(b[id], only) { kept[id] = only } // new, or edited here and deleted there: an edit is stronger
        }
        return order(base: base.ids, win: win.ids, lose: lose.ids, kept: Set(kept.keys)).compactMap { kept[$0] }
    }

    /// The side that reordered entries gives the order; entries only the other side has follow their old neighbour.
    private static func order(base: [String], win: [String], lose: [String], kept: Set<String>) -> [String] {
        let common = Set(base).intersection(win).intersection(lose)
        let was = base.filter(common.contains)
        let onlyLoserMoved = win.filter(common.contains) == was && lose.filter(common.contains) != was
        let (first, second) = onlyLoserMoved ? (lose, win) : (win, lose)
        var order = first.filter(kept.contains), placed = Set(order)
        var before: String? // the nearest entry above in `second` that has a place
        for id in second {
            if kept.contains(id), !placed.contains(id) {
                order.insert(id, at: before.flatMap { order.firstIndex(of: $0) }.map { $0 + 1 } ?? 0)
                placed.insert(id)
            }
            if placed.contains(id) { before = id }
        }
        return order
    }

    // MARK: Documents

    /// A new id for a block that ended up in two places: the same on every computer.
    static func newId(_ id: String, _ block: JSONValue) -> String {
        var h = SHA256()
        h.update(data: Data(id.utf8))
        h.update(data: Data(SyncJSON.text(block).utf8))
        return "b_" + h.finalize().map { String(format: "%02x", $0) }.joined().prefix(16)
    }

    /// A block can end up in two places when one side moved it and the other edited it.
    private static func repair(_ node: JSONValue, _ seen: inout [String: JSONValue]) -> JSONValue? {
        guard var o = node.object else { return node == .null ? nil : node }
        if let id = o["attrs"]?.object?["id"]?.string, !id.isEmpty {
            if let other = seen[id] {
                if SyncJSON.same(other, node) { return nil }
                var attrs = o["attrs"]?.object ?? [:]
                attrs["id"] = .string(newId(id, node))
                o["attrs"] = .object(attrs)
                return repair(.object(o), &seen)
            }
            seen[id] = node
        }
        guard let inner = o["content"]?.items else { return .object(o) }
        var content: [JSONValue] = []
        for n in inner { if let r = repair(n, &seen) { content.append(r) } }
        if content.isEmpty, let type = o["type"]?.string, emptyIsInvalid.contains(type) { return nil }
        o["content"] = .array(content)
        return .object(o)
    }

    /// Merges a document with its library entry (`{doc, meta}`).
    public static func docs(base: JSONValue?, win: JSONValue, lose: JSONValue) throws -> (value: JSONValue, conflicts: [String]) {
        let (merged, conflicts) = merge3(base: base?.object?["doc"], win: win.object?["doc"], lose: lose.object?["doc"])
        var seen: [String: JSONValue] = [:]
        guard var doc = merged?.object, let whole = doc["content"], var content = repair(whole, &seen)?.object, let blocks = content["content"]?.items else { throw MigrationError(message: "A document from another computer is damaged") }
        if blocks.isEmpty { content["content"] = .array([.object(["type": "paragraph", "attrs": .object(["id": .string(newId("empty", .object(content)))])])]) }
        doc["content"] = .object(content)
        var value: [String: JSONValue] = ["doc": .object(doc)]
        value["meta"] = merge3(base: base?.object?["meta"], win: win.object?["meta"], lose: lose.object?["meta"]).value
        return (.object(value), conflicts)
    }

    // MARK: Fields of newer versions

    /// `new` with what this app dropped from `old` because it does not know it. `form` is `old` as this app reads it.
    public static func graft(form: JSONValue, new: JSONValue, old: JSONValue) -> JSONValue {
        if SyncJSON.same(form, new) { return old }
        if let f = form.object, let n = new.object, let o = old.object, SyncJSON.same(f["type"], n["type"]) {
            var out = o.filter { f[$0.key] == nil && n[$0.key] == nil }
            for (k, v) in n { if let fv = f[k], let ov = o[k] { out[k] = graft(form: fv, new: v, old: ov) } else { out[k] = v } }
            return .object(out)
        }
        if let fi = ids(form), let ni = ids(new), let oi = ids(old), let fv = form.items, let nv = new.items, let ov = old.items {
            let f = Dictionary(uniqueKeysWithValues: zip(fi, fv)), o = Dictionary(uniqueKeysWithValues: zip(oi, ov))
            return .array(zip(ni, nv).map { id, v in f[id].flatMap { x in o[id].map { graft(form: x, new: v, old: $0) } } ?? v })
        }
        return new
    }
}
