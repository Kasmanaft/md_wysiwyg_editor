// Draws the app icon and writes it as an .icns file: swift app/icon.swift build/icon.icns
// A sheet with a heading mark and a few lines, and a cursor at the end of the last one.
import AppKit

/// The icon on Apple's grid: a rounded square of 824 points in the middle of 1024.
func draw(_ size: Int) -> Data {
    let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: size, pixelsHigh: size, bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)
    let c = NSGraphicsContext.current!.cgContext
    c.scaleBy(x: CGFloat(size) / 1024, y: CGFloat(size) / 1024)
    let small = size <= 32
    func colour(_ r: CGFloat, _ g: CGFloat, _ b: CGFloat, _ a: CGFloat = 1) -> CGColor { CGColor(red: r / 255, green: g / 255, blue: b / 255, alpha: a) }
    func shade(_ from: CGColor, _ to: CGColor) -> CGGradient { CGGradient(colorsSpace: CGColorSpaceCreateDeviceRGB(), colors: [from, to] as CFArray, locations: [0, 1])! }

    let tile = CGPath(roundedRect: CGRect(x: 100, y: 100, width: 824, height: 824), cornerWidth: 186, cornerHeight: 186, transform: nil)
    c.saveGState()
    c.setShadow(offset: CGSize(width: 0, height: -10 * CGFloat(size) / 1024), blur: 24 * CGFloat(size) / 1024, color: colour(0, 0, 0, 0.3))
    c.addPath(tile); c.setFillColor(colour(250, 249, 246)); c.fillPath()
    c.restoreGState()
    c.saveGState()
    c.addPath(tile); c.clip()
    c.drawLinearGradient(shade(colour(255, 255, 254), colour(236, 233, 226)), start: CGPoint(x: 512, y: 924), end: CGPoint(x: 512, y: 100), options: [])

    let ink = colour(46, 50, 58), quiet = colour(46, 50, 58, 0.28), accent = colour(214, 104, 62)
    func bar(_ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat, _ fill: CGColor) {
        c.addPath(CGPath(roundedRect: CGRect(x: x, y: y, width: w, height: h), cornerWidth: min(w, h) / 2, cornerHeight: min(w, h) / 2, transform: nil))
        c.setFillColor(fill); c.fillPath()
    }
    // The "#" of a heading, slightly slanted.
    c.saveGState()
    c.concatenate(CGAffineTransform(a: 1, b: 0, c: 0.14, d: 1, tx: small ? -70 : -82, ty: 0))
    let w: CGFloat = small ? 58 : 44
    if small {
        bar(330, 330, w, 400, ink); bar(520, 330, w, 400, ink)
        bar(240, 590, 430, w, ink); bar(240, 420, 430, w, ink)
    } else {
        bar(312, 516, w, 290, ink); bar(442, 516, w, 290, ink)
        bar(244, 700, 312, w, ink); bar(244, 582, 312, w, ink)
    }
    c.restoreGState()
    if small {
        bar(740, 330, 66, 400, accent)
    } else {
        bar(610, 640, 178, 44, quiet)
        bar(236, 402, 552, 40, quiet)
        bar(236, 300, 330, 40, quiet)
        bar(606, 256, 34, 128, accent)
    }
    c.restoreGState()
    NSGraphicsContext.restoreGraphicsState()
    return rep.representation(using: .png, properties: [:])!
}

let out = URL(fileURLWithPath: CommandLine.arguments[1])
let set = FileManager.default.temporaryDirectory.appendingPathComponent("\(UUID().uuidString).iconset")
try FileManager.default.createDirectory(at: set, withIntermediateDirectories: true)
for points in [16, 32, 128, 256, 512] {
    for scale in [1, 2] { try draw(points * scale).write(to: set.appendingPathComponent("icon_\(points)x\(points)\(scale == 2 ? "@2x" : "").png")) }
}
let tool = Process()
tool.executableURL = URL(fileURLWithPath: "/usr/bin/iconutil")
tool.arguments = ["-c", "icns", set.path, "-o", out.path]
try tool.run()
tool.waitUntilExit()
try FileManager.default.removeItem(at: set)
exit(tool.terminationStatus)
