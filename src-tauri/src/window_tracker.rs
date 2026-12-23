#![allow(dead_code)]
/// Window tracker — enumerates visible top-level application windows and watches them
/// via WinEvent hooks so the frontend always has an up-to-date list of positions.
///
/// Design:
///   • A dedicated OS thread calls SetWinEventHook and runs a Windows message loop.
///   • Hook callbacks update the global WINDOW_MAP + ZORDER_LIST and emit Tauri events (throttled).
///   • ZORDER_LIST is populated by EnumWindows (which walks front-to-back) so windows[0] = topmost.
///   • Z-order is refreshed on FOREGROUND / SHOW / MINIMIZEEND events.
///   • LOCATIONCHANGE only updates position (z-order doesn't change during drags).
///   • The public API: start_tracking / stop_tracking / get_all_windows.

use std::collections::HashMap;
use std::sync::{Mutex, LazyLock};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use serde::Serialize;

use windows::Win32::Foundation::{BOOL, HMODULE, HWND, LPARAM, WPARAM, RECT};
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
use windows::Win32::UI::Accessibility::{
    SetWinEventHook, UnhookWinEvent, HWINEVENTHOOK,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, GetAncestor, GetClassNameW, GetForegroundWindow, GetWindowLongW, GetWindowRect, GetWindowTextW,
    GetWindowThreadProcessId, GA_ROOT,
    IsIconic, IsWindowVisible, IsZoomed,
    GetMessageW, DispatchMessageW, TranslateMessage,
    PostThreadMessageW, SetTimer, KillTimer,
    GWL_EXSTYLE, MSG, WM_QUIT, WM_TIMER, WS_EX_TOOLWINDOW,
};

/// Delay before re-reading z-order after a focus/show/restore event. The
/// WinEvent can arrive before Windows has finished re-stacking the windows.
const ZORDER_SETTLE_MS: u32 = 150;
/// Delay after the last LOCATIONCHANGE before the final geometry is re-read.
const MOVE_SETTLE_MS: u32 = 250;

// WinEvent flag constants (from winuser.h).
// Own-process events are NOT skipped: the ATMOS main window must be tracked
// as an occluder so z-order and position stay correct when it moves or gains focus.
const WINEVENT_OUTOFCONTEXT:   u32 = 0x0000;

// WinEvent event constants
const EVENT_OBJECT_LOCATIONCHANGE: u32 = 0x800B;
const EVENT_OBJECT_DESTROY:        u32 = 0x8001;
const EVENT_OBJECT_SHOW:           u32 = 0x8002;
const EVENT_OBJECT_HIDE:           u32 = 0x8003;
const EVENT_SYSTEM_MINIMIZESTART:  u32 = 0x0016;
const EVENT_SYSTEM_MINIMIZEEND:    u32 = 0x0017;
const EVENT_SYSTEM_FOREGROUND:     u32 = 0x0003;

// System window classes to skip.
// ApplicationFrameHostWindow is intentionally NOT excluded: it is the
// real top-level window for WinUI3 apps (Notepad, etc.) and passes all
// remaining guards (visible, not cloaked, has title, ≥60×60).  Invisible
// UWP shell chrome instances are caught by the DWM cloaking check instead.
// Windows.UI.Composition.DesktopWindowContentBridge: full-screen transparent
// compositor layer spawned by WinUI3/XAML Island apps.  It is visible but
// covers the entire monitor and would occlude every other tracked window.
// MSTaskSwWClass: the running-apps section inside the taskbar — tracked
// separately via taskbarDriftRef, so exclude here to avoid duplicate snow.
const SKIP_CLASSES: &[&str] = &[
    "Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd",
    "DV2ControlHost", "SysShadow", "Windows.UI.Core.CoreWindow",
    "ATMOS",
    "tooltips_class32", "msctls_statusbar32", "ComboLBox",
    // WinAppSDK tooltips / flyouts / menus ("Pop-upHost"), e.g. Windows 11
    // Notepad's hover tooltips: transient, must not collect snow piles.
    "Microsoft.UI.Content.PopupWindowSiteBridge",
    "Windows.UI.Composition.DesktopWindowContentBridge",
    "MSTaskSwWClass",
];

// ── Serialisable window info emitted to the frontend ─────────────────────────

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TrackedWindow {
    pub hwnd:         i64,
    pub title:        String,
    pub class_name:   String,
    pub left:         i32,
    pub top:          i32,
    pub right:        i32,
    pub bottom:       i32,
    pub is_minimized: bool,
    pub is_maximized: bool,
    /// Z-order index: 0 = topmost (front), increasing = further back.
    /// Set dynamically by get_all_windows() from ZORDER_LIST position.
    pub z_order:      i32,
    /// ATMOS's own windows: they hide windows behind them but never
    /// receive snow/rain/leaves themselves.
    pub occluder_only: bool,
    /// The application window the user is working in (see FOREGROUND_APP).
    pub is_foreground: bool,
}

/// The foreground *application* window. Sticky: activating the taskbar, Start,
/// the tray, a tooltip/popup or any ATMOS window (Quick Controls, overlay, main)
/// keeps the previous value, so a maximized app stays "the active large window"
/// while the user clicks Quick Controls. Clicking the desktop clears it.
static FOREGROUND_APP: Mutex<i64> = Mutex::new(0);

const SHELL_TRANSIENT_CLASSES: &[&str] = &[
    "Shell_TrayWnd", "Shell_SecondaryTrayWnd", "Windows.UI.Core.CoreWindow",
    "XamlExplorerHostIslandWindow", "NotifyIconOverflowWindow", "TopLevelWindowForOverflowXamlIsland",
    "tooltips_class32", "Microsoft.UI.Content.PopupWindowSiteBridge", "#32768", "ForegroundStaging",
    "MultitaskingViewFrame", "TaskSwitcherWnd",
];

/// Apply the foreground rules to a newly activated window.
unsafe fn note_foreground(hwnd: HWND) {
    if hwnd.0.is_null() { return; }
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    let root = if root.0.is_null() { hwnd } else { root };
    if unsafe { is_own_process(root) } { return; }
    let class = unsafe { get_class_name(root) };
    if SHELL_TRANSIENT_CLASSES.contains(&class.as_str()) { return; }
    let v = if class == "Progman" || class == "WorkerW" { 0 } else { root.0 as i64 };
    if let Ok(mut g) = FOREGROUND_APP.lock() { *g = v; }
}

// ── Global state (accessible from hook callbacks) ────────────────────────────

static WINDOW_MAP:        LazyLock<Mutex<HashMap<i64, TrackedWindow>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));
/// Windows in front-to-back Z-order (EnumWindows order: index 0 = topmost).
static ZORDER_LIST:       LazyLock<Mutex<Vec<i64>>> =
    LazyLock::new(|| Mutex::new(Vec::new()));
static APP_HANDLE:        Mutex<Option<tauri::AppHandle>> = Mutex::new(None);
static TRACKER_THREAD_ID: Mutex<u32>                      = Mutex::new(0);
/// Millisecond timestamp of the last event emission (throttle to ~20 fps).
static LAST_EMIT_TICK:    Mutex<u64>                      = Mutex::new(0);
/// A trailing emit is scheduled so the final position of a drag is never dropped.
static TRAILING_PENDING:  AtomicBool                      = AtomicBool::new(false);
/// Serialises start/stop so repeated overlay restarts never spawn duplicate hook threads.
static LIFECYCLE_LOCK:    Mutex<()>                       = Mutex::new(());
/// ATMOS's own full-screen windows (overlay, desktop layer). Never tracked:
/// their extended styles are not a reliable filter (Tao rewrites them, and
/// Snow Play clears WS_EX_TRANSPARENT), and as an "occluder" the topmost
/// overlay would hide every snow surface.
static EXCLUDED_HWNDS:    Mutex<Vec<i64>>                 = Mutex::new(Vec::new());

/// Register / unregister an ATMOS-owned window that must never be tracked.
pub fn set_excluded(hwnd: isize, excluded: bool) {
    if let Ok(mut v) = EXCLUDED_HWNDS.lock() {
        v.retain(|&h| h != hwnd as i64);
        if excluded { v.push(hwnd as i64); }
    }
    // Drop it from the current snapshot immediately.
    if excluded {
        if let Ok(mut map) = WINDOW_MAP.lock() { map.remove(&(hwnd as i64)); }
        if let Ok(mut list) = ZORDER_LIST.lock() { list.retain(|&x| x != hwnd as i64); }
    }
}
/// Thread-timer id of the pending z-order settle pass (0 = none). Tracker thread only.
static SETTLE_TIMER:      AtomicUsize                     = AtomicUsize::new(0);

// ── Public API ───────────────────────────────────────────────────────────────

pub fn start_tracking(app_handle: tauri::AppHandle) -> Result<(), String> {
    let _lifecycle = LIFECYCLE_LOCK.lock().map_err(|e| e.to_string())?;

    // Store the app handle so hook callbacks can emit events.
    if let Ok(mut guard) = APP_HANDLE.lock() {
        *guard = Some(app_handle);
    }

    // Already running — just push a fresh snapshot to the (re)started overlay.
    if TRACKER_THREAD_ID.lock().map(|g| *g != 0).unwrap_or(false) {
        emit_update_immediate();
        return Ok(());
    }

    let (ready_tx, ready_rx) = std::sync::mpsc::channel::<()>();

    std::thread::spawn(move || {
        // Record this thread's ID so stop_tracking can post WM_QUIT.
        let tid = unsafe { GetCurrentThreadId() };
        if let Ok(mut guard) = TRACKER_THREAD_ID.lock() {
            *guard = tid;
        }
        let _ = ready_tx.send(());
        SETTLE_TIMER.store(0, Ordering::Relaxed);

        // Register WinEvent hooks — fires on THIS thread (WINEVENT_OUTOFCONTEXT).
        let hook_location = unsafe {
            SetWinEventHook(
                EVENT_OBJECT_LOCATIONCHANGE, EVENT_OBJECT_LOCATIONCHANGE,
                HMODULE::default(),
                Some(winevent_callback),
                0, 0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        // Two hooks, each with eventMin <= eventMax. (A single DESTROY..FOREGROUND
        // range has min > max and silently receives nothing, which froze z-order.)
        let hook_system = unsafe {
            SetWinEventHook(
                EVENT_SYSTEM_FOREGROUND, EVENT_SYSTEM_MINIMIZEEND,
                HMODULE::default(),
                Some(winevent_callback),
                0, 0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        let hook_object = unsafe {
            SetWinEventHook(
                EVENT_OBJECT_DESTROY, EVENT_OBJECT_HIDE,
                HMODULE::default(),
                Some(winevent_callback),
                0, 0,
                WINEVENT_OUTOFCONTEXT,
            )
        };
        if hook_location.0.is_null() || hook_system.0.is_null() || hook_object.0.is_null() {
            eprintln!("[ATMOS tracker] SetWinEventHook failed: loc={} sys={} obj={}",
                !hook_location.0.is_null(), !hook_system.0.is_null(), !hook_object.0.is_null());
        }

        // Snapshot all current visible windows (builds ZORDER_LIST + WINDOW_MAP).
        unsafe { note_foreground(GetForegroundWindow()); }
        unsafe { enumerate_all_windows(); }
        emit_update_immediate();

        // Blocking message loop — exits on WM_QUIT.
        let mut msg = MSG::default();
        loop {
            let ret = unsafe { GetMessageW(&mut msg, None, 0, 0) };
            if ret.0 == 0 { break; }  // WM_QUIT
            if ret.0 == -1 { break; } // error
            if msg.message == WM_TIMER && msg.hwnd.0.is_null()
                && msg.wParam.0 == SETTLE_TIMER.load(Ordering::Relaxed)
            {
                unsafe { let _ = KillTimer(None, msg.wParam.0); }
                SETTLE_TIMER.store(0, Ordering::Relaxed);
                unsafe { enumerate_all_windows(); }
                emit_update_immediate();
                continue;
            }
            unsafe {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
        }

        // Cleanup.
        if !hook_location.0.is_null() { unsafe { let _ = UnhookWinEvent(hook_location); } }
        if !hook_system.0.is_null()   { unsafe { let _ = UnhookWinEvent(hook_system); } }
        if !hook_object.0.is_null()   { unsafe { let _ = UnhookWinEvent(hook_object); } }
        if let Ok(mut guard) = TRACKER_THREAD_ID.lock() {
            if *guard == tid { *guard = 0; }
        }
    });

    ready_rx
        .recv_timeout(std::time::Duration::from_secs(2))
        .map_err(|_| "window tracker thread failed to start".to_string())
}

pub fn stop_tracking() {
    let _lifecycle = LIFECYCLE_LOCK.lock();
    // Signal the message loop thread to exit.
    if let Ok(guard) = TRACKER_THREAD_ID.lock() {
        let tid = *guard;
        if tid != 0 {
            unsafe {
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
    }
    if let Ok(mut g) = APP_HANDLE.lock() { *g = None; }
    if let Ok(mut g) = WINDOW_MAP.lock() { g.clear(); }
    if let Ok(mut g) = ZORDER_LIST.lock() { g.clear(); }
    if let Ok(mut g) = TRACKER_THREAD_ID.lock() { *g = 0; }
}

/// Returns windows in Z-order (index 0 = topmost/frontmost window).
/// Each TrackedWindow has z_order set to its index in this list.
pub fn get_all_windows() -> Vec<TrackedWindow> {
    let list = match ZORDER_LIST.lock() {
        Ok(g) => g.clone(),
        Err(_) => return vec![],
    };
    let map = match WINDOW_MAP.lock() {
        Ok(g) => g.clone(),
        Err(_) => return vec![],
    };
    let fg = FOREGROUND_APP.lock().map(|g| *g).unwrap_or(0);
    list.iter()
        .enumerate()
        .filter_map(|(z_idx, hwnd_val)| {
            let mut win = map.get(hwnd_val)?.clone();
            win.z_order = z_idx as i32;
            win.is_foreground = fg != 0 && *hwnd_val == fg;
            Some(win)
        })
        .collect()
}

// ── WinEvent callback ─────────────────────────────────────────────────────────

unsafe extern "system" fn winevent_callback(
    _hook:      HWINEVENTHOOK,
    event:      u32,
    hwnd:       HWND,
    id_object:  i32,
    id_child:   i32,
    _thread:    u32,
    _time:      u32,
) {
    // OBJID_WINDOW = 0, CHILDID_SELF = 0 — only process real window events.
    if id_object != 0 || id_child != 0 { return; }

    let hwnd_val = hwnd.0 as i64;

    match event {
        EVENT_OBJECT_DESTROY | EVENT_OBJECT_HIDE => {
            // Window gone: remove from both structures (ignore untracked/child windows)
            let tracked = WINDOW_MAP.lock().map(|m| m.contains_key(&hwnd_val)).unwrap_or(false);
            if !tracked { return; }
            if let Ok(mut map) = WINDOW_MAP.lock() { map.remove(&hwnd_val); }
            if let Ok(mut list) = ZORDER_LIST.lock() { list.retain(|&x| x != hwnd_val); }
            emit_update_immediate();
        }
        EVENT_SYSTEM_MINIMIZESTART => {
            if let Ok(mut map) = WINDOW_MAP.lock() {
                if let Some(w) = map.get_mut(&hwnd_val) {
                    w.is_minimized = true;
                }
            }
            // Minimized windows are excluded from tracking
            if let Ok(mut list) = ZORDER_LIST.lock() { list.retain(|&x| x != hwnd_val); }
            emit_update_immediate();
        }
        EVENT_SYSTEM_MINIMIZEEND | EVENT_OBJECT_SHOW | EVENT_SYSTEM_FOREGROUND => {
            // Z-order may have changed (focus switched, window appeared, restored).
            // Child windows (controls, browser render widgets) never change it.
            if event == EVENT_OBJECT_SHOW && !unsafe { is_top_level(hwnd) } { return; }
            if event == EVENT_SYSTEM_FOREGROUND { unsafe { note_foreground(hwnd); } }
            // Re-enumerate now for responsiveness, then once more after the
            // stacking has settled (one pending settle pass at a time).
            unsafe { enumerate_all_windows(); }
            emit_update_throttled();
            if SETTLE_TIMER.load(Ordering::Relaxed) == 0 {
                let id = unsafe { SetTimer(None, 0, ZORDER_SETTLE_MS, None) };
                SETTLE_TIMER.store(id, Ordering::Relaxed);
            }
        }
        EVENT_OBJECT_LOCATIONCHANGE => {
            // Only top-level windows are surfaces; a titled child window (e.g.
            // "Chrome Legacy Window") must never become a fake surface inside
            // its parent's client area.
            if !unsafe { is_top_level(hwnd) } { return; }
            // Window moved/resized — only update position (z-order unchanged during drags).
            // A window coming back from minimized (e.g. maximized directly while it
            // kept the foreground, which raises neither MINIMIZEEND nor FOREGROUND)
            // must re-enter the Z-order list right away, not after the settle pass.
            if unsafe { update_window_position(hwnd) } {
                unsafe { enumerate_all_windows(); }
                emit_update_immediate();
                return;
            }
            emit_update_throttled();
            // The DWM frame bounds read above can lag the move that raised the
            // event, and a programmatic move/snap sends no later event to fix it,
            // so a stale rect would persist (snow left floating where the window
            // used to be). Re-read everything once movement has settled: thread
            // timers with a matching id are replaced, so this debounces a drag
            // into a single pass after the last LOCATIONCHANGE.
            let pending = SETTLE_TIMER.load(Ordering::Relaxed);
            let id = unsafe { SetTimer(None, pending, MOVE_SETTLE_MS, None) };
            if id != 0 { SETTLE_TIMER.store(id, Ordering::Relaxed); }
        }
        _ => {}
    }
}

// ── Internal helpers ──────────────────────────────────────────────────────────

/// Full re-enumeration: clears and rebuilds WINDOW_MAP + ZORDER_LIST in Z-order.
/// EnumWindows walks windows front-to-back, so list[0] is the topmost window.
unsafe fn enumerate_all_windows() {
    // Re-apply the foreground rules to the real foreground window. Activation
    // can pass through the desktop (which clears FOREGROUND_APP) and come back
    // to the same window without a new EVENT_SYSTEM_FOREGROUND — e.g. a window
    // that stays foreground while minimized and is then maximized again — so
    // the sticky value is reconciled on every full pass (the same rules apply:
    // ATMOS and transient shell windows keep the previous value).
    unsafe { note_foreground(GetForegroundWindow()); }
    // Build a complete snapshot off-lock, then swap it in, so readers never
    // observe a half-populated (or empty) list mid-enumeration.
    let mut snapshot: Vec<TrackedWindow> = Vec::new();
    let _ = unsafe {
        EnumWindows(Some(enum_callback), LPARAM(std::ptr::addr_of_mut!(snapshot) as isize))
    };
    let list: Vec<i64> = snapshot.iter().map(|w| w.hwnd).collect();
    let map: HashMap<i64, TrackedWindow> = snapshot.into_iter().map(|w| (w.hwnd, w)).collect();
    if let Ok(mut g) = WINDOW_MAP.lock() { *g = map; }
    if let Ok(mut g) = ZORDER_LIST.lock() { *g = list; }
}

/// Callback for EnumWindows — called once per top-level window in Z-order (front to back).
unsafe extern "system" fn enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let snapshot = unsafe { &mut *(lparam.0 as *mut Vec<TrackedWindow>) };
    if let Some(occluder_only) = unsafe { classify(hwnd) } {
        if let Some(tw) = unsafe { build_tracked_window(hwnd, occluder_only) } {
            snapshot.push(tw);
        }
    }
    BOOL(1)
}

unsafe fn is_top_level(hwnd: HWND) -> bool {
    let root = unsafe { GetAncestor(hwnd, GA_ROOT) };
    root == hwnd
}

/// Update only the position/size of a window without changing its Z-order.
/// Used for LOCATIONCHANGE events (high-frequency during drags).
/// Returns true when the window is visible again but missing from the Z-order
/// list (it was minimized), so the caller should re-enumerate.
unsafe fn update_window_position(hwnd: HWND) -> bool {
    let hwnd_val = hwnd.0 as i64;

    // Build the full record before taking any lock: reading a window title can
    // send a message to the owning thread, which must never happen under a lock.
    let fresh = unsafe { classify(hwnd) }
        .and_then(|occluder_only| unsafe { build_tracked_window(hwnd, occluder_only) });

    let Some(tw) = fresh else {
        // Window no longer qualifies — remove it
        if let Ok(mut map) = WINDOW_MAP.lock() { map.remove(&hwnd_val); }
        if let Ok(mut list) = ZORDER_LIST.lock() { list.retain(|&x| x != hwnd_val); }
        return false;
    };

    // Separate statements: never hold both locks at once here.
    let missing = ZORDER_LIST.lock().map(|l| !l.contains(&hwnd_val)).unwrap_or(false);
    let was_minimized = WINDOW_MAP.lock().map(|m| m.get(&hwnd_val).map_or(false, |w| w.is_minimized)).unwrap_or(false);
    let restored = !tw.is_minimized && missing && was_minimized;

    if let Ok(mut map) = WINDOW_MAP.lock() {
        if let Some(existing) = map.get_mut(&hwnd_val) {
            // Update position fields in-place (z_order preserved via ZORDER_LIST)
            existing.left         = tw.left;
            existing.top          = tw.top;
            existing.right        = tw.right;
            existing.bottom       = tw.bottom;
            existing.is_minimized = tw.is_minimized;
            existing.is_maximized = tw.is_maximized;
        } else {
            // Window not yet in map (newly appeared during drag): add it.
            // Z-order will be corrected on next full re-enumerate.
            map.insert(hwnd_val, tw);
            if let Ok(mut list) = ZORDER_LIST.lock() {
                if !list.contains(&hwnd_val) { list.push(hwnd_val); }
            }
        }
    }
    restored
}

unsafe fn is_own_process(hwnd: HWND) -> bool {
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
    pid != 0 && pid == unsafe { GetCurrentProcessId() }
}

/// None = ignore; Some(false) = surface window; Some(true) = ATMOS occluder only.
unsafe fn classify(hwnd: HWND) -> Option<bool> {
    if !unsafe { IsWindowVisible(hwnd) }.as_bool() { return None; }

    // Skip cloaked windows: virtual-desktop inactive surfaces, transparent
    // UWP shell chrome, etc. These are invisible to the user even though
    // IsWindowVisible returns true.
    let mut cloaked: u32 = 0;
    let _ = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_CLOAKED,
            std::ptr::addr_of_mut!(cloaked).cast(),
            std::mem::size_of::<u32>() as u32,
        )
    };
    if cloaked != 0 { return None; }

    // Skip tool windows (they don't appear in the taskbar). This also excludes
    // the ATMOS overlay itself, even while Snow Play clears its WS_EX_TRANSPARENT.
    // Skip transparent windows (WS_EX_TRANSPARENT): they are click-through
    // overlay layers (e.g. Chrome compositor sheets) that never visually block
    // other windows, so snow must not accumulate on them and they must not
    // participate in occlusion culling.
    let ex_style = unsafe { GetWindowLongW(hwnd, GWL_EXSTYLE) } as u32;
    if ex_style & WS_EX_TOOLWINDOW.0 != 0 { return None; }
    if ex_style & 0x0000_0020u32 != 0 { return None; } // WS_EX_TRANSPARENT

    // Skip tiny windows (tooltips, notifications).
    let mut rect = RECT::default();
    if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() { return None; }
    let w = rect.right - rect.left;
    let h = rect.bottom - rect.top;
    if w < 60 || h < 60 { return None; }

    // ATMOS's own visible top-level windows (the main UI) block the view of
    // windows behind them, so keep them as occluders. Identified by process
    // id rather than title so no WM_GETTEXT is sent to our own UI thread.
    if unsafe { is_own_process(hwnd) } {
        let excluded = EXCLUDED_HWNDS.lock().map(|v| v.contains(&(hwnd.0 as i64))).unwrap_or(true);
        return if excluded { None } else { Some(true) };
    }

    let class = unsafe { get_class_name(hwnd) };
    for &skip in SKIP_CLASSES {
        if class == skip { return None; }
    }

    // Skip windows with no title text.
    let title = unsafe { get_window_text(hwnd) };
    if title.is_empty() { return None; }

    Some(false)
}

unsafe fn build_tracked_window(hwnd: HWND, occluder_only: bool) -> Option<TrackedWindow> {
    // Prefer DWM extended frame bounds: gives the VISIBLE window rect without
    // the invisible 7-8 px resize shadow Windows 10/11 adds on left/right/bottom.
    let mut rect = RECT::default();
    let dwm_ok = unsafe {
        DwmGetWindowAttribute(
            hwnd,
            DWMWA_EXTENDED_FRAME_BOUNDS,
            std::ptr::addr_of_mut!(rect).cast(),
            std::mem::size_of::<RECT>() as u32,
        ).is_ok()
    };
    if !dwm_ok {
        if unsafe { GetWindowRect(hwnd, &mut rect) }.is_err() { return None; }
    }

    let w = rect.right - rect.left;
    let h = rect.bottom - rect.top;
    if w < 60 || h < 60 { return None; }

    let title = if occluder_only { "ATMOS".to_string() } else { unsafe { get_window_text(hwnd) } };

    Some(TrackedWindow {
        hwnd:         hwnd.0 as i64,
        title,
        class_name:   unsafe { get_class_name(hwnd) },
        left:         rect.left,
        top:          rect.top,
        right:        rect.right,
        bottom:       rect.bottom,
        is_minimized: unsafe { IsIconic(hwnd) }.as_bool(),
        is_maximized: unsafe { IsZoomed(hwnd) }.as_bool(),
        z_order:      0, // set dynamically by get_all_windows()
        occluder_only,
        is_foreground: false, // set dynamically by get_all_windows()
    })
}

unsafe fn get_window_text(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetWindowTextW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..len as usize])
}

unsafe fn get_class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..len as usize])
}

/// Emit without throttle — for discrete events (close, minimize).
fn emit_update_immediate() {
    emit_internal();
}

/// Emit throttled to ~20 fps — for LOCATIONCHANGE flood during drag.
fn emit_update_throttled() {
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0);

    if let Ok(mut last) = LAST_EMIT_TICK.lock() {
        if now.saturating_sub(*last) < 50 { // 50 ms ≈ 20 fps
            // Throttled: guarantee one trailing emit so the final resting
            // position of a drag/resize always reaches the frontend.
            if !TRAILING_PENDING.swap(true, Ordering::AcqRel) {
                std::thread::spawn(|| {
                    std::thread::sleep(std::time::Duration::from_millis(60));
                    TRAILING_PENDING.store(false, Ordering::Release);
                    emit_internal();
                });
            }
            return;
        }
        *last = now;
    }
    emit_internal();
}

fn emit_internal() {
    use tauri::Emitter;
    if let Ok(guard) = APP_HANDLE.lock() {
        if let Some(handle) = &*guard {
            let windows = get_all_windows();
            let _ = handle.emit("atmos://windows-updated", &windows);
        }
    }
}
