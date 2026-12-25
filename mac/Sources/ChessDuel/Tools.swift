import Foundation

struct Failure: LocalizedError {
    let errorDescription: String?
    init(_ text: String) { errorDescription = text }
}

/// Runs the official command-line tools, using the user's own sign-in, and the Stockfish inside this app. Nothing else can be launched from the page.
final class Tools {
    private var running: [Int: Process] = [:]   // main thread only
    private var activity: [Int: NSObjectProtocol] = [:]

    private static let home = NSHomeDirectory()
    private static let known: [String: (name: String, paths: [String])] = [
        "claude": ("Claude Code", ["\(home)/.local/bin/claude", "/opt/homebrew/bin/claude", "/usr/local/bin/claude"]),
        "agy": ("Antigravity CLI", ["/opt/homebrew/bin/agy", "\(home)/.local/bin/agy", "/usr/local/bin/agy"]),
        "codex": ("Codex", ["/opt/homebrew/bin/codex", "\(home)/.local/bin/codex", "/usr/local/bin/codex",
                            "/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex"]),
        "stockfish": ("Stockfish", [Bundle.main.bundlePath + "/Contents/Helpers/stockfish"]),
    ]
    static func path(_ tool: String) -> String? { known[tool]?.paths.first(where: FileManager.default.isExecutableFile) }

    /// Only the basics are passed on. API keys are left out on purpose: they would switch billing away from the plans.
    private static var environment: [String: String] {
        var env = ["PATH": "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"]
        for key in ["HOME", "USER", "LOGNAME", "TMPDIR", "LANG", "SHELL"] {
            env[key] = ProcessInfo.processInfo.environment[key]
        }
        return env
    }

    func run(id: Int, tool: String, args: [String], input: String = "", files: [String: String] = [:], answers: Int = 0, timeout: Double,
             done: @escaping (Result<[String: Any], Error>) -> Void) {
        guard let name = Self.known[tool]?.name else { return done(.failure(Failure("Unknown tool"))) }
        guard let path = Self.path(tool) else {
            return done(.failure(Failure("\(name) is not installed.")))
        }
        // An empty folder, so neither tool picks up project files or instructions.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent("chess-duel-players")
        let process = Process(), stdin = Pipe(), stdout = Pipe(), stderr = Pipe()
        process.executableURL = URL(fileURLWithPath: path)
        process.arguments = args
        process.environment = Self.environment
        process.currentDirectoryURL = folder
        process.standardInput = stdin; process.standardOutput = stdout; process.standardError = stderr
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
            for (name, text) in files {
                try Data(text.utf8).write(to: folder.appendingPathComponent((name as NSString).lastPathComponent), options: .atomic)
            }
            try process.run()
        } catch { return done(.failure(error)) }

        running[id] = process
        activity[id] = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Waiting for a chess move")
        var timedOut = false
        let limit = DispatchWorkItem { timedOut = true; process.terminate() }
        DispatchQueue.main.asyncAfter(deadline: .now() + timeout, execute: limit)

        // Read both streams side by side, so a full pipe can never block the tool.
        var out = Data(), err = Data()
        let group = DispatchGroup(), queue = DispatchQueue.global(qos: .userInitiated)
        queue.async(group: group) {
            guard answers > 0 else { out = stdout.fileHandleForReading.readDataToEndOfFile(); return }
            // Stockfish quits as soon as its input closes, so that waits until every answer is in.
            var closed = false
            while case let part = stdout.fileHandleForReading.availableData, !part.isEmpty {
                out.append(part)
                if !closed, String(decoding: out, as: UTF8.self).components(separatedBy: "\nbestmove ").count > answers {
                    closed = true
                    try? stdin.fileHandleForWriting.close()
                }
            }
        }
        queue.async(group: group) { err = stderr.fileHandleForReading.readDataToEndOfFile() }
        queue.async(group: group) {
            try? stdin.fileHandleForWriting.write(contentsOf: Data(input.utf8))
            if answers == 0 { try? stdin.fileHandleForWriting.close() }
        }
        queue.async(group: group) { process.waitUntilExit() }
        group.notify(queue: .main) { [weak self] in
            limit.cancel()
            self?.running[id] = nil
            if let token = self?.activity.removeValue(forKey: id) { ProcessInfo.processInfo.endActivity(token) }
            done(.success([
                "out": String(decoding: out, as: UTF8.self), "err": String(decoding: err, as: UTF8.self),
                "code": Int(process.terminationStatus), "timedOut": timedOut,
            ]))
        }
    }

    func cancel(_ id: Int) { running[id]?.terminate() }
    func cancelAll() { running.values.forEach { $0.terminate() } }
}
