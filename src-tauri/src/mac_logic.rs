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
///
/// The Dock's own window covers the whole screen on current macOS, so usually none of them is
/// narrower: then `width` (the Dock's width in points from [`dock_width`]) centres the ground
/// on the screen, as the Dock itself is centred. Without either, the whole bottom strip.
pub fn dock_ground(primary: &Screen, dock_windows: &[PtRect], width: Option<f64>) -> Option<PtRect> {
    let f = primary.frame;
    let v = primary.visible;
    let inset = f.bottom() - v.bottom();
    if inset < 1.0 { return None; }
    let strip = PtRect::new(f.x, f.bottom() - inset, f.w, inset);
    let dock = dock_windows.iter()
        .filter(|d| d.h > 0.0 && d.w > 0.0 && d.w < f.w - 1.0 && d.h <= inset + 40.0)
        .filter(|d| d.bottom() >= strip.y + 1.0 && d.y <= f.bottom() && d.x < f.right() && d.right() > f.x)
        .max_by(|a, b| a.w.partial_cmp(&b.w).unwrap_or(std::cmp::Ordering::Equal));
    Some(match (dock, width) {
        (Some(d), _) => {
            let l = d.x.max(f.x);
            PtRect::new(l, strip.y, d.right().min(f.right()) - l, inset)
        }
        (None, Some(w)) if w > 0.0 && w < f.w => {
            let top = strip.y + DOCK_GLASS_BELOW_VISIBLE;
            PtRect::new(f.x + (f.w - w) / 2.0, top, w, f.bottom() - top)
        }
        _ => strip,
    })
}

// ── The Dock's width (no permission) ─────────────────────────────────────────

/// One entry of com.apple.dock `persistent-apps`.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DockTile {
    /// `tile-type`: "file-tile" (an app), "spacer-tile", "small-spacer-tile".
    pub kind: String,
    /// `tile-data` / `bundle-identifier` (empty for spacers).
    pub id: String,
}

/// What decides the Dock's width, readable without any permission: its settings
/// (com.apple.dock) and the regular running applications.
#[derive(Clone, Debug, Default, PartialEq)]
pub struct DockInputs {
    /// `tilesize`, points.
    pub tile: f64,
    pub pinned: Vec<DockTile>,
    /// `show-recents`: running and recent apps that are not pinned get their own section.
    pub show_recents: bool,
    /// `recent-apps` bundle ids (the recents section, when shown).
    pub recent_ids: Vec<String>,
    /// `persistent-others`: folders and stacks right of the divider.
    pub others: usize,
    /// Bundle ids of the running apps with a Dock icon (activation policy regular).
    pub running_ids: Vec<String>,
}

const FINDER: &str = "com.apple.finder";

/// Tiles in the Dock: (app section incl. Finder and running apps that are not pinned, recents
/// section, right section incl. Trash). On macOS 15 a running app that is not pinned sits at
/// the end of the app section (lab/mac); the recents section holds the recent apps that are
/// neither pinned nor running, when "Show suggested and recent apps" is on.
/// Minimized windows (when they are not minimized into their app's icon) are not counted: they
/// cannot be read without Accessibility, so the estimate is then a little short.
pub fn dock_tiles(i: &DockInputs) -> (f64, f64, f64) {
    let mut apps = 1.0; // Finder, always first
    let mut seen: Vec<&str> = vec![FINDER];
    for t in &i.pinned {
        apps += match t.kind.as_str() { "small-spacer-tile" => DOCK_SMALL_SPACER, _ => 1.0 };
        if !t.id.is_empty() { seen.push(&t.id); }
    }
    for id in &i.running_ids {
        if !seen.contains(&id.as_str()) { seen.push(id); apps += 1.0; }
    }
    let mut recents = 0.0;
    if i.show_recents {
        for id in &i.recent_ids {
            if !seen.contains(&id.as_str()) { seen.push(id); recents += 1.0; }
        }
    }
    (apps, recents, i.others as f64 + 1.0)
}

/// A tile's pitch for a `tilesize` (points). Measured on macOS 15 (lab/mac, Apple silicon and
/// Intel): 36 -> 38, 48 -> 52, 64 -> 68, i.e. 17/16 of the size, rounded to an even number.
pub fn dock_pitch(tile: f64) -> f64 { 2.0 * (tile * 17.0 / 32.0 + 0.5).floor() }

/// The Dock's width (points) at rest on a screen `screen_w` points wide: every tile takes one
/// pitch, a divider 0.45 of it, and the two ends 3 points together each (lab/mac: within 2 points
/// at every size measured). A Dock that would not fit leaves about 0.79 of a pitch free at each
/// side and shrinks its tiles to fit. Magnification grows it only under the cursor.
pub fn dock_width(i: &DockInputs, screen_w: f64) -> Option<f64> {
    if !(i.tile > 0.0) || !(screen_w > 0.0) { return None; }
    let (apps, recents, right) = dock_tiles(i);
    let dividers = if recents > 0.0 { 2.0 } else { 1.0 };
    let units = apps + recents + right + dividers * DOCK_DIVIDER;
    let mut pitch = dock_pitch(i.tile);
    if units * pitch + DOCK_ENDS + 2.0 * DOCK_SIDE_ROOM * pitch > screen_w {
        pitch = (screen_w - DOCK_ENDS) / (units + 2.0 * DOCK_SIDE_ROOM);
    }
    Some(units * pitch + DOCK_ENDS)
}

/// Calibration (lab/mac): a divider and the free room beside a full Dock, in pitches; the two
/// ends together, in points; a small spacer, in tiles.
const DOCK_DIVIDER: f64 = 0.45;
const DOCK_SIDE_ROOM: f64 = 0.79;
const DOCK_ENDS: f64 = 6.0;
const DOCK_SMALL_SPACER: f64 = 0.5;
/// The top of the Dock's glass, where the snow rests, sits this far below the bottom of the
/// visible frame. lab/mac: the Accessibility frame starts 4 pt above the visible frame and the
/// glass 5 pt below that frame, at every tile size on both runners (a ground any higher
/// leaves a dark gap under the snow).
const DOCK_GLASS_BELOW_VISIBLE: f64 = 1.0;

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
    /// Off screen but not closed (another Space, minimized into the Dock, or its app hidden):
    /// sent after the on-screen windows so the overlay keeps the window's snow for its return.
    pub parked: bool,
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

fn to_tracked(w: &CgWindow, occluder_only: bool, foreground: i64, scale: f64, screens: &[Screen], z_order: i32, parked: bool) -> TrackedWindow {
    let [left, top, right, bottom] = to_phys(&w.bounds, scale);
    let is_maximized = screens.iter().any(|s| w.bounds.approx(&s.visible, 2.0) || w.bounds.approx(&s.frame, 2.0));
    TrackedWindow {
        hwnd: w.id,
        title: String::new(),
        class_name: if occluder_only { "Skypaw".into() } else { w.owner.clone() },
        left, top, right, bottom,
        is_minimized: false,
        is_maximized,
        z_order,
        occluder_only,
        is_foreground: !parked && !occluder_only && foreground != 0 && w.id == foreground,
        parked,
    }
}

/// The tracked list, front to back (CGWindowList order), in physical px.
pub fn tracked_windows(list: &[CgWindow], own_pid: i32, foreground: i64, scale: f64, screens: &[Screen]) -> Vec<TrackedWindow> {
    let mut out = Vec::new();
    for w in list {
        let Some(occluder_only) = classify(w, own_pid, scale) else { continue };
        let z = out.len() as i32;
        out.push(to_tracked(w, occluder_only, foreground, scale, screens, z, false));
    }
    out
}

/// Should a window that was tracked (or parked) before and is not on screen now be parked?
/// `all` is the full window list (kCGWindowListOptionAll: every Space, minimized windows,
/// hidden apps), `on_screen` the on-screen list of the same poll. A window still in the full
/// list but off screen has not closed: it is on another Space, minimized into the Dock, or
/// its app was hidden. Telling a minimized window from one on another Space needs
/// Accessibility, so all of them are parked (their snow comes back with them). A window that
/// is gone from the full list closed (or its app quit): not parked, its snow is released.
/// Skypaw's own windows and windows that no longer qualify as surfaces are never parked.
pub fn is_parked(id: i64, all: &[CgWindow], on_screen: &[CgWindow], own_pid: i32, scale: f64) -> bool {
    if on_screen.iter().any(|w| w.id == id) { return false; }
    all.iter().any(|w| w.id == id && classify(w, own_pid, scale) == Some(false))
}

/// The parked windows among `candidates` (ids tracked or parked in the previous poll that are
/// not on screen now), in full-list order, numbered after `z_base` on-screen windows.
pub fn parked_windows(
    all: &[CgWindow], on_screen: &[CgWindow], candidates: &[i64], own_pid: i32, scale: f64, screens: &[Screen], z_base: i32,
) -> Vec<TrackedWindow> {
    let mut out = Vec::new();
    for w in all {
        if !candidates.contains(&w.id) || out.iter().any(|t: &TrackedWindow| t.hwnd == w.id) { continue; }
        if !is_parked(w.id, all, on_screen, own_pid, scale) { continue; }
        let z = z_base + out.len() as i32;
        out.push(to_tracked(w, false, 0, scale, screens, z, true));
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
        assert_eq!(dock_ground(&s, &[], None), Some(PtRect::new(0.0, 912.0, 1512.0, 70.0)));
        // The Dock's own window is narrower: the ground follows it.
        let g = dock_ground(&s, &[PtRect::new(400.0, 908.0, 712.0, 74.0)], Some(500.0)).unwrap();
        assert_eq!((g.x, g.y, g.w, g.h), (400.0, 912.0, 712.0, 70.0));
        // A full-screen Dock-owned window (Mission Control, Launchpad) is not the Dock.
        assert_eq!(dock_ground(&s, &[PtRect::new(0.0, 0.0, 1512.0, 982.0)], None), Some(PtRect::new(0.0, 912.0, 1512.0, 70.0)));
    }

    fn tile(kind: &str, id: &str) -> DockTile { DockTile { kind: kind.into(), id: id.into() } }

    #[test]
    fn dock_tiles_count_finder_pinned_running_recents_and_trash() {
        let mut i = DockInputs {
            tile: 48.0,
            pinned: vec![tile("file-tile", "com.apple.Safari"), tile("file-tile", "com.apple.mail"), tile("small-spacer-tile", "")],
            show_recents: false,
            recent_ids: vec!["com.apple.TextEdit".into(), "com.apple.Safari".into(), "com.atmos.desktop".into()],
            others: 1,
            running_ids: vec![FINDER.into(), "com.apple.Safari".into(), "com.atmos.desktop".into(), "com.atmos.desktop".into()],
        };
        // Finder + 2 apps + a small spacer + Skypaw (running, not pinned, once) | Downloads + Trash.
        assert_eq!(dock_tiles(&i), (4.0 + DOCK_SMALL_SPACER, 0.0, 2.0));
        // Recents on: TextEdit gets the recents section (Safari is pinned, Skypaw already shown).
        i.show_recents = true;
        assert_eq!(dock_tiles(&i), (4.0 + DOCK_SMALL_SPACER, 1.0, 2.0));
        i.tile = 0.0;
        assert_eq!(dock_width(&i, 1512.0), None);
    }

    /// The macOS 15 runners' stock Dock: Finder, 16 or 17 pinned apps, Downloads, Trash.
    fn stock(tile: f64, extra: usize, intel: bool) -> DockInputs {
        let n = if intel { 16 } else { 17 } + extra;
        DockInputs {
            tile, show_recents: true, others: 1,
            pinned: (0..n).map(|k| tile_id(k)).collect(),
            ..Default::default()
        }
    }
    fn tile_id(k: usize) -> DockTile { tile("file-tile", &format!("app.{k}")) }

    #[test]
    fn dock_width_matches_the_lab_measurements() {
        assert_eq!((dock_pitch(36.0), dock_pitch(48.0), dock_pitch(64.0)), (38.0, 52.0, 68.0));
        // (tile size, extra apps, Intel runner?, screen width, AX width of the Dock)
        let cases = [
            (36.0, 0, true, 1920.0, 746.0), (48.0, 0, true, 1920.0, 1018.0), (64.0, 0, true, 1920.0, 1328.0),
            (48.0, 3, true, 1920.0, 1174.0), (64.0, 3, true, 1920.0, 1532.0),
            (36.0, 0, false, 1024.0, 784.0),
            // Too wide for a 1024-point screen: the Dock shrinks itself.
            (48.0, 0, false, 1024.0, 950.0), (64.0, 0, false, 1024.0, 950.0), (48.0, 3, false, 1024.0, 960.0),
        ];
        for (ts, extra, intel, sw, ax) in cases {
            let w = dock_width(&stock(ts, extra, intel), sw).unwrap();
            assert!((w - ax).abs() <= 2.5, "tilesize {ts} +{extra} intel={intel} on {sw}: {w} vs {ax}");
        }
    }

    #[test]
    fn an_estimated_width_centres_the_ground_on_the_docks_glass() {
        let s = laptop();
        let g = dock_ground(&s, &[PtRect::new(0.0, 0.0, 1512.0, 982.0)], Some(700.0)).unwrap();
        assert_eq!((g.x, g.y, g.w, g.h), (406.0, 913.0, 700.0, 69.0));
        // Wider than the screen: the whole strip.
        assert_eq!(dock_ground(&s, &[], Some(2000.0)), Some(PtRect::new(0.0, 912.0, 1512.0, 70.0)));
    }

    #[test]
    fn hidden_or_side_dock_is_no_ground() {
        let mut s = laptop();
        s.visible = PtRect::new(0.0, 33.0, 1512.0, 949.0);       // auto-hide: no bottom inset
        assert_eq!(dock_ground(&s, &[], None), None);
        s.visible = PtRect::new(70.0, 33.0, 1442.0, 949.0);      // Dock on the left
        assert_eq!(dock_ground(&s, &[], None), None);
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
        assert!(t.iter().all(|w| !w.parked));
        for k in ["hwnd", "title", "className", "left", "top", "right", "bottom", "isMinimized", "isMaximized", "zOrder", "occluderOnly", "isForeground", "parked"] {
            assert!(j.get(k).is_some(), "{k}");
        }
    }

    #[test]
    fn off_screen_windows_that_still_exist_are_parked() {
        let s = 2.0;
        let safari = win(50, 900, 0, "Safari", 0.0, 33.0, 800.0, 600.0);   // on another Space now
        let notes = win(51, 901, 0, "Notes", 100.0, 100.0, 400.0, 300.0);  // still on screen
        let ours = win(52, OWN, 0, "Skypaw", 100.0, 100.0, 800.0, 500.0);  // our main window, other Space
        let menu = win(53, 900, 101, "Safari", 10.0, 10.0, 200.0, 200.0);  // a menu, never a surface
        let all = vec![safari.clone(), notes.clone(), ours.clone(), menu.clone()];
        let on_screen = vec![notes.clone()];
        assert!(is_parked(50, &all, &on_screen, OWN, s), "off screen, still listed: another Space or minimized");
        assert!(!is_parked(51, &all, &on_screen, OWN, s), "on screen: tracked, not parked");
        assert!(!is_parked(52, &all, &on_screen, OWN, s), "Skypaw's own windows are never parked");
        assert!(!is_parked(53, &all, &on_screen, OWN, s), "not a surface");
        assert!(!is_parked(54, &all, &on_screen, OWN, s), "gone from the full list: closed, its snow falls");

        let p = parked_windows(&all, &on_screen, &[50, 52, 54], OWN, s, &[laptop()], 1);
        assert_eq!(p.len(), 1);
        assert_eq!((p[0].hwnd, p[0].z_order, p[0].parked), (50, 1, true));
        assert!(!p[0].is_foreground && !p[0].occluder_only);
        assert_eq!((p[0].left, p[0].top, p[0].right, p[0].bottom), (0, 66, 1600, 1266));
        // Only candidates (windows that had a surface) are reported: other Spaces' windows
        // that were never on screen are not.
        assert!(parked_windows(&all, &on_screen, &[], OWN, s, &[laptop()], 0).is_empty());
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
