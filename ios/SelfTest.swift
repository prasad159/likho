#if SELFTEST
import UIKit
import WebKit

// Simulator check: drives the ink layer with made-up Pencil samples and records what the notebook stored.
enum SelfTest {
    static var started = false
    static let docs = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
    static func note(_ name: String, _ v: Any) {
        let d = (try? JSONSerialization.data(withJSONObject: v, options: [.prettyPrinted, .sortedKeys, .fragmentsAllowed])) ?? Data("\(v)".utf8)
        try? d.write(to: docs.appendingPathComponent(name))
    }
    static func wave(_ x: CGFloat, _ y: CGFloat, _ n: Int, _ amp: CGFloat, alt: CGFloat = 1.2) -> [Sample] {
        var out: [Sample] = []
        for i in 0..<n {
            let t = CGFloat(i), py: CGFloat = y + sin(t * 0.09) * amp, f: CGFloat = 0.12 + 0.3 * abs(sin(t * 0.05))
            out.append(Sample(p: CGPoint(x: x + t * 1.4, y: py), force: f, altitude: alt))
        }
        return out
    }
    static func ring(_ x: CGFloat, _ y: CGFloat, _ r: CGFloat) -> [Sample] {
        var out: [Sample] = []
        for i in 0..<140 {
            let a: CGFloat = CGFloat(i) / 139 * 6.2
            out.append(Sample(p: CGPoint(x: x + r * cos(a), y: y + r * sin(a)), force: 0.25, altitude: 1.2))
        }
        return out
    }
    static func run(_ c: NotebookController) {
        guard !started else { return }; started = true
        Task { @MainActor in
            var r: [String: Any] = [:]
            @MainActor func js(_ s: String) async -> Any? { await withCheckedContinuation { k in c.call(s) { k.resume(returning: $0) } } }
            func nap(_ s: Double) async { try? await Task.sleep(nanoseconds: UInt64(s * 1e9)) }
            @MainActor func draw(_ p: [Sample], finish: Bool = true) async {
                c.ink.begin(p[0]); var i = 1
                while i < p.count { let e = min(p.count, i + 4); c.ink.move(Array(p[i..<e]), predicted: []); i = e; await nap(0.004) }
                if finish { c.ink.end([p.last!]); await nap(0.25) }
            }
            note("start.json", ["started": true]); await nap(1.5)
            r["env"] = await js("return JSON.stringify({secure:isSecureContext,mic:!!navigator.mediaDevices?.getUserMedia,rec:!!window.MediaRecorder,idb:!!window.indexedDB,native:document.documentElement.className,size:[innerWidth,innerHeight],top:getComputedStyle(document.querySelector('.side')).paddingTop})")
            _ = await js("const db=await import('./js/db.js'); const E=await import('./js/editor.js'); db.prefs.penKind='fountain'; const {d}=await likho.create({name:'Pencil test',cover:8},id=>[E.newPage(id,{t:'ruled',c:'white'})]); await likho.open(d); return 1")
            await nap(1)
            r["lowDelay"] = c.lowDelayOn; r["on"] = c.ink.state.on; r["accept"] = [c.ink.state.accepts(CGPoint(x: 500, y: 400)), c.ink.state.accepts(CGPoint(x: 500, y: 40))]
            let x: CGFloat = 170
            await draw(wave(x, 240, 330, 16))
            _ = await js("(await import('./js/db.js')).prefs.penKind='brush'; likho.editor.options(); return 1"); await nap(0.2)
            await draw(wave(x, 300, 330, 16))
            _ = await js("likho.editor.setTool('pencil'); return 1"); await nap(0.2)
            await draw(wave(x, 360, 200, 14)); await draw(wave(x + 320, 360, 110, 18, alt: 0.45))
            _ = await js("likho.editor.setTool('hl'); return 1"); await nap(0.2)
            await draw(wave(x, 302, 300, 2))
            // Hold for a shape
            _ = await js("(await import('./js/db.js')).prefs.penKind='ball'; likho.editor.setTool('pen'); return 1"); await nap(0.2)
            let circle = ring(330, 510, 70)
            await draw(circle, finish: false); await nap(0.9); c.ink.end([circle.last!]); await nap(0.4)
            // Fast separate strokes, like handwriting
            for k in 0..<12 { let w = wave(480 + CGFloat(k) * 16, 500, 22, 12); c.ink.begin(w[0]); c.ink.move(Array(w[1...]), predicted: []); await nap(0.02); c.ink.end([w.last!]); await nap(0.03) }
            await nap(0.6)
            r["items"] = await js("return JSON.stringify(likho.editor.pages[0].items.map(i=>[i.k,i.p.length/3,!!i.poly]))")
            r["leftover"] = c.ink.layer.sublayers?.count ?? 0
            let long = wave(x, 640, 420, 26), t0 = CACurrentMediaTime()
            c.ink.begin(long[0]); for i in stride(from: 1, to: 420, by: 4) { c.ink.move(Array(long[i..<min(420, i + 4)]), predicted: []) }
            r["msPerMove"] = (CACurrentMediaTime() - t0) * 1000 / 105
            note("mid.json", r); await nap(7) // a picture is taken here, with the stroke still live
            c.ink.end([long.last!]); await nap(0.5)
            c.doubleTap(); await nap(0.3); let a = await js("return likho.editor.tool"); let off = c.ink.state.on
            c.doubleTap(); await nap(0.3); r["doubleTap"] = [a ?? "", off, await js("return likho.editor.tool") ?? "", c.ink.state.on]
            r["pdf"] = await js("""
            const F=await import('./js/files.js'),X=await import('./js/pdf.js'),e=likho.editor; await e.save();
            const b=await F.exportPdf(e.doc,e.pages); const s=await X.readPdf('t',new Uint8Array(await b.arrayBuffer())); const c=await X.rasterPage('t',1,400).catch(e=>String(e));
            const z=await F.pack([e.doc],[]); return JSON.stringify({pdf:b.size,pages:s.length,raster:c.width||c,backup:z.size})
            """)
            r["saved"] = await js("const D=await import('./js/db.js'); return (await D.db.all('pages')).map(p=>p.items.length).join()")
            note("end.json", r)
        }
    }
}
#endif
