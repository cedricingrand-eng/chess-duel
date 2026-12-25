import AppKit
import UniformTypeIdentifiers
import WebKit

/// Shows the board and gives the page the few abilities it needs: run a tool, save, export.
final class GameWindow: NSObject, WKURLSchemeHandler, WKScriptMessageHandlerWithReply, WKNavigationDelegate, WKUIDelegate {
    static let scheme = "chessduel"
    let tools = Tools()
    let api = API()
    let connections: Connections
    var openSettings: (() -> Void)?
    let window: NSWindow
    private(set) var web: WKWebView!
    private(set) var enabled: [String: Bool] = [:]
    var onLoad: (() -> Void)?

    private let root = Bundle.main.resourceURL!.appendingPathComponent("web").standardizedFileURL
    private let saveFile: URL = {
        #if DEBUG
        if let folder = ProcessInfo.processInfo.environment["CHESS_DUEL_DATA"] { return URL(fileURLWithPath: folder).appendingPathComponent("current.json") }
        #endif
        return URL.applicationSupportDirectory.appendingPathComponent("Chess Duel/current.json")
    }()

    private var gamesFolder: URL { saveFile.deletingLastPathComponent().appendingPathComponent("games") }

    init(connections: Connections) {
        self.connections = connections
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1240, height: 860),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        let config = WKWebViewConfiguration()
        config.setURLSchemeHandler(self, forURLScheme: Self.scheme)
        config.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "chess")
        // Auto-play has to carry on while the window is minimised or covered.
        config.preferences.inactiveSchedulingPolicy = .none
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.underPageBackgroundColor = .windowBackgroundColor
        window.title = "Chess Duel"
        window.contentView = web
        window.contentMinSize = NSSize(width: 420, height: 600)
        window.isReleasedWhenClosed = false
        window.center()
        window.setFrameAutosaveName("Board")
        web.load(URLRequest(url: URL(string: "\(Self.scheme)://app/")!))
    }

    func cancelAll() { tools.cancelAll(); api.cancelAll() }
    func settingsChanged() { web.evaluateJavaScript("window.settingsChanged?.()") }
    func menu(_ name: String) { web.callAsyncJavaScript("window.menu(name)", arguments: ["name": name], in: nil, in: .page) }

    // MARK: Page files, from inside the app only

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        let path = task.request.url!.path
        let file = root.appendingPathComponent(path == "/" || path.isEmpty ? "index.html" : path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            return task.didFailWithError(URLError(.fileDoesNotExist))
        }
        let type = ["html": "text/html", "js": "text/javascript", "css": "text/css"][file.pathExtension] ?? "application/octet-stream"
        task.didReceive(HTTPURLResponse(url: task.request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
                                        headerFields: ["Content-Type": "\(type); charset=utf-8", "Content-Length": "\(data.count)"])!)
        task.didReceive(data)
        task.didFinish()
    }
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction) async -> WKNavigationActionPolicy {
        action.request.url?.scheme == Self.scheme ? .allow : .cancel
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { onLoad?() }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { cancelAll(); webView.reload() }

    // MARK: Requests from the page

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.request.url?.scheme == Self.scheme,
              let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else { return reply(nil, "Bad request") }
        switch cmd {
        case "run":
            tools.run(id: body["id"] as? Int ?? 0, tool: body["tool"] as? String ?? "", args: body["args"] as? [String] ?? [],
                      input: body["input"] as? String ?? "", files: body["files"] as? [String: String] ?? [:], answers: body["answers"] as? Int ?? 0,
                      timeout: body["timeout"] as? Double ?? 600) {
                switch $0 {
                case .success(let result): reply(result, nil)
                case .failure(let error): reply(nil, error.localizedDescription)
                }
            }
        case "http":
            guard let ai = AI(rawValue: body["engine"] as? String ?? "") else { return reply(nil, "Bad request") }
            api.send(id: body["id"] as? Int ?? 0, ai: ai, models: body["kind"] as? String == "models", body: body["body"] as? String ?? "") {
                switch $0 {
                case .success(let result): reply(result, nil)
                case .failure(let error): reply(nil, error.localizedDescription)
                }
            }
        case "connections":
            reply(Dictionary(uniqueKeysWithValues: AI.allCases.map { ($0.rawValue, connections.mode[$0]!.rawValue) }), nil)
        case "settings":
            openSettings?(); reply(true, nil)
        case "cancel":
            let id = body["id"] as? Int ?? 0
            tools.cancel(id); api.cancel(id); reply(true, nil)
        case "load":
            reply((try? String(contentsOf: saveFile, encoding: .utf8)) ?? NSNull(), nil)
        case "save":
            do {
                try FileManager.default.createDirectory(at: saveFile.deletingLastPathComponent(), withIntermediateDirectories: true)
                try Data((body["json"] as? String ?? "").utf8).write(to: saveFile, options: .atomic)
                reply(true, nil)
            } catch { reply(nil, "The game could not be saved: \(error.localizedDescription)") }
        case "games":
            let files = (try? FileManager.default.contentsOfDirectory(at: gamesFolder, includingPropertiesForKeys: nil)) ?? []
            reply(files.filter { $0.pathExtension == "json" }.compactMap { try? String(contentsOf: $0, encoding: .utf8) }, nil)
        case "gameRead", "gameWrite", "gameRemove":
            guard let id = body["id"] as? String, id.range(of: "^[0-9TZ-]+$", options: .regularExpression) != nil else { return reply(nil, "Bad request") }
            let file = gamesFolder.appendingPathComponent("\(id).json")
            do {
                switch cmd {
                case "gameRead": reply(try String(contentsOf: file, encoding: .utf8), nil)
                case "gameWrite":
                    try FileManager.default.createDirectory(at: gamesFolder, withIntermediateDirectories: true)
                    try Data((body["json"] as? String ?? "").utf8).write(to: file, options: .atomic)
                    reply(true, nil)
                default: try FileManager.default.trashItem(at: file, resultingItemURL: nil); reply(true, nil)
                }
            } catch { reply(nil, error.localizedDescription) }
        case "menus":
            enabled = body["enabled"] as? [String: Bool] ?? [:]; reply(true, nil)
        case "export":
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "Chess Duel.pgn"
            if let pgn = UTType(filenameExtension: "pgn") { panel.allowedContentTypes = [pgn] }
            panel.beginSheetModal(for: window) { answer in
                guard answer == .OK, let url = panel.url else { return reply(false, nil) }
                do { try Data((body["pgn"] as? String ?? "").utf8).write(to: url, options: .atomic); reply(true, nil) }
                catch { NSAlert(error: error).beginSheetModal(for: self.window); reply(false, nil) }
            }
        default: reply(nil, "Bad request")
        }
    }
}
