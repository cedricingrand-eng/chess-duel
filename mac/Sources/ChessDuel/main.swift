import AppKit
import SwiftUI

final class AppDelegate: NSObject, NSApplicationDelegate, NSMenuItemValidation {
    private var game: GameWindow!
    private let connections = Connections()
    private var settings: NSWindow?

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenus()
        game = GameWindow(connections: connections)
        game.openSettings = { [weak self] in self?.showSettings() }
        connections.changed = { [weak self] in self?.game.settingsChanged() }
        game.window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        #if DEBUG
        SelfTest.start(game)
        #endif
    }
    func applicationWillTerminate(_ notification: Notification) { game?.cancelAll() }
    func applicationShouldTerminateAfterLastWindowClosed(_ app: NSApplication) -> Bool { true }
    func applicationDidBecomeActive(_ notification: Notification) { if settings?.isVisible == true { connections.check() } }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    @objc private func showSettings() {
        if settings == nil {
            let window = NSWindow(contentViewController: NSHostingController(rootView: SettingsView(connections: connections)))
            window.title = "AI Settings"
            window.styleMask = [.titled, .closable]
            window.isReleasedWhenClosed = false
            window.center()
            settings = window
        }
        connections.check()
        settings?.makeKeyAndOrderFront(nil)
    }
    #if DEBUG
    func debugSettings() -> NSWindow { showSettings(); return settings! }
    #endif

    @objc private func play(_ item: NSMenuItem) { game.menu(item.representedObject as! String) }
    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        guard let name = item.representedObject as? String, !["new", "games"].contains(name) else { return true }
        if name == "auto" { item.state = game?.enabled["autoOn"] == true ? .on : .off }
        if name == "judge" { item.state = game?.enabled["judgeOn"] == true ? .on : .off }
        return game?.enabled[name] ?? false
    }

    private func buildMenus() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let holder = NSMenuItem(), menu = NSMenu(title: title)
            items.forEach(menu.addItem); holder.submenu = menu; bar.addItem(holder)
            return menu
        }
        func game(_ title: String, _ name: String, _ key: String, _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: #selector(play(_:)), keyEquivalent: key)
            item.keyEquivalentModifierMask = mods; item.representedObject = name; item.target = self
            return item
        }
        func std(_ title: String, _ action: Selector, _ key: String = "", _ mods: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
            item.keyEquivalentModifierMask = mods
            return item
        }
        _ = menu("Chess Duel", [
            std("About Chess Duel", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
            { let i = std("AI Settings…", #selector(showSettings), ","); i.target = self; return i }(), .separator(),
            std("Hide Chess Duel", #selector(NSApplication.hide(_:)), "h"),
            std("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
            std("Show All", #selector(NSApplication.unhideAllApplications(_:))), .separator(),
            std("Quit Chess Duel", #selector(NSApplication.terminate(_:)), "q"),
        ])
        _ = menu("Game", [
            game("New Game…", "new", "n"), game("Finished Games…", "games", "g"), .separator(),
            game("Next Move", "next", "\r"), game("Auto-Play", "auto", "\r", [.command, .shift]), game("Stop Thinking", "stop", "."), game("Take Back", "undo", "z"), .separator(),
            game("Replay Game", "replay", "r"), game("Show Analysis", "judge", "e"), .separator(),
            game("Save Game as PGN…", "save", "s"),
        ])
        _ = menu("Edit", [
            std("Cut", #selector(NSText.cut(_:)), "x"), std("Copy", #selector(NSText.copy(_:)), "c"),
            std("Paste", #selector(NSText.paste(_:)), "v"), std("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        NSApp.windowsMenu = menu("Window", [
            std("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"), std("Zoom", #selector(NSWindow.performZoom(_:))),
            std("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control]), .separator(),
            std("Close", #selector(NSWindow.performClose(_:)), "w"),
        ])
        NSApp.mainMenu = bar
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(.regular)
app.run()
