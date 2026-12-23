import XCTest
@testable import DraftCore

/// A computer with its own vault and this app's sync, as the app runs it: save, prepare, write, commit.
final class SyncComputer {
    let vault: Vault, store: SyncStore, name: String, dir: URL
    var engine: SyncEngine

    init(_ name: String, in root: URL, shared: URL, key: Data, space: String = "My Space") throws {
        self.name = name
        dir = root.appendingPathComponent("\(name)-\(UUID().uuidString.prefix(8))")
        vault = Vault(dir: dir.appendingPathComponent("vault"))
        store = SyncStore(folder: shared, key: key)
        try vault.prepare()
        var lib = Library.empty()
        lib.space.name = space
        lib.spaces = [lib.space]
        try vault.saveLibrary(lib)
        try store.open()
        engine = SyncEngine(vault: vault, store: store, stateFile: dir.appendingPathComponent("state.json"), device: "dev_\(name)", name: name)
    }
    func restart() { engine = SyncEngine(vault: vault, store: store, stateFile: dir.appendingPathComponent("state.json"), device: "dev_\(name)", name: name) }

    @discardableResult
    func sync(allowMassDeletion: Bool = false) throws -> (round: SyncRound, sent: SyncSent) {
        var library = try lib()
        if try engine.isFirst() { library = library.adoptingSpaces(engine.remoteSpaces()); try vault.saveLibrary(library) }
        let round = try engine.prepare(library, allowMassDeletion: allowMassDeletion)
        try vault.keepVersions(round.merged)
        for c in round.changes { if let d = c.doc { try vault.saveDoc(d) } }
        if !round.changes.isEmpty { try vault.saveLibrary(library.applying(round.changes)) }
        for c in round.changes where c.doc == nil { if let id = c.docId { try vault.purgeDoc(id) } }
        return (round, try engine.commit())
    }

    func lib() throws -> Library { try XCTUnwrap(vault.loadLibrary()) }
    func meta(_ change: (inout Library) -> Void) throws { var l = try lib(); change(&l); try vault.saveLibrary(l) }
    func add(_ id: String, _ title: String, _ blocks: [Node], _ change: (inout DocMeta) -> Void = { _ in }) throws {
        var d = DocFile.empty(id: id, title: title)
        d.content.content = blocks
        try vault.saveDoc(d)
        try meta { l in
            var m = DocMeta(id: id, title: title, createdAt: d.createdAt, updatedAt: d.updatedAt)
            m.spaceId = l.space.id
            m.applyDerived(from: d)
            change(&m)
            l.docs[id] = m
        }
    }
    func edit(_ id: String, at: Double = nowMs(), _ change: (inout DocFile) -> Void) throws {
        var d = try XCTUnwrap(vault.loadDoc(id))
        change(&d)
        d.updatedAt = at
        try vault.saveDoc(d)
        try meta { $0.docs[id]?.applyDerived(from: d); $0.docs[id]?.updatedAt = at }
    }
    func remove(_ id: String) throws { try meta { $0.docs[id] = nil }; try vault.purgeDoc(id) }
    func texts(_ id: String) throws -> [String] { try XCTUnwrap(vault.loadDoc(id)).content.content?.map(nodeText) ?? [] }
}

func syncBlock(_ id: String, _ text: String) -> Node { Node("paragraph", attrs: ["id": .string(id)], content: [.text(text)]) }

final class SyncEngineTests: XCTestCase {
    var root = URL(fileURLWithPath: "/")
    let a = syncBlock("a", "A"), b = syncBlock("b", "B"), d = syncBlock("d", "D")

    override func setUpWithError() throws {
        root = FileManager.default.temporaryDirectory.appendingPathComponent("draft-sync-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws { try FileManager.default.removeItem(at: root) }

    func pair(space: String = "My Space") throws -> (SyncComputer, SyncComputer) {
        let shared = root.appendingPathComponent("shared"), key = SyncKey.random()
        return (try SyncComputer("one", in: root, shared: shared, key: key, space: space), try SyncComputer("two", in: root, shared: shared, key: key))
    }
    func rounds(_ n: Int, _ all: SyncComputer...) throws { for _ in 0..<n { for c in all { try c.sync() } } }
    /// The names of the current versions, which are equal exactly when the contents are.
    func current(_ c: SyncComputer) throws -> [String: String] { try XCTUnwrap(c.store.readDevice("dev_\(c.name)")).entries.filter { !$0.value.isGone }.mapValues(\.r) }

    func testNotesFoldersAndAttachmentsTravelBothWays() throws {
        let (one, two) = try pair()
        let asset = try one.vault.putAsset(Data("picture".utf8), ext: "png")
        try one.add("d_one", "From One", [syncBlock("m", "hello"), Node("image", attrs: ["id": "img", "assetId": .string(asset), "alt": ""])]) { $0.folderId = "f_1"; $0.starred = true }
        try one.meta { $0.folders = [Folder(id: "f_1", name: "Work", spaceId: $0.space.id)]; $0.settings.tagColors = ["work": "#112233"]; $0.settings.theme = "dark" }
        try two.add("d_two", "From Two", [syncBlock("q", "hi")])
        try rounds(2, one, two)
        let x = try one.lib(), y = try two.lib()
        XCTAssertEqual(Set(x.docs.keys), ["d_one", "d_two"])
        XCTAssertEqual(Set(y.docs.keys), ["d_one", "d_two"])
        XCTAssertEqual(y.spaces.count, 1, "the two “My Space” became one")
        XCTAssertEqual(y.docs["d_one"]?.spaceId, y.space.id)
        XCTAssertEqual(y.docs["d_one"]?.starred, true)
        XCTAssertEqual(y.docs["d_one"]?.excerpt, "hello")
        XCTAssertEqual(y.folders.map(\.name), ["Work"])
        XCTAssertEqual(y.settings.tagColors, ["work": "#112233"])
        XCTAssertEqual(y.settings.theme, "system", "the theme stays on its computer")
        XCTAssertEqual(try Data(contentsOf: two.vault.assetURL(asset)), Data("picture".utf8))
        let before = one.store.readDevice("dev_one")?.seq
        try rounds(2, one, two)
        XCTAssertEqual(one.store.readDevice("dev_one")?.seq, before, "a quiet vault publishes nothing")
    }

    func testSpacesWithOtherNamesStayApart() throws {
        let (one, two) = try pair(space: "Studio")
        try one.add("d_1", "Mine", [a])
        try rounds(2, one, two)
        XCTAssertEqual(try two.lib().spaces.map(\.name).sorted(), ["My Space", "Studio"])
        XCTAssertNotEqual(try two.lib().docs["d_1"]?.spaceId, try two.lib().space.id)
    }

    func testOfflineEditsMergeAndAClashKeepsBothVersions() throws {
        let (one, two) = try pair()
        try one.add("d_1", "Plan", [a, b])
        try rounds(2, one, two)
        try one.edit("d_1", at: nowMs() + 1000) { $0.content.content = [syncBlock("a", "one a"), syncBlock("b", "one b")] }
        try two.edit("d_1", at: nowMs() + 5000) { $0.content.content = [self.a, syncBlock("b", "two b"), self.d] }
        try one.sync()
        let round = try two.sync().round
        XCTAssertEqual(round.merged.map(\.title), ["Plan"])
        XCTAssertEqual(round.merged.map(\.conflict), [true])
        try rounds(2, one, two)
        for c in [one, two] { XCTAssertEqual(try c.texts("d_1"), ["one a", "two b", "D"], c.name) }
        let kept = try two.vault.snapshots("d_1").map { try two.vault.loadSnapshot($0) }
        XCTAssertTrue(kept.contains { docPlainText($0.content).contains("one b") })
    }

    func testDeletingForeverTravelsAndAnEditUndoesIt() throws {
        let (one, two) = try pair()
        for id in ["d_1", "d_2", "d_3"] { try one.add(id, id, [a]) }
        try rounds(2, one, two)
        try one.meta { $0.docs["d_1"]?.starred = true }
        try two.edit("d_1") { $0.title = "Renamed" }
        try one.remove("d_2")
        try one.remove("d_3")
        try two.edit("d_3") { $0.content.content = [syncBlock("a", "still needed")] }
        try rounds(3, one, two)
        for c in [one, two] {
            let l = try c.lib()
            XCTAssertEqual(l.docs["d_1"]?.starred, true, c.name)
            XCTAssertEqual(l.docs["d_1"]?.title, "Renamed", c.name)
            XCTAssertEqual(Set(l.docs.keys), ["d_1", "d_3"], c.name)
        }
        XCTAssertNil(try two.vault.loadDoc("d_2"))
    }

    func testAVaultThatLostMostNotesStopsTheSync() throws {
        let (one, two) = try pair()
        for i in 0..<12 { try one.add("d_\(i)", "N\(i)", [a]) }
        try rounds(2, one, two)
        try one.meta { $0.docs = [:] }
        XCTAssertThrowsError(try one.sync()) { XCTAssertEqual(($0 as? SyncMassDeletion)?.lost, 12) }
        try two.sync()
        XCTAssertEqual(try two.lib().docs.count, 12)
        try one.sync(allowMassDeletion: true)
        XCTAssertThrowsError(try two.sync()) { XCTAssertEqual(($0 as? SyncMassDeletion)?.here, true) }
    }

    func testAnUnreadableNoteIsNotTakenForDeleted() throws {
        let (one, two) = try pair()
        for id in ["d_1", "d_2"] { try one.add(id, id, [a]) }
        try rounds(2, one, two)
        try Data("{ damaged".utf8).write(to: one.vault.docURL("d_1"))
        try rounds(2, one, two)
        XCTAssertEqual(try two.texts("d_1"), ["A"])
        XCTAssertEqual(try Data(contentsOf: one.vault.docURL("d_1")), Data("{ damaged".utf8), "kept for Recovery")
    }

    func testAMissingOrHalfCopiedFileDelaysTheSync() throws {
        let (one, two) = try pair()
        try one.add("d_1", "One", [a])
        try rounds(2, one, two)
        let before = one.store.list()
        try one.edit("d_1") { $0.content.content = [syncBlock("a", "changed")] }
        try one.sync()
        let fresh = one.store.list().subtracting(before)
        XCTAssertEqual(fresh.count, 1)
        let name = try XCTUnwrap(fresh.first), file = one.store.dir.appendingPathComponent("objects/\(name.prefix(2))/\(name)"), whole = try Data(contentsOf: file)
        try whole.prefix(60).write(to: file)
        XCTAssertEqual(try two.sync().round.waiting, ["one"])
        XCTAssertEqual(try two.texts("d_1"), ["A"])
        try whole.write(to: file)
        try two.sync()
        XCTAssertEqual(try two.texts("d_1"), ["changed"])
    }

    func testWhatChangedAgainMeanwhileWaitsForTheNextRound() throws {
        let (one, two) = try pair()
        try one.add("d_1", "One", [a, b])
        try rounds(2, one, two)
        try one.edit("d_1") { $0.content.content = [syncBlock("a", "one"), self.b] }
        try one.sync()
        let round = try two.engine.prepare(two.lib())
        XCTAssertEqual(round.changes.map(\.key), ["doc:d_1"])
        try two.edit("d_1") { $0.content.content = [self.a, syncBlock("b", "two")] } // typed while the round ran
        try two.engine.commit(skipped: ["doc:d_1"])
        try rounds(2, two, one)
        for c in [one, two] { XCTAssertEqual(try c.texts("d_1"), ["one", "two"], c.name) }
    }

    func testWhatCountsAsChangedMeanwhile() throws {
        var old = Library.empty()
        old.docs["d_1"] = DocMeta(id: "d_1", title: "A")
        old.folders = [Folder(id: "f_1", name: "Work", spaceId: old.space.id)]
        var new = old
        new.docs["d_1"]?.viewedAt = 5
        new.docs["d_1"]?.words = 9
        new.settings.theme = "dark"
        for key in ["doc:d_1", "folder:f_1", "space:\(old.space.id)", "doc:d_none"] { XCTAssertFalse(new.changed(key, since: old), key) }
        new.docs["d_1"]?.template = "x"
        new.folders[0].name = "Home"
        new.settings.dayStartHour = 5
        for key in ["doc:d_1", "folder:f_1", "space:\(old.space.id)"] { XCTAssertTrue(new.changed(key, since: old), key) }
        new.docs["d_1"] = nil
        XCTAssertTrue(new.changed("doc:d_1", since: old), "deleted")
    }

    func testCirclesAndTwoNotesForOneDayAreUntangledTheSameWay() throws {
        let (one, two) = try pair()
        for id in ["d_1", "d_2"] { try one.add(id, id, [a]) }
        try rounds(2, one, two)
        try one.meta { $0.docs["d_1"]?.parentDocId = "d_2" }
        try two.meta { $0.docs["d_2"]?.parentDocId = "d_1" }
        try one.add("d_day1", "Day", [syncBlock("x", "one")]) { $0.dailyDate = "2026-05-01" }
        try two.add("d_day2", "Day", [syncBlock("y", "two")]) { $0.dailyDate = "2026-05-01" }
        try rounds(4, one, two)
        let x = try one.lib(), y = try two.lib()
        XCTAssertEqual(["d_1", "d_2"].map { x.docs[$0]?.parentDocId }, ["d_1", "d_2"].map { y.docs[$0]?.parentDocId })
        XCTAssertTrue(["d_1", "d_2"].contains { x.docs[$0]?.parentDocId == nil })
        XCTAssertEqual(y.docs.values.filter { $0.dailyDate != nil }.map(\.id), ["d_day1"])
        XCTAssertNotNil(x.docs["d_day2"])
    }

    func testTurningSyncOnAndJoiningNeedsTheRightKey() throws {
        let shared = root.appendingPathComponent("shared")
        try FileManager.default.createDirectory(at: shared, withIntermediateDirectories: true)
        let first = SyncSetup(dir: root.appendingPathComponent("s1"), vault: Vault(dir: root.appendingPathComponent("v1"))), second = SyncSetup(dir: root.appendingPathComponent("s2"), vault: Vault(dir: root.appendingPathComponent("v2")))
        XCTAssertNil(try first.config())
        XCTAssertThrowsError(try first.open())
        XCTAssertThrowsError(try first.start(folder: shared, key: SyncKey.text(SyncKey.random()), name: "A"), "nothing to join yet")
        let config = try first.start(folder: shared, key: nil, name: "A")
        XCTAssertEqual(try first.config(), config)
        let mode = try FileManager.default.attributesOfItem(atPath: root.appendingPathComponent("s1/sync.json").path)[.posixPermissions] as? Int
        XCTAssertEqual(mode, 0o600, "only the user can read the key")
        XCTAssertThrowsError(try second.start(folder: shared, key: nil, name: "B"), "there is one already")
        XCTAssertThrowsError(try second.start(folder: shared, key: SyncKey.text(SyncKey.random()), name: "B"), "another key")
        XCTAssertNil(try second.config(), "a failed start leaves nothing behind")
        XCTAssertNotEqual(try second.start(folder: shared, key: config.key.lowercased(), name: "B").device, config.device)
        XCTAssertTrue(try second.open().isFirst())
        try FileManager.default.removeItem(at: shared.appendingPathComponent("Draft Sync"))
        XCTAssertThrowsError(try SyncSetup(dir: first.dir, vault: first.vault).open(), "the folder is gone")
        try first.stop()
        XCTAssertNil(try first.config())
    }

    /// Edits at random on three computers, with restarts: all end up the same and nothing written is lost.
    func testThreeComputersWithRandomEditsEndUpTheSame() throws {
        for seed in 1...6 {
            var random = SyncRandom(seed: seed * 7919)
            let shared = root.appendingPathComponent("shared\(seed)"), key = SyncKey.random()
            let all = try ["aaaa", "bbbb", "cccc"].map { try SyncComputer($0, in: root, shared: shared, key: key) }
            try all[0].add("d_0", "Shared", all.map { syncBlock("own_\($0.name)", "0") })
            for _ in 0..<2 { for c in all { try c.sync() } }
            var latest: [String: String] = [:], inserted = Set<String>(), clock = nowMs()
            for step in 0..<40 {
                let c = all[random.next(3)], ids = try c.lib().docs.keys.sorted(), id = ids[random.next(ids.count)]
                clock += 1000
                switch random.next(7) {
                case 0:
                    guard ids.contains("d_0") else { break }
                    try c.edit("d_0", at: clock) { $0.content.content = $0.content.content?.map { $0.id == "own_\(c.name)" ? syncBlock($0.id!, "\(step)") : $0 } }
                    latest[c.name] = "\(step)"
                case 1:
                    let at = random.next(100)
                    try c.edit(id, at: clock) { d in d.content.content?.insert(syncBlock("ins_\(step)", "ins_\(step)"), at: at % ((d.content.content?.count ?? 0) + 1)) }
                    inserted.insert("ins_\(step)")
                case 2: try c.edit(id, at: clock) { $0.content.content?.reverse() }
                case 3: try c.edit(id, at: clock) { $0.title = "T\(step)" }
                case 4: let parent = random.next(2) == 1 ? id : nil; try c.add("d_new\(step)", "N\(step)", [syncBlock("n\(step)", "x")]) { $0.parentDocId = parent }
                case 5: let parent = ids[random.next(ids.count)], move = random.next(3) == 0; try c.meta { $0.docs[id]?.starred.toggle(); if move { $0.docs[id]?.parentDocId = parent } }
                default: if random.next(4) == 0 { c.restart() }; try c.sync()
                }
            }
            for _ in 0..<5 { for c in all { try c.sync() } }
            let views = try all.map(current)
            XCTAssertEqual(views[1], views[0], "seed \(seed)")
            XCTAssertEqual(views[2], views[0], "seed \(seed)")
            let written = try all[0].lib().docs.keys.flatMap { try all[0].texts($0) }
            XCTAssertTrue(inserted.isSubset(of: written), "seed \(seed): \(inserted.subtracting(written)) lost")
            let own = try all[0].texts("d_0")
            for c in all { XCTAssertTrue(own.contains(latest[c.name] ?? "0"), "seed \(seed): \(c.name)") }
            let seqs = all.map { $0.store.readDevice("dev_\($0.name)")?.seq }
            for c in all { try c.sync() }
            XCTAssertEqual(all.map { $0.store.readDevice("dev_\($0.name)")?.seq }, seqs, "a quiet vault publishes nothing")
        }
    }
}

struct SyncRandom {
    private var s: Int
    init(seed: Int) { s = seed }
    mutating func next(_ n: Int) -> Int { s = (s * 1_103_515_245 + 12345) % 2_147_483_648; return s * n / 2_147_483_648 }
}
