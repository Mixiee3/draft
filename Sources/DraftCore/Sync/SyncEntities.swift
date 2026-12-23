import Foundation

/// The parts of a vault that travel between computers, each with a key: `doc:<id>`, `folder:<id>`, `space:<id>`,
/// `style:<id>`. What belongs to one computer stays there: tabs, window, theme, when a note was last viewed, agent
/// permissions. The same as desktop/src/core/sync/entities.js.
enum SyncEntities {
    static let kinds = ["style", "folder", "doc", "space"] // the order they are put in: a deleted Space must be empty by then
    private static let localMeta: Set<String> = ["id", "title", "updatedAt", "viewedAt", "excerpt", "searchText", "words", "blocks", "tint", "styleId"]
    private static let sharedSettings: Set<String> = ["showDailyNotes", "dailyTemplateId", "dayStartHour", "tagRules", "tagColors"]

    static func split(_ key: String) -> (kind: String, id: String) {
        guard let i = key.firstIndex(of: ":") else { return ("", key) }
        return (String(key[..<i]), String(key[key.index(after: i)...]))
    }
    /// Entries this version can put into a vault. Others (of a later version) are left alone.
    static func isKnown(_ key: String) -> Bool {
        let (kind, id) = split(key)
        return kinds.contains(kind) && !id.isEmpty && (kind != "doc" || id.range(of: "^[A-Za-z0-9_-]{1,64}$", options: .regularExpression) != nil)
    }

    static func json<T: Encodable>(_ v: T) throws -> JSONValue { try SyncJSON.parse(DraftJSON.encode(v)) }
    static func pick(_ v: JSONValue?, _ keep: (String) -> Bool = { _ in true }) -> JSONValue { .object((v?.object ?? [:]).filter { $0.value != .null && keep($0.key) }) }
    static func metaPart(_ meta: JSONValue?) -> JSONValue { pick(meta) { !localMeta.contains($0) } }
    private static func settingsPart(_ settings: JSONValue?) -> JSONValue { pick(settings) { sharedSettings.contains($0) } }
    private static func space(_ id: String, _ name: JSONValue?, _ settings: JSONValue?) -> JSONValue { .object(["id": .string(id), "name": name ?? "", "settings": settingsPart(settings)]) }
    /// The text of a document entry, put together from the texts of its two halves.
    static func docText(_ doc: String, _ meta: String) -> String { "{\"doc\":\(doc),\"meta\":\(meta)}" }

    /// Everything in the library: whole entries except for documents, of which it has only their half.
    static func library(_ library: Library) throws -> (entries: [String: String], metas: [String: String]) {
        var slim = library
        for id in slim.docs.keys { slim.docs[id]?.searchText = ""; slim.docs[id]?.excerpt = "" } // local, and most of the text
        let o = try json(slim).object ?? [:], active = o["space"]?.object ?? [:]
        var entries: [String: String] = [:]
        for s in o["spaces"]?.items ?? [] {
            guard let id = s.object?["id"]?.string else { continue }
            let isActive = id == library.space.id
            entries["space:\(id)"] = SyncJSON.text(space(id, isActive ? active["name"] : s.object?["name"], isActive ? o["settings"] : s.object?["settings"]))
        }
        for f in o["folders"]?.items ?? [] { if let id = f.object?["id"]?.string { entries["folder:\(id)"] = SyncJSON.text(pick(f)) } }
        for s in o["userStyles"]?.items ?? [] { if let id = s.object?["id"]?.string { entries["style:\(id)"] = SyncJSON.text(pick(s)) } }
        return (entries, (o["docs"]?.object ?? [:]).mapValues { SyncJSON.text(metaPart($0)) })
    }

    /// The library with `changes` put in.
    static func apply(_ library: Library, _ changes: [SyncChange]) -> Library {
        var lib = library
        for kind in kinds { for c in changes where c.kind == kind { put(c, into: &lib) } }
        return settled(lib)
    }

    private static func put(_ c: SyncChange, into lib: inout Library) {
        switch c.item {
        case .doc(let doc, var meta):
            meta.viewedAt = lib.docs[c.id]?.viewedAt ?? doc.updatedAt
            meta.applyDerived(from: doc)
            lib.docs[c.id] = meta
        case .folder(let f): if let i = lib.folders.firstIndex(where: { $0.id == c.id }) { lib.folders[i] = f } else { lib.folders.append(f) }
        case .style(let s): if let i = lib.userStyles.firstIndex(where: { $0.id == c.id }) { lib.userStyles[i] = s } else { lib.userStyles.append(s) }
        case .space(let name, let settings): put(c.id, name, settings, into: &lib)
        case nil: remove(c, from: &lib)
        }
    }

    private static func put(_ id: String, _ name: String, _ settings: SpaceSettings, into lib: inout Library) {
        if !lib.spaces.contains(where: { $0.id == id }) { lib.spaces.append(Space(id: id, name: name)) }
        guard let i = lib.spaces.firstIndex(where: { $0.id == id }) else { return }
        var own = settings // the look of a Space stays on this Mac
        own.theme = lib.spaces[i].settings?.theme
        own.accent = lib.spaces[i].settings?.accent
        lib.spaces[i].name = name
        lib.spaces[i].settings = own
        guard id == lib.space.id else { return }
        lib.space.name = name
        lib.settings.apply(settings)
    }

    private static func remove(_ c: SyncChange, from lib: inout Library) {
        switch c.kind {
        case "doc": lib.docs[c.id] = nil
        case "folder": lib.folders.removeAll { $0.id == c.id }
        case "style": lib.userStyles.removeAll { $0.id == c.id }
        default:
            let used = c.id == lib.space.id || lib.docs.values.contains { $0.spaceId == c.id } || lib.folders.contains { $0.spaceId == c.id }
            if !used { lib.spaces.removeAll { $0.id == c.id } }
        }
    }

    /// Follows `parentOf` up from every entry; the smallest id of each circle loses its parent.
    private static func circles(_ ids: [String], _ parentOf: (String) -> String?) -> Set<String> {
        var cut = Set<String>()
        for start in ids {
            var path: [String] = [], next: String? = start
            while let id = next, !path.contains(id), !cut.contains(id) {
                path.append(id)
                next = parentOf(id)
                if let n = next, let i = path.firstIndex(of: n), let least = path[i...].min(by: SyncJSON.before) { cut.insert(least) }
            }
        }
        return cut
    }

    /// Two moves that were fine alone can clash together: circles, lost parents, two notes for one day.
    private static func settled(_ library: Library) -> Library {
        var lib = library, days = Set<String>()
        let ids = library.docs.keys.sorted(by: SyncJSON.before), inCircle = circles(ids) { library.docs[$0]?.parentDocId }
        for id in ids {
            guard let m = library.docs[id] else { continue }
            if let p = m.parentDocId, inCircle.contains(id) || library.docs[p] == nil { lib.docs[id]?.parentDocId = nil }
            // The second note of a day stays as an ordinary note.
            if let day = m.dailyDate, m.deletedAt == nil, !days.insert("\(m.spaceId ?? ""):\(day)").inserted { lib.docs[id]?.dailyDate = nil }
        }
        let folders = Dictionary(library.folders.map { ($0.id, $0) }, uniquingKeysWith: { a, _ in a })
        let folderCircle = circles(folders.keys.sorted(by: SyncJSON.before)) { folders[$0]?.parentId }
        for (i, f) in library.folders.enumerated() { if let p = f.parentId, folderCircle.contains(f.id) || folders[p] == nil { lib.folders[i].parentId = nil } }
        lib.tabs.removeAll { t in t.view.docId.map { lib.docs[$0] == nil || lib.docs[$0]?.deletedAt != nil } ?? false }
        if lib.tabs.first?.view.kind != "all" { lib.tabs.insert(Tab(view: .all), at: 0) }
        if !lib.tabs.contains(where: { $0.id == lib.activeTabId }) { lib.activeTabId = lib.tabs[0].id }
        return lib
    }
}

/// One entry the vault has to take over.
public struct SyncChange: Sendable {
    enum Item: Sendable { case doc(DocFile, DocMeta), folder(Folder), space(String, SpaceSettings), style(UserStyle) }
    public let key: String
    /// What it is now; nil when it was deleted.
    let item: Item?
    var kind: String { SyncEntities.split(key).kind }
    var id: String { SyncEntities.split(key).id }
    public var docId: String? { kind == "doc" ? id : nil }
    public var doc: DocFile? { if case .doc(let d, _)? = item { return d }; return nil }

    init(deleted key: String) { self.key = key; item = nil }
    /// Throws when this version of Draft cannot read the entry; it then stays as it is here.
    init(key: String, value: JSONValue) throws {
        self.key = key
        let (kind, id) = SyncEntities.split(key), damaged = MigrationError(message: "Damaged sync entry \(key)")
        guard var o = value.object else { throw damaged }
        switch kind {
        case "doc":
            guard let raw = o["doc"] else { throw damaged }
            let doc = try Migrations.migrateDoc(Data(SyncJSON.text(raw).utf8)).doc
            var meta = o["meta"]?.object ?? [:]
            meta["id"] = .string(id)
            meta["updatedAt"] = .number(doc.updatedAt)
            guard doc.id == id else { throw damaged }
            item = .doc(doc, try Migrations.decode(meta, as: DocMeta.self))
        case "folder":
            o["id"] = .string(id)
            item = .folder(try Migrations.decode(["order": 0, "createdAt": 0].merging(o) { $1 }, as: Folder.self))
        case "style":
            o["id"] = .string(id)
            item = .style(try Migrations.decode(o, as: UserStyle.self))
        case "space":
            guard let name = o["name"]?.string else { throw damaged }
            item = .space(name, Self.settings(o["settings"]?.object ?? [:]))
        default: throw damaged
        }
    }

    /// Each setting on its own, so one that this version cannot read does not lose the others.
    private static func settings(_ o: [String: JSONValue]) -> SpaceSettings {
        var s = SpaceSettings()
        s.showDailyNotes = o["showDailyNotes"]?.bool
        s.dailyTemplateId = o["dailyTemplateId"]?.string
        s.dayStartHour = o["dayStartHour"]?.double.flatMap { Int(exactly: $0) }
        s.tagColors = o["tagColors"]?.object?.compactMapValues(\.string)
        if let r = o["tagRules"]?.object {
            let d = TagRules()
            s.tagRules = TagRules(ignoreHex: r["ignoreHex"]?.bool ?? d.ignoreHex, ignoreNumeric: r["ignoreNumeric"]?.bool ?? d.ignoreNumeric, custom: r["custom"]?.items?.compactMap(\.string) ?? d.custom)
        }
        return s
    }

    /// The entry as this app writes it, which leaves out what it does not know.
    func form() throws -> String {
        switch item {
        case .doc(let doc, let meta)?: return SyncEntities.docText(SyncJSON.text(try SyncEntities.json(doc)), SyncJSON.text(SyncEntities.metaPart(try SyncEntities.json(meta))))
        case .folder(let f)?: return SyncJSON.text(SyncEntities.pick(try SyncEntities.json(f)))
        case .style(let s)?: return SyncJSON.text(SyncEntities.pick(try SyncEntities.json(s)))
        case .space(let name, let s)?: return SyncJSON.text(.object(["id": .string(id), "name": .string(name), "settings": SyncEntities.pick(try SyncEntities.json(s))]))
        case nil: return "null"
        }
    }
}

public struct SyncSpace: Sendable, Equatable { public let id: String, name: String }

public extension Library {
    /// The library with what other computers changed put in.
    func applying(_ changes: [SyncChange]) -> Library { SyncEntities.apply(self, changes) }

    /// Before the first sync: a Space here with the same name as one there is the same Space.
    func adoptingSpaces(_ remote: [SyncSpace]) -> Library {
        var taken = Set(spaces.map(\.id)), ids: [String: String] = [:]
        for s in spaces where !remote.contains(where: { $0.id == s.id }) {
            let name = s.id == space.id ? space.name : s.name
            if let twin = remote.first(where: { $0.name == name && !taken.contains($0.id) }) { ids[s.id] = twin.id; taken.insert(twin.id) }
        }
        guard !ids.isEmpty, let first = spaces.first?.id else { return self }
        let to = { (id: String?) in ids[id ?? first] ?? id ?? first }
        var lib = self
        lib.space.id = to(space.id)
        for i in lib.spaces.indices { lib.spaces[i].id = to(lib.spaces[i].id) }
        for i in lib.folders.indices { lib.folders[i].spaceId = to(lib.folders[i].spaceId) }
        for (id, m) in docs { lib.docs[id]?.spaceId = to(m.spaceId) }
        return lib
    }

    /// Whether an entry differs from what it was in `old`, not counting what stays on this computer.
    func changed(_ key: String, since old: Library) -> Bool {
        let (kind, id) = SyncEntities.split(key)
        switch kind {
        case "doc": return shared(id) != old.shared(id)
        case "folder": return folders.first { $0.id == id } != old.folders.first { $0.id == id }
        case "style": return userStyles.first { $0.id == id } != old.userStyles.first { $0.id == id }
        default:
            let a = sharedSpace(id), b = old.sharedSpace(id)
            return a?.name != b?.name || a?.settings != b?.settings
        }
    }

    /// A document's half without the fields that stay on this computer (see `localMeta`).
    private func shared(_ id: String) -> DocMeta? {
        guard var m = docs[id] else { return nil }
        (m.title, m.excerpt, m.searchText, m.tint, m.styleId) = ("", "", "", "", "")
        (m.updatedAt, m.viewedAt, m.words, m.blocks) = (0, 0, 0, 0)
        return m
    }

    private func sharedSpace(_ id: String) -> (name: String, settings: SpaceSettings)? {
        guard let s = spaces.first(where: { $0.id == id }) else { return nil }
        var own = id == space.id ? settings.spaceScoped : s.settings ?? SpaceSettings()
        own.theme = nil
        own.accent = nil
        return (id == space.id ? space.name : s.name, own)
    }
}
