// swift make_icon.swift <out.iconset>
import AppKit
let out = CommandLine.arguments[1]
try! FileManager.default.createDirectory(atPath: out, withIntermediateDirectories: true)
func rgb(_ h: Int) -> NSColor { NSColor(srgbRed: CGFloat(h >> 16) / 255, green: CGFloat(h >> 8 & 255) / 255, blue: CGFloat(h & 255) / 255, alpha: 1) }
func knight(_ size: CGFloat, _ color: NSColor) -> NSAttributedString {
    NSAttributedString(string: "\u{265E}\u{FE0E}", attributes: [.font: NSFont(name: "Apple Symbols", size: size)!, .foregroundColor: color])
}
func draw(_ px: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                               hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let c = NSGraphicsContext.current!.cgContext
    c.scaleBy(x: CGFloat(px) / 1024, y: CGFloat(px) / 1024)
    let tile = NSRect(x: 100, y: 100, width: 824, height: 824)
    NSBezierPath(roundedRect: tile, xRadius: 185, yRadius: 185).addClip()
    rgb(0xdfe5dc).setFill(); NSRect(x: 100, y: 100, width: 412, height: 824).fill()
    rgb(0x2f5f4e).setFill(); NSRect(x: 512, y: 100, width: 412, height: 824).fill()
    // A dark knight facing a light one, mirrored across the middle.
    func place(_ color: NSColor, mirrored: Bool) {
        let s = knight(560, color), line = CTLineCreateWithAttributedString(s)
        let b = CTLineGetBoundsWithOptions(line, .useGlyphPathBounds)
        let scale = 330 / b.width
        c.saveGState()
        c.translateBy(x: mirrored ? 718 : 306, y: 512)
        c.scaleBy(x: mirrored ? -scale : scale, y: scale)
        c.textPosition = CGPoint(x: -b.midX, y: -b.midY)
        CTLineDraw(line, c)
        c.restoreGState()
    }
    place(rgb(0x18221e), mirrored: false)
    place(rgb(0xffffff), mirrored: true)
    return rep.representation(using: .png, properties: [:])!
}
for s in [16, 32, 128, 256, 512] {
    try! draw(s).write(to: URL(fileURLWithPath: "\(out)/icon_\(s)x\(s).png"))
    try! draw(s * 2).write(to: URL(fileURLWithPath: "\(out)/icon_\(s)x\(s)@2x.png"))
}
