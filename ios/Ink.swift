import UIKit

struct Sample { var p: CGPoint; var force: CGFloat; var altitude: CGFloat }

// What the page says about the current tool and where ink may go. Sizes are in screen points.
struct InkState {
    var on = false, kind = "ball", color = UIColor.black, width: CGFloat = 3, zoom: CGFloat = 1, gamma: CGFloat = 1, hold = true, dark = false
    var stage = CGRect.zero, pages: [CGRect] = [], holes: [CGRect] = []
    init() {}
    init(_ d: [String: Any]) {
        func n(_ k: String, _ v: CGFloat) -> CGFloat { (d[k] as? NSNumber).map { CGFloat(truncating: $0) } ?? v }
        func r(_ a: Any?) -> CGRect? { guard let q = a as? [NSNumber], q.count == 4 else { return nil }; return CGRect(x: q[0].doubleValue, y: q[1].doubleValue, width: q[2].doubleValue, height: q[3].doubleValue) }
        on = d["on"] as? Bool ?? false
        kind = d["kind"] as? String ?? "ball"
        color = UIColor(hex: d["color"] as? String ?? "#000000")
        width = n("width", 3); zoom = n("zoom", 1); gamma = max(0.1, n("gamma", 1))
        hold = d["hold"] as? Bool ?? true; dark = d["dark"] as? Bool ?? false
        stage = r(d["stage"]) ?? .zero
        pages = (d["pages"] as? [Any] ?? []).compactMap { r($0) }
        holes = (d["holes"] as? [Any] ?? []).compactMap { r($0) }
    }
    func accepts(_ p: CGPoint) -> Bool { on && stage.contains(p) && !holes.contains { $0.contains(p) } }
}

extension UIColor {
    convenience init(hex: String) {
        let v = UInt32(hex.dropFirst(), radix: 16) ?? 0
        self.init(red: CGFloat(v >> 16 & 255) / 255, green: CGFloat(v >> 8 & 255) / 255, blue: CGFloat(v & 255) / 255, alpha: 1)
    }
}

// MARK: - Pencil input

final class InkGesture: UIGestureRecognizer {
    weak var ink: InkView?
    private var active: UITouch?

    init() {
        super.init(target: nil, action: nil)
        allowedTouchTypes = [NSNumber(value: UITouch.TouchType.pencil.rawValue)]
        cancelsTouchesInView = true
        delaysTouchesBegan = false
        delaysTouchesEnded = false
    }
    override func canBePrevented(by g: UIGestureRecognizer) -> Bool { false }
    override func canPrevent(_ g: UIGestureRecognizer) -> Bool { true }

    private func sample(_ t: UITouch) -> Sample {
        Sample(p: t.preciseLocation(in: view), force: t.maximumPossibleForce > 0 ? t.force / t.maximumPossibleForce : 0.25, altitude: t.altitudeAngle)
    }
    override func touchesBegan(_ touches: Set<UITouch>, with e: UIEvent) {
        guard active == nil, let t = touches.first, let ink, ink.state.accepts(t.preciseLocation(in: view)) else {
            touches.forEach { ignore($0, for: e) }
            if active == nil { state = .failed }
            return
        }
        active = t
        state = .began
        ink.begin(sample(t))
    }
    override func touchesMoved(_ touches: Set<UITouch>, with e: UIEvent) {
        guard let t = active, touches.contains(t) else { return }
        state = .changed
        ink?.move((e.coalescedTouches(for: t) ?? [t]).map(sample), predicted: (e.predictedTouches(for: t) ?? []).map(sample))
    }
    override func touchesEnded(_ touches: Set<UITouch>, with e: UIEvent) {
        guard let t = active, touches.contains(t) else { return }
        active = nil
        ink?.end((e.coalescedTouches(for: t) ?? [t]).map(sample))
        state = .ended
    }
    override func touchesCancelled(_ touches: Set<UITouch>, with e: UIEvent) {
        guard let t = active, touches.contains(t) else { return }
        active = nil
        ink?.cancel()
        state = .cancelled
    }
    override func reset() { active = nil }
}

// MARK: - Live ink

final class InkView: UIView {
    var state = InkState()
    var send: ((String, [String: Any], ((Any?) -> Void)?) -> Void)?
    private(set) var stroke: LiveStroke?
    private var timer: Timer?, still = CGPoint.zero
    private enum Hold { case none, asking, shape }
    private var hold = Hold.none, endedAt: CGPoint?
    var drawing: Bool { stroke != nil }

    init() { super.init(frame: .zero); isUserInteractionEnabled = false; backgroundColor = .clear }
    required init?(coder: NSCoder) { fatalError() }

    private func quietly(_ f: () -> Void) { CATransaction.begin(); CATransaction.setDisableActions(true); f(); CATransaction.commit() }

    func begin(_ s: Sample) {
        if let old = stroke { discard(old) }
        let page = state.pages.first { $0.contains(s.p) } ?? state.pages.min { abs($0.midY - s.p.y) < abs($1.midY - s.p.y) } ?? state.stage
        let k = LiveStroke(state, clip: page.intersection(state.stage), scale: traitCollection.displayScale)
        stroke = k; hold = .none; endedAt = nil
        quietly { layer.addSublayer(k.root); k.add([s], predicted: []) }
        send?("window.nb.begin(x, y)", ["x": s.p.x, "y": s.p.y], nil)
        arm(s.p)
    }

    func move(_ list: [Sample], predicted: [Sample]) {
        guard let k = stroke, let last = list.last else { return }
        if hold == .shape { send?("window.nb.drag(x, y)", ["x": last.p.x, "y": last.p.y], nil); return }
        if hypot(last.p.x - still.x, last.p.y - still.y) > 3 { arm(last.p) }
        quietly { k.add(list, predicted: predicted) }
    }

    func end(_ list: [Sample]) {
        timer?.invalidate()
        guard let k = stroke else { return }
        stroke = nil
        let at = list.last?.p ?? .zero
        switch hold {
        case .shape: send?("window.nb.drop(x, y)", ["x": at.x, "y": at.y], nil)
        case .asking: endedAt = at; quietly { k.add(list, predicted: []) }
        case .none:
            quietly { k.add(list, predicted: []) }
            commit(k)
        }
    }

    func cancel() { timer?.invalidate(); if let k = stroke { stroke = nil; discard(k) }; hold = .none; send?("window.nb.cancel()", [:], nil) }
    func reset() { timer?.invalidate(); stroke = nil; hold = .none; state = InkState(); layer.sublayers?.forEach { $0.removeFromSuperlayer() } }
    private func discard(_ k: LiveStroke) { quietly { k.root.removeFromSuperlayer() } }

    // Hands the finished stroke to the page. The native copy stays until the page has drawn its own.
    private func commit(_ k: LiveStroke) {
        var gone = false
        let drop = { [weak self] in if !gone { gone = true; self?.discard(k) } }
        send?("return await window.nb.stroke(s)", ["s": k.flat]) { _ in
            if k.see { drop() } else { DispatchQueue.main.asyncAfter(deadline: .now() + 0.03) { drop() } }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2) { drop() }
    }

    // Holding the Pencil still at the end of a stroke asks the page to tidy it into a shape.
    private func arm(_ p: CGPoint) {
        still = p
        timer?.invalidate()
        guard state.hold else { return }
        timer = Timer.scheduledTimer(withTimeInterval: 0.52, repeats: false) { [weak self] _ in
            guard let self, let k = self.stroke, self.hold == .none, k.raw.count > 9 else { return }
            self.hold = .asking
            self.send?("return window.nb.hold(s)", ["s": k.flat]) { r in
                let yes = r as? Bool ?? false
                if yes { self.discard(k) }
                if let at = self.endedAt {
                    self.endedAt = nil; self.hold = .none
                    if yes { self.send?("window.nb.drop(x, y)", ["x": at.x, "y": at.y], nil) } else { self.commit(k) }
                } else if self.stroke === k { self.hold = yes ? .shape : .none }
            }
        }
    }
}

// One stroke being written. Finished stretches are frozen into their own layers, so only the tip is redrawn.
final class LiveStroke {
    let root = CALayer()
    private(set) var raw: [Sample] = []
    let see: Bool // see-through ink (highlighter)
    private struct Pt { var x, y, r: CGFloat; var p: CGPoint { CGPoint(x: x, y: y) } }
    private var pts: [Pt] = [], frozen = 0, pressure: CGFloat?
    private let s: InkState, scale: CGFloat, tip: CAShapeLayer, fill: CGColor

    var flat: [Double] { raw.flatMap { [Double($0.p.x), Double($0.p.y), Double($0.force), Double($0.altitude)] } }

    init(_ state: InkState, clip: CGRect, scale: CGFloat) {
        s = state; self.scale = scale; see = state.kind == "hl"
        fill = state.kind == "pencil" ? UIColor(patternImage: Self.grain(state.color, state.zoom)).cgColor : state.color.cgColor
        tip = CAShapeLayer()
        root.frame = clip; root.bounds.origin = clip.origin; root.masksToBounds = true
        root.opacity = see ? (state.dark ? 0.38 : 0.62) : 1
        style(tip); root.addSublayer(tip)
    }
    private func style(_ l: CAShapeLayer) {
        l.contentsScale = scale
        if see { l.fillColor = nil; l.strokeColor = s.color.cgColor; l.lineWidth = s.width; l.lineCap = .butt; l.lineJoin = .round } else { l.fillColor = fill; l.fillRule = .nonZero }
    }

    // Same pressure and tilt rules as the notebook page (radius() in js/editor.js).
    private func radius(_ q: Sample) -> CGFloat {
        let w = s.width / 2
        if s.kind == "ball" || see { return w }
        let f = pow(min(1, max(0.03, q.force)), 1 / s.gamma), pr = pressure.map { $0 + (f - $0) * 0.35 } ?? f
        pressure = pr
        let lean = min(1, max(0, (0.95 - q.altitude) / 0.6))
        switch s.kind {
        case "pencil": return w * (0.5 + 0.9 * pr) * (1 + 6 * lean)
        case "brush": return w * (0.18 + 2.5 * pow(pr, 1.35)) * (1 + 0.7 * lean)
        default: return w * (0.34 + 1.45 * pr)
        }
    }

    func add(_ list: [Sample], predicted: [Sample]) {
        for q in list {
            if let l = raw.last, hypot(q.p.x - l.p.x, q.p.y - l.p.y) < 0.5 { continue }
            raw.append(q); append(q.p, radius(q))
        }
        guard !pts.isEmpty else { return }
        let real = pts, pr = pressure
        for q in predicted { append(q.p, real.last!.r) }
        if see { tip.path = centre() } else {
            if real.count - frozen > 34 {
                let to = real.count - 8, l = CAShapeLayer()
                style(l); l.path = outline(frozen, to, end: false); root.insertSublayer(l, below: tip); frozen = to
            }
            tip.path = outline(frozen, pts.count - 1, end: true)
        }
        pts = real; pressure = pr
    }
    private func append(_ p: CGPoint, _ r: CGFloat) {
        guard let l = pts.last, s.kind != "ball", !see else { pts.append(Pt(x: p.x, y: p.y, r: r)); return }
        pts.append(Pt(x: l.x + (p.x - l.x) * 0.745, y: l.y + (p.y - l.y) * 0.745, r: r))
    }
    private func mid(_ a: Pt, _ b: Pt) -> Pt { Pt(x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, r: (a.r + b.r) / 2) }

    private func centre() -> CGPath {
        let c = CGMutablePath(); c.move(to: pts[0].p)
        if pts.count > 2 { for i in 1..<(pts.count - 1) { c.addQuadCurve(to: mid(pts[i], pts[i + 1]).p, control: pts[i].p) } }
        c.addLine(to: pts.last!.p); return c
    }

    // The union of round dots joined by bands. All pieces wind the same way, so overlaps never cut holes.
    private func outline(_ from: Int, _ to: Int, end: Bool) -> CGPath {
        let c = CGMutablePath(); var at = from == 0 ? pts[0] : mid(pts[from], pts[from + 1])
        dot(c, at)
        func line(_ b: Pt) { band(c, at, b); dot(c, b); at = b }
        if from + 1 < to || (!end && from + 1 <= to) {
            if from == 0 { line(mid(pts[0], pts[1])) }
            for i in (from + 1)...(end ? to - 1 : to) {
                let a = at, k = pts[i], b = mid(pts[i], pts[i + 1])
                let n = min(16, max(1, Int(hypot(b.x - a.x, b.y - a.y) / 2.5)))
                for j in 1...n {
                    let t = CGFloat(j) / CGFloat(n), u = 1 - t
                    line(Pt(x: u * u * a.x + 2 * u * t * k.x + t * t * b.x, y: u * u * a.y + 2 * u * t * k.y + t * t * b.y, r: u * u * a.r + 2 * u * t * k.r + t * t * b.r))
                }
            }
        }
        if end, to > 0 { line(pts[to]) }
        return c
    }
    private func dot(_ c: CGMutablePath, _ a: Pt) {
        c.move(to: CGPoint(x: a.x + a.r, y: a.y)); c.addArc(center: a.p, radius: a.r, startAngle: 0, endAngle: 2 * .pi, clockwise: false); c.closeSubpath()
    }
    private func band(_ c: CGMutablePath, _ a: Pt, _ b: Pt) {
        let dx = b.x - a.x, dy = b.y - a.y, l = hypot(dx, dy); guard l > 0.01 else { return }
        let nx = -dy / l, ny = dx / l
        c.move(to: CGPoint(x: a.x - nx * a.r, y: a.y - ny * a.r)); c.addLine(to: CGPoint(x: b.x - nx * b.r, y: b.y - ny * b.r))
        c.addLine(to: CGPoint(x: b.x + nx * b.r, y: b.y + ny * b.r)); c.addLine(to: CGPoint(x: a.x + nx * a.r, y: a.y + ny * a.r)); c.closeSubpath()
    }

    private static func grain(_ color: UIColor, _ zoom: CGFloat) -> UIImage {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0; color.getRed(&r, green: &g, blue: &b, alpha: &a)
        let n = 128; var px = [UInt8](repeating: 0, count: n * n * 4), seed = 7
        for i in 0..<(n * n) {
            seed = (seed * 16807) % 2147483647
            let al = CGFloat(50 + seed % 160) / 255
            px[i * 4] = UInt8(r * al * 255); px[i * 4 + 1] = UInt8(g * al * 255); px[i * 4 + 2] = UInt8(b * al * 255); px[i * 4 + 3] = UInt8(al * 255)
        }
        let img = CGImage(width: n, height: n, bitsPerComponent: 8, bitsPerPixel: 32, bytesPerRow: n * 4, space: CGColorSpace(name: CGColorSpace.sRGB)!, bitmapInfo: CGBitmapInfo(rawValue: CGImageAlphaInfo.premultipliedLast.rawValue), provider: CGDataProvider(data: Data(px) as CFData)!, decode: nil, shouldInterpolate: false, intent: .defaultIntent)!
        return UIImage(cgImage: img, scale: 2 / max(0.05, zoom), orientation: .up)
    }
}
