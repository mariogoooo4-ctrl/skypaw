//! Pure geometry and filtering rules for the macOS port (design/MACOS_PORT.md).
//!
//! Nothing here calls an OS API: `src/macos.rs` reads AppKit / CoreGraphics and feeds the
//! readings in. The module is compiled on every platform so its unit tests also run in the
//! Windows `cargo test` (on Windows the functions are otherwise unused).
//!
//! Coordinates. AppKit uses points with the origin at the BOTTOM-left of the primary screen
//! (y up); CoreGraphics window bounds use points with the origin at the TOP-left of the primary
//! screen (y down). The frontend works in "physical px": top-left origin, multiplied by the
//! device pixel ratio of the overlay (which covers the primary screen). On a Mac that ratio is
//! the primary screen's backingScaleFactor, so every rect sent to the frontend is
//! `top-left points × primary scale`.
#![cfg_attr(not(target_os = "macos"), allow(dead_code))]

use serde::Serialize;

/// A rect in points, top-left origin (CoreGraphics global display coordinates).
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct PtRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl PtRect {
    pub const fn new(x: f64, y: f64, w: f64, h: f64) -> Self { PtRect { x, y, w, h } }
    pub fn right(&self) -> f64 { self.x + self.w }
    pub fn bottom(&self) -> f64 { self.y + self.h }
    pub fn contains(&self, px: f64, py: f64) -> bool {
        px >= self.x && px < self.right() && py >= self.y && py < self.bottom()
    }
    /// Same rect within `tol` points on every edge.
    pub fn approx(&self, o: &PtRect, tol: f64) -> bool {
        (self.x - o.x).abs() <= tol && (self.y - o.y).abs() <= tol
            && (self.right() - o.right()).abs() <= tol && (self.bottom() - o.bottom()).abs() <= tol
    }
}

/// An AppKit rect (bottom-left origin, y up) as a top-left rect. `primary_h` is the height of
/// the primary screen (the one whose AppKit frame origin is 0,0).
pub fn flip_rect(x: f64, y: f64, w: f64, h: f64, primary_h: f64) -> PtRect {
    PtRect { x, y: primary_h - (y + h), w, h }
}

/// An AppKit point (bottom-left origin) as a top-left point.
pub fn flip_point(x: f64, y: f64, primary_h: f64) -> (f64, f64) {
    (x, primary_h - y)
}

/// [left, top, right, bottom] in physical px.
pub fn to_phys(r: &PtRect, scale: f64) -> [i32; 4] {
    let p = |v: f64| (v * scale).round() as i32;
    [p(r.x), p(r.y), p(r.right()), p(r.bottom())]
}

// ── Displays ──────────────────────────────────────────────────────────────────

/// One screen as AppKit reports it, already flipped to top-left points.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Screen {
    pub frame: PtRect,
    /// The frame minus the menu bar and the Dock (NSScreen.visibleFrame).
    pub visible: PtRect,
}

/// Same shape as the Windows `DisplayInfo` (src/data/largeWindow.ts): monitor rect and work
/// area in physical px; the primary display is the first NSScreen.
#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub rect: [i32; 4],
    pub work: [i32; 4],
    pub primary: bool,
}

pub fn display_layout(screens: &[Screen], scale: f64) -> Vec<DisplayInfo> {
    screens.iter().enumerate().map(|(i, s)| DisplayInfo {
        rect: to_phys(&s.frame, scale),
        work: to_phys(&s.visible, scale),
        primary: i == 0,
    }).collect()
}

/// The Dock as the "ground" line the taskbar is on Windows (get_taskbar_info).
///
/// The Dock's place comes from the difference between the primary screen's frame and visible
/// frame (no permission needed). Only a Dock at the BOTTOM is a ground: snow falls down, so a
/// Dock on the left or right edge would turn into a drift at the top of the screen; the screen
/// bottom is the ground then. A hidden (auto-hide) Dock leaves no inset and gives None.
///
/// `dock_windows` are the on-screen bounds of the Dock process's own windows (CGWindowList
/// owner "Dock", top-left points). When one of them is the visible Dock (it touches the bottom
/// inset and is narrower than the screen), the ground is narrowed to it so snow does not settle
/// on thin air beside a short Dock.
pub fn dock_ground(primary: &Screen, dock_windows: &[PtRect]) -> Option<PtRect> {
    let f = primary.frame;
    let v = primary.visible;
    let inset = f.bottom() - v.bottom();
    if inset < 1.0 { return None; }
    let strip = PtRect::new(f.x, f.bottom() - inset, f.w, inset);
    let dock = dock_windows.iter()
        .filter(|d| d.h > 0.0 && d.w > 0.0 && d.w < f.w - 1.0 && d.h <= inset + 40.0)
        .filter(|d| d.bottom() >= strip.y + 1.0 && d.y <= f.bottom() && d.x < f.right() && d.right() > f.x)
        .max_by(|a, b| a.w.partial_cmp(&b.w).unwrap_or(std::cmp::Ordering::Equal));
    Some(match dock {
        Some(d) => {
            let l = d.x.max(f.x);
            PtRect::new(l, strip.y, d.right().min(f.right()) - l, inset)
        }
        None => strip,
    })
}

// ── Windows (CGWindowListCopyWindowInfo) ─────────────────────────────────────

/// One entry of CGWindowListCopyWindowInfo (only fields readable without Screen Recording).
#[derive(Clone, Debug, PartialEq)]
pub struct CgWindow {
    /// kCGWindowNumber
    pub id: i64,
    /// kCGWindowOwnerPID
    pub pid: i32,
    /// kCGWindowLayer (0 = normal application windows)
    pub layer: i32,
    /// kCGWindowAlpha
    pub alpha: f64,
    /// kCGWindowOwnerName (the application name, not a window title)
    pub owner: String,
    /// kCGWindowBounds, top-left points
    pub bounds: PtRect,
}

/// System processes whose layer-0 windows are never application surfaces.
const SYSTEM_OWNERS: &[&str] = &["Dock", "Window Server", "WindowManager"];

/// Smallest tracked window side, physical px (as on Windows: skips tooltips, notifications).
const MIN_SIDE_PX: f64 = 60.0;

/// Same JSON shape as the Windows tracker (src/hooks/useWindowTracker.ts).
#[derive(Clone, Serialize, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct TrackedWindow {
    pub hwnd: i64,
    pub title: String,
    pub class_name: String,
    pub left: i32,
    pub top: i32,
    pub right: i32,
    pub bottom: i32,
    pub is_minimized: bool,
    pub is_maximized: bool,
    pub z_order: i32,
    pub occluder_only: bool,
    pub is_foreground: bool,
}

/// Whether a window takes part in tracking: Some(false) = surface, Some(true) = Skypaw's own
/// window (hides what is behind it, gets no snow), None = ignored.
pub fn classify(w: &CgWindow, own_pid: i32, scale: f64) -> Option<bool> {
    if w.layer != 0 || w.alpha <= 0.0 { return None; }
    if w.bounds.w * scale < MIN_SIDE_PX || w.bounds.h * scale < MIN_SIDE_PX { return None; }
    if w.pid == own_pid { return Some(true); }
    if SYSTEM_OWNERS.contains(&w.owner.as_str()) { return None; }
    Some(false)
}

/// The foreground application window: the frontmost layer-0 window of the frontmost
/// application. Sticky like on Windows: while Skypaw itself is frontmost (its main window,
/// Quick Controls) the previous value is kept, so a big app window stays "the active large
/// window". A frontmost app without windows (Finder showing the desktop) clears it.
pub fn foreground_window(list: &[CgWindow], own_pid: i32, frontmost_pid: Option<i32>, previous: i64, scale: f64) -> i64 {
    let Some(pid) = frontmost_pid else { return previous };
    if pid == own_pid { return previous; }
    list.iter()
        .find(|w| w.pid == pid && classify(w, own_pid, scale) == Some(false))
        .map_or(0, |w| w.id)
}

/// The tracked list, front to back (CGWindowList order), in physical px.
pub fn tracked_windows(list: &[CgWindow], own_pid: i32, foreground: i64, scale: f64, screens: &[Screen]) -> Vec<TrackedWindow> {
    let mut out = Vec::new();
    for w in list {
        let Some(occluder_only) = classify(w, own_pid, scale) else { continue };
        let [left, top, right, bottom] = to_phys(&w.bounds, scale);
        let is_maximized = screens.iter().any(|s| w.bounds.approx(&s.visible, 2.0) || w.bounds.approx(&s.frame, 2.0));
        out.push(TrackedWindow {
            hwnd: w.id,
            title: String::new(),
            class_name: if occluder_only { "Skypaw".into() } else { w.owner.clone() },
            left, top, right, bottom,
            is_minimized: false,
            is_maximized,
            z_order: out.len() as i32,
            occluder_only,
            is_foreground: !occluder_only && foreground != 0 && w.id == foreground,
        });
    }
    out
}

/// Did a press at this point (top-left points) land on the desktop or the Dock, i.e. on no
/// window that takes clicks? The macOS counterpart of cursor_play::desktop_at.
///
/// `list` must be the on-screen list WITHOUT desktop elements (wallpaper, desktop icons).
/// Skipped: Skypaw's full-screen layers (the click-through overlay; anything of ours that is
/// not a normal window and covers most of the primary screen), the Dock (the taskbar's
/// counterpart counts as desk), invisible windows and the cursor itself (`cursor_level` and
/// above). Any other window under the point (an app, a menu, the menu bar, Quick Controls,
/// the Skypaw main window) means it is not a desktop press.
pub fn is_desk_point(px: f64, py: f64, list: &[CgWindow], own_pid: i32, primary: &PtRect, cursor_level: i32) -> bool {
    !list.iter().any(|w| {
        if w.alpha <= 0.0 || w.layer >= cursor_level || w.owner == "Dock" { return false; }
        if !w.bounds.contains(px, py) { return false; }
        if w.pid == own_pid && w.layer != 0 && w.bounds.w * w.bounds.h >= 0.9 * primary.w * primary.h { return false; }
        if w.pid == own_pid && w.layer < 0 { return false; }
        true
    })
}

// ── System wallpaper ─────────────────────────────────────────────────────────

/// NSWorkspace desktop-image options as the style names the frontend knows.
/// `scaling` is NSImageScaling (0 proportionally down, 1 axes independently, 2 none,
/// 3 proportionally up or down); `clipping` is NSWorkspaceDesktopImageAllowClippingKey.
/// macOS's "Fill Screen" is 3 + clipping, "Fit to Screen" 3 without, "Stretch" 1, "Center" 2.
pub fn wallpaper_style(scaling: Option<i64>, clipping: Option<bool>) -> &'static str {
    match (scaling, clipping) {
        (Some(1), _) => "stretch",
        (Some(2), _) => "center",
        (Some(0), _) | (Some(3), Some(false)) => "fit",
        _ => "fill",
    }
}

/// HEIF/HEIC still images (macOS ships its wallpapers as .heic). `ftyp` box brand check.
pub fn is_heic(b: &[u8]) -> bool {
    b.len() > 12 && &b[4..8] == b"ftyp" && matches!(&b[8..12], b"heic" | b"heix" | b"heim" | b"heis" | b"mif1" | b"msf1")
}

#[cfg(test)]
mod tests {
    use super::*;

    const OWN: i32 = 500;

    fn win(id: i64, pid: i32, layer: i32, owner: &str, x: f64, y: f64, w: f64, h: f64) -> CgWindow {
        CgWindow { id, pid, layer, alpha: 1.0, owner: owner.into(), bounds: PtRect::new(x, y, w, h) }
    }

    /// 1512×982-point MacBook screen, menu bar 33 pt (notch), Dock 70 pt at the bottom.
    fn laptop() -> Screen {
        Screen { frame: PtRect::new(0.0, 0.0, 1512.0, 982.0), visible: PtRect::new(0.0, 33.0, 1512.0, 879.0) }
    }

    #[test]
    fn appkit_rects_flip_to_top_left() {
        // A window whose AppKit frame is (100, 200) 300×400 on a 982 pt tall primary screen.
        assert_eq!(flip_rect(100.0, 200.0, 300.0, 400.0, 982.0), PtRect::new(100.0, 382.0, 300.0, 400.0));
        // A screen ABOVE the primary has a negative top-left y.
        assert_eq!(flip_rect(0.0, 982.0, 1920.0, 1080.0, 982.0).y, -1080.0);
        assert_eq!(flip_point(10.0, 982.0, 982.0), (10.0, 0.0));
        assert_eq!(flip_point(10.0, 0.0, 982.0), (10.0, 982.0));
    }

    #[test]
    fn physical_px_are_points_times_primary_scale() {
        assert_eq!(to_phys(&PtRect::new(100.0, 382.0, 300.0, 400.0), 2.0), [200, 764, 800, 1564]);
        assert_eq!(to_phys(&PtRect::new(-1920.0, 0.0, 1920.0, 1080.0), 1.0), [-1920, 0, 0, 1080]);
    }

    #[test]
    fn display_layout_matches_the_windows_shape() {
        let ext = Screen { frame: PtRect::new(1512.0, -200.0, 2560.0, 1440.0), visible: PtRect::new(1512.0, -175.0, 2560.0, 1415.0) };
        let l = display_layout(&[laptop(), ext], 2.0);
        assert_eq!(l[0], DisplayInfo { rect: [0, 0, 3024, 1964], work: [0, 66, 3024, 1824], primary: true });
        assert!(!l[1].primary);
        assert_eq!(l[1].rect, [3024, -400, 8144, 2480]);
        let j = serde_json::to_string(&l[0]).unwrap();
        assert_eq!(j, r#"{"rect":[0,0,3024,1964],"work":[0,66,3024,1824],"primary":true}"#);
    }

    #[test]
    fn bottom_dock_is_the_ground() {
        let s = laptop();
        // No Dock window reading: the whole bottom strip.
        assert_eq!(dock_ground(&s, &[]), Some(PtRect::new(0.0, 912.0, 1512.0, 70.0)));
        // The Dock's own window is narrower: the ground follows it.
        let g = dock_ground(&s, &[PtRect::new(400.0, 908.0, 712.0, 74.0)]).unwrap();
        assert_eq!((g.x, g.y, g.w, g.h), (400.0, 912.0, 712.0, 70.0));
        // A full-screen Dock-owned window (Mission Control, Launchpad) is not the Dock.
        assert_eq!(dock_ground(&s, &[PtRect::new(0.0, 0.0, 1512.0, 982.0)]), Some(PtRect::new(0.0, 912.0, 1512.0, 70.0)));
    }

    #[test]
    fn hidden_or_side_dock_is_no_ground() {
        let mut s = laptop();
        s.visible = PtRect::new(0.0, 33.0, 1512.0, 949.0);       // auto-hide: no bottom inset
        assert_eq!(dock_ground(&s, &[]), None);
        s.visible = PtRect::new(70.0, 33.0, 1442.0, 949.0);      // Dock on the left
        assert_eq!(dock_ground(&s, &[]), None);
    }

    #[test]
    fn only_normal_visible_app_windows_are_surfaces() {
        let s = 2.0;
        assert_eq!(classify(&win(1, 10, 0, "Safari", 0.0, 40.0, 800.0, 600.0), OWN, s), Some(false));
        assert_eq!(classify(&win(2, OWN, 0, "Skypaw", 0.0, 40.0, 800.0, 600.0), OWN, s), Some(true), "our main window occludes");
        assert_eq!(classify(&win(3, OWN, 3, "Skypaw", 0.0, 0.0, 1512.0, 982.0), OWN, s), None, "the overlay is not tracked");
        assert_eq!(classify(&win(4, 11, 24, "Window Server", 0.0, 0.0, 1512.0, 33.0), OWN, s), None, "menu bar");
        assert_eq!(classify(&win(5, 12, 20, "Dock", 0.0, 0.0, 1512.0, 982.0), OWN, s), None, "Dock");
        assert_eq!(classify(&win(6, 12, 0, "Dock", 0.0, 0.0, 1512.0, 982.0), OWN, s), None, "Dock at layer 0");
        assert_eq!(classify(&win(7, 13, 0, "Notes", 0.0, 0.0, 25.0, 400.0), OWN, s), None, "50 px wide: too small");
        let mut hidden = win(8, 13, 0, "Notes", 0.0, 0.0, 400.0, 400.0);
        hidden.alpha = 0.0;
        assert_eq!(classify(&hidden, OWN, s), None);
    }

    #[test]
    fn tracked_list_keeps_z_order_and_marks_foreground_and_zoomed() {
        let list = vec![
            win(30, 900, 101, "Safari", 10.0, 10.0, 200.0, 200.0),     // popup menu: skipped
            win(31, 900, 0, "Safari", 0.0, 33.0, 1512.0, 879.0),       // zoomed to the visible frame
            win(32, OWN, 0, "Skypaw", 100.0, 100.0, 800.0, 500.0),
            win(33, 901, 0, "Notes", 200.0, 300.0, 400.0, 300.0),
        ];
        let fg = foreground_window(&list, OWN, Some(900), 0, 2.0);
        assert_eq!(fg, 31);
        let t = tracked_windows(&list, OWN, fg, 2.0, &[laptop()]);
        assert_eq!(t.iter().map(|w| (w.hwnd, w.z_order)).collect::<Vec<_>>(), vec![(31, 0), (32, 1), (33, 2)]);
        assert!(t[0].is_maximized && t[0].is_foreground);
        assert!(t[1].occluder_only && !t[1].is_foreground);
        assert!(!t[2].is_maximized && !t[2].is_foreground);
        assert_eq!((t[2].left, t[2].top, t[2].right, t[2].bottom), (400, 600, 1200, 1200));
        assert!(t.iter().all(|w| w.title.is_empty()), "window titles are never read");
        let j = serde_json::to_value(&t[0]).unwrap();
        for k in ["hwnd", "title", "className", "left", "top", "right", "bottom", "isMinimized", "isMaximized", "zOrder", "occluderOnly", "isForeground"] {
            assert!(j.get(k).is_some(), "{k}");
        }
    }

    #[test]
    fn foreground_is_sticky_while_skypaw_is_frontmost() {
        let list = vec![win(40, 900, 0, "Safari", 0.0, 33.0, 800.0, 600.0)];
        assert_eq!(foreground_window(&list, OWN, Some(OWN), 40, 1.0), 40, "Skypaw frontmost keeps the value");
        assert_eq!(foreground_window(&list, OWN, None, 40, 1.0), 40, "unknown keeps the value");
        assert_eq!(foreground_window(&list, OWN, Some(77), 40, 1.0), 0, "an app without windows (Finder on the desktop)");
        assert_eq!(foreground_window(&list, OWN, Some(900), 0, 1.0), 40);
    }

    #[test]
    fn desk_press_only_on_wallpaper_or_dock() {
        let primary = PtRect::new(0.0, 0.0, 1512.0, 982.0);
        let cursor = 2_147_483_630;
        let list = vec![
            win(1, 77, cursor, "Window Server", 500.0, 500.0, 32.0, 32.0),   // the cursor itself
            win(2, OWN, 3, "Skypaw", 0.0, 0.0, 1512.0, 982.0),               // click-through overlay
            win(3, OWN, 4, "Skypaw", 1400.0, 800.0, 64.0, 64.0),             // Quick Controls
            win(4, 88, 24, "Window Server", 0.0, 0.0, 1512.0, 33.0),         // menu bar
            win(5, 89, 20, "Dock", 0.0, 0.0, 1512.0, 982.0),                 // Dock (full-screen window)
            win(6, 90, 0, "Safari", 100.0, 100.0, 600.0, 400.0),
        ];
        assert!(is_desk_point(510.0, 510.0, &list, OWN, &primary, cursor), "wallpaper under the cursor");
        assert!(is_desk_point(700.0, 950.0, &list, OWN, &primary, cursor), "the Dock counts as desk, like the taskbar");
        assert!(!is_desk_point(200.0, 200.0, &list, OWN, &primary, cursor), "an application window");
        assert!(!is_desk_point(10.0, 10.0, &list, OWN, &primary, cursor), "the menu bar");
        assert!(!is_desk_point(1420.0, 820.0, &list, OWN, &primary, cursor), "Quick Controls");
    }

    #[test]
    fn wallpaper_options_map_to_frontend_styles() {
        assert_eq!(wallpaper_style(None, None), "fill");
        assert_eq!(wallpaper_style(Some(3), Some(true)), "fill");
        assert_eq!(wallpaper_style(Some(3), Some(false)), "fit");
        assert_eq!(wallpaper_style(Some(1), None), "stretch");
        assert_eq!(wallpaper_style(Some(2), Some(true)), "center");
        assert_eq!(wallpaper_style(Some(0), None), "fit");
    }

    #[test]
    fn heic_brand_detection() {
        assert!(is_heic(b"\0\0\0\x18ftypheic\0\0\0\0mif1"));
        assert!(is_heic(b"\0\0\0\x18ftypmif1\0\0\0\0heic"));
        assert!(!is_heic(b"\xFF\xD8\xFF\xE0\0\x10JFIF\0\x01\x01"));
        assert!(!is_heic(b"ftyp"));
    }
}
