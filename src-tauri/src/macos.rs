//! macOS platform layer (design/MACOS_PORT.md): screens, the window list, the cursor, and the
//! AppKit setup of Skypaw's own full-screen windows. The rules that decide what to do with the
//! readings are in `mac_logic.rs` (pure, unit-tested on every platform).
//!
//! Permissions: nothing here needs Accessibility, Screen Recording or Input Monitoring.
//! CGWindowListCopyWindowInfo bounds, layers, owner PIDs and owner (application) names are
//! readable without Screen Recording; window titles are never read. NSEvent.mouseLocation and
//! NSEvent.pressedMouseButtons are readable without Accessibility.
//!
//! Threads: NSScreen and NSWindow are main-thread-only, so those calls go through
//! `dispatch2::run_on_main` (which runs directly when already on the main thread, e.g. inside
//! a sync Tauri command). CGWindowList, NSEvent's class methods and NSWorkspace are used from
//! the tracker thread and the cursor task.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use objc2::MainThreadMarker;
use objc2_app_kit::{NSEvent, NSFloatingWindowLevel, NSScreen, NSWindow, NSWindowCollectionBehavior, NSWorkspace};
use objc2_core_foundation::{CFArray, CFDictionary, CFNumber, CFRetained, CFString, CFType, CGRect};
use objc2_core_graphics::{
    kCGWindowAlpha, kCGWindowBounds, kCGWindowLayer, kCGWindowNumber, kCGWindowOwnerName, kCGWindowOwnerPID,
    CGRectMakeWithDictionaryRepresentation, CGWindowLevelForKey, CGWindowLevelKey, CGWindowListCopyWindowInfo,
    CGWindowListOption,
};
use tauri::Emitter;

use crate::mac_logic::{self, CgWindow, DisplayInfo, PtRect, Screen, TrackedWindow};

// ── Screens ───────────────────────────────────────────────────────────────────

/// NSScreen readings, flipped to top-left points. `screens[0]` is the primary screen (the one
/// with the menu bar, AppKit origin 0,0).
#[derive(Clone, Debug, PartialEq)]
pub struct ScreenCache {
    pub primary_h: f64,
    /// backingScaleFactor of the primary screen: window.devicePixelRatio in the overlay.
    pub scale: f64,
    pub screens: Vec<Screen>,
}

static SCREENS: Mutex<Option<ScreenCache>> = Mutex::new(None);

fn read_screens(mtm: MainThreadMarker) -> Option<ScreenCache> {
    let list = NSScreen::screens(mtm);
    if list.count() == 0 { return None; }
    let primary = list.objectAtIndex(0);
    let primary_h = primary.frame().size.height;
    let scale = primary.backingScaleFactor();
    let screens = list.iter().map(|s| {
        let f = s.frame();
        let v = s.visibleFrame();
        Screen {
            frame: mac_logic::flip_rect(f.origin.x, f.origin.y, f.size.width, f.size.height, primary_h),
            visible: mac_logic::flip_rect(v.origin.x, v.origin.y, v.size.width, v.size.height, primary_h),
        }
    }).collect();
    Some(ScreenCache { primary_h, scale: if scale > 0.0 { scale } else { 1.0 }, screens })
}

/// Fresh screen readings (main thread), also stored for the tracker and the cursor poll.
pub fn screens() -> Option<ScreenCache> {
    let s = dispatch2::run_on_main(read_screens);
    if let (Some(v), Ok(mut g)) = (s.as_ref(), SCREENS.lock()) { *g = Some(v.clone()); }
    s
}

/// The last readings (no main-thread hop); read fresh when there are none yet.
pub fn cached_screens() -> Option<ScreenCache> {
    if let Some(s) = SCREENS.lock().ok().and_then(|g| g.clone()) { return Some(s); }
    screens()
}

/// The primary screen in points (top-left origin: x = y = 0).
pub fn primary_points() -> Option<PtRect> {
    screens().and_then(|s| s.screens.first().map(|p| p.frame))
}

/// The primary screen in physical px (x, y, w, h), like desktop_wallpaper::get_primary_monitor_rect.
pub fn primary_rect_physical() -> (i32, i32, i32, i32) {
    match screens() {
        Some(s) if !s.screens.is_empty() => {
            let [l, t, r, b] = mac_logic::to_phys(&s.screens[0].frame, s.scale);
            (l, t, r - l, b - t)
        }
        _ => (0, 0, 0, 0),
    }
}

/// All displays (physical px): get_display_layout.
pub fn display_layout() -> Vec<DisplayInfo> {
    screens().map(|s| mac_logic::display_layout(&s.screens, s.scale)).unwrap_or_default()
}

/// The Dock as the ground line (physical px), None when hidden or on a side: get_taskbar_info.
pub fn dock_rect_physical() -> Option<[i32; 4]> {
    let s = screens()?;
    let primary = s.screens.first()?;
    let docks: Vec<PtRect> = window_list().into_iter().filter(|w| w.owner == "Dock").map(|w| w.bounds).collect();
    mac_logic::dock_ground(primary, &docks).map(|r| mac_logic::to_phys(&r, s.scale))
}

// ── Window list ───────────────────────────────────────────────────────────────

fn dict_number(d: &CFDictionary<CFString, CFType>, key: &CFString) -> Option<f64> {
    let v = d.get(key)?;
    v.downcast_ref::<CFNumber>().and_then(|n| n.as_f64())
}

/// On-screen windows of the current Space, front to back, without desktop elements
/// (wallpaper, desktop icons, Skypaw's desktop layer).
pub fn window_list() -> Vec<CgWindow> {
    let opts = CGWindowListOption::OptionOnScreenOnly | CGWindowListOption::ExcludeDesktopElements;
    let Some(arr) = CGWindowListCopyWindowInfo(opts, 0) else { return Vec::new() };
    // SAFETY: CGWindowListCopyWindowInfo returns an array of CFDictionary<CFString, CFType>.
    let arr: CFRetained<CFArray<CFDictionary<CFString, CFType>>> = unsafe { CFRetained::cast_unchecked(arr) };
    // SAFETY: the kCGWindow* keys are constant CFStrings exported by CoreGraphics.
    let (k_num, k_pid, k_layer, k_alpha, k_owner, k_bounds) = unsafe {
        (kCGWindowNumber, kCGWindowOwnerPID, kCGWindowLayer, kCGWindowAlpha, kCGWindowOwnerName, kCGWindowBounds)
    };
    arr.to_vec().into_iter().filter_map(|d| {
        let id = dict_number(&d, k_num)? as i64;
        let pid = dict_number(&d, k_pid)? as i32;
        let layer = dict_number(&d, k_layer).unwrap_or(0.0) as i32;
        let alpha = dict_number(&d, k_alpha).unwrap_or(1.0);
        let owner = d.get(k_owner).and_then(|v| v.downcast_ref::<CFString>().map(|s| s.to_string())).unwrap_or_default();
        let bounds = d.get(k_bounds)?;
        let bounds = bounds.downcast_ref::<CFDictionary>()?;
        let mut r = CGRect::default();
        // SAFETY: `bounds` is the CGRect dictionary representation from the window list.
        if !unsafe { CGRectMakeWithDictionaryRepresentation(Some(bounds), &mut r) } { return None; }
        Some(CgWindow { id, pid, layer, alpha, owner, bounds: PtRect::new(r.origin.x, r.origin.y, r.size.width, r.size.height) })
    }).collect()
}

fn own_pid() -> i32 { std::process::id() as i32 }

fn frontmost_pid() -> Option<i32> {
    let app = NSWorkspace::sharedWorkspace().frontmostApplication()?;
    let pid = app.processIdentifier();
    (pid > 0).then_some(pid)
}

// ── Window tracker (the macOS counterpart of window_tracker.rs) ──────────────
// macOS has no WinEvent hooks for other apps' windows without Accessibility, so the on-screen
// list is polled: 20 Hz for a second after anything moved (drags), 5 Hz when idle. An event is
// sent only when the list changed.

const FAST_POLL: Duration = Duration::from_millis(50);
const IDLE_POLL: Duration = Duration::from_millis(200);
const FAST_FOR: Duration = Duration::from_secs(1);
const SCREEN_REFRESH: Duration = Duration::from_secs(2);

static TRACKER_GEN: AtomicU64 = AtomicU64::new(0);
static TRACKING: AtomicBool = AtomicBool::new(false);
static TRACKED: Mutex<Vec<TrackedWindow>> = Mutex::new(Vec::new());
static TRACKER_APP: Mutex<Option<tauri::AppHandle>> = Mutex::new(None);

pub fn start_tracking(app: tauri::AppHandle) {
    if let Ok(mut g) = TRACKER_APP.lock() { *g = Some(app.clone()); }
    if TRACKING.swap(true, Ordering::AcqRel) {
        // Already running: push the current snapshot to the (re)started overlay.
        let _ = app.emit("atmos://windows-updated", get_all_windows());
        return;
    }
    let generation = TRACKER_GEN.fetch_add(1, Ordering::AcqRel) + 1;
    let _ = screens();
    std::thread::spawn(move || {
        let own = own_pid();
        let mut foreground = 0i64;
        let mut last_change = Instant::now();
        let mut last_screens = Instant::now();
        while TRACKING.load(Ordering::Acquire) && TRACKER_GEN.load(Ordering::Acquire) == generation {
            if last_screens.elapsed() >= SCREEN_REFRESH { let _ = screens(); last_screens = Instant::now(); }
            let changed = objc2::rc::autoreleasepool(|_| {
                let Some(sc) = cached_screens() else { return false };
                let list = window_list();
                foreground = mac_logic::foreground_window(&list, own, frontmost_pid(), foreground, sc.scale);
                let next = mac_logic::tracked_windows(&list, own, foreground, sc.scale, &sc.screens);
                let mut g = match TRACKED.lock() { Ok(g) => g, Err(_) => return false };
                if *g == next { return false; }
                *g = next;
                true
            });
            if changed && TRACKER_GEN.load(Ordering::Acquire) == generation {
                last_change = Instant::now();
                let app = TRACKER_APP.lock().ok().and_then(|g| g.clone());
                if let Some(app) = app { let _ = app.emit("atmos://windows-updated", get_all_windows()); }
            }
            std::thread::sleep(if last_change.elapsed() < FAST_FOR { FAST_POLL } else { IDLE_POLL });
        }
    });
}

pub fn stop_tracking() {
    TRACKING.store(false, Ordering::Release);
    TRACKER_GEN.fetch_add(1, Ordering::AcqRel);
    if let Ok(mut g) = TRACKER_APP.lock() { *g = None; }
    if let Ok(mut g) = TRACKED.lock() { g.clear(); }
}

/// The last tracked list, front to back (get_tracked_windows).
pub fn get_all_windows() -> Vec<TrackedWindow> {
    TRACKED.lock().map(|g| g.clone()).unwrap_or_default()
}

// ── Cursor (the macOS counterpart of cursor_play.rs) ─────────────────────────

/// Cursor position in physical px (top-left origin of the primary screen).
pub fn cursor_physical() -> Option<(i32, i32)> {
    let sc = SCREENS.lock().ok().and_then(|g| g.clone())?;
    let p = NSEvent::mouseLocation();
    let (x, y) = mac_logic::flip_point(p.x, p.y, sc.primary_h);
    Some(((x * sc.scale).round() as i32, (y * sc.scale).round() as i32))
}

/// Primary (left) mouse button held. NSEvent.pressedMouseButtons, bit 0.
pub fn primary_button_down() -> bool {
    NSEvent::pressedMouseButtons() & 1 != 0
}

/// Did a press at this point (physical px) land on the desktop or the Dock? Read once per press.
pub fn desktop_at(x: i32, y: i32) -> bool {
    let Some(sc) = SCREENS.lock().ok().and_then(|g| g.clone()) else { return false };
    let Some(primary) = sc.screens.first().map(|s| s.frame) else { return false };
    let cursor_level = CGWindowLevelForKey(CGWindowLevelKey::CursorWindowLevelKey);
    objc2::rc::autoreleasepool(|_| {
        mac_logic::is_desk_point(x as f64 / sc.scale, y as f64 / sc.scale, &window_list(), own_pid(), &primary, cursor_level)
    })
}

// ── Skypaw's own windows ──────────────────────────────────────────────────────

/// Run `f` with the window's NSWindow on the main thread.
fn with_ns_window(win: &tauri::WebviewWindow, f: impl FnOnce(&NSWindow, MainThreadMarker) + Send) -> Result<(), String> {
    let ptr = win.ns_window().map_err(|e| e.to_string())? as usize;
    if ptr == 0 { return Err("no NSWindow".into()); }
    dispatch2::run_on_main(move |mtm| {
        // SAFETY: Tauri returned this window's live NSWindow; we are on the main thread.
        let w = unsafe { &*(ptr as *const NSWindow) };
        f(w, mtm);
    });
    Ok(())
}

fn primary_frame(mtm: MainThreadMarker) -> Option<CGRect> {
    let list = NSScreen::screens(mtm);
    (list.count() > 0).then(|| list.objectAtIndex(0).frame())
}

/// The animated wallpaper layer: one level above the system wallpaper window
/// (kCGDesktopWindowLevel + 1), so it is drawn over the picture but far below the desktop icons
/// (kCGDesktopIconWindowLevel = desktop + 20). At the bare desktop level the two would be
/// ordered by who came forward last, and the wallpaper process re-orders its window on a
/// Space switch or picture change. Present on every Space, fixed during Mission Control, out
/// of the window cycle, never hidden with the app, and never receiving the mouse.
pub fn make_desktop_layer(win: &tauri::WebviewWindow) -> Result<(), String> {
    with_ns_window(win, |w, mtm| {
        w.setLevel(CGWindowLevelForKey(CGWindowLevelKey::DesktopWindowLevelKey) as isize + 1);
        w.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::Stationary | NSWindowCollectionBehavior::IgnoresCycle,
        );
        w.setIgnoresMouseEvents(true);
        w.setHasShadow(false);
        w.setCanHide(false);
        if let Some(f) = primary_frame(mtm) { w.setFrame_display(f, true); }
    })
}

/// The effects overlay: NSFloatingWindowLevel (3). Above every normal application window (the
/// snow has to fall in front of them), but below the Dock (20), the menu bar (24), menus and
/// pop-ups (101), alerts and system UI, so it never covers what the user clicks on top of their
/// apps. It also joins full-screen Spaces (fullScreenAuxiliary); the large-window rule then
/// rests the snow there, as on Windows. Clicks pass through it (set_ignore_cursor_events) except
/// while Snow Play captures the mouse.
pub fn make_overlay(win: &tauri::WebviewWindow) -> Result<(), String> {
    with_ns_window(win, |w, mtm| {
        w.setLevel(NSFloatingWindowLevel);
        w.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::Stationary
                | NSWindowCollectionBehavior::FullScreenAuxiliary | NSWindowCollectionBehavior::IgnoresCycle,
        );
        w.setHasShadow(false);
        w.setOpaque(false);
        w.setCanHide(false);
        if let Some(f) = primary_frame(mtm) { w.setFrame_display(f, true); }
    })
}

/// Quick Controls: one level above the overlay so it is never under the snow.
pub fn make_quick_controls(win: &tauri::WebviewWindow) -> Result<(), String> {
    with_ns_window(win, |w, _| {
        w.setLevel(NSFloatingWindowLevel + 1);
        w.setCollectionBehavior(
            NSWindowCollectionBehavior::CanJoinAllSpaces | NSWindowCollectionBehavior::FullScreenAuxiliary | NSWindowCollectionBehavior::IgnoresCycle,
        );
        w.setHasShadow(false);
        w.setCanHide(false);
    })
}

/// Show without making the window key or activating Skypaw (Tauri's show() calls
/// makeKeyAndOrderFront, which would take keyboard focus from the main window).
pub fn order_front(win: &tauri::WebviewWindow) -> Result<(), String> {
    with_ns_window(win, |w, _| w.orderFrontRegardless())
}

/// Re-fit the overlay and the desktop layer to the primary screen after a display change.
pub fn refit_layers(app: &tauri::AppHandle) {
    use tauri::Manager;
    for label in ["atmos-overlay", "atmos-desktop"] {
        if let Some(w) = app.get_webview_window(label) {
            let _ = with_ns_window(&w, |w, mtm| { if let Some(f) = primary_frame(mtm) { w.setFrame_display(f, true); } });
        }
    }
}

/// The wallpaper id of the running desktop layer (the counterpart of desktop_wallpaper state).
pub static DESKTOP_WALLPAPER: Mutex<Option<String>> = Mutex::new(None);
