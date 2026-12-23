import XCTest
@testable import DraftCore

/// The Mac's sync must agree byte by byte with the one of the Linux and Windows app: the vectors are made by
/// `node desktop/scripts/sync/vectors.mjs`.
final class SyncFormatTests: XCTestCase {
    static let vectors: JSONValue = {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Fixtures/sync/vectors.json")
        return try! JSONValue(foundation: JSONSerialization.jsonObject(with: Data(contentsOf: url)))
    }()
    /// The vectors read with the parser under test, so that numbers are exact.
    func parsed() throws -> [String: JSONValue] {
        let url = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Fixtures/sync/vectors.json")
        return try XCTUnwrap(SyncJSON.parse(Data(contentsOf: url)).object)
    }
    func hex(_ s: String) -> Data { Data(stride(from: 0, to: s.count, by: 2).map { i in UInt8(s.dropFirst(i).prefix(2), radix: 16)! }) }
    var crypto: [String: JSONValue] { Self.vectors.object!["crypto"]!.object! }

    func testValuesAreWrittenTheSameWay() throws {
        for v in Self.vectors.object!["json"]!.items! {
            let raw = v.object!["raw"]!.string!, text = v.object!["text"]!.string!
            let ours = SyncJSON.text(try SyncJSON.parse(Data(raw.utf8)))
            XCTAssertTrue(ours.utf8.elementsEqual(text.utf8), "\(ours.prefix(300)) is not \(text.prefix(300))")
        }
    }

    func testBrokenTextIsRefused() {
        for bad in ["", "{", "[1,]", "{\"a\":1,}", "\"open", "01", "1 2", "nul", "\"\\x\"", "[1", "{\"a\" 1}", "-"] {
            XCTAssertThrowsError(try SyncJSON.parse(Data(bad.utf8)), bad)
        }
    }

    func testAccentsWrittenDifferentlyAreDifferentValues() {
        XCTAssertFalse(SyncJSON.same("\u{e9}", "e\u{301}"))
        XCTAssertTrue(SyncJSON.same(.object(["a": 1, "b": .array([2])]), .object(["b": .array([2]), "a": 1])))
        XCTAssertFalse(SyncJSON.same(nil, .null))
    }

    func testMergesGiveTheSameResult() throws {
        let all = try parsed()
        for (i, m) in all["merges"]!.items!.enumerated() {
            let o = m.object!, base = o["base"]!
            let r = try SyncMerge.docs(base: base == .null ? nil : base, win: o["win"]!, lose: o["lose"]!)
            XCTAssertEqual(SyncJSON.text(r.value), o["text"]!.string!, "merge \(i)")
            XCTAssertEqual(r.conflicts, o["conflicts"]!.items!.map { $0.string! }, "merge \(i)")
        }
        for (i, m) in all["objects"]!.items!.enumerated() {
            let o = m.object!, base = o["base"]!
            let r = SyncMerge.merge3(base: base == .null ? nil : base, win: o["win"], lose: o["lose"])
            XCTAssertEqual(r.value.map(SyncJSON.text), o["text"]!.string!, "object \(i)")
            XCTAssertEqual(r.conflicts, o["conflicts"]!.items!.map { $0.string! }, "object \(i)")
        }
    }

    func testFieldsThisAppDoesNotKnowAreCarriedOver() throws {
        let old = try SyncJSON.parse(Data(#"{"a":1,"new":{"x":1},"list":[{"id":"1","t":"a","new":2},{"id":"2","t":"b","new":3}]}"#.utf8))
        let form = try SyncJSON.parse(Data(#"{"a":1,"list":[{"id":"1","t":"a"},{"id":"2","t":"b"}]}"#.utf8))
        let edited = try SyncJSON.parse(Data(#"{"a":2,"list":[{"id":"3","t":"c"},{"id":"1","t":"A"}]}"#.utf8))
        XCTAssertEqual(SyncJSON.text(SyncMerge.graft(form: form, new: form, old: old)), SyncJSON.text(old))
        XCTAssertEqual(SyncJSON.text(SyncMerge.graft(form: form, new: edited, old: old)), #"{"a":2,"list":[{"id":"3","t":"c"},{"id":"1","new":2,"t":"A"}],"new":{"x":1}}"#)
    }

    func testTheKeyIsWrittenTheSameWayAndCatchesMistakes() throws {
        let key = hex(crypto["key"]!.string!), text = crypto["text"]!.string!
        XCTAssertEqual(SyncKey.text(key), text)
        XCTAssertEqual(try SyncKey.read(" " + text.lowercased().replacingOccurrences(of: "-", with: " ") + "\n"), key)
        XCTAssertEqual(try SyncKey.read(text.replacingOccurrences(of: "1", with: "l").replacingOccurrences(of: "0", with: "o")), key)
        let wrong = text.prefix(7) + (text.dropFirst(7).first == "A" ? "B" : "A") + text.dropFirst(8)
        for bad in [String(wrong), "hello", "", String(text.dropLast())] { XCTAssertThrowsError(try SyncKey.read(bad), bad) }
        XCTAssertEqual(SyncKey.random().count, 32)
    }

    func testFilesMadeOnLinuxOpenHere() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("draft-sync-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let key = hex(crypto["key"]!.string!), store = SyncStore(folder: dir, key: key), name = crypto["name"]!.string!, content = crypto["content"]!.string!
        XCTAssertEqual(store.nameOf(content), name)
        XCTAssertEqual(store.assetName(crypto["asset"]!.items![0].string!), crypto["asset"]!.items![1].string!)
        try Vault.writeAtomic(Data(crypto["vault"]!.string!.utf8), to: store.dir.appendingPathComponent("vault.json"))
        try Vault.writeAtomic(Data(base64Encoded: crypto["object"]!.string!)!, to: store.dir.appendingPathComponent("objects/\(name.prefix(2))/\(name)"))
        try Vault.writeAtomic(Data(base64Encoded: crypto["device"]!.string!)!, to: store.dir.appendingPathComponent("devices/dev_linux.bin"))
        XCTAssertTrue(SyncStore.exists(dir))
        XCTAssertFalse(try store.open(), "it is there already")
        XCTAssertEqual(store.read(name), Data(content.utf8))
        XCTAssertEqual(store.readDevice("dev_linux")?.seq, 3)
        XCTAssertEqual(store.devices(), ["dev_linux"])
        XCTAssertThrowsError(try SyncStore(folder: dir, key: SyncKey.random()).open())
    }

    func testFilesAreEncryptedAndCannotBeSwapped() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("draft-sync-\(UUID().uuidString)")
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = SyncStore(folder: dir, key: SyncKey.random())
        XCTAssertFalse(SyncStore.exists(dir))
        XCTAssertTrue(try store.open())
        let one = store.nameOf("one"), two = store.nameOf("two"), text = Data(String(repeating: "very private words ", count: 500).utf8)
        for (name, data) in [(one, text), (two, Data())] { try store.write(name, data); XCTAssertEqual(store.read(name), data) }
        XCTAssertEqual(store.list(), [one, two])
        let file = { (n: String) in store.dir.appendingPathComponent("objects/\(n.prefix(2))/\(n)") }
        let sealed = try Data(contentsOf: file(one))
        XCTAssertNil(sealed.range(of: Data("private".utf8)))
        XCTAssertLessThan(sealed.count, text.count / 4, "compressed before it is encrypted")
        try sealed.write(to: file(two))
        XCTAssertNil(store.read(two), "a file under another name")
        try sealed.prefix(60).write(to: file(one))
        XCTAssertNil(store.read(one), "half a file")
        XCTAssertNil(store.read(store.nameOf("three")))
    }
}
