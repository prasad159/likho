import SwiftUI
import UIKit
import WebKit

// Notebook for iPad: the notebook itself is the bundled web app; Pencil ink is drawn natively on top of it.
@main
struct NotebookApp: App {
    var body: some Scene {
        WindowGroup { Host().ignoresSafeArea() }
    }
}

struct Host: UIViewControllerRepresentable {
    func makeUIViewController(context: Context) -> NotebookController { NotebookController() }
    func updateUIViewController(_ c: NotebookController, context: Context) {}
}

final class NotebookController: UIViewController {
    var web: WKWebView!
    let ink = InkView()
    let pencil = InkGesture()
    private var updates: UIUpdateLink?
    private var saving: [String: FileHandle] = [:]
    private let shell = UIColor { $0.userInterfaceStyle == .dark ? UIColor(red: 0.149, green: 0.094, blue: 0.082, alpha: 1) : UIColor(red: 1, green: 0.98, blue: 0.973, alpha: 1) }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = shell
        let c = WKWebViewConfiguration()
        c.setURLSchemeHandler(BundleFiles(), forURLScheme: "notebook")
        c.allowsInlineMediaPlayback = true
        c.mediaTypesRequiringUserActionForPlayback = []
        c.userContentController.add(Weak(self), name: "nb")
        c.userContentController.addScriptMessageHandler(Weak(self), contentWorld: .page, name: "nbSave")
        web = WKWebView(frame: view.bounds, configuration: c)
        web.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        web.isOpaque = false
        web.backgroundColor = shell
        web.scrollView.isScrollEnabled = false
        web.scrollView.bounces = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        web.uiDelegate = self
        web.navigationDelegate = self
        view.addSubview(web)

        ink.frame = view.bounds
        ink.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        view.addSubview(ink)
        ink.send = { [weak self] js, args, done in self?.call(js, args, done) }

        // The recogniser takes a Pencil touch before the web page sees it. Fingers go straight to the page.
        pencil.ink = ink
        web.addGestureRecognizer(pencil)
        let tap = UIPencilInteraction()
        tap.delegate = self
        view.addInteraction(tap)

        web.load(URLRequest(url: URL(string: "notebook://app/index.html")!))
    }

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        if updates == nil { lowDelay() }
    }

    // Asks iPadOS to deliver Pencil events late in the frame and show the ink in that same frame.
    // If this ever closes the app, the mark left behind makes the next launch skip it.
    private func lowDelay() {
        let mark = "lowDelayFailed", d = UserDefaults.standard
        let how = ProcessInfo.processInfo.environment["NB_LINK"] ?? "action"
        guard !d.bool(forKey: mark) || ProcessInfo.processInfo.environment["NB_LINK"] != nil else { return }
        d.set(true, forKey: mark); d.synchronize()
        let link = UIUpdateLink(view: ink)
        if how != "bare" { link.addAction { _, _ in } }
        if how == "continuous" { link.requiresContinuousUpdates = false }
        link.wantsLowLatencyEventDispatch = true
        link.wantsImmediatePresentation = true
        link.isEnabled = true
        updates = link
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { d.set(false, forKey: mark) }
    }
    var lowDelayOn: Bool { updates?.isEnabled ?? false }

    func call(_ js: String, _ args: [String: Any] = [:], _ done: ((Any?) -> Void)? = nil) {
        web.callAsyncJavaScript(js, arguments: args, in: nil, in: .page) { r in
            switch r {
            case .success(let v): done?(v)
            case .failure(let e): NSLog("Notebook script: %@", String(describing: e)); done?(nil)
            }
        }
    }
}

// MARK: - Pencil double-tap

extension NotebookController: UIPencilInteractionDelegate {
    func pencilInteraction(_ i: UIPencilInteraction, didReceiveTap tap: UIPencilInteraction.Tap) { doubleTap() }
    func doubleTap() {
        guard !ink.drawing else { return }
        call("window.nb?.tap()")
    }
}

// MARK: - Page messages, files, microphone

extension NotebookController: WKScriptMessageHandler, WKScriptMessageHandlerWithReply, WKUIDelegate, WKNavigationDelegate {
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) {
        if let d = m.body as? [String: Any] { ink.state = InkState(d) }
    }

    // Receives an exported file in pieces, then opens the share sheet (Save to Files, AirDrop and so on).
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler reply: @escaping (Any?, String?) -> Void) {
        guard let d = m.body as? [String: Any], let id = d["id"] as? String, let name = d["name"] as? String else { return reply(nil, "Bad request") }
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent(UUID(uuidString: id)?.uuidString ?? "file")
        let url = dir.appendingPathComponent(name.replacingOccurrences(of: "/", with: " "))
        do {
            if saving[id] == nil {
                try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
                FileManager.default.createFile(atPath: url.path, contents: nil)
                saving[id] = try FileHandle(forWritingTo: url)
            }
            if let s = d["data"] as? String, let bytes = Data(base64Encoded: s) { try saving[id]?.write(contentsOf: bytes) }
            guard d["done"] as? Bool == true else { return reply(true, nil) }
            try saving.removeValue(forKey: id)?.close()
        } catch { saving[id] = nil; return reply(nil, error.localizedDescription) }
        let sheet = UIActivityViewController(activityItems: [url], applicationActivities: nil)
        sheet.popoverPresentationController?.sourceView = view
        sheet.popoverPresentationController?.sourceRect = CGRect(x: view.bounds.midX, y: view.bounds.midY, width: 1, height: 1)
        sheet.popoverPresentationController?.permittedArrowDirections = []
        sheet.completionWithItemsHandler = { _, ok, _, _ in try? FileManager.default.removeItem(at: dir); reply(ok, nil) }
        present(sheet, animated: true)
    }

    func webView(_ w: WKWebView, requestMediaCapturePermissionFor o: WKSecurityOrigin, initiatedByFrame f: WKFrameInfo, type: WKMediaCaptureType, decisionHandler d: @escaping (WKPermissionDecision) -> Void) { d(.grant) }
    func webViewWebContentProcessDidTerminate(_ w: WKWebView) { ink.reset(); w.reload() }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        #if SELFTEST
        SelfTest.run(self)
        #endif
    }
}

// The content controller keeps its handlers alive, so it gets a weak link back.
final class Weak: NSObject, WKScriptMessageHandler, WKScriptMessageHandlerWithReply {
    weak var to: NotebookController?
    init(_ t: NotebookController) { to = t }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage) { to?.userContentController(c, didReceive: m) }
    func userContentController(_ c: WKUserContentController, didReceive m: WKScriptMessage, replyHandler r: @escaping (Any?, String?) -> Void) {
        if let to { to.userContentController(c, didReceive: m, replyHandler: r) } else { r(nil, "Closed") }
    }
}

// Serves the web app from inside the app, so it always works offline.
final class BundleFiles: NSObject, WKURLSchemeHandler {
    static let types = ["html": "text/html", "js": "text/javascript", "css": "text/css", "png": "image/png", "wasm": "application/wasm", "webmanifest": "application/manifest+json"]
    func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
        let url = t.request.url!, root = Bundle.main.bundleURL.appendingPathComponent("web").standardizedFileURL
        let file = root.appendingPathComponent(url.path).standardizedFileURL
        guard file.path.hasPrefix(root.path + "/"), let data = try? Data(contentsOf: file) else {
            t.didReceive(HTTPURLResponse(url: url, statusCode: 404, httpVersion: "HTTP/1.1", headerFields: nil)!); t.didFinish(); return
        }
        let type = Self.types[file.pathExtension] ?? "application/octet-stream"
        t.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1", headerFields: ["Content-Type": type, "Content-Length": String(data.count), "Cache-Control": "no-cache"])!)
        t.didReceive(data); t.didFinish()
    }
    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {}
}
