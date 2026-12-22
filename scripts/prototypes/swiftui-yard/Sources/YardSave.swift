import Foundation

/// One local snapshot keeps a claim and the bank credit in the same write.
struct YardSave {
    var url = URL.applicationSupportDirectory.appending(path: "yard-v1.json")

    func load() throws -> YardProgress? {
        do {
            return try JSONDecoder().decode(YardProgress.self, from: Data(contentsOf: url))
        } catch CocoaError.fileReadNoSuchFile {
            return nil
        }
    }

    func write(_ progress: YardProgress) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try JSONEncoder().encode(progress).write(to: url, options: .atomic)
    }
}
