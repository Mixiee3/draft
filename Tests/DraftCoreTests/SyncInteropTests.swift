import XCTest
@testable import DraftCore

/// This app's sync against the one of the Linux and Windows app, which runs in Node: one shared folder, two programs.
final class SyncInteropTests: XCTestCase {
    /// `desktop/scripts/sync/peer.mjs` as a computer: a command in, an answer out.
    final class Peer {
        private let process = Process(), input = Pipe(), output = Pipe()
        private var buffer = Data()

        init(_ name: String, dir: URL, shared: URL, key: Data) throws {
            let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
            process.executableURL = URL(fileURLWithPath: "/usr/bin/env")
            process.arguments = ["node", repo.appendingPathComponent("desktop/scripts/sync/peer.mjs").path, dir.path, shared.path, SyncKey.text(key), name]
            process.standardInput = input
            process.standardOutput = output
            try process.run()
        }
        func stop() { try? input.fileHandleForWriting.close(); process.waitUntilExit() }

        @discardableResult
        func run(_ what: String, _ args: [String: JSONValue] = [:]) throws -> JSONValue {
            var command = args
            command["do"] = .string(what)
            try input.fileHandleForWriting.write(contentsOf: Data((SyncJSON.text(.object(command)) + "\n").utf8))
            while !buffer.contains(10) {
                let more = output.fileHandleForReading.availableData
                guard !more.isEmpty else { throw MigrationError(message: "the other program ended") }
                buffer.append(more)
            }
            let end = buffer.firstIndex(of: 10)!, line = Data(buffer[buffer.startIndex..<end])
            buffer = Data(buffer[buffer.index(after: end)...])
            let answer = try SyncJSON.parse(line).object ?? [:]
            if let e = answer["error"]?.string { throw MigrationError(message: e) }
            return answer["ok"] ?? .null
        }
    }

    var root = URL(fileURLWithPath: "/")
    var peers: [Peer] = []

    override func setUpWithError() throws {
        let node = Process()
        node.executableURL = URL(fileURLWithPath: "/usr/bin/env"); node.arguments = ["node", "--version"]
        node.standardOutput = Pipe(); node.standardError = Pipe()
        try node.run(); node.waitUntilExit()
        try XCTSkipIf(node.terminationStatus != 0, "needs Node")
        root = FileManager.default.temporaryDirectory.appendingPathComponent("draft-interop-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: true)
    }
    override func tearDownWithError() throws {
        peers.forEach { $0.stop() }
        if root.path != "/" { try FileManager.default.removeItem(at: root) }
    }

    func pair(_ n: Int = 0) throws -> (mac: SyncComputer, pc: Peer) {
        let shared = root.appendingPathComponent("shared\(n)"), key = SyncKey.random()
        let mac = try SyncComputer("mac", in: root, shared: shared, key: key), pc = try Peer("linux", dir: root.appendingPathComponent("pc\(n)"), shared: shared, key: key)
        peers.append(pc)
        try pc.run("view") // it has started
        return (mac, pc)
    }
    func json(_ blocks: [Node]) throws -> JSONValue { .array(try blocks.map { try SyncEntities.json($0) }) }
    func rounds(_ n: Int, _ mac: SyncComputer, _ pc: Peer) throws { for _ in 0..<n { try mac.sync(); try pc.run("sync") } }
    func texts(_ doc: JSONValue) -> [String] { (doc.object?["content"]?.object?["content"]?.items ?? []).map { ($0.object?["content"]?.items ?? []).compactMap { $0.object?["text"]?.string }.joined() } }
    func entries(_ mac: SyncComputer, _ device: String) throws -> [String: String] { try XCTUnwrap(mac.store.readDevice(device)).entries.filter { !$0.value.isGone }.mapValues(\.r) }

    func assertTheSame(_ mac: SyncComputer, _ pc: Peer, _ note: String = "") throws {
        XCTAssertEqual(try entries(mac, "dev_mac"), try entries(mac, "dev_linux"), "both have the same versions \(note)")
        let seqs = ["dev_mac", "dev_linux"].map { mac.store.readDevice($0)?.seq }
        try rounds(2, mac, pc)
        XCTAssertEqual(["dev_mac", "dev_linux"].map { mac.store.readDevice($0)?.seq }, seqs, "quiet vaults publish nothing \(note)")
    }

    func testNotesFoldersStylesAndAttachmentsTravelBothWays() throws {
        let (mac, pc) = try pair()
        let picture = try mac.vault.putAsset(Data("from the Mac".utf8), ext: "png"), other = try XCTUnwrap(pc.run("asset", ["text": "from Linux", "ext": "png"]).string)
        try mac.add("d_mac", "Příliš žluťoučký", [syncBlock("m", "hello 😀"), Node("image", attrs: ["id": "img", "assetId": .string(picture), "width": 0.30000000000000004])]) { $0.folderId = "f_1" }
        let tokens = Styles.builtIn[0].tokens
        try mac.meta { $0.folders = [Folder(id: "f_1", name: "Work", color: "#5b6cf0", spaceId: $0.space.id)]; $0.userStyles = [UserStyle(id: "u_1", name: "Mine", base: "paper", tokens: tokens)] }
        try pc.run("add", ["id": "d_pc", "title": "From Linux", "blocks": try json([syncBlock("q", "hi"), Node("image", attrs: ["id": "img2", "assetId": .string(other)])]), "meta": .object(["starred": true])])
        try rounds(2, mac, pc)
        let view = try XCTUnwrap(pc.run("view").object), docs = try XCTUnwrap(view["docs"]?.object)
        XCTAssertEqual(Set(docs.keys), ["d_mac", "d_pc"])
        XCTAssertEqual(docs["d_mac"]?.object?["title"], "Příliš žluťoučký")
        XCTAssertEqual(docs["d_mac"]?.object?["folderId"], "f_1")
        XCTAssertEqual(view["spaces"]?.items?.count, 1, "the two “My Space” became one")
        XCTAssertEqual(view["userStyles"]?.items?.count, 1)
        let lib = try mac.lib()
        XCTAssertEqual(lib.docs["d_pc"]?.starred, true)
        XCTAssertEqual(try mac.texts("d_pc").first, "hi")
        XCTAssertEqual(try Data(contentsOf: mac.vault.assetURL(other)), Data("from Linux".utf8))
        try assertTheSame(mac, pc)
    }

    func testEditsOnBothMergeAndAClashKeepsTheNewerText() throws {
        let (mac, pc) = try pair()
        try mac.add("d_1", "Plan", [syncBlock("a", "A"), syncBlock("b", "B")])
        try rounds(2, mac, pc)
        try mac.edit("d_1", at: nowMs() + 1000) { $0.content.content = [syncBlock("a", "mac a"), syncBlock("b", "mac b")] }
        try pc.run("blocks", ["id": "d_1", "at": .number(nowMs() + 5000), "blocks": try json([syncBlock("a", "A"), syncBlock("b", "pc b"), syncBlock("c", "C")])])
        try pc.run("sync")
        XCTAssertEqual(try mac.sync().round.merged.map(\.conflict), [true])
        try rounds(2, mac, pc)
        XCTAssertEqual(try mac.texts("d_1"), ["mac a", "pc b", "C"])
        XCTAssertEqual(texts(try pc.run("doc", ["id": "d_1"])), ["mac a", "pc b", "C"])
        try assertTheSame(mac, pc)
    }

    /// A later Linux version may store more than this app knows. It must survive this Mac, even when the Mac edits.
    func testWhatThisAppDoesNotKnowSurvivesItsEdits() throws {
        let (mac, pc) = try pair()
        try pc.run("add", ["id": "d_1", "title": "New", "blocks": try json([syncBlock("a", "A"), syncBlock("b", "B")]), "meta": .object(["pinned": .object(["order": 2])])])
        let node = JSONValue.object(["type": "paragraph", "attrs": .object(["id": "a"]), "content": .array([.object(["type": "text", "text": "A", "future": 1])]), "comments": .array(["note"])])
        try pc.run("blocks", ["id": "d_1", "blocks": .array([node, try SyncEntities.json(syncBlock("b", "B"))])])
        try rounds(2, mac, pc)
        try assertTheSame(mac, pc)
        try mac.edit("d_1") { $0.content.content?[1] = syncBlock("b", "edited on the Mac"); $0.title = "Renamed" }
        try mac.meta { $0.docs["d_1"]?.starred = true }
        try rounds(2, mac, pc)
        let doc = try pc.run("doc", ["id": "d_1"])
        XCTAssertEqual(texts(doc), ["A", "edited on the Mac"])
        XCTAssertEqual(doc.object?["title"], "Renamed")
        XCTAssertEqual(doc.object?["content"]?.object?["content"]?.items?.first?.object?["comments"], .array(["note"]))
        let meta = try pc.run("view").object?["docs"]?.object?["d_1"]?.object
        XCTAssertEqual(meta?["pinned"], .object(["order": 2]))
        XCTAssertEqual(meta?["starred"], true)
        try assertTheSame(mac, pc)
    }

    func testDeletingAndSpaceSettingsTravel() throws {
        let (mac, pc) = try pair()
        for id in ["d_1", "d_2"] { try mac.add(id, id, [syncBlock("a", "A")]) }
        try rounds(2, mac, pc)
        try pc.run("remove", ["id": "d_1"])
        try pc.run("library", ["patch": .object(["settings": .object(["dayStartHour": 4, "tagRules": .object(["ignoreHex": false, "ignoreNumeric": true, "custom": .array(["x"])])])])])
        try rounds(2, pc: pc, mac)
        XCTAssertEqual(Set(try mac.lib().docs.keys), ["d_2"])
        XCTAssertNil(try mac.vault.loadDoc("d_1"))
        XCTAssertEqual(try mac.lib().settings.dayStartHour, 4)
        XCTAssertEqual(try mac.lib().settings.tagRules, TagRules(ignoreHex: false, custom: ["x"]))
        try mac.meta { $0.settings.showDailyNotes = false }
        try mac.remove("d_2")
        try rounds(2, mac, pc)
        let view = try pc.run("view").object
        XCTAssertEqual(view?["docs"], .object([:]))
        XCTAssertEqual(view?["settings"]?.object?["showDailyNotes"], false)
        try assertTheSame(mac, pc)
    }
    func rounds(_ n: Int, pc: Peer, _ mac: SyncComputer) throws { for _ in 0..<n { try pc.run("sync"); try mac.sync() } }

    func testRandomEditsOnBothEndUpTheSameAndLoseNothing() throws {
        for seed in 1...5 {
            var random = SyncRandom(seed: seed * 7919), clock = nowMs(), inserted = Set<String>()
            let (mac, pc) = try pair(seed)
            try mac.add("d_0", "Shared", [syncBlock("z", "0")])
            try rounds(2, mac, pc)
            for step in 0..<40 {
                clock += 1000
                let onMac = random.next(2) == 0, ids = onMac ? try mac.lib().docs.keys.sorted() : (try pc.run("view").object?["docs"]?.object ?? [:]).keys.sorted(), id = ids[random.next(ids.count)]
                let name = "ins_\(step)", other = ids[random.next(ids.count)]
                switch random.next(6) {
                case 0, 1:
                    inserted.insert(name)
                    if onMac { try mac.edit(id, at: clock) { $0.content.content?.insert(syncBlock(name, name), at: 0) } } else {
                        let old = try pc.run("doc", ["id": .string(id)]).object?["content"]?.object?["content"]?.items ?? []
                        try pc.run("blocks", ["id": .string(id), "at": .number(clock), "blocks": .array(old + [try SyncEntities.json(syncBlock(name, name))])])
                    }
                case 2: if onMac { try mac.edit(id, at: clock) { $0.title = name } } else { try pc.run("change", ["id": .string(id), "at": .number(clock), "doc": .object(["title": .string(name)])]) }
                case 3: if onMac { try mac.add("d_\(step)", name, [syncBlock("n\(step)", "x")]) { $0.parentDocId = id } } else { try pc.run("add", ["id": .string("d_\(step)"), "title": .string(name), "blocks": try json([syncBlock("n\(step)", "x")]), "meta": .object(["dailyDate": "2026-05-01"])]) }
                case 4: if onMac { try mac.meta { $0.docs[id]?.parentDocId = other; $0.docs[id]?.dailyDate = "2026-05-01" } } else { try pc.run("meta", ["id": .string(id), "meta": .object(["starred": .bool(step % 2 == 0), "parentDocId": .string(other)])]) }
                default: if onMac { if random.next(3) == 0 { mac.restart() }; try mac.sync() } else { if random.next(3) == 0 { try pc.run("restart") }; try pc.run("sync") }
                }
            }
            try rounds(4, mac, pc)
            try assertTheSame(mac, pc, "seed \(seed)")
            let written = try mac.lib().docs.keys.flatMap { try mac.texts($0) }
            XCTAssertTrue(inserted.isSubset(of: written), "seed \(seed): \(inserted.subtracting(written)) lost")
        }
    }
}
