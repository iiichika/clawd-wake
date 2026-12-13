import Cocoa
import Carbon.HIToolbox
import SQLite3

struct AnchorInfo {
    let title: String
    let when: String
}

struct WakeSnapshot {
    var ok: Bool = false
    var name: String = "哈基米"
    var events: Int = 0
    var entries: Int = 0
    var high: Int = 0
    var anchors: Int = 0
    var tombstones: Int = 0
    var recent: [AnchorInfo] = []
    var doing: String? = nil
    var openItems: [String] = []
    var semantic: Bool = false
    var syncLabel: String = "本地"
}

final class DraggableVisualEffectView: NSVisualEffectView {
    override var mouseDownCanMoveWindow: Bool { true }
}

private var gBarController: BarController?

private func hotKeyHandler(
    _ nextHandler: EventHandlerCallRef?,
    _ event: EventRef?,
    _ userData: UnsafeMutableRawPointer?
) -> OSStatus {
    DispatchQueue.main.async {
        gBarController?.toggleCapsuleVisibility()
    }
    return noErr
}

final class BarController: NSObject, NSApplicationDelegate, NSWindowDelegate {
    private let rootDir: String
    private let hostPid: Int32
    private var panel: NSPanel!
    private var container: DraggableVisualEffectView!
    private var dotField: NSTextField!
    private var badgeField: NSTextField!
    private var summaryField: NSTextField!
    private var latestField: NSTextField!
    private var toggleBtn: NSButton!
    private var closeBtn: NSButton!
    private var dividerView: NSView!
    private var detailStack: NSStackView!
    private var statusItem: NSStatusItem?
    private var menuToggleItem: NSMenuItem?
    private var menuExpandItem: NSMenuItem?
    private var menuSummaryItem: NSMenuItem?
    private var hotKeyRef: EventHotKeyRef?
    private var expanded: Bool = false
    private var capsuleVisible: Bool = true
    private var snapshot = WakeSnapshot()
    private var timer: Timer?
    private let barWidth: CGFloat = 540
    private let collapsedHeight: CGFloat = 34

    init(rootDir: String, hostPid: Int32) {
        self.rootDir = rootDir
        self.hostPid = hostPid
        super.init()
    }

    private var stateDir: String { "\(rootDir)/state" }
    private var pidFile: String { "\(stateDir)/bar.pid" }
    private var winFile: String { "\(stateDir)/bar-window.json" }
    private var prefsFile: String { "\(stateDir)/bar-prefs.json" }
    private var cmdFile: String { "\(stateDir)/bar.cmd" }

    func applicationDidFinishLaunching(_ notification: Notification) {
        gBarController = self
        NSApp.setActivationPolicy(.accessory)
        try? FileManager.default.createDirectory(atPath: stateDir, withIntermediateDirectories: true)
        writePid()
        setupSignalHandlers()
        setupMenuBarItem()
        registerGlobalHotKey()
        buildWindow()
        refresh()
        timer = Timer.scheduledTimer(withTimeInterval: 2.0, repeats: true) { [weak self] _ in
            self?.tick()
        }
    }

    func applicationWillTerminate(_ notification: Notification) {
        if let hk = hotKeyRef {
            UnregisterEventHotKey(hk)
        }
        removePid()
    }

    private func writePid() {
        let pidStr = "\(ProcessInfo.processInfo.processIdentifier)\n"
        try? pidStr.write(toFile: pidFile, atomically: true, encoding: .utf8)
    }

    private func removePid() {
        if let s = try? String(contentsOfFile: pidFile, encoding: .utf8),
           Int32(s.trimmingCharacters(in: .whitespacesAndNewlines)) == ProcessInfo.processInfo.processIdentifier {
            try? FileManager.default.removeItem(atPath: pidFile)
        }
    }

    private func setupSignalHandlers() {
        signal(SIGTERM, SIG_IGN)
        signal(SIGINT, SIG_IGN)
        let srcTerm = DispatchSource.makeSignalSource(signal: SIGTERM, queue: .main)
        srcTerm.setEventHandler { NSApp.terminate(nil) }
        srcTerm.resume()
        let srcInt = DispatchSource.makeSignalSource(signal: SIGINT, queue: .main)
        srcInt.setEventHandler { NSApp.terminate(nil) }
        srcInt.resume()
        objc_setAssociatedObject(self, "sigterm", srcTerm, .OBJC_ASSOCIATION_RETAIN)
        objc_setAssociatedObject(self, "sigint", srcInt, .OBJC_ASSOCIATION_RETAIN)
    }

    private func makeMenuBarIcon() -> NSImage {
        let size = NSSize(width: 18, height: 18)
        let img = NSImage(size: size, flipped: false) { _ in
            NSColor.black.setFill()
            // Left cat ear
            let leftEar = NSBezierPath()
            leftEar.move(to: NSPoint(x: 3.5, y: 11.2))
            leftEar.line(to: NSPoint(x: 2.8, y: 16.2))
            leftEar.line(to: NSPoint(x: 7.4, y: 13.8))
            leftEar.close()
            leftEar.fill()

            // Right cat ear
            let rightEar = NSBezierPath()
            rightEar.move(to: NSPoint(x: 14.5, y: 11.2))
            rightEar.line(to: NSPoint(x: 15.2, y: 16.2))
            rightEar.line(to: NSPoint(x: 10.6, y: 13.8))
            rightEar.close()
            rightEar.fill()

            // Four-point Gemini star
            let star = NSBezierPath()
            star.move(to: NSPoint(x: 9.0, y: 14.5))
            star.curve(to: NSPoint(x: 15.2, y: 8.3), controlPoint1: NSPoint(x: 9.4, y: 10.8), controlPoint2: NSPoint(x: 11.5, y: 8.7))
            star.curve(to: NSPoint(x: 9.0, y: 2.1), controlPoint1: NSPoint(x: 11.5, y: 7.9), controlPoint2: NSPoint(x: 9.4, y: 5.8))
            star.curve(to: NSPoint(x: 2.8, y: 8.3), controlPoint1: NSPoint(x: 8.6, y: 5.8), controlPoint2: NSPoint(x: 6.5, y: 7.9))
            star.curve(to: NSPoint(x: 9.0, y: 14.5), controlPoint1: NSPoint(x: 6.5, y: 8.7), controlPoint2: NSPoint(x: 8.6, y: 10.8))
            star.close()
            star.fill()
            return true
        }
        img.isTemplate = true
        return img
    }

    private func setupMenuBarItem() {
        let item = NSStatusBar.system.statusItem(withLength: NSStatusItem.squareLength)
        if let btn = item.button {
            btn.image = makeMenuBarIcon()
            btn.toolTip = "哈基米记忆状态条 (⌘⇧H)"
        }
        let menu = NSMenu()

        let sumItem = NSMenuItem(title: "哈基米 · 记忆 0 · 锚点 0", action: nil, keyEquivalent: "")
        sumItem.isEnabled = false
        menuSummaryItem = sumItem
        menu.addItem(sumItem)
        menu.addItem(NSMenuItem.separator())

        let toggleItem = NSMenuItem(title: "隐藏悬浮胶囊", action: #selector(onMenuToggleCapsule), keyEquivalent: "h")
        toggleItem.keyEquivalentModifierMask = [.command, .shift]
        toggleItem.target = self
        menuToggleItem = toggleItem
        menu.addItem(toggleItem)

        let expItem = NSMenuItem(title: "展开记忆详情", action: #selector(onToggle), keyEquivalent: "")
        expItem.target = self
        menuExpandItem = expItem
        menu.addItem(expItem)

        let resetItem = NSMenuItem(title: "重置胶囊位置", action: #selector(onResetPosition), keyEquivalent: "")
        resetItem.target = self
        menu.addItem(resetItem)

        menu.addItem(NSMenuItem.separator())
        let quitItem = NSMenuItem(title: "彻底退出状态条", action: #selector(onQuit), keyEquivalent: "")
        quitItem.target = self
        menu.addItem(quitItem)

        item.menu = menu
        statusItem = item
    }

    private func registerGlobalHotKey() {
        var eventType = EventTypeSpec(
            eventClass: OSType(kEventClassKeyboard),
            eventKind: UInt32(kEventHotKeyPressed)
        )
        InstallEventHandler(GetApplicationEventTarget(), hotKeyHandler, 1, &eventType, nil, nil)
        let hotKeyID = EventHotKeyID(signature: OSType(0x48434D49), id: 1) // 'HCMI'
        RegisterEventHotKey(
            UInt32(kVK_ANSI_H),
            UInt32(cmdKey | shiftKey),
            hotKeyID,
            GetApplicationEventTarget(),
            0,
            &hotKeyRef
        )
    }

    private func makeLabel(_ text: String, size: CGFloat = 12, weight: NSFont.Weight = .regular, color: NSColor = .white) -> NSTextField {
        let tf = NSTextField(labelWithString: text)
        tf.font = NSFont.monospacedDigitSystemFont(ofSize: size, weight: weight)
        tf.textColor = color
        tf.lineBreakMode = .byTruncatingTail
        tf.isSelectable = false
        return tf
    }

    private func buildWindow() {
        let initialFrame = loadInitialFrame()
        panel = NSPanel(
            contentRect: initialFrame,
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        panel.delegate = self
        panel.isFloatingPanel = true
        panel.level = .floating
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .stationary]
        panel.isOpaque = false
        panel.backgroundColor = .clear
        panel.hasShadow = true
        panel.isMovableByWindowBackground = true
        panel.hidesOnDeactivate = false
        panel.appearance = NSAppearance(named: .darkAqua)

        container = DraggableVisualEffectView(frame: NSRect(x: 0, y: 0, width: initialFrame.width, height: initialFrame.height))
        container.autoresizingMask = [.width, .height]
        container.material = .hudWindow
        container.blendingMode = .behindWindow
        container.state = .active
        container.wantsLayer = true
        container.layer?.cornerRadius = 13
        container.layer?.masksToBounds = true
        container.layer?.borderWidth = 1.0
        container.layer?.borderColor = NSColor(calibratedRed: 0.52, green: 0.42, blue: 0.98, alpha: 0.45).cgColor
        panel.contentView = container

        dotField = makeLabel("●", size: 11, weight: .bold, color: NSColor(calibratedRed: 0.20, green: 0.83, blue: 0.60, alpha: 1.0))
        badgeField = makeLabel("哈基米", size: 12, weight: .semibold, color: NSColor(calibratedRed: 0.72, green: 0.64, blue: 1.0, alpha: 1.0))
        summaryField = makeLabel("记忆 0 · 锚点 0 · 本地", size: 12, weight: .medium, color: NSColor(calibratedWhite: 0.94, alpha: 1.0))
        latestField = makeLabel("", size: 11.5, weight: .regular, color: NSColor(calibratedWhite: 0.66, alpha: 1.0))
        latestField.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)

        toggleBtn = NSButton(title: "展开 ▾", target: self, action: #selector(onToggle))
        stylePillButton(toggleBtn)

        closeBtn = NSButton(title: "×", target: self, action: #selector(onHideClicked))
        closeBtn.toolTip = "收起到右上角菜单栏 (⌘⇧H 可重新打开)"
        stylePillButton(closeBtn, width: 22)

        dividerView = NSView()
        dividerView.wantsLayer = true
        dividerView.layer?.backgroundColor = NSColor(calibratedWhite: 1.0, alpha: 0.10).cgColor
        dividerView.isHidden = true

        detailStack = NSStackView()
        detailStack.orientation = .vertical
        detailStack.alignment = .leading
        detailStack.spacing = 4
        detailStack.isHidden = true

        for v in [dotField!, badgeField!, summaryField!, latestField!, toggleBtn!, closeBtn!, dividerView!, detailStack!] {
            container.addSubview(v)
        }

        layoutViews(height: collapsedHeight)
        setCapsuleVisible(capsuleVisible, save: false)
    }

    private func stylePillButton(_ btn: NSButton, width: CGFloat? = nil) {
        btn.bezelStyle = .inline
        btn.isBordered = false
        btn.wantsLayer = true
        btn.layer?.cornerRadius = 6
        btn.layer?.backgroundColor = NSColor(calibratedWhite: 1.0, alpha: 0.10).cgColor
        btn.font = NSFont.systemFont(ofSize: 11, weight: .medium)
        btn.contentTintColor = NSColor(calibratedWhite: 0.88, alpha: 1.0)
        if let w = width {
            btn.frame.size.width = w
        }
    }

    private func layoutViews(height: CGFloat) {
        let topY = height - collapsedHeight
        dotField.frame = NSRect(x: 12, y: topY + 9, width: 14, height: 16)
        badgeField.sizeToFit()
        badgeField.frame = NSRect(x: 26, y: topY + 8, width: badgeField.frame.width, height: 18)

        summaryField.sizeToFit()
        let sumX = badgeField.frame.maxX + 8
        summaryField.frame = NSRect(x: sumX, y: topY + 8, width: summaryField.frame.width, height: 18)

        closeBtn.frame = NSRect(x: barWidth - 30, y: topY + 6, width: 20, height: 22)
        toggleBtn.frame = NSRect(x: barWidth - 84, y: topY + 6, width: 48, height: 22)

        let latX = summaryField.frame.maxX + 10
        let latW = max(0, toggleBtn.frame.minX - latX - 8)
        latestField.frame = NSRect(x: latX, y: topY + 8, width: latW, height: 17)

        if expanded {
            dividerView.isHidden = false
            dividerView.frame = NSRect(x: 12, y: topY - 1, width: barWidth - 24, height: 1)
            detailStack.isHidden = false
            detailStack.frame = NSRect(x: 14, y: 10, width: barWidth - 28, height: max(0, topY - 10))
        } else {
            dividerView.isHidden = true
            detailStack.isHidden = true
        }
    }

    private func loadInitialFrame() -> NSRect {
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        var x = screen.midX - barWidth / 2
        var y = screen.minY + 18
        if let data = try? Data(contentsOf: URL(fileURLWithPath: winFile)),
           let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let sx = obj["x"] as? CGFloat, let sy = obj["y"] as? CGFloat {
                x = min(max(screen.minX + 8, sx), screen.maxX - barWidth - 8)
                y = min(max(screen.minY + 8, sy), screen.maxY - collapsedHeight - 8)
            }
            if let exp = obj["expanded"] as? Bool {
                expanded = exp
            }
        }
        if let pdata = try? Data(contentsOf: URL(fileURLWithPath: prefsFile)),
           let pobj = try? JSONSerialization.jsonObject(with: pdata) as? [String: Any],
           let vis = pobj["visible"] as? Bool {
            capsuleVisible = vis
        }
        return NSRect(x: x, y: y, width: barWidth, height: collapsedHeight)
    }

    private func saveWindowState() {
        guard let f = panel?.frame else { return }
        let topY = f.maxY - collapsedHeight
        let dict: [String: Any] = ["x": round(f.minX), "y": round(topY), "expanded": expanded]
        if let data = try? JSONSerialization.data(withJSONObject: dict, options: [.prettyPrinted]) {
            try? data.write(to: URL(fileURLWithPath: winFile), options: .atomic)
        }
    }

    private func savePrefs(enabled: Bool = true) {
        let prefs: [String: Any] = [
            "enabled": enabled,
            "visible": capsuleVisible,
            "updatedAt": Int(Date().timeIntervalSince1970 * 1000)
        ]
        if let data = try? JSONSerialization.data(withJSONObject: prefs, options: [.prettyPrinted]) {
            try? data.write(to: URL(fileURLWithPath: prefsFile), options: .atomic)
        }
    }

    func setCapsuleVisible(_ visible: Bool, save: Bool = true) {
        capsuleVisible = visible
        if visible {
            panel.orderFrontRegardless()
            refresh()
        } else {
            panel.orderOut(nil)
        }
        menuToggleItem?.title = visible ? "隐藏悬浮胶囊" : "显示悬浮胶囊"
        if save { savePrefs(enabled: true) }
    }

    func toggleCapsuleVisibility() {
        setCapsuleVisible(!capsuleVisible, save: true)
    }

    func windowDidMove(_ notification: Notification) {
        saveWindowState()
    }

    @objc private func onToggle() {
        expanded.toggle()
        if !capsuleVisible { setCapsuleVisible(true, save: true) }
        toggleBtn.title = expanded ? "收起 ▴" : "展开 ▾"
        menuExpandItem?.title = expanded ? "收起记忆详情" : "展开记忆详情"
        applySnapshot()
        saveWindowState()
    }

    @objc private func onHideClicked() {
        // 收起到菜单栏而非杀死进程，方便随时从右上角图标或 ⌘⇧H 重新打开
        setCapsuleVisible(false, save: true)
    }

    @objc private func onMenuToggleCapsule() {
        toggleCapsuleVisibility()
    }

    @objc private func onResetPosition() {
        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
        panel.setFrameOrigin(NSPoint(x: screen.midX - barWidth / 2, y: screen.minY + 18))
        setCapsuleVisible(true, save: true)
        saveWindowState()
    }

    @objc private func onQuit() {
        capsuleVisible = false
        savePrefs(enabled: false)
        NSApp.terminate(nil)
    }

    private func handlePendingCommand() {
        if FileManager.default.fileExists(atPath: cmdFile) {
            let cmd = (try? String(contentsOfFile: cmdFile, encoding: .utf8))?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            try? FileManager.default.removeItem(atPath: cmdFile)
            switch cmd {
            case "show": setCapsuleVisible(true, save: true)
            case "hide": setCapsuleVisible(false, save: true)
            case "toggle": toggleCapsuleVisibility()
            case "reset": onResetPosition()
            default: break
            }
        }
        if FileManager.default.fileExists(atPath: "\(stateDir)/bar.reset") {
            try? FileManager.default.removeItem(atPath: "\(stateDir)/bar.reset")
            onResetPosition()
        }
    }

    private func tick() {
        if hostPid > 1 && kill(hostPid, 0) != 0 && errno == ESRCH {
            NSApp.terminate(nil)
            return
        }
        handlePendingCommand()
        refresh()
    }

    private func refresh() {
        snapshot = readSqliteSnapshot()
        applySnapshot()
    }

    private func readSqliteSnapshot() -> WakeSnapshot {
        var snap = WakeSnapshot()
        let cfgPath = "\(rootDir)/config.json"
        if let data = try? Data(contentsOf: URL(fileURLWithPath: cfgPath)),
           let cfg = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
            if let n = cfg["name"] as? String, !n.isEmpty { snap.name = n }
            if let sem = cfg["semantic"] as? Bool { snap.semantic = sem }
            if let mir = cfg["mirrorDir"] as? String, !mir.isEmpty {
                let base = (mir as NSString).lastPathComponent
                snap.syncLabel = "镜像 \(base.isEmpty ? mir : base)"
            }
        }

        let dbPath = "\(rootDir)/memory.db"
        guard FileManager.default.fileExists(atPath: dbPath) else { return snap }

        var db: OpaquePointer? = nil
        guard sqlite3_open_v2(dbPath, &db, SQLITE_OPEN_READONLY, nil) == SQLITE_OK, let db = db else {
            return snap
        }
        defer { sqlite3_close(db) }
        sqlite3_busy_timeout(db, 800)

        let sql = """
        SELECT json_object(
          'events', (SELECT COUNT(*) FROM events),
          'entries', (SELECT COUNT(*) FROM entries),
          'high', (SELECT COUNT(*) FROM entries WHERE salience = 'high'),
          'anchors', (SELECT COUNT(*) FROM anchors),
          'tombstones', (SELECT COUNT(*) FROM tombstones),
          'recent', (SELECT json_group_array(json_object('title', title, 'when', created_at)) FROM (SELECT title, created_at FROM anchors ORDER BY created_at DESC LIMIT 5)),
          'now', (SELECT value FROM state WHERE key = 'now')
        ) AS s;
        """

        var stmt: OpaquePointer? = nil
        if sqlite3_prepare_v2(db, sql, -1, &stmt, nil) == SQLITE_OK, let stmt = stmt {
            defer { sqlite3_finalize(stmt) }
            if sqlite3_step(stmt) == SQLITE_ROW, let cStr = sqlite3_column_text(stmt, 0) {
                let jsonStr = String(cString: cStr)
                if let data = jsonStr.data(using: .utf8),
                   let obj = try? JSONSerialization.jsonObject(with: data) as? [String: Any] {
                    snap.ok = true
                    snap.events = obj["events"] as? Int ?? 0
                    snap.entries = obj["entries"] as? Int ?? 0
                    snap.high = obj["high"] as? Int ?? 0
                    snap.anchors = obj["anchors"] as? Int ?? 0
                    snap.tombstones = obj["tombstones"] as? Int ?? 0
                    if let arr = obj["recent"] as? [[String: Any]] {
                        snap.recent = arr.compactMap { item in
                            guard let t = item["title"] as? String else { return nil }
                            let w = String((item["when"] as? String ?? "").prefix(10))
                            return AnchorInfo(title: t, when: w)
                        }
                    }
                    if let nowStr = obj["now"] as? String,
                       let nowData = nowStr.data(using: .utf8),
                       let nowObj = try? JSONSerialization.jsonObject(with: nowData) as? [String: Any] {
                        if let doings = nowObj["doings"] as? [String: [String: Any]] {
                            let sorted = doings.values.sorted {
                                ($0["at"] as? String ?? "") > ($1["at"] as? String ?? "")
                            }
                            if let txt = sorted.first?["text"] as? String, !txt.isEmpty {
                                snap.doing = txt
                            }
                        }
                        if let openArr = nowObj["open"] as? [[String: Any]] {
                            snap.openItems = openArr.compactMap { $0["text"] as? String }.filter { !$0.isEmpty }
                        }
                    }
                }
            }
        }
        return snap
    }

    private func applySnapshot() {
        dotField.textColor = snapshot.ok
            ? NSColor(calibratedRed: 0.20, green: 0.83, blue: 0.60, alpha: 1.0)
            : NSColor(calibratedRed: 0.97, green: 0.44, blue: 0.44, alpha: 1.0)
        badgeField.stringValue = snapshot.name
        summaryField.stringValue = "记忆 \(snapshot.entries) · 锚点 \(snapshot.anchors) · \(snapshot.syncLabel)"
        menuSummaryItem?.title = "\(snapshot.name) · 记忆 \(snapshot.entries) · 锚点 \(snapshot.anchors)"
        toggleBtn.title = expanded ? "收起 ▴" : "展开 ▾"
        menuExpandItem?.title = expanded ? "收起记忆详情" : "展开记忆详情"

        if let doing = snapshot.doing, !doing.isEmpty {
            latestField.stringValue = "在忙：\(doing)"
        } else if let first = snapshot.recent.first {
            latestField.stringValue = "最近：\(first.title)"
        } else {
            latestField.stringValue = "等待新记忆…"
        }

        for sub in detailStack.arrangedSubviews {
            detailStack.removeArrangedSubview(sub)
            sub.removeFromSuperview()
        }

        var targetHeight = collapsedHeight
        if expanded {
            var rows: [NSTextField] = []
            let metaLine = "事件 \(snapshot.events) · 高显著 \(snapshot.high) · 墓碑 \(snapshot.tombstones) · 语义 \(snapshot.semantic ? "开" : "关")"
            rows.append(makeLabel(metaLine, size: 11, weight: .regular, color: NSColor(calibratedWhite: 0.72, alpha: 1.0)))

            if let doing = snapshot.doing, !doing.isEmpty {
                rows.append(makeLabel("在忙：\(doing)", size: 11, weight: .medium, color: NSColor(calibratedRed: 0.56, green: 0.78, blue: 1.0, alpha: 1.0)))
            }
            if !snapshot.openItems.isEmpty {
                rows.append(makeLabel("悬着：\(snapshot.openItems.joined(separator: " / "))", size: 11, weight: .regular, color: NSColor(calibratedRed: 0.98, green: 0.78, blue: 0.46, alpha: 1.0)))
            }

            rows.append(makeLabel("最近锚点", size: 10.5, weight: .semibold, color: NSColor(calibratedRed: 0.72, green: 0.64, blue: 1.0, alpha: 0.9)))
            if snapshot.recent.isEmpty {
                rows.append(makeLabel("  （还没有提炼出的锚点）", size: 11, weight: .regular, color: NSColor(calibratedWhite: 0.55, alpha: 1.0)))
            } else {
                for a in snapshot.recent.prefix(5) {
                    rows.append(makeLabel("  \(a.when)  \(a.title)", size: 11, weight: .regular, color: NSColor(calibratedWhite: 0.86, alpha: 1.0)))
                }
            }

            for r in rows {
                r.frame.size.width = barWidth - 28
                detailStack.addArrangedSubview(r)
            }
            let detailHeight = CGFloat(rows.count) * 18.0 + CGFloat(max(0, rows.count - 1)) * 4.0 + 20.0
            targetHeight = collapsedHeight + detailHeight
        }

        let oldFrame = panel.frame
        if abs(oldFrame.height - targetHeight) > 0.5 {
            let screen = panel.screen?.visibleFrame ?? NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1440, height: 900)
            var newY = oldFrame.maxY - targetHeight
            if newY < screen.minY + 8 {
                newY = max(screen.minY + 8, oldFrame.minY)
            }
            panel.setFrame(NSRect(x: oldFrame.minX, y: newY, width: barWidth, height: targetHeight), display: true, animate: false)
        }
        layoutViews(height: targetHeight)
    }
}

var rootArg = (ProcessInfo.processInfo.environment["HACHIMI_MEMORY_HOME"]
    ?? "\(NSHomeDirectory())/.hachimi-memory")
var hostPidArg: Int32 = 0

var idx = 1
let args = CommandLine.arguments
while idx < args.count {
    if args[idx] == "--root", idx + 1 < args.count {
        rootArg = args[idx + 1]
        idx += 2
    } else if args[idx] == "--host-pid", idx + 1 < args.count {
        hostPidArg = Int32(args[idx + 1]) ?? 0
        idx += 2
    } else {
        idx += 1
    }
}

let app = NSApplication.shared
let delegate = BarController(rootDir: rootArg, hostPid: hostPidArg)
app.delegate = delegate
app.run()
