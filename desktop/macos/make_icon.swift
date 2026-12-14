import Cocoa

let outDir = CommandLine.arguments[1]
let sizes: [(String, Int)] = [
  ("icon_16x16.png", 16),
  ("icon_16x16@2x.png", 32),
  ("icon_32x32.png", 32),
  ("icon_32x32@2x.png", 64),
  ("icon_128x128.png", 128),
  ("icon_128x128@2x.png", 256),
  ("icon_256x256.png", 256),
  ("icon_256x256@2x.png", 512),
  ("icon_512x512.png", 512),
  ("icon_512x512@2x.png", 1024),
]

for (name, px) in sizes {
  let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: px,
    pixelsHigh: px,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: 0,
    bitsPerPixel: 0
  )!
  NSGraphicsContext.saveGraphicsState()
  NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

  let s = CGFloat(px)
  let pad = s * 0.08
  let rect = NSRect(x: pad, y: pad, width: s - pad * 2, height: s - pad * 2)
  let bgPath = NSBezierPath(roundedRect: rect, xRadius: s * 0.22, yRadius: s * 0.22)

  let gradient = NSGradient(
    starting: NSColor(calibratedRed: 0.145, green: 0.388, blue: 0.922, alpha: 1.0),
    ending: NSColor(calibratedRed: 0.063, green: 0.725, blue: 0.506, alpha: 1.0)
  )!
  gradient.draw(in: bgPath, angle: -45)

  // Envelope
  let envW = s * 0.56
  let envH = s * 0.38
  let envRect = NSRect(x: (s - envW) / 2, y: (s - envH) / 2, width: envW, height: envH)
  let envPath = NSBezierPath(roundedRect: envRect, xRadius: s * 0.05, yRadius: s * 0.05)
  NSColor.white.setStroke()
  envPath.lineWidth = max(1.2, s * 0.055)
  envPath.stroke()

  let flap = NSBezierPath()
  flap.move(to: NSPoint(x: envRect.minX + s * 0.03, y: envRect.maxY - s * 0.04))
  flap.line(to: NSPoint(x: s / 2, y: envRect.midY - s * 0.02))
  flap.line(to: NSPoint(x: envRect.maxX - s * 0.03, y: envRect.maxY - s * 0.04))
  flap.lineWidth = max(1.2, s * 0.055)
  flap.lineCapStyle = .round
  flap.lineJoinStyle = .round
  NSColor.white.setStroke()
  flap.stroke()

  NSGraphicsContext.restoreGraphicsState()

  let png = rep.representation(using: .png, properties: [:])!
  let url = URL(fileURLWithPath: outDir).appendingPathComponent(name)
  try! png.write(to: url)
}
