import AppKit
import Foundation

struct WordTiming: Codable {
    let word: String
    let start: Double
    let end: Double
}

struct RowItem: Codable {
    let label: String
    let value: String
}

struct VisualData: Codable {
    let theme: String?
    let badge: String?
    let value: Double?
    let subtitle: String?
    let rows: [RowItem]?
    let header: String?
    let startLabel: String?
    let target: Double?
    let rate: Double?
    let leftLabel: String?
    let leftValue: Double?
    let leftShort: String?
    let rightLabel: String?
    let rightValue: Double?
    let rightShort: String?
    let gapBadge: String?
    let pill: String?
    let body: String?
}

struct SceneSpec: Codable {
    let scene_index: Int
    let role: String
    let headline: String
    let component: String
    let data: VisualData?
    let start_sec: Double
    let duration_sec: Double
    let words: [WordTiming]
}

struct RenderPlan: Codable {
    let fps: Int
    let total_duration: Double
    let title: String
    let disclaimer: String
    let scenes: [SceneSpec]
}

let args = CommandLine.arguments
guard args.count >= 2 else {
    fputs("Usage: swift render_frames.swift <plan.json>\n", stderr)
    exit(1)
}

let planData = try Data(contentsOf: URL(fileURLWithPath: args[1]))
let plan = try JSONDecoder().decode(RenderPlan.self, from: planData)

let width = 1080
let height = 1920
let fps = plan.fps
let totalFrames = Int(ceil(plan.total_duration * Double(fps)))

func color(_ hex: UInt32, alpha: CGFloat = 1.0) -> NSColor {
    let r = CGFloat((hex >> 16) & 0xFF) / 255.0
    let g = CGFloat((hex >> 8) & 0xFF) / 255.0
    let b = CGFloat(hex & 0xFF) / 255.0
    return NSColor(red: r, green: g, blue: b, alpha: alpha)
}

func clamp(_ x: Double, _ lo: Double = 0.0, _ hi: Double = 1.0) -> Double {
    return min(hi, max(lo, x))
}

func easeOutCubic(_ t: Double) -> Double {
    let x = clamp(t)
    return 1.0 - pow(1.0 - x, 3.0)
}

func easeOutBack(_ t: Double) -> Double {
    let x = clamp(t)
    let c1 = 1.70158
    let c3 = c1 + 1.0
    return 1.0 + c3 * pow(x - 1.0, 3.0) + c1 * pow(x - 1.0, 2.0)
}

func formatIndian(_ value: Int) -> String {
    let s = String(abs(value))
    if s.count <= 3 { return (value < 0 ? "-" : "") + "₹" + s }
    let last3 = String(s.suffix(3))
    var rest = String(s.dropLast(3))
    var groups: [String] = []
    while rest.count > 2 {
        groups.insert(String(rest.suffix(2)), at: 0)
        rest = String(rest.dropLast(2))
    }
    if !rest.isEmpty { groups.insert(rest, at: 0) }
    return (value < 0 ? "-" : "") + "₹" + groups.joined(separator: ",") + "," + last3
}

func drawRoundedRect(_ rect: CGRect, radius: CGFloat, fill: NSColor, stroke: NSColor? = nil, lineWidth: CGFloat = 2) {
    let path = NSBezierPath(roundedRect: rect, xRadius: radius, yRadius: radius)
    fill.setFill()
    path.fill()
    if let stroke = stroke {
        stroke.setStroke()
        path.lineWidth = lineWidth
        path.stroke()
    }
}

func drawText(_ text: String, in rect: CGRect, font: NSFont, color: NSColor, align: NSTextAlignment = .left, lineSpacing: CGFloat = 6, shadow: Bool = false) {
    let para = NSMutableParagraphStyle()
    para.alignment = align
    para.lineSpacing = lineSpacing
    para.lineBreakMode = .byWordWrapping
    var attrs: [NSAttributedString.Key: Any] = [
        .font: font,
        .foregroundColor: color,
        .paragraphStyle: para
    ]
    if shadow {
        let sh = NSShadow()
        sh.shadowColor = NSColor(white: 0, alpha: 0.85)
        sh.shadowBlurRadius = 10
        sh.shadowOffset = NSSize(width: 0, height: -4)
        attrs[.shadow] = sh
    }
    (text as NSString).draw(in: rect, withAttributes: attrs)
}

func drawGlow(center: CGPoint, radius: CGFloat, hex: UInt32, alpha: CGFloat) {
    guard let grad = NSGradient(colorsAndLocations:
        (color(hex, alpha: alpha), 0.0),
        (color(hex, alpha: 0.0), 1.0)
    ) else { return }
    let rect = CGRect(x: center.x - radius, y: center.y - radius, width: radius * 2, height: radius * 2)
    grad.draw(in: NSBezierPath(ovalIn: rect), relativeCenterPosition: .zero)
}

func drawAnimatedVisual(component: String, data: VisualData?, area: CGRect, localT: Double, duration: Double) {
    let enter = easeOutCubic(localT / 0.45)
    let yOffset = CGFloat((1.0 - enter) * -50.0)
    let cardRect = area.offsetBy(dx: 0, dy: yOffset)

    drawRoundedRect(cardRect, radius: 40, fill: color(0x11192C, alpha: 0.92), stroke: color(0x2A3B5E), lineWidth: 2.5)

    let green = color(0x22C55E)
    let amber = color(0xF59E0B)
    let red = color(0xEF4444)
    let cyan = color(0x38BDF8)
    let muted = color(0x94A3B8)
    let white = color(0xF8FAFC)

    let isDanger = (data?.theme == "danger")
    let accentStroke = isDanger ? red : green
    let accentBg = isDanger ? color(0x3B1219) : color(0x143326)
    let accentText = isDanger ? color(0xFCA5A5) : color(0x86EFAC)

    switch component {
    case "big_stat":
        let targetVal = data?.value ?? 447156.0
        let countP = easeOutCubic((localT - 0.1) / min(1.8, duration * 0.55))
        let val = Int(round(targetVal * countP))
        let pulse = 1.0 + 0.025 * sin(localT * 6.0)

        let badge = CGRect(x: cardRect.midX - 280, y: cardRect.maxY - 120, width: 560, height: 56)
        drawRoundedRect(badge, radius: 28, fill: accentBg, stroke: accentStroke, lineWidth: 2)
        drawText(data?.badge ?? "QUIETLY LOST TO 1% FEE", in: CGRect(x: badge.minX, y: badge.minY + 10, width: badge.width, height: 38),
                 font: .systemFont(ofSize: 25, weight: .heavy), color: accentText, align: .center)

        let fontSize = CGFloat(108.0 * pulse)
        drawText(formatIndian(val), in: CGRect(x: cardRect.minX + 20, y: cardRect.midY - 50, width: cardRect.width - 40, height: 150),
                 font: .systemFont(ofSize: fontSize, weight: .black), color: white, align: .center, shadow: true)

        drawText(data?.subtitle ?? "0.2% vs 1.2% annual expense ratio · 15 years", in: CGRect(x: cardRect.minX + 50, y: cardRect.minY + 70, width: cardRect.width - 100, height: 80),
                 font: .systemFont(ofSize: 30, weight: .semibold), color: muted, align: .center)

    case "callout_card":
        let defaultRows = [
            RowItem(label: "Monthly SIP", value: "₹10,000 / mo"),
            RowItem(label: "Time Horizon", value: "15 Years"),
            RowItem(label: "Total Invested", value: "₹18,00,000")
        ]
        let items = data?.rows ?? defaultRows
        let rowColors = [cyan, white, green]
        let delays = [0.05, 0.45, 0.90]
        var y = cardRect.maxY - 175
        for (idx, item) in items.prefix(3).enumerated() {
            let delay = delays[idx]
            let valColor = rowColors[idx % rowColors.count]
            let p = easeOutBack((localT - delay) / 0.45)
            let slideX = CGFloat((1.0 - clamp((localT - delay) / 0.35)) * -120.0)
            let alpha = CGFloat(clamp((localT - delay) / 0.25))
            if alpha > 0.01 {
                let rowRect = CGRect(x: cardRect.minX + 48 + slideX, y: y, width: cardRect.width - 96, height: 126)
                drawRoundedRect(rowRect, radius: 24, fill: color(0x1B2742, alpha: alpha), stroke: color(0x334770, alpha: alpha), lineWidth: 2)
                drawText(item.label, in: CGRect(x: rowRect.minX + 34, y: rowRect.minY + 38, width: 340, height: 50),
                         font: .systemFont(ofSize: 32, weight: .semibold), color: muted.withAlphaComponent(alpha), align: .left)
                drawText(item.value, in: CGRect(x: rowRect.maxX - 420, y: rowRect.minY + 32, width: 386, height: 62),
                         font: .systemFont(ofSize: CGFloat(40.0 * min(1.04, max(0.8, p))), weight: .heavy), color: valColor.withAlphaComponent(alpha), align: .right)
            }
            y -= 154
        }

    case "line_growth":
        let targetVal = data?.target ?? 4950217.0
        let growthRate = data?.rate ?? 1.118
        let drawP = easeOutCubic((localT - 0.1) / min(2.4, duration * 0.65))
        let currentVal = Int(round(targetVal * drawP))
        let lineHex: UInt32 = isDanger ? 0xEF4444 : 0x22C55E
        let lineCol = isDanger ? red : green
        drawText(data?.header ?? "LOW FEE · 0.2% ER (11.8% NET)", in: CGRect(x: cardRect.minX + 48, y: cardRect.maxY - 90, width: cardRect.width - 96, height: 44),
                 font: .systemFont(ofSize: 28, weight: .heavy), color: lineCol, align: .left)

        let chart = CGRect(x: cardRect.minX + 64, y: cardRect.minY + 120, width: cardRect.width - 128, height: cardRect.height - 250)
        color(0x23314D).setStroke()
        for i in 0...4 {
            let gy = chart.minY + chart.height * CGFloat(i) / 4.0
            let line = NSBezierPath()
            line.move(to: CGPoint(x: chart.minX, y: gy))
            line.line(to: CGPoint(x: chart.maxX, y: gy))
            line.lineWidth = 1.5
            line.stroke()
        }

        let steps = 60
        let maxStep = max(1, Int(round(Double(steps) * drawP)))
        let path = NSBezierPath()
        let fillPath = NSBezierPath()
        fillPath.move(to: CGPoint(x: chart.minX, y: chart.minY))
        var lastPt = CGPoint(x: chart.minX, y: chart.minY)
        for s in 0...maxStep {
            let t = Double(s) / Double(steps)
            let yr = t * 15.0
            let norm = (pow(growthRate, yr) - 1.0) / (pow(growthRate, 15.0) - 1.0)
            let px = chart.minX + chart.width * CGFloat(t)
            let py = chart.minY + chart.height * CGFloat(norm) * 0.90
            lastPt = CGPoint(x: px, y: py)
            if s == 0 { path.move(to: lastPt) } else { path.line(to: lastPt) }
            fillPath.line(to: lastPt)
        }
        fillPath.line(to: CGPoint(x: lastPt.x, y: chart.minY))
        fillPath.close()
        color(lineHex, alpha: 0.22).setFill()
        fillPath.fill()
        lineCol.setStroke()
        path.lineWidth = 8
        path.lineCapStyle = .round
        path.lineJoinStyle = .round
        path.stroke()

        drawGlow(center: lastPt, radius: 34, hex: lineHex, alpha: 0.55)
        let dot = NSBezierPath(ovalIn: CGRect(x: lastPt.x - 12, y: lastPt.y - 12, width: 24, height: 24))
        white.setFill()
        dot.fill()

        drawText(data?.startLabel ?? "Year 1", in: CGRect(x: chart.minX, y: cardRect.minY + 46, width: 180, height: 42),
                 font: .systemFont(ofSize: 26, weight: .semibold), color: muted, align: .left)
        drawText(formatIndian(currentVal), in: CGRect(x: chart.maxX - 380, y: cardRect.minY + 42, width: 380, height: 50),
                 font: .systemFont(ofSize: 40, weight: .black), color: white, align: .right)

    case "bar_compare":
        let lVal = data?.leftValue ?? 4950217.0
        let rVal = data?.rightValue ?? 4503061.0
        let maxVal = max(lVal, rVal, 1.0)
        let lowP = easeOutCubic((localT - 0.05) / 0.9)
        let highP = easeOutCubic((localT - 0.45) / 1.0)

        drawText(data?.header ?? "SAME SIP · 15-YEAR CORPUS", in: CGRect(x: cardRect.minX + 48, y: cardRect.maxY - 90, width: cardRect.width - 96, height: 44),
                 font: .systemFont(ofSize: 28, weight: .heavy), color: muted, align: .left)

        let barArea = CGRect(x: cardRect.minX + 90, y: cardRect.minY + 110, width: cardRect.width - 180, height: cardRect.height - 260)
        let barW: CGFloat = 230
        let lowH = max(12, barArea.height * CGFloat(lVal / maxVal) * 0.90 * CGFloat(lowP))
        let highH = max(12, barArea.height * CGFloat(rVal / maxVal) * 0.90 * CGFloat(highP))

        let lowRect = CGRect(x: barArea.minX + 30, y: barArea.minY, width: barW, height: lowH)
        let highRect = CGRect(x: barArea.maxX - barW - 30, y: barArea.minY, width: barW, height: highH)

        let leftCol = isDanger ? cyan : amber
        let rightCol = isDanger ? red : green
        drawRoundedRect(lowRect, radius: 20, fill: leftCol)
        drawRoundedRect(highRect, radius: 20, fill: rightCol)

        drawText(data?.leftShort ?? "₹49.50L", in: CGRect(x: lowRect.minX - 25, y: lowRect.maxY + 14, width: barW + 50, height: 50),
                 font: .systemFont(ofSize: 36, weight: .black), color: leftCol, align: .center)
        if highP > 0.05 {
            drawText(data?.rightShort ?? "₹45.03L", in: CGRect(x: highRect.minX - 25, y: highRect.maxY + 14, width: barW + 50, height: 50),
                     font: .systemFont(ofSize: 36, weight: .black), color: white, align: .center)
        }
        drawText(data?.leftLabel ?? "0.2% Fee", in: CGRect(x: lowRect.minX - 25, y: cardRect.minY + 46, width: barW + 50, height: 44),
                 font: .systemFont(ofSize: 28, weight: .bold), color: muted, align: .center)
        drawText(data?.rightLabel ?? "1.2% Fee", in: CGRect(x: highRect.minX - 25, y: cardRect.minY + 46, width: barW + 50, height: 44),
                 font: .systemFont(ofSize: 28, weight: .bold), color: muted, align: .center)

        if localT > 1.3 {
            let badgeA = CGFloat(clamp((localT - 1.3) / 0.35))
            let gapPill = CGRect(x: cardRect.midX - 170, y: cardRect.maxY - 155, width: 340, height: 56)
            drawRoundedRect(gapPill, radius: 28, fill: accentBg.withAlphaComponent(badgeA), stroke: accentStroke.withAlphaComponent(badgeA), lineWidth: 2)
            drawText(data?.gapBadge ?? "-₹4.47L GAP", in: CGRect(x: gapPill.minX, y: gapPill.minY + 10, width: gapPill.width, height: 38),
                     font: .systemFont(ofSize: 26, weight: .black), color: accentText.withAlphaComponent(badgeA), align: .center)
        }

    default: // fee_drain / takeaway
        let pulse = 1.0 + 0.02 * sin(localT * 7.0)
        drawText(data?.header ?? "THE COMPOUNDING RULE", in: CGRect(x: cardRect.minX + 48, y: cardRect.maxY - 95, width: cardRect.width - 96, height: 44),
                 font: .systemFont(ofSize: 28, weight: .heavy), color: cyan, align: .center)

        let pill = CGRect(x: cardRect.minX + 74, y: cardRect.midY + 35, width: cardRect.width - 148, height: 118)
        drawRoundedRect(pill, radius: 28, fill: accentBg, stroke: accentStroke, lineWidth: 3)
        drawText(data?.pill ?? "- ₹4,47,156", in: CGRect(x: pill.minX + 20, y: pill.minY + 18, width: pill.width - 40, height: 82),
                 font: .systemFont(ofSize: CGFloat(62.0 * pulse), weight: .black), color: accentText, align: .center, shadow: true)

        drawText(data?.body ?? "Check the Expense Ratio FIRST.\n1% every year compounds against you.",
                 in: CGRect(x: cardRect.minX + 54, y: cardRect.minY + 70, width: cardRect.width - 108, height: 140),
                 font: .systemFont(ofSize: 34, weight: .bold), color: white, align: .center, lineSpacing: 12)
    }
}

func drawKineticCaptions(words: [WordTiming], localT: Double) {
    guard !words.isEmpty else { return }
    // Group into chunks of 3-4 words
    let chunkSize = 4
    var chunks: [[WordTiming]] = []
    var idx = 0
    while idx < words.count {
        let end = min(words.count, idx + chunkSize)
        chunks.append(Array(words[idx..<end]))
        idx = end
    }

    // Find active chunk
    var activeChunk = chunks[0]
    var activeWordIndex = 0
    for chunk in chunks {
        if let first = chunk.first, let last = chunk.last {
            if localT >= first.start - 0.05 && localT <= last.end + 0.35 {
                activeChunk = chunk
                break
            } else if localT > last.end {
                activeChunk = chunk
            }
        }
    }
    for (i, w) in activeChunk.enumerated() {
        if localT >= w.start - 0.04 {
            activeWordIndex = i
        }
    }

    // Build attributed string with active word highlighted in Warikoo Yellow
    let full = NSMutableAttributedString()
    let para = NSMutableParagraphStyle()
    para.alignment = .center
    para.lineSpacing = 10

    let shadow = NSShadow()
    shadow.shadowColor = NSColor(white: 0, alpha: 0.95)
    shadow.shadowBlurRadius = 12
    shadow.shadowOffset = NSSize(width: 0, height: -4)

    for (i, w) in activeChunk.enumerated() {
        let isActive = (i == activeWordIndex)
        let font = NSFont.systemFont(ofSize: isActive ? 64 : 56, weight: .black)
        let col = isActive ? color(0xFDE047) : color(0xFFFFFF)
        let piece = (i == 0 ? "" : " ") + w.word.uppercased()
        let attrs: [NSAttributedString.Key: Any] = [
            .font: font,
            .foregroundColor: col,
            .paragraphStyle: para,
            .shadow: shadow
        ]
        full.append(NSAttributedString(string: piece, attributes: attrs))
    }

    // Caption container in YouTube Shorts safe zone
    let capRect = CGRect(x: 64, y: 390, width: width - 128, height: 220)
    full.draw(in: capRect)
}

// Allocate reusable bitmap once
guard let rep = NSBitmapImageRep(
    bitmapDataPlanes: nil,
    pixelsWide: width,
    pixelsHigh: height,
    bitsPerSample: 8,
    samplesPerPixel: 4,
    hasAlpha: true,
    isPlanar: false,
    colorSpaceName: .deviceRGB,
    bytesPerRow: width * 4,
    bitsPerPixel: 32
), let rawPtr = rep.bitmapData else {
    fatalError("Could not allocate bitmap")
}

let byteCount = width * height * 4
let stdoutHandle = FileHandle.standardOutput

for frameIdx in 0..<totalFrames {
    let t = Double(frameIdx) / Double(fps)

    // Determine active scene
    var activeScene = plan.scenes[0]
    for s in plan.scenes {
        if t >= s.start_sec {
            activeScene = s
        }
    }
    let localT = max(0.0, t - activeScene.start_sec)
    let progress = clamp(t / plan.total_duration, 0.02, 1.0)

    autoreleasepool {
        NSGraphicsContext.saveGraphicsState()
        let ctx = NSGraphicsContext(bitmapImageRep: rep)!
        NSGraphicsContext.current = ctx

        // Deep dark gradient background
        let bgGrad = NSGradient(starting: color(0x090E1C), ending: color(0x040710))!
        bgGrad.draw(in: CGRect(x: 0, y: 0, width: width, height: height), angle: -90)

        // Subtle drifting ambient glow orbs (different mood per scene)
        let moodHex: UInt32 = {
            switch activeScene.component {
            case "big_stat", "fee_drain": return 0xEF4444
            case "line_growth": return 0x22C55E
            case "bar_compare": return 0xF59E0B
            default: return 0x38BDF8
            }
        }()
        let orbX = CGFloat(540.0 + 180.0 * sin(t * 0.7))
        let orbY = CGFloat(1250.0 + 120.0 * cos(t * 0.5))
        drawGlow(center: CGPoint(x: orbX, y: orbY), radius: 520, hex: moodHex, alpha: 0.16)
        drawGlow(center: CGPoint(x: CGFloat(width) - orbX, y: 500), radius: 420, hex: 0x38BDF8, alpha: 0.10)

        // Top progress bar
        let barBg = CGRect(x: 64, y: 1824, width: width - 128, height: 10)
        drawRoundedRect(barBg, radius: 5, fill: color(0x1E293B))
        let barFill = CGRect(x: 64, y: 1824, width: CGFloat(width - 128) * CGFloat(progress), height: 10)
        drawRoundedRect(barFill, radius: 5, fill: color(0xFDE047))

        // Role badge
        let roleLabel = activeScene.role.replacingOccurrences(of: "_", with: " ").uppercased()
        let pillRect = CGRect(x: 64, y: 1726, width: 280, height: 50)
        drawRoundedRect(pillRect, radius: 25, fill: color(0x172554), stroke: color(0x38BDF8), lineWidth: 2)
        drawText(roleLabel, in: CGRect(x: pillRect.minX, y: pillRect.minY + 8, width: pillRect.width, height: 34),
                 font: .systemFont(ofSize: 23, weight: .heavy), color: color(0x7DD3FC), align: .center)

        // Headline with crisp entrance
        let hEnter = easeOutCubic(localT / 0.30)
        let hY = CGFloat(1465.0 + (1.0 - hEnter) * 30.0)
        drawText(activeScene.headline, in: CGRect(x: CGFloat(64), y: hY, width: CGFloat(width - 128), height: CGFloat(220)),
                 font: .systemFont(ofSize: 78, weight: .black), color: color(0xF8FAFC, alpha: CGFloat(hEnter)), align: .left, lineSpacing: 6, shadow: true)

        // Animated Center Visual Card
        let visualArea = CGRect(x: 64, y: 720, width: width - 128, height: 660)
        drawAnimatedVisual(component: activeScene.component, data: activeScene.data, area: visualArea, localT: localT, duration: activeScene.duration_sec)

        // Warikoo-style Kinetic Word-by-Word Captions
        drawKineticCaptions(words: activeScene.words, localT: localT)

        // Subtle footer disclaimer
        drawText(plan.disclaimer, in: CGRect(x: 64, y: 245, width: width - 128, height: 60),
                 font: .systemFont(ofSize: 22, weight: .medium), color: color(0x64748B), align: .center)

        NSGraphicsContext.restoreGraphicsState()
    }

    let data = Data(bytesNoCopy: rawPtr, count: byteCount, deallocator: .none)
    stdoutHandle.write(data)
}
