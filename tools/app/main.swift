// Satte Bazz.app. Opening it starts the game (tools/start.ts) in the background, quitting it ends the game.
// Everything about the game itself is on the page in the browser. This window only says whether the game is running.
import Cocoa

struct Info: Decodable { struct Link: Decodable { let step: String; let url: String?; let until: Double? }; let run: String; let online: Int?; let link: Link? }
struct Here: Decodable { let pid: Int32; let port: Int }

func rgb(_ hex: Int) -> NSColor { NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255, blue: CGFloat(hex & 255) / 255, alpha: 1) }

/** The same buttons as on the page. */
final class Button: NSButton {
    var gold = false { didSet { needsDisplay = true } }
    override var title: String { didSet { invalidateIntrinsicContentSize(); needsDisplay = true } }
    private func words(_ a: CGFloat) -> NSAttributedString { NSAttributedString(string: title, attributes: [.font: NSFont.systemFont(ofSize: 14, weight: .medium), .foregroundColor: rgb(gold ? 0x1C1504 : 0xF1F0EC).withAlphaComponent(a)]) }
    override var intrinsicContentSize: NSSize { NSSize(width: ceil(words(1).size().width) + 36, height: 38) }
    override func draw(_ r: NSRect) {
        rgb(gold ? 0xE9B949 : 0x262B33).withAlphaComponent(!isEnabled ? 0.35 : isHighlighted ? 0.75 : 1).setFill(); NSBezierPath(roundedRect: bounds, xRadius: 11, yRadius: 11).fill()
        let w = words(isEnabled ? 1 : 0.6), z = w.size(); w.draw(at: NSPoint(x: (bounds.width - z.width) / 2, y: (bounds.height - z.height) / 2))
    }
    override func drawFocusRingMask() { NSBezierPath(roundedRect: bounds, xRadius: 11, yRadius: 11).fill() }
}

final class App: NSObject, NSApplicationDelegate {
    let folder: URL = {
        let beside = Bundle.main.bundleURL.deletingLastPathComponent(), built = URL(fileURLWithPath: Bundle.main.object(forInfoDictionaryKey: "GameFolder") as? String ?? "/")
        return [beside, built].first { FileManager.default.fileExists(atPath: $0.appendingPathComponent("tools/start.ts").path) } ?? beside
    }()
    var data: URL { folder.appendingPathComponent("data") }
    var log: URL { data.appendingPathComponent("log.txt") }
    let home = FileManager.default.homeDirectoryForCurrentUser

    var game: Process?, port = 0, ending = false, opened = false, info: Info?, clock: Timer?
    var window: NSWindow!
    let head = NSTextField(labelWithString: "Starting the game"), text = NSTextField(wrappingLabelWithString: " ")
    lazy var openIt: Button = button("Open the game", #selector(openGame))
    lazy var copyIt: Button = button("Copy the link", #selector(copyLink))
    func button(_ t: String, _ s: Selector) -> Button { let b = Button(frame: .zero); b.title = t; b.target = self; b.action = s; b.isBordered = false; return b }

    // ------------------------------------------------------------ start

    func applicationDidFinishLaunching(_ n: Notification) {
        menu(); makeWindow(); show("Starting the game", "One moment.")
        // Somebody has started it already, for example in a terminal: then only the page is opened.
        ask(5252) { i in if i != nil { self.port = 5252; self.openGame(); NSApp.terminate(nil) } else { DispatchQueue.global().async { self.begin() } } }
    }

    /** Runs beside the window, because the first look into the folder may wait for macOS to ask you. */
    func begin() {
        let late = DispatchWorkItem { self.show("macOS asks for permission", "Click Allow, so the app can open the folder of the game.") }
        DispatchQueue.main.asyncAfter(deadline: .now() + 2, execute: late)
        let start = folder.appendingPathComponent("tools/start.ts"), readable = (try? Data(contentsOf: start)) != nil
        late.cancel()
        guard FileManager.default.fileExists(atPath: start.path) else { return stuck("The game was not found", "Satte Bazz has to stay in the folder of the game. Put it back next to README.md.") }
        guard readable else { return stuck("The app may not open its folder", "Open the settings, find Satte Bazz under Files & Folders, and switch it on. Then start the app again.", "Open Settings", "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders") }
        guard let node = findNode() else { return stuck("The game needs Node.js", "It is free. Install it, then start the game again.", "Get Node.js", "https://nodejs.org") }
        try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        FileManager.default.createFile(atPath: log.path, contents: nil)
        if !FileManager.default.fileExists(atPath: folder.appendingPathComponent("node_modules").path) {
            show("Getting the game ready", "Only the first time. This needs internet.")
            let npm = node.deletingLastPathComponent().appendingPathComponent("npm"), p = program(npm, ["install", "--ignore-scripts", "--no-fund", "--no-audit"], node)
            do { try p.run() } catch { return stuck("The game could not be prepared", error.localizedDescription) }
            p.waitUntilExit()
            if p.terminationStatus != 0 { return stuck("The game could not be prepared", "Is there internet? " + tail()) }
        }
        let p = program(node, ["tools/start.ts"], node)
        p.terminationHandler = { p in DispatchQueue.main.async { self.ended(p.terminationStatus) } }
        DispatchQueue.main.async {
            if self.ending { return }
            do { try p.run(); self.game = p; self.clock = Timer.scheduledTimer(withTimeInterval: 0.4, repeats: true) { _ in self.look() } } catch { self.stuck("The game could not be started", error.localizedDescription) }
        }
    }

    func program(_ what: URL, _ args: [String], _ node: URL) -> Process {
        let p = Process(), out = try? FileHandle(forWritingTo: log); _ = try? out?.seekToEnd()
        var env = ProcessInfo.processInfo.environment
        env["SATTE_APP"] = "1"; env["PATH"] = [node.deletingLastPathComponent().path, env["PATH"] ?? "/usr/bin:/bin:/usr/sbin:/sbin", "/usr/local/bin", "/opt/homebrew/bin"].joined(separator: ":")
        p.executableURL = what; p.arguments = args; p.currentDirectoryURL = folder; p.environment = env; p.standardInput = FileHandle.nullDevice; p.standardOutput = out ?? FileHandle.nullDevice; p.standardError = out ?? FileHandle.nullDevice
        return p
    }

    func findNode() -> URL? {
        let fm = FileManager.default, h = home.path
        var list = ["/usr/local/bin/node", "/opt/homebrew/bin/node", "/opt/local/bin/node", "\(h)/.volta/bin/node", "\(h)/.local/bin/node", "\(h)/.local/share/mise/shims/node", "\(h)/.asdf/shims/node"]
        for dir in ["\(h)/.nvm/versions/node", "\(h)/.local/share/fnm/node-versions", "\(h)/Library/Application Support/fnm/node-versions"] {
            for v in ((try? fm.contentsOfDirectory(atPath: dir)) ?? []).sorted(by: { $0.compare($1, options: .numeric) == .orderedDescending }) { list += ["\(dir)/\(v)/bin/node", "\(dir)/\(v)/installation/bin/node"] }
        }
        return list.first { fm.isExecutableFile(atPath: $0) }.map { URL(fileURLWithPath: $0) }
    }

    // ------------------------------------------------------------ while it is running

    func look() {
        if port == 0, let d = try? Data(contentsOf: data.appendingPathComponent("running.json")), let h = try? JSONDecoder().decode(Here.self, from: d), h.pid == game?.processIdentifier { port = h.port }
        guard port != 0 else { return }
        ask(port) { i in
            guard let i = i, !self.ending else { return }
            self.info = i
            if !self.opened { self.opened = true; self.openGame(); self.clock?.invalidate(); self.clock = Timer.scheduledTimer(withTimeInterval: 2, repeats: true) { _ in self.look() } }
            let n = i.online ?? 0, on = i.link?.step == "on"
            self.show("The game is running", (n == 0 ? "Nobody is at a table." : n == 1 ? "One person is at a table." : "\(n) people are at a table.") + (on ? " The link for friends is on." : i.link?.step == "fail" ? (i.link?.until.map { " The link for friends opens at \(self.clock($0))." } ?? " The link for friends is not open yet, the game keeps trying.") : ""))
            self.openIt.isEnabled = true; self.copyIt.isHidden = !on; self.picture()
        }
    }

    /** The next full minute, the way this Mac writes the time. */
    func clock(_ ms: Double) -> String { let f = DateFormatter(); f.dateStyle = .none; f.timeStyle = .short; return f.string(from: Date(timeIntervalSince1970: (ms / 60_000).rounded(.up) * 60)) }

    func ask(_ port: Int, _ done: @escaping (Info?) -> Void) {
        var r = URLRequest(url: URL(string: "http://127.0.0.1:\(port)/api/info")!, cachePolicy: .reloadIgnoringLocalAndRemoteCacheData, timeoutInterval: 1.5); r.setValue("no-cache", forHTTPHeaderField: "Cache-Control")
        URLSession.shared.dataTask(with: r) { d, _, _ in let i = d.flatMap { try? JSONDecoder().decode(Info.self, from: $0) }; DispatchQueue.main.async { done(i) } }.resume()
    }

    @objc func openGame() { if port != 0, ProcessInfo.processInfo.environment["NO_OPEN"] == nil { NSWorkspace.shared.open(URL(string: "http://localhost:\(port)")!) } }
    @objc func copyLink() {
        guard let u = info?.link?.url else { return }
        NSPasteboard.general.clearContents(); NSPasteboard.general.setString(u, forType: .string)
        copyIt.title = "Copied"; DispatchQueue.main.asyncAfter(deadline: .now() + 1.5) { self.copyIt.title = "Copy the link" }
    }
    @objc func showLog() { NSWorkspace.shared.open(log) }
    func applicationShouldHandleReopen(_ a: NSApplication, hasVisibleWindows: Bool) -> Bool { window.makeKeyAndOrderFront(nil); return false }
    func applicationShouldTerminateAfterLastWindowClosed(_ a: NSApplication) -> Bool { false }

    // ------------------------------------------------------------ end

    func applicationShouldTerminate(_ a: NSApplication) -> NSApplication.TerminateReply {
        guard let g = game, g.isRunning else { return .terminateNow }
        if ending { return .terminateLater }
        // You alone are one person: that needs no question.
        if let n = info?.online, n > 1 {
            let q = NSAlert(); q.messageText = "End the game for everyone?"; q.informativeText = "\(n) people are at a table. Seats and chips are saved, you can go on another time."; q.addButton(withTitle: "Keep playing"); q.addButton(withTitle: "End the game")
            NSApp.activate(ignoringOtherApps: true); if q.runModal() == .alertFirstButtonReturn { return .terminateCancel }
        }
        ending = true; clock?.invalidate(); show("Closing the game", "Seats and chips are saved."); g.terminate()
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) { if g.isRunning { kill(g.processIdentifier, SIGKILL) } }
        return .terminateLater
    }

    func ended(_ code: Int32) {
        clock?.invalidate(); game = nil; port = 0; info = nil
        if ending { return NSApp.reply(toApplicationShouldTerminate: true) }
        // It ends by itself after hours without anybody.
        if code == 0 { return NSApp.terminate(nil) }
        stuck("The game has stopped", tail(), "Show the log", log.absoluteString, again: true)
    }

    func tail() -> String {
        let all = (try? String(contentsOf: log, encoding: .utf8)) ?? ""
        // Once it was running, the last lines of the log say nothing about why it stopped.
        if all.contains("is running") { return "Seats and chips are saved. After a new start, send your friends the new link." }
        return all.split(separator: "\n").map { $0.trimmingCharacters(in: .whitespaces) }.filter { !$0.isEmpty }.suffix(4).joined(separator: "\n")
    }

    func stuck(_ title: String, _ why: String, _ button: String? = nil, _ url: String? = nil, again: Bool = false) {
        DispatchQueue.main.async {
            self.show(title, why)
            let q = NSAlert(); q.alertStyle = .warning; q.messageText = title; q.informativeText = why
            if again { q.addButton(withTitle: "Start again") }; if let b = button { q.addButton(withTitle: b) }; q.addButton(withTitle: "Quit")
            NSApp.activate(ignoringOtherApps: true); let r = q.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
            if again && r == 0 { self.opened = false; self.show("Starting the game", "One moment."); return DispatchQueue.global().async { self.begin() } }
            if button != nil && r == (again ? 1 : 0), let u = url.flatMap(URL.init(string:)) { NSWorkspace.shared.open(u) }
            NSApp.terminate(nil)
        }
    }

    // ------------------------------------------------------------ the little window

    func show(_ a: String, _ b: String) {
        // At once when possible: an alert that opens right after this holds up everything that waits in the queue.
        let set = { self.head.stringValue = a; self.text.stringValue = b; self.picture() }
        if Thread.isMainThread { set() } else { DispatchQueue.main.async(execute: set) }
    }
    func picture() {
        #if PICTURE
        // Only for looking at the window without recording the screen.
        guard let to = ProcessInfo.processInfo.environment["PICTURE"], let v = window?.contentView else { return }
        v.layoutSubtreeIfNeeded(); v.wantsLayer = true; v.layer?.backgroundColor = rgb(0x14171B).cgColor; let r = v.bitmapImageRepForCachingDisplay(in: v.bounds)!; v.cacheDisplay(in: v.bounds, to: r); try? r.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: to))
        #endif
    }

    func makeWindow() {
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 430, height: 224), styleMask: [.titled, .closable, .miniaturizable, .fullSizeContentView], backing: .buffered, defer: false)
        window.title = "Satte Bazz"; window.titleVisibility = .hidden; window.titlebarAppearsTransparent = true; window.isReleasedWhenClosed = false; window.isMovableByWindowBackground = true
        window.appearance = NSAppearance(named: .darkAqua); window.backgroundColor = rgb(0x14171B)
        let icon = NSImageView(image: NSApp.applicationIconImage); icon.translatesAutoresizingMaskIntoConstraints = false; icon.widthAnchor.constraint(equalToConstant: 72).isActive = true; icon.heightAnchor.constraint(equalToConstant: 72).isActive = true
        head.font = .systemFont(ofSize: 17, weight: .semibold); head.textColor = rgb(0xF1F0EC); text.font = .systemFont(ofSize: 13); text.textColor = rgb(0xA9ADB5); text.preferredMaxLayoutWidth = 284
        let foot = NSTextField(wrappingLabelWithString: "Closing this window does not end the game. Quitting the app does."); foot.font = .systemFont(ofSize: 11.5); foot.textColor = rgb(0x7D828C); foot.preferredMaxLayoutWidth = 374
        openIt.gold = true; openIt.keyEquivalent = "\r"; openIt.isEnabled = false; copyIt.isHidden = true
        let words = NSStackView(views: [head, text]); words.orientation = .vertical; words.alignment = .leading; words.spacing = 3
        let top = NSStackView(views: [icon, words]); top.spacing = 14
        let buttons = NSStackView(views: [openIt, copyIt]); buttons.spacing = 8
        let all = NSStackView(views: [top, buttons, foot]); all.orientation = .vertical; all.alignment = .leading; all.spacing = 16; all.translatesAutoresizingMaskIntoConstraints = false
        let v = window.contentView!; v.addSubview(all)
        NSLayoutConstraint.activate([all.leadingAnchor.constraint(equalTo: v.leadingAnchor, constant: 28), all.trailingAnchor.constraint(lessThanOrEqualTo: v.trailingAnchor, constant: -24), all.centerYAnchor.constraint(equalTo: v.centerYAnchor, constant: 6)])
        window.center(); window.makeKeyAndOrderFront(nil)
    }

    func menu() {
        let bar = NSMenu(), one = NSMenuItem(), two = NSMenuItem(), a = NSMenu(), g = NSMenu(title: "Game")
        a.addItem(withTitle: "About Satte Bazz", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: ""); a.addItem(.separator())
        a.addItem(withTitle: "Hide Satte Bazz", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h"); a.addItem(.separator()); a.addItem(withTitle: "End the game and quit", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        for (t, s, k) in [("Open the game", #selector(openGame), "o"), ("Copy the link", #selector(copyLink), "l"), ("Show the log", #selector(showLog), "")] { g.addItem(withTitle: t, action: s, keyEquivalent: k).target = self }
        one.submenu = a; two.submenu = g; bar.addItem(one); bar.addItem(two); NSApp.mainMenu = bar
    }
}

let app = NSApplication.shared, delegate = App()
app.setActivationPolicy(.regular)
app.delegate = delegate
app.run()
