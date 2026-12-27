// Mac lab probe (GitHub macOS runner only): window list, Dock geometry, synthetic mouse input.
//   probe windows            on-screen windows as JSON lines (owner, layer, alpha, bounds)
//   probe dock               the Dock's AX list frame + items (needs Accessibility), screen frames
//   probe move X Y           move the cursor (points, top-left origin)
//   probe sweep X1 Y1 X2 Y2 STEPS MS   move in steps, MS ms apart (button up)
//   probe drag  X1 Y1 X2 Y2 STEPS MS   press at 1, drag to 2, release
//   probe click X Y
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation

func out(_ s: String) { FileHandle.standardOutput.write((s + "\n").data(using: .utf8)!) }
func num(_ v: Any?) -> Double { (v as? NSNumber)?.doubleValue ?? -1 }
func post(_ t: CGEventType, _ x: Double, _ y: Double) {
    let e = CGEvent(mouseEventSource: CGEventSource(stateID: .hidSystemState), mouseType: t,
                    mouseCursorPosition: CGPoint(x: x, y: y), mouseButton: .left)!
    e.post(tap: .cghidEventTap)
}
func pause(_ ms: Double) { usleep(useconds_t(ms * 1000)) }
func path(_ a: [String], _ type: CGEventType) {
    let x1 = Double(a[2])!, y1 = Double(a[3])!, x2 = Double(a[4])!, y2 = Double(a[5])!
    let n = Int(a[6])!, ms = Double(a[7])!
    for i in 0...n {
        let t = Double(i) / Double(n)
        post(type, x1 + (x2 - x1) * t, y1 + (y2 - y1) * t)
        pause(ms)
    }
}

let a = CommandLine.arguments
switch a.count > 1 ? a[1] : "" {
case "windows":
    let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list {
        let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
        let owner = (w[kCGWindowOwnerName as String] as? String) ?? ""
        let name = (w[kCGWindowName as String] as? String) ?? ""
        out(String(format: "{\"owner\":\"%@\",\"name\":\"%@\",\"pid\":%.0f,\"layer\":%.0f,\"alpha\":%.2f,\"x\":%.1f,\"y\":%.1f,\"w\":%.1f,\"h\":%.1f}",
                   owner, name, num(w[kCGWindowOwnerPID as String]), num(w[kCGWindowLayer as String]),
                   num(w[kCGWindowAlpha as String]), num(b["X"]), num(b["Y"]), num(b["Width"]), num(b["Height"])))
    }
case "windows-all":
    let list = CGWindowListCopyWindowInfo([.optionAll], kCGNullWindowID) as? [[String: Any]] ?? []
    for w in list {
        let owner: String = (w[kCGWindowOwnerName as String] as? String) ?? ""
        if a.count >= 3 && owner != a[2] { continue }
        let name: String = (w[kCGWindowName as String] as? String) ?? ""
        let on: Bool = (w[kCGWindowIsOnscreen as String] as? Bool) ?? false
        let b = w[kCGWindowBounds as String] as? [String: Any] ?? [:]
        let id = num(w[kCGWindowNumber as String]), layer = num(w[kCGWindowLayer as String]), alpha = num(w[kCGWindowAlpha as String])
        let x = num(b["X"]), y = num(b["Y"]), ww = num(b["Width"]), hh = num(b["Height"])
        out("owner=\(owner) name=\(name) id=\(id) layer=\(layer) alpha=\(alpha) onscreen=\(on) x=\(x) y=\(y) w=\(ww) h=\(hh)")
    }
case "dock":
    for (i, s) in NSScreen.screens.enumerated() {
        out("screen \(i) frame=\(s.frame) visible=\(s.visibleFrame) scale=\(s.backingScaleFactor)")
    }
    out("axTrusted=\(AXIsProcessTrusted())")
    guard let dock = NSRunningApplication.runningApplications(withBundleIdentifier: "com.apple.dock").first else { out("no dock"); break }
    let app = AXUIElementCreateApplication(dock.processIdentifier)
    var kids: CFTypeRef?
    let err = AXUIElementCopyAttributeValue(app, kAXChildrenAttribute as CFString, &kids)
    out("axChildrenErr=\(err.rawValue)")
    func frame(_ e: AXUIElement) -> String {
        var p: CFTypeRef?, s: CFTypeRef?
        AXUIElementCopyAttributeValue(e, kAXPositionAttribute as CFString, &p)
        AXUIElementCopyAttributeValue(e, kAXSizeAttribute as CFString, &s)
        var pt = CGPoint.zero, sz = CGSize.zero
        if let p = p { AXValueGetValue(p as! AXValue, .cgPoint, &pt) }
        if let s = s { AXValueGetValue(s as! AXValue, .cgSize, &sz) }
        return String(format: "x=%.1f y=%.1f w=%.1f h=%.1f", pt.x, pt.y, sz.width, sz.height)
    }
    func str(_ e: AXUIElement, _ k: String) -> String {
        var v: CFTypeRef?
        AXUIElementCopyAttributeValue(e, k as CFString, &v)
        return (v as? String) ?? ""
    }
    for l in (kids as? [AXUIElement]) ?? [] {
        out("list role=\(str(l, kAXRoleAttribute)) \(frame(l))")
        var items: CFTypeRef?
        AXUIElementCopyAttributeValue(l, kAXChildrenAttribute as CFString, &items)
        for it in (items as? [AXUIElement]) ?? [] {
            out("  item subrole=\(str(it, kAXSubroleAttribute)) title=\(str(it, kAXTitleAttribute)) \(frame(it))")
        }
    }
case "move": post(.mouseMoved, Double(a[2])!, Double(a[3])!)
case "sweep": path(a, .mouseMoved)
case "drag":
    let x1 = Double(a[2])!, y1 = Double(a[3])!
    post(.mouseMoved, x1, y1); pause(80)
    post(.leftMouseDown, x1, y1); pause(120)
    path(a, .leftMouseDragged)
    post(.leftMouseUp, Double(a[4])!, Double(a[5])!)
case "click":
    let x = Double(a[2])!, y = Double(a[3])!
    post(.mouseMoved, x, y); pause(80); post(.leftMouseDown, x, y); pause(90); post(.leftMouseUp, x, y)
default:
    out("usage: probe windows|dock|move|sweep|drag|click")
}
