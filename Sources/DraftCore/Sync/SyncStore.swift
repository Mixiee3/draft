import Foundation
import CryptoKit

/// The key of a sync, as text to copy or type: 32 bytes and a checksum that catches typing mistakes.
public enum SyncKey {
    static let bytes = 32
    private static let sumBytes = 2, alphabet = Array("0123456789ABCDEFGHJKMNPQRSTVWXYZ") // Crockford: no I, L, O or U

    public static func random() -> Data { SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) } }

    private static func checksum(_ key: Data) -> Data { Data(SHA256.hash(data: Data("draft-sync-key".utf8) + key)).prefix(sumBytes) }

    public static func text(_ key: Data) -> String {
        var out = "", bits = 0, value = 0, count = 0
        func add(_ v: Int) {
            if count > 0, count % 5 == 0 { out.append("-") }
            out.append(alphabet[v]); count += 1
        }
        for b in key + checksum(key) {
            value = (value << 8 | Int(b)) & 0xFFFF
            bits += 8
            while bits >= 5 { bits -= 5; add(value >> bits & 31) }
        }
        if bits > 0 { add(value << (5 - bits) & 31) }
        return out
    }

    public static func read(_ text: String) throws -> Data {
        let wrong = MigrationError(message: String(localized: "This is not a complete sync key. Copy it again from the other computer."))
        var out = Data(), bits = 0, value = 0, count = 0
        for c in text.uppercased() where !c.isWhitespace && c != "-" {
            guard let v = alphabet.firstIndex(of: c == "I" || c == "L" ? "1" : c == "O" ? "0" : c) else { throw wrong }
            value = (value << 5 | v) & 0xFFFF
            bits += 5; count += 1
            if bits >= 8 { bits -= 8; out.append(UInt8(value >> bits & 255)) }
        }
        let length = bytes + sumBytes, key = Data(out.prefix(bytes))
        guard count == (length * 8 + 4) / 5, out.count >= length, checksum(key) == Data(out.dropFirst(bytes).prefix(sumBytes)) else { throw wrong }
        return key
    }
}

/// The shared folder, the same as desktop/src/core/sync/store.js. Everything in it is encrypted; any tool may carry it.
///
///     Draft Sync/vault.json          which vault this is, and a check that a key fits
///     Draft Sync/devices/<id>.bin    what one computer has; only that computer writes it
///     Draft Sync/objects/<ab>/<name> one version of one entry, or one attachment; never changed once written
///
/// AES-256-GCM with a fresh key per file (HKDF-SHA256 from the sync key and a random salt). Names are HMACs, so they
/// reveal nothing. A file's own name is authenticated with it: files cannot be swapped for each other.
public final class SyncStore: @unchecked Sendable {
    static let version = 1, folderName = "Draft Sync"
    private static let check = "draft-sync", saltBytes = 32, nonceBytes = 12, tagBytes = 16, mostBytes = 256 * 1024 * 1024
    public let dir: URL
    private let files: SymmetricKey, names: SymmetricKey
    private let fm = FileManager.default

    public init(folder: URL, key: Data) {
        dir = folder.lastPathComponent == Self.folderName ? folder : folder.appendingPathComponent(Self.folderName, isDirectory: true)
        let k = SymmetricKey(data: key)
        files = HKDF<SHA256>.deriveKey(inputKeyMaterial: k, info: Data("draft-files-v1".utf8), outputByteCount: SyncKey.bytes)
        names = HKDF<SHA256>.deriveKey(inputKeyMaterial: k, info: Data("draft-names-v1".utf8), outputByteCount: SyncKey.bytes)
    }

    public static func exists(_ folder: URL) -> Bool { FileManager.default.fileExists(atPath: SyncStore(folder: folder, key: Data(count: SyncKey.bytes)).dir.appendingPathComponent("vault.json").path) }

    func nameOf(_ text: String) -> String { HMAC<SHA256>.authenticationCode(for: Data(text.utf8), using: names).map { String(format: "%02x", $0) }.joined() }
    func assetName(_ id: String) -> String { nameOf("asset:\(id)") }

    // MARK: Encryption

    private func fileKey(_ salt: Data) -> SymmetricKey { HKDF<SHA256>.deriveKey(inputKeyMaterial: files, salt: salt, info: Data("draft-file-v1".utf8), outputByteCount: SyncKey.bytes) }

    private func seal(_ name: String, _ plain: Data) throws -> Data {
        let salt = SyncKey.random()
        let box = try AES.GCM.seal(try Gzip.pack(plain), using: fileKey(salt), authenticating: Data(name.utf8))
        var out = Data([UInt8(Self.version)])
        for part in [salt, Data(box.nonce), box.tag, box.ciphertext] { out.append(part) }
        return out
    }

    private func open(_ name: String, _ sealed: Data) throws -> Data {
        let data = Data(sealed), head = 1 + Self.saltBytes + Self.nonceBytes + Self.tagBytes
        guard data.count >= head else { throw MigrationError(message: "incomplete file") }
        guard data[0] == UInt8(Self.version) else { throw MigrationError(message: "written by a newer Draft") }
        let nonceAt = 1 + Self.saltBytes, tagAt = nonceAt + Self.nonceBytes
        let box = try AES.GCM.SealedBox(nonce: AES.GCM.Nonce(data: data[nonceAt..<tagAt]), ciphertext: data[head...], tag: data[tagAt..<head])
        return try Gzip.unpack(try AES.GCM.open(box, using: fileKey(Data(data[1..<nonceAt])), authenticating: Data(name.utf8)), most: Self.mostBytes)
    }

    private func readOrNil(_ url: URL) throws -> Data? {
        do { return try Data(contentsOf: url) } catch {
            if !fm.fileExists(atPath: url.path) { return nil }
            throw error
        }
    }

    /// Creates the store, or checks that the key belongs to the one that is there. Returns true when created.
    @discardableResult
    public func open() throws -> Bool {
        let file = dir.appendingPathComponent("vault.json")
        guard let found = try readOrNil(file) else {
            let id = "v_" + SyncKey.random().prefix(8).map { String(format: "%02x", $0) }.joined()
            let header: JSONValue = .object(["format": .string(Self.check), "version": .number(Double(Self.version)), "minReader": .number(Double(Self.version)), "id": .string(id),
                                             "check": .string(try seal(id, Data(Self.check.utf8)).base64EncodedString())])
            try Vault.writeAtomic(Data(SyncJSON.text(header).utf8), to: file)
            return true
        }
        guard let header = (try? SyncJSON.parse(found))?.object else { throw MigrationError(message: String(localized: "The sync folder is not complete yet. Wait until your sync tool has finished.")) }
        guard header["format"]?.string == Self.check else { throw MigrationError(message: String(localized: "This folder does not hold a Draft sync.")) }
        guard (header["minReader"]?.double ?? 0) <= Double(Self.version) else { throw MigrationError(message: String(localized: "This sync was made by a newer Draft. Update Draft on this Mac first.")) }
        guard let id = header["id"]?.string, let sealed = header["check"]?.string.flatMap({ Data(base64Encoded: $0) }), (try? open(id, sealed)) == Data(Self.check.utf8) else {
            throw MigrationError(message: String(localized: "This sync key does not belong to this folder."))
        }
        return false
    }

    // MARK: Objects

    private func objectURL(_ name: String) -> URL { dir.appendingPathComponent("objects/\(name.prefix(2))/\(name)") }
    private func entries(_ path: String) -> [String] { (try? fm.contentsOfDirectory(atPath: dir.appendingPathComponent(path).path)) ?? [] }
    private static func isName(_ n: String) -> Bool { n.utf8.count == 64 && n.utf8.allSatisfy { ($0 >= 48 && $0 <= 57) || ($0 >= 97 && $0 <= 102) } }

    func list() -> Set<String> { Set(entries("objects").flatMap { entries("objects/\($0)") }.filter(Self.isName)) }
    func write(_ name: String, _ plain: Data) throws { try Vault.writeAtomic(try seal(name, plain), to: objectURL(name)) }
    /// The content, or nil when it has not arrived yet (or only partly).
    func read(_ name: String) -> Data? {
        guard Self.isName(name), let data = try? readOrNil(objectURL(name)) else { return nil }
        return try? open(name, data)
    }

    /// Removes versions nobody refers to any more, once they are old enough that no computer is still sending them.
    func clean(needed: Set<String>, olderThan: Date) {
        for name in list().subtracting(needed) {
            let url = objectURL(name)
            guard let changed = (try? fm.attributesOfItem(atPath: url.path))?[.modificationDate] as? Date, changed < olderThan else { continue }
            try? fm.removeItem(at: url)
        }
    }

    // MARK: Computers

    private func deviceURL(_ id: String) -> URL { dir.appendingPathComponent("devices/\(id).bin") }
    func writeDevice(_ m: SyncManifest) throws { try Vault.writeAtomic(try seal("device:\(m.device)", Data(SyncJSON.text(m.json).utf8)), to: deviceURL(m.device)) }
    func readDevice(_ id: String) -> SyncManifest? {
        guard let data = try? readOrNil(deviceURL(id)), let plain = try? open("device:\(id)", data), let m = (try? SyncJSON.parse(plain)).flatMap(SyncManifest.init(json:)), m.device == id else { return nil }
        return m
    }
    /// Conflict copies made by sync tools have other names, so they are never read.
    func devices() -> [String] {
        entries("devices").filter { $0.hasSuffix(".bin") }.map { String($0.dropLast(4)) }.filter { $0.range(of: "^[a-z0-9_]{4,64}$", options: .regularExpression) != nil }.sorted()
    }
}

/// The gzip format around the system's deflate.
enum Gzip {
    private static let table: [UInt32] = (0..<256).map { i in (0..<8).reduce(UInt32(i)) { c, _ in c & 1 == 1 ? 0xEDB8_8320 ^ (c >> 1) : c >> 1 } }
    static func crc32(_ data: Data) -> UInt32 {
        table.withUnsafeBufferPointer { t in data.withUnsafeBytes { ~$0.reduce(~UInt32(0)) { c, b in t[Int((c ^ UInt32(b)) & 255)] ^ (c >> 8) } } }
    }
    private static func bytes(_ v: UInt32) -> Data { withUnsafeBytes(of: v.littleEndian) { Data($0) } }
    private static func number(_ d: Data) -> UInt32 { d.reversed().reduce(0) { $0 << 8 | UInt32($1) } }

    static func pack(_ plain: Data) throws -> Data {
        var out = Data([0x1f, 0x8b, 8, 0, 0, 0, 0, 0, 0, 0xff])
        if plain.isEmpty { out.append(contentsOf: [3, 0]) } else { out.append(try NSData(data: plain).compressed(using: .zlib) as Data) }
        out.append(bytes(crc32(plain)))
        out.append(bytes(UInt32(truncatingIfNeeded: plain.count)))
        return out
    }

    static func unpack(_ packed: Data, most: Int) throws -> Data {
        let data = Data(packed), damaged = MigrationError(message: "damaged file")
        guard data.count >= 18, data[0] == 0x1f, data[1] == 0x8b, data[2] == 8, data[3] == 0 else { throw damaged } // no optional fields: neither app writes them
        let size = Int(number(data.suffix(4))), sum = number(data.suffix(8).prefix(4))
        guard size <= most else { throw damaged }
        var plain = Data()
        if size > 0 { plain = try NSData(data: Data(data[10..<data.count - 8])).decompressed(using: .zlib) as Data }
        guard plain.count == size, crc32(plain) == sum else { throw damaged }
        return plain
    }
}
