import Foundation
import Security

enum AI: String, CaseIterable, Identifiable {
    case claude, gemini, chatgpt
    var id: String { rawValue }
    var name: String { ["claude": "Claude", "gemini": "Gemini", "chatgpt": "ChatGPT"][rawValue]! }
}

/// API keys live in the user's login Keychain, and are only ever read by the native part of the app.
enum Keys {
    #if DEBUG
    private static let service = "fr.heavyweightstudios.chessduel.debug"
    #else
    private static let service = "fr.heavyweightstudios.chessduel"
    #endif

    private static func query(_ ai: AI) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: service, kSecAttrAccount: "\(ai.rawValue)-api-key"]
    }
    static func exists(_ ai: AI) -> Bool { SecItemCopyMatching(query(ai) as CFDictionary, nil) == errSecSuccess }

    static func read(_ ai: AI) throws -> String? {
        var item: CFTypeRef?
        let status = SecItemCopyMatching(query(ai).merging([kSecReturnData: true]) { $1 } as CFDictionary, &item)
        if status == errSecItemNotFound { return nil }
        guard status == errSecSuccess, let data = item as? Data else { throw problem(status) }
        return String(decoding: data, as: UTF8.self)
    }
    static func save(_ key: String, for ai: AI) throws {
        try remove(ai)
        let status = SecItemAdd(query(ai).merging([kSecValueData: Data(key.utf8), kSecAttrLabel: "Chess Duel: \(ai.name) API key"]) { $1 } as CFDictionary, nil)
        guard status == errSecSuccess else { throw problem(status) }
    }
    static func remove(_ ai: AI) throws {
        let status = SecItemDelete(query(ai) as CFDictionary)
        guard status == errSecSuccess || status == errSecItemNotFound else { throw problem(status) }
    }
    private static func problem(_ status: OSStatus) -> Failure {
        Failure("Keychain: \(SecCopyErrorMessageString(status, nil) as String? ?? "error \(status)")")
    }
}

/// Sends a request to one of the three providers, each with its own key and only to its own address.
final class API {
    private var running: [Int: Task<Void, Never>] = [:]   // main thread only
    private let session: URLSession = {
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForRequest = 600
        config.timeoutIntervalForResource = 600
        config.httpShouldSetCookies = false
        return URLSession(configuration: config, delegate: NoRedirects(), delegateQueue: nil)
    }()

    /// A redirect could carry the key somewhere else, so none are followed.
    private final class NoRedirects: NSObject, URLSessionTaskDelegate {
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest) async -> URLRequest? { nil }
    }

    static func request(_ ai: AI, models: Bool, body: String, key: String) -> URLRequest {
        var address: String
        switch ai {
        case .claude: address = "https://api.anthropic.com" + (models ? "/v1/models?limit=100" : "/v1/messages")
        case .chatgpt: address = "https://api.openai.com" + (models ? "/v1/models" : "/v1/responses")
        case .gemini: address = "https://generativelanguage.googleapis.com" + (models ? "/v1beta/models?pageSize=1000" : "/v1beta/interactions")
        }
        #if DEBUG
        if let mock = ProcessInfo.processInfo.environment["CHESS_DUEL_API"] {
            address = mock + "/" + ai.rawValue + (URLComponents(string: address)!.path)
        }
        #endif
        var request = URLRequest(url: URL(string: address)!)
        switch ai {
        case .claude:
            request.setValue(key, forHTTPHeaderField: "x-api-key")
            request.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
        case .chatgpt: request.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
        case .gemini:
            request.setValue(key, forHTTPHeaderField: "x-goog-api-key")
            if !models { request.setValue("2026-05-20", forHTTPHeaderField: "Api-Revision") }
        }
        if !models {
            request.httpMethod = "POST"
            request.setValue("application/json", forHTTPHeaderField: "Content-Type")
            request.httpBody = Data(body.utf8)
        }
        return request
    }

    func fetch(_ ai: AI, models: Bool, body: String = "") async throws -> (status: Int, body: String) {
        // Reading the Keychain can put up a permission window, so never do it on the main thread.
        let key = try await Task.detached { try Keys.read(ai) }.value
        guard let key else { throw Failure("No API key. Add one in AI Settings.") }
        let (data, response) = try await session.data(for: Self.request(ai, models: models, body: body, key: key))
        return ((response as? HTTPURLResponse)?.statusCode ?? 0, String(decoding: data, as: UTF8.self))
    }

    func send(id: Int, ai: AI, models: Bool, body: String, done: @escaping (Result<[String: Any], Error>) -> Void) {
        running[id] = Task { @MainActor in
            let awake = ProcessInfo.processInfo.beginActivity(options: .userInitiated, reason: "Waiting for a chess move")
            defer { ProcessInfo.processInfo.endActivity(awake) }
            do {
                let answer = try await fetch(ai, models: models, body: body)
                done(.success(["status": answer.status, "body": answer.body]))
            } catch { done(.failure(error)) }
            running[id] = nil
        }
    }
    func cancel(_ id: Int) { running[id]?.cancel() }
    func cancelAll() { running.values.forEach { $0.cancel() } }
}
