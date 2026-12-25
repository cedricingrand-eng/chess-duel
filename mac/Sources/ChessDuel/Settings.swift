import SwiftUI

/// How each AI is reached, and whether that way is ready.
final class Connections: ObservableObject {
    enum Mode: String { case cli, api }
    enum State: Equatable { case checking, ready(String), attention(String) }
    struct Client { let tool, name, status, signIn, install: String }

    static let clients: [AI: Client] = [
        .claude: Client(tool: "claude", name: "Claude Code", status: "auth status", signIn: "auth login", install: "curl -fsSL https://claude.ai/install.sh | bash"),
        .gemini: Client(tool: "agy", name: "Antigravity CLI", status: "login --status", signIn: "login", install: "brew install --cask antigravity-cli"),
        .chatgpt: Client(tool: "codex", name: "Codex", status: "login status", signIn: "login", install: "brew install --cask codex"),
    ]
    static let keyPages: [AI: URL] = [
        .claude: URL(string: "https://platform.claude.com/settings/keys")!,
        .gemini: URL(string: "https://aistudio.google.com/apikey")!,
        .chatgpt: URL(string: "https://platform.openai.com/api-keys")!,
    ]

    @Published private(set) var mode: [AI: Mode]
    @Published private(set) var hasKey: [AI: Bool] = [:]
    @Published private(set) var client: [AI: State] = [:]
    @Published private(set) var key: [AI: State] = [:]
    var changed: (() -> Void)?
    private let tools = Tools(), api = API()
    #if DEBUG
    private let defaults = UserDefaults(suiteName: "fr.heavyweightstudios.chessduel.debug")!   // never touches the real settings
    #else
    private let defaults = UserDefaults.standard
    #endif

    init() {
        let defaults = self.defaults
        mode = Dictionary(uniqueKeysWithValues: AI.allCases.map {
            ($0, Mode(rawValue: defaults.string(forKey: "connection.\($0.rawValue)") ?? "") ?? .cli)
        })
    }

    func set(_ ai: AI, _ new: Mode) {
        guard mode[ai] != new else { return }
        mode[ai] = new
        defaults.set(new.rawValue, forKey: "connection.\(ai.rawValue)")
        changed?()
    }

    func check() {
        for ai in AI.allCases { hasKey[ai] = Keys.exists(ai); checkClient(ai) }
    }

    private func checkClient(_ ai: AI) {
        let info = Self.clients[ai]!
        guard Tools.path(info.tool) != nil else { return update(ai, .attention("\(info.name) is not installed.")) }
        if client[ai] == nil { client[ai] = .checking }
        tools.run(id: ai.hashValue, tool: info.tool, args: info.status.components(separatedBy: " "), timeout: 20) { [weak self] result in
            var signedIn = false
            if case .success(let r) = result {
                signedIn = r["code"] as? Int == 0
                if ai == .claude, let json = try? JSONSerialization.jsonObject(with: Data((r["out"] as? String ?? "").utf8)) as? [String: Any] {
                    signedIn = json["loggedIn"] as? Bool ?? false
                }
            }
            self?.update(ai, signedIn ? .ready("\(info.name) is signed in.") : .attention("\(info.name) is signed out."))
        }
    }
    private func update(_ ai: AI, _ state: State) {
        let before = client[ai]
        client[ai] = state
        // Only a real change, such as signing in, is worth reloading the model list for.
        if let before, before != .checking, before != state { changed?() }
    }

    func save(_ ai: AI, _ text: String) {
        do { try Keys.save(text.trimmingCharacters(in: .whitespacesAndNewlines), for: ai) } catch { key[ai] = .attention(error.localizedDescription); return }
        hasKey[ai] = true
        test(ai)
        changed?()
    }
    func remove(_ ai: AI) {
        do { try Keys.remove(ai) } catch { key[ai] = .attention(error.localizedDescription); return }
        hasKey[ai] = false
        key[ai] = nil
        changed?()
    }
    /// Asks for the model list, which is free and proves the key works.
    func test(_ ai: AI) {
        key[ai] = .checking
        Task { @MainActor in
            do {
                let answer = try await api.fetch(ai, models: true)
                if answer.status == 200 { key[ai] = .ready("The key works."); return }
                let json = try? JSONSerialization.jsonObject(with: Data(answer.body.utf8)) as? [String: Any]
                let why = (json?["error"] as? [String: Any])?["message"] as? String ?? "error \(answer.status)"
                key[ai] = .attention("\(ai.name) refused the key: \(why)")
            } catch { key[ai] = .attention(error.localizedDescription) }
        }
    }

    /// Sign-in needs the user, so it runs in a Terminal window of their own.
    func signIn(_ ai: AI) {
        let info = Self.clients[ai]!
        guard let path = Tools.path(info.tool) else { return }
        let file = FileManager.default.temporaryDirectory.appendingPathComponent("Sign in to \(info.name).command")
        do {
            try Data("#!/bin/zsh\n'\(path)' \(info.signIn)\necho\necho 'You can close this window and go back to Chess Duel.'\n".utf8).write(to: file, options: .atomic)
            try FileManager.default.setAttributes([.posixPermissions: 0o700], ofItemAtPath: file.path)
            NSWorkspace.shared.open(file)
        } catch { client[ai] = .attention(error.localizedDescription) }
    }
}

struct SettingsView: View {
    @ObservedObject var connections: Connections
    var body: some View {
        Form {
            ForEach(AI.allCases) { ConnectionSection(ai: $0, connections: connections) }
            Text("Command-line clients use your subscriptions. API keys are billed per use by each provider, and are kept in your Mac's Keychain. A game in progress keeps the connection it started with.")
                .font(.callout).foregroundStyle(.secondary)
        }
        .formStyle(.grouped)
        .frame(width: 540)
        .fixedSize(horizontal: false, vertical: true)
    }
}

private struct ConnectionSection: View {
    let ai: AI
    @ObservedObject var connections: Connections
    @State private var typed = ""

    var body: some View {
        Section(ai.name) {
            Picker("Connect with", selection: Binding(get: { connections.mode[ai]! }, set: { connections.set(ai, $0) })) {
                Text("Command-line client").tag(Connections.Mode.cli)
                Text("API key").tag(Connections.Mode.api)
            }
            .pickerStyle(.segmented)
            if connections.mode[ai] == .cli { client } else { key }
        }
    }

    @ViewBuilder private var client: some View {
        let info = Connections.clients[ai]!
        HStack {
            StateLabel(state: connections.client[ai])
            Spacer()
            if Tools.path(info.tool) == nil {
                Button("Copy Install Command") {
                    NSPasteboard.general.clearContents()
                    NSPasteboard.general.setString(info.install, forType: .string)
                }
                .help(info.install)
            } else if case .attention = connections.client[ai] {
                Button("Sign In…") { connections.signIn(ai) }
            }
        }
    }

    @ViewBuilder private var key: some View {
        if connections.hasKey[ai] == true {
            HStack {
                StateLabel(state: connections.key[ai] ?? .ready("A key is saved."))
                Spacer()
                Button("Test") { connections.test(ai) }
                Button("Remove", role: .destructive) { connections.remove(ai) }
            }
        } else {
            HStack {
                SecureField("API key", text: $typed, prompt: Text("Paste your key"))
                    .onSubmit(save)
                Button("Save", action: save).disabled(typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
            }
            if case .attention = connections.key[ai] { StateLabel(state: connections.key[ai]) }
            Link("Get a key from \(ai.name)", destination: Connections.keyPages[ai]!)
        }
    }
    private func save() {
        guard !typed.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        connections.save(ai, typed)
        typed = ""
    }
}

private struct StateLabel: View {
    let state: Connections.State?
    var body: some View {
        switch state {
        case .ready(let text): Label(text, systemImage: "checkmark.circle.fill").foregroundStyle(.white, .green).labelStyle(TwoTone())
        case .attention(let text): Label(text, systemImage: "exclamationmark.triangle.fill").foregroundStyle(.black, .orange).labelStyle(TwoTone())
        default: HStack { ProgressView().controlSize(.small); Text("Checking…") }
        }
    }
    private struct TwoTone: LabelStyle {
        func makeBody(configuration: Configuration) -> some View {
            HStack(alignment: .firstTextBaseline) { configuration.icon; configuration.title.foregroundStyle(Color.primary) }
        }
    }
}
