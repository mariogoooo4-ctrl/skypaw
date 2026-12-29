// Update lab probe (GitHub macOS runner only). Like lab/mac/probe.swift, plus the Accessibility
// tree of a running app, so the lab can read the web UI (WKWebView exposes it) and click the real
// buttons ("Restart" in the update banner, "Settings", ...) without guessing coordinates.
//
//   axprobe windows                         on-screen windows as JSON lines
//   axprobe click X Y                       synthetic left click (points, top-left origin)
//   axprobe key CODE                        press and release a virtual key (53 = Escape)
//   axprobe apps [BUNDLE_ID]                running apps: pid, bundle path, executable, version, launch date
//   axprobe activate PID                    bring the app to the front
//   axprobe ax-texts PID [MAXNODES]         every text the app shows (static texts, buttons, values), one per line
//   axprobe ax-dump PID [MAXNODES]          the AX tree (role, subrole, title, description, value, frame)
//   axprobe ax-find PID TEXT [ROLE]         elements whose title/description/value contains TEXT (JSON lines with frames;
//                                           "=TEXT" matches exactly)
//   axprobe ax-press PID TEXT ROLE PICK     AXPress the match PICK = first|last|bottomright
//   axprobe ax-click PID TEXT ROLE PICK     click the centre of that match with a synthetic mouse click
//   axprobe ax-window PID TITLE X Y W H     move/resize the window with that exact title and raise it
//   axprobe ax-windows PID                  the app's AX windows (title, frame, minimized)
//   axprobe ax-close PID TITLE              press that window's close button (red traffic light)
//   axprobe screen                          main screen: width height visibleWidth visibleHeight scale
// Exit status 0 when something was found/done, 3 when nothing matched.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

func out(_ s: String) { FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!) }
func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? -1 }
func esc(_ s: String) -> String {
    var r = ""
    for c in s.unicodeScalars {
        switch c {
        case "\"": r += "\\\""
        case "\\": r += "\\\\"
        case "\n": r += "\\n"
        case "\r": r += "\\r"
        case "\t": r += "\\t"
        default: r.unicodeScalars.append(c)
        }
    }
    return r
}
func pause(_ ms: Double) { usleep(useconds_t(ms * 1000)) }
func post(_ t: CGEventType, _ x: Double, _ y: Double) {
    let e = CGEvent(mouseEventSource: CGEventSource(stateID: .hidSystemState), mouseType: t,
                    mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
    e.post(tap: .cghidEventTap)
}
func click(_ x: Double, _ y: Double) {
    post(.mouseMoved, x, y); pause(120); post(.leftMouseDown, x, y); pause(90); post(.leftMouseUp, x, y)
}

// ── AX helpers ───────────────────────────────────────────────────────────────
func attr(_ e: AXUIElement, _ k: String) -> CFTypeRef? {
    var v: CFTypeRef?
    return AXUIElementCopyAttributeValue(e, k as CFString, &v) == .success ? v : nil
}
func str(_ e: AXUIElement, _ k: String) -> String {
    guard let v = attr(e, k) else { return "" }
    if let s = v as? String { return s }
    if let n = v as? NSNumber { return n.stringValue }
    return ""
}
func frame(_ e: AXUIElement) -> CGRect? {
    guard let p = attr(e, kAXPositionAttribute), let s = attr(e, kAXSizeAttribute) else { return nil }
    var pt = CGPoint.zero, sz = CGSize.zero
    guard CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID() else { return nil }
    AXValueGetValue(p as! AXValue, .cgPoint, &pt)
    AXValueGetValue(s as! AXValue, .cgSize, &sz)
    return CGRect(origin: pt, size: sz)
}
func fstr(_ r: CGRect?) -> String {
    guard let r = r else { return "\"x\":null,\"y\":null,\"w\":null,\"h\":null" }
    return String(format: "\"x\":%.1f,\"y\":%.1f,\"w\":%.1f,\"h\":%.1f", r.origin.x, r.origin.y, r.size.width, r.size.height)
}
func children(_ e: AXUIElement) -> [AXUIElement] { (attr(e, kAXChildrenAttribute) as? [AXUIElement]) ?? [] }
func appElement(_ pidArg: String) -> AXUIElement {
    let app = AXUIElementCreateApplication(pid_t(Int32(pidArg)!))
    AXUIElementSetMessagingTimeout(app, 4.0)
    // Ask WebKit (and Chromium) for their full tree, as VoiceOver does.
    AXUIElementSetAttributeValue(app, "AXEnhancedUserInterface" as CFString, kCFBooleanTrue)
    AXUIElementSetAttributeValue(app, "AXManualAccessibility" as CFString, kCFBooleanTrue)
    return app
}

struct Node { let el: AXUIElement; let depth: Int; let role: String; let sub: String; let title: String; let desc: String; let value: String; let frame: CGRect? }

/// Depth-first walk of the app's windows, at most `maxNodes` elements.
func walk(_ app: AXUIElement, maxNodes: Int) -> [Node] {
    var res: [Node] = []
    var stack: [(AXUIElement, Int)] = []
    let wins = (attr(app, kAXWindowsAttribute) as? [AXUIElement]) ?? children(app)
    for w in wins.reversed() { stack.append((w, 0)) }
    while res.count < maxNodes, let item = stack.popLast() {
        let (e, d) = item
        let n = Node(el: e, depth: d, role: str(e, kAXRoleAttribute), sub: str(e, kAXSubroleAttribute),
                     title: str(e, kAXTitleAttribute), desc: str(e, kAXDescriptionAttribute),
                     value: String(str(e, kAXValueAttribute).prefix(300)), frame: frame(e))
        res.append(n)
        if d < 80 { for c in children(e).reversed() { stack.append((c, d + 1)) } }
    }
    return res
}
func matches(_ n: Node, _ text: String, _ role: String?) -> Bool {
    if let r = role, !r.isEmpty, r != "*", n.role != r { return false }
    if text.hasPrefix("=") {   // exact: "=Allow" does not match "Don't Allow"
        let t = String(text.dropFirst())
        return n.title == t || n.desc == t || n.value == t
    }
    let t = text.lowercased()
    return n.title.lowercased().contains(t) || n.desc.lowercased().contains(t) || n.value.lowercased().contains(t)
}
func pick(_ list: [Node], _ how: String) -> Node? {
    switch how {
    case "last": return list.last
    case "bottomright":
        return list.max { a, b in
            let fa = a.frame ?? .zero, fb = b.frame ?? .zero
            return (fa.maxX + fa.maxY) < (fb.maxX + fb.maxY)
        }
    default: return list.first
    }
}
func line(_ n: Node) -> String {
    "{\"depth\":\(n.depth),\"role\":\"\(esc(n.role))\",\"subrole\":\"\(esc(n.sub))\",\"title\":\"\(esc(n.title))\",\"desc\":\"\(esc(n.desc))\",\"value\":\"\(esc(n.value))\",\(fstr(n.frame))}"
}

let a = CommandLine.arguments
let cmd = a.count > 1 ? a[1] : ""
var status: Int32 = 0
switch cmd {
case "windows":
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list {
        let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
        let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
        let name = (w[kCGWindowName as String] as? String) ?? ""
        out(String(format: "{\"owner\":\"%@\",\"name\":\"%@\",\"pid\":%.0f,\"layer\":%.0f,\"alpha\":%.2f,\"x\":%.1f,\"y\":%.1f,\"w\":%.1f,\"h\":%.1f}",
                   esc(owner), esc(name), num(w[kCGWindowOwnerPID as String]), num(w[kCGWindowLayer as String]),
                   num(w[kCGWindowAlpha as String]), num(b["X"]), num(b["Y"]), num(b["Width"]), num(b["Height"])))
    }
case "click": click(Double(a[2])!, Double(a[3])!)
case "key":
    let code = CGKeyCode(UInt16(a[2])!)
    let src = CGEventSource(stateID: .hidSystemState)
    CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: true)?.post(tap: .cghidEventTap)
    pause(60)
    CGEvent(keyboardEventSource: src, virtualKey: code, keyDown: false)?.post(tap: .cghidEventTap)
case "apps":
    let want = a.count > 2 ? a[2] : nil
    var found = false
    for app in NSWorkspace.shared.runningApplications {
        if let w = want, app.bundleIdentifier != w { continue }
        if want == nil && app.activationPolicy == .prohibited { continue }
        found = true
        let bundle = app.bundleURL.flatMap { Bundle(url: $0) }
        let ver = (bundle?.infoDictionary?["CFBundleShortVersionString"] as? String) ?? ""
        let launched = app.launchDate.map { ISO8601DateFormatter().string(from: $0) } ?? ""
        out("{\"pid\":\(app.processIdentifier),\"bundleId\":\"\(esc(app.bundleIdentifier ?? ""))\",\"bundle\":\"\(esc(app.bundleURL?.path ?? ""))\",\"exe\":\"\(esc(app.executableURL?.path ?? ""))\",\"version\":\"\(esc(ver))\",\"launched\":\"\(launched)\",\"active\":\(app.isActive),\"finished\":\(app.isFinishedLaunching)}")
    }
    if !found { status = 3 }
case "activate":
    if let app = NSRunningApplication(processIdentifier: pid_t(Int32(a[2])!)) {
        _ = app.activate(options: [.activateAllWindows])
    } else { status = 3 }
case "ax-texts":
    out("axTrusted=\(AXIsProcessTrusted())")
    let nodes = walk(appElement(a[2]), maxNodes: a.count > 3 ? Int(a[3])! : 6000)
    var seen = Set<String>()
    for n in nodes {
        for s in [n.title, n.desc, n.role == "AXStaticText" || n.role == "AXTextField" || n.role == "AXHeading" ? n.value : ""] where !s.isEmpty {
            let k = "\(n.role)|\(s)"
            if seen.insert(k).inserted { out("\(n.role): \(s.replacingOccurrences(of: "\n", with: " "))") }
        }
    }
    if nodes.isEmpty { status = 3 }
case "ax-dump":
    out("axTrusted=\(AXIsProcessTrusted())")
    let nodes = walk(appElement(a[2]), maxNodes: a.count > 3 ? Int(a[3])! : 6000)
    for n in nodes { out(line(n)) }
    if nodes.isEmpty { status = 3 }
case "ax-find":
    let role = a.count > 4 ? a[4] : nil
    let hits = walk(appElement(a[2]), maxNodes: 8000).filter { matches($0, a[3], role) }
    for n in hits { out(line(n)) }
    if hits.isEmpty { status = 3 }
case "ax-press", "ax-click":
    let hits = walk(appElement(a[2]), maxNodes: 8000).filter { matches($0, a[3], a[4]) }
    guard let n = pick(hits, a.count > 5 ? a[5] : "first") else { out("no match for \(a[3]) role=\(a[4])"); status = 3; break }
    out("target \(line(n))")
    if cmd == "ax-press" {
        let err = AXUIElementPerformAction(n.el, kAXPressAction as CFString)
        out("AXPress -> \(err.rawValue)")
        if err != .success { status = 4 }
    } else if let f = n.frame {
        click(f.midX, f.midY)
        out(String(format: "clicked %.1f %.1f", f.midX, f.midY))
    } else { out("no frame"); status = 4 }
case "ax-windows":
    let app = appElement(a[2])
    let wins = (attr(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    for w in wins {
        out("{\"title\":\"\(esc(str(w, kAXTitleAttribute)))\",\"subrole\":\"\(esc(str(w, kAXSubroleAttribute)))\",\"minimized\":\"\(str(w, kAXMinimizedAttribute))\",\(fstr(frame(w)))}")
    }
    if wins.isEmpty { status = 3 }
case "ax-window":
    let app = appElement(a[2])
    let wins = (attr(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    guard let w = wins.first(where: { str($0, kAXTitleAttribute) == a[3] }) else { out("no window \(a[3])"); status = 3; break }
    var p = CGPoint(x: Double(a[4])!, y: Double(a[5])!), s = CGSize(width: Double(a[6])!, height: Double(a[7])!)
    let r1 = AXUIElementSetAttributeValue(w, kAXSizeAttribute as CFString, AXValueCreate(.cgSize, &s)!)
    let r2 = AXUIElementSetAttributeValue(w, kAXPositionAttribute as CFString, AXValueCreate(.cgPoint, &p)!)
    let r3 = AXUIElementPerformAction(w, kAXRaiseAction as CFString)
    out("size=\(r1.rawValue) pos=\(r2.rawValue) raise=\(r3.rawValue) now {\(fstr(frame(w)))}")
case "ax-close":
    let app = appElement(a[2])
    let wins = (attr(app, kAXWindowsAttribute) as? [AXUIElement]) ?? []
    guard let w = wins.first(where: { str($0, kAXTitleAttribute) == a[3] }) else { out("no window \(a[3])"); status = 3; break }
    guard let b = attr(w, kAXCloseButtonAttribute), CFGetTypeID(b) == AXUIElementGetTypeID() else { out("no close button"); status = 4; break }
    out("AXPress close -> \(AXUIElementPerformAction(b as! AXUIElement, kAXPressAction as CFString).rawValue)")
case "screen":
    if let s = NSScreen.main {
        out(String(format: "%.0f %.0f %.0f %.0f %.1f", s.frame.width, s.frame.height, s.visibleFrame.width, s.visibleFrame.height, s.backingScaleFactor))
    }
default:
    out("usage: axprobe windows|click|key|apps|activate|screen|ax-texts|ax-dump|ax-find|ax-press|ax-click|ax-windows|ax-window|ax-close")
    status = 2
}
exit(status)
