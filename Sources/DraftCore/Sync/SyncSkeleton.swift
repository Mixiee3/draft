import Foundation

// Placeholder: the tests come first.
enum SyncJSON {
    static func text(_ v: JSONValue) -> String { "" }
    static func parse(_ d: Data) throws -> JSONValue { .null }
    static func same(_ a: JSONValue?, _ b: JSONValue?) -> Bool { false }
}
enum SyncMerge {
    static func merge3(base: JSONValue?, win: JSONValue?, lose: JSONValue?) -> (value: JSONValue?, conflicts: [String]) { (nil, []) }
    static func docs(base: JSONValue?, win: JSONValue, lose: JSONValue) throws -> (value: JSONValue, conflicts: [String]) { (.null, []) }
    static func graft(form: JSONValue, new: JSONValue, old: JSONValue) -> JSONValue { .null }
}
enum SyncKey {
    static func random() -> Data { Data() }
    static func text(_ k: Data) -> String { "" }
    static func read(_ t: String) throws -> Data { Data() }
}
final class SyncStore {
    let dir: URL
    init(folder: URL, key: Data) { dir = folder.appendingPathComponent("Draft Sync") }
    static func exists(_ folder: URL) -> Bool { false }
    func open() throws -> Bool { false }
    func nameOf(_ t: String) -> String { "" }
    func assetName(_ id: String) -> String { "" }
    func write(_ n: String, _ d: Data) throws {}
    func read(_ n: String) -> Data? { nil }
    func list() -> Set<String> { [] }
    struct Manifest { var seq = 0 }
    func readDevice(_ id: String) -> Manifest? { nil }
    func devices() -> [String] { [] }
}
