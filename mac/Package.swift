// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ChessDuel",
    platforms: [.macOS(.v14)],
    targets: [.executableTarget(name: "ChessDuel", path: "Sources/ChessDuel")]
)
