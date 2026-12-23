import Foundation

/// How sync is set up on this Mac.
public struct SyncConfig: Codable, Equatable, Sendable {
    public var folder: String, key: String, device: String, name: String
    public var folderURL: URL { URL(fileURLWithPath: folder, isDirectory: true) }
}

/// Turning sync on: which folder, which key, and who this computer is. Kept outside the vault, readable by the user only.
public final class SyncSetup: @unchecked Sendable {
    public let dir: URL
    let vault: Vault
    private var engine: SyncEngine?
    public init(dir: URL, vault: Vault) { self.dir = dir; self.vault = vault }

    private var file: URL { dir.appendingPathComponent("sync.json") }

    public func config() throws -> SyncConfig? {
        guard FileManager.default.fileExists(atPath: file.path) else { return nil }
        do { return try JSONDecoder().decode(SyncConfig.self, from: Data(contentsOf: file)) } catch { throw MigrationError(message: String(localized: "The sync settings on this Mac are damaged. Turn sync off and on again.")) }
    }

    /// Creates a sync in `folder`, or joins the one that is there with its key.
    @discardableResult
    public func start(folder: URL, key text: String?, name: String) throws -> SyncConfig {
        let there = SyncStore.exists(folder)
        if there, text == nil { throw MigrationError(message: String(localized: "This folder already holds a sync. Enter the sync key from your other computer.")) }
        if !there, text != nil { throw MigrationError(message: String(localized: "There is no Draft sync in this folder yet. If your sync tool is still copying, wait until it has finished.")) }
        let key = try text.map(SyncKey.read) ?? SyncKey.random()
        try SyncStore(folder: folder, key: key).open()
        // A new device each time: old version numbers are never reused.
        let device = "dev_" + SyncKey.random().prefix(6).map { String(format: "%02x", $0) }.joined()
        let config = SyncConfig(folder: folder.path, key: SyncKey.text(key), device: device, name: name)
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard FileManager.default.createFile(atPath: file.path, contents: try DraftJSON.encode(config, pretty: true), attributes: [.posixPermissions: 0o600]) else {
            throw MigrationError(message: String(localized: "The sync settings could not be saved."))
        }
        engine = nil
        return config
    }

    /// Forgets the sync on this Mac. The notes here and the shared folder stay as they are.
    public func stop() throws {
        engine = nil
        if FileManager.default.fileExists(atPath: file.path) { try FileManager.default.removeItem(at: file) }
    }

    public func open() throws -> SyncEngine {
        if let engine { return engine }
        guard let c = try config() else { throw MigrationError(message: String(localized: "Sync is not set up on this Mac.")) }
        guard SyncStore.exists(c.folderURL) else { throw MigrationError(message: String(localized: "The sync folder \(c.folder) is not there. Is the drive or your sync tool connected?")) }
        let store = SyncStore(folder: c.folderURL, key: try SyncKey.read(c.key))
        try store.open()
        let e = SyncEngine(vault: vault, store: store, stateFile: dir.appendingPathComponent("state-\(c.device).json"), device: c.device, name: c.name)
        engine = e
        return e
    }
}

public extension Vault {
    /// Both sides of a document that was changed twice go into its version history, so nothing is ever lost.
    func keepVersions(_ merged: [SyncRound.Merged], now: Double = nowMs()) throws {
        for m in merged where m.conflict {
            for (i, raw) in m.versions.enumerated() {
                var doc = try Migrations.migrateDoc(Data(SyncJSON.text(raw).utf8)).doc
                doc.id = m.id
                try snapshotIfDue(doc, now: now + Double(i), force: true, source: "before-restore")
            }
        }
    }
}
