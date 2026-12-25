#if DEBUG
import AppKit
import WebKit

/// Debug builds only: runs the script named by CHESS_DUEL_TEST inside the page, prints its result, takes a picture, quits.
enum SelfTest {
    static func start(_ game: GameWindow) {
        let env = ProcessInfo.processInfo.environment
        guard let path = env["CHESS_DUEL_TEST"], let script = try? String(contentsOfFile: path, encoding: .utf8) else { return }
        game.onLoad = {
            Task { @MainActor in
                let connections = game.connections, viaAPI = env["CHESS_DUEL_USE_API"] != nil
                for ai in AI.allCases {
                    if viaAPI { connections.save(ai, " test-key-\(ai.rawValue)\n") }
                    connections.set(ai, viaAPI ? .api : .cli)
                }
                if env["CHESS_DUEL_MINIMISE"] != nil { game.window.miniaturize(nil) }
                do {
                    let result = try await game.web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
                    print(result ?? "nil", "\nmenus:", game.enabled.sorted { $0.key < $1.key }.map { "\($0.key)=\($0.value)" }.joined(separator: " "))
                } catch { print("FAILED", (error as NSError).userInfo) }
                if let file = env["CHESS_DUEL_SHOT"], let image = try? await game.web.takeSnapshot(configuration: nil),
                   let tiff = image.tiffRepresentation, let png = NSBitmapImageRep(data: tiff)?.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: file))
                }
                if let file = env["CHESS_DUEL_SETTINGS_SHOT"], let delegate = NSApp.delegate as? AppDelegate {
                    let window = delegate.debugSettings()
                    try? await Task.sleep(for: .seconds(5))
                    for ai in AI.allCases { print(ai.name, connections.client[ai] as Any, connections.key[ai] as Any) }
                    let view = window.contentView!.superview!
                    if let rep = view.bitmapImageRepForCachingDisplay(in: view.bounds) {
                        view.cacheDisplay(in: view.bounds, to: rep)
                        try? rep.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: file))
                    }
                }
                if viaAPI { for ai in AI.allCases { connections.remove(ai); print("key left in Keychain:", Keys.exists(ai)) } }
                fflush(stdout)
                NSApp.terminate(nil)
            }
        }
    }
}
#endif
