/// Windows desktop wallpaper engine — WorkerW injection technique.
///
/// Multi-strategy detection for Windows 10 and Windows 11.
/// All strategies run in order; the first to find the render-target WorkerW wins.
/// Full diagnostics are logged to stderr and returned in the error string so the
/// UI can surface them when detection fails.

use std::ffi::c_void;
use std::sync::Mutex;
use std::time::Duration;

use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT, WPARAM};
use windows::Win32::Graphics::Gdi::{
    GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTOPRIMARY,
};
use windows::Win32::UI::WindowsAndMessaging::{
    EnumWindows, FindWindowExW, FindWindowW, GetClassNameW,
    GetParent, GetWindowLongW, GetWindowRect, GetWindowTextW, IsWindowVisible,
    SendMessageTimeoutW, SetParent, SetWindowLongW, SetWindowPos, ShowWindow,
    GWL_EXSTYLE, HWND_BOTTOM, SMTO_NORMAL, SWP_NOACTIVATE, SWP_SHOWWINDOW, SW_HIDE,
    WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
};
use windows::core::PCWSTR;

// ── Global state ──────────────────────────────────────────────────────────────

#[derive(Clone)]
pub struct DesktopWindowState {
    pub window_hwnd: isize,
    pub wallpaper_id: String,
}

static DESKTOP_STATE: Mutex<Option<DesktopWindowState>> = Mutex::new(None);

pub fn set_state(state: Option<DesktopWindowState>) {
    if let Ok(mut guard) = DESKTOP_STATE.lock() {
        *guard = state;
    }
}

pub fn get_state() -> Option<DesktopWindowState> {
    DESKTOP_STATE.lock().ok()?.clone()
}

// ── Window info helpers ───────────────────────────────────────────────────────

#[inline]
fn null_hwnd() -> HWND {
    HWND(std::ptr::null_mut())
}

unsafe fn get_class_name(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetClassNameW(hwnd, &mut buf) };
    String::from_utf16_lossy(&buf[..len.max(0) as usize])
}

unsafe fn get_window_text(hwnd: HWND) -> String {
    let mut buf = [0u16; 256];
    let len = unsafe { GetWindowTextW(hwnd, &mut buf) };
    let s = String::from_utf16_lossy(&buf[..len.max(0) as usize]);
    if s.len() > 32 { format!("{}…", &s[..32]) } else { s }
}

unsafe fn get_window_rect(hwnd: HWND) -> RECT {
    let mut r = RECT::default();
    unsafe { let _ = GetWindowRect(hwnd, &mut r as *mut RECT); }
    r
}

unsafe fn hwnd_info(hwnd: HWND) -> String {
    if hwnd.0.is_null() {
        return "NULL".into();
    }
    let cls = unsafe { get_class_name(hwnd) };
    let txt = unsafe { get_window_text(hwnd) };
    let r = unsafe { get_window_rect(hwnd) };
    let vis = if unsafe { IsWindowVisible(hwnd) }.as_bool() { "VIS" } else { "HID" };
    let parent_str = unsafe { GetParent(hwnd) }
        .map(|h| format!("par={:?}", h.0 as isize))
        .unwrap_or_else(|_| "par=none".into());
    format!(
        "HWND={:08X} cls=[{:<20}] txt=[{:<20}] ({},{},{},{}) {} {}",
        hwnd.0 as usize,
        &cls[..cls.len().min(20)],
        &txt[..txt.len().min(20)],
        r.left, r.top, r.right, r.bottom,
        vis, parent_str
    )
}

// ── Strategy 1: classic top-level scan ───────────────────────────────────────
// Walk every top-level window; if it has SHELLDLL_DefView as a child, find
// the WorkerW that follows it in Z-order — that is the render target.

struct S1State {
    workerw: HWND,
    log: String,
}

unsafe extern "system" fn s1_enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
    unsafe {
        let state = &mut *(lparam.0 as *mut S1State);
        let cls = get_class_name(hwnd);

        let defview = FindWindowExW(
            hwnd, null_hwnd(),
            windows::core::w!("SHELLDLL_DefView"), PCWSTR::null(),
        ).unwrap_or(null_hwnd());

        if !defview.0.is_null() {
            state.log += &format!("  S1: found SHELLDLL_DefView in {}\n", hwnd_info(hwnd));
            state.log += &format!("      DefView: {}\n", hwnd_info(defview));

            // The render-target WorkerW is the first WorkerW in Z-order below hwnd
            let render = FindWindowExW(
                null_hwnd(), hwnd,
                windows::core::w!("WorkerW"), PCWSTR::null(),
            ).unwrap_or(null_hwnd());

            if !render.0.is_null() {
                state.log += &format!("  S1: render WorkerW = {}\n", hwnd_info(render));
                state.workerw = render;
                return BOOL(0); // stop enumeration
            }
            state.log += "  S1: no sibling WorkerW in Z-order\n";
        }

        // Log all WorkerW windows for diagnosis even if they don't match
        if cls == "WorkerW" {
            state.log += &format!("  S1: WorkerW (no DefView child): {}\n", hwnd_info(hwnd));
        }

        BOOL(1)
    }
}

// ── Strategy 4: monitor-sized WorkerW fallback ────────────────────────────────
// If none of the above work, find any WorkerW whose rect matches the primary
// monitor and that has no visible children (empty render surface).
// This is a last-resort heuristic — only safe if S1-S3 all fail.

struct S4State {
    workerw: HWND,
    log: String,
    mon_rect: RECT,
}

unsafe extern "system" fn s4_enum_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
    unsafe {
        let state = &mut *(lparam.0 as *mut S4State);
        let cls = get_class_name(hwnd);

        if cls != "WorkerW" {
            return BOOL(1);
        }

        let r = get_window_rect(hwnd);
        let m = &state.mon_rect;

        // Does this WorkerW cover (at least) the monitor area?
        let covers_monitor = r.left <= m.left && r.top <= m.top
            && r.right >= m.right && r.bottom >= m.bottom;

        if !covers_monitor {
            return BOOL(1);
        }

        // Does it have a SHELLDLL_DefView child (= icon layer, NOT our target)?
        let has_defview = !FindWindowExW(
            hwnd, null_hwnd(),
            windows::core::w!("SHELLDLL_DefView"), PCWSTR::null(),
        ).unwrap_or(null_hwnd()).0.is_null();

        state.log += &format!(
            "  S4: monitor-sized WorkerW (has_defview={}) {}\n",
            has_defview, hwnd_info(hwnd)
        );

        if !has_defview && state.workerw.0.is_null() {
            state.workerw = hwnd;
            // Don't stop — keep looking so we log all candidates
        }

        BOOL(1)
    }
}

// ── Full dump callback (diagnosis only) ──────────────────────────────────────

unsafe extern "system" fn dump_toplevel_callback(hwnd: HWND, lparam: LPARAM) -> BOOL {
    unsafe {
        let log = &mut *(lparam.0 as *mut String);
        let cls = get_class_name(hwnd);

        // Only log "interesting" windows to keep the output manageable
        let interesting = matches!(
            cls.as_str(),
            "WorkerW" | "Progman" | "SHELLDLL_DefView"
                | "SysListView32" | "Shell_TrayWnd"
                | "DV2ControlHost" | "MozillaWindowClass"
        );
        if !interesting {
            return BOOL(1);
        }

        log.push_str(&format!("[top] {}\n", hwnd_info(hwnd)));

        // Log direct children
        let mut child = FindWindowExW(hwnd, null_hwnd(), PCWSTR::null(), PCWSTR::null())
            .unwrap_or(null_hwnd());
        let mut n = 0usize;
        while !child.0.is_null() && n < 8 {
            log.push_str(&format!("  [child] {}\n", hwnd_info(child)));
            child = FindWindowExW(hwnd, child, PCWSTR::null(), PCWSTR::null())
                .unwrap_or(null_hwnd());
            n += 1;
        }

        BOOL(1)
    }
}

// ── Main discovery function ───────────────────────────────────────────────────

/// Finds the WorkerW behind desktop icons using 4 strategies.
/// Returns `(hwnd, diagnostic_log)`. `hwnd == 0` on failure.
/// The diagnostic log is printed to stderr and also returned so callers can
/// include it in user-visible error messages.
pub fn find_worker_w_with_diagnostics() -> (isize, String) {
    let mut log = String::from("=== ATMOS WorkerW detection ===\n");

    unsafe {
        // ── 1. Find Progman ───────────────────────────────────────────────────
        let progman = FindWindowW(windows::core::w!("Progman"), PCWSTR::null())
            .unwrap_or(null_hwnd());

        if progman.0.is_null() {
            log += "ERROR: Progman window not found.\n";
            log += "Make sure Windows Explorer (desktop shell) is running.\n";
        } else {
            log += &format!("Progman: {}\n", hwnd_info(progman));
        }

        // ── 2. Send 0x052C (spawns the behind-icons WorkerW) ─────────────────
        if !progman.0.is_null() {
            // Send twice — some Windows 11 builds need two passes
            for pass in 1u32..=2 {
                let _ = SendMessageTimeoutW(
                    progman, 0x052C,
                    WPARAM(0), LPARAM(0),
                    SMTO_NORMAL, 1000, None,
                );
                log += &format!("  Sent 0x052C (pass {})\n", pass);
            }
            // 150 ms: Win11 sometimes defers WorkerW creation after 0x052C
            std::thread::sleep(Duration::from_millis(150));
        }

        // ── 3. Log Progman's current children ────────────────────────────────
        if !progman.0.is_null() {
            log += "Progman direct children:\n";
            let mut ch = FindWindowExW(progman, null_hwnd(), PCWSTR::null(), PCWSTR::null())
                .unwrap_or(null_hwnd());
            while !ch.0.is_null() {
                log += &format!("  {}\n", hwnd_info(ch));
                // grandchildren (one level)
                let mut gc = FindWindowExW(ch, null_hwnd(), PCWSTR::null(), PCWSTR::null())
                    .unwrap_or(null_hwnd());
                while !gc.0.is_null() {
                    log += &format!("    {}\n", hwnd_info(gc));
                    gc = FindWindowExW(ch, gc, PCWSTR::null(), PCWSTR::null())
                        .unwrap_or(null_hwnd());
                }
                ch = FindWindowExW(progman, ch, PCWSTR::null(), PCWSTR::null())
                    .unwrap_or(null_hwnd());
            }
        }

        // ── Strategy 1: classic top-level scan ───────────────────────────────
        log += "\n--- Strategy 1 (classic top-level) ---\n";
        let mut s1 = S1State { workerw: null_hwnd(), log: String::new() };
        let _ = EnumWindows(
            Some(s1_enum_callback),
            LPARAM(&mut s1 as *mut S1State as isize),
        );
        log += &s1.log;

        if !s1.workerw.0.is_null() {
            log += "Strategy 1 SUCCESS\n";
            eprintln!("[ATMOS]\n{}", log);
            return (s1.workerw.0 as isize, log);
        }
        log += "Strategy 1 failed\n";

        // ── Strategy 2: WorkerW children of Progman ──────────────────────────
        //
        // Handles two confirmed Windows arrangements:
        //
        // A) Windows 11 (this machine):
        //      Progman → SHELLDLL_DefView (icons, direct child)
        //              → WorkerW (render target, no DefView inside, full-screen)
        //    The DefView is NOT inside any WorkerW; WorkerW without DefView IS the target.
        //
        // B) Classic Win10/early Win11:
        //      Progman → WorkerW₁ (contains DefView = icon layer)
        //              → WorkerW₂ (sibling, empty = render target)
        //    OR Progman is itself the icon host and sibling WorkerWs exist below.
        if !progman.0.is_null() {
            log += "\n--- Strategy 2 (WorkerW child of Progman) ---\n";

            let (_, _, mw, mh) = get_primary_monitor_rect();
            let mut icon_layer_ww = null_hwnd();  // WorkerW that owns the icon layer
            let mut render_ww     = null_hwnd();  // WorkerW without DefView, full-screen
            let mut prev          = null_hwnd();

            loop {
                let ww = FindWindowExW(
                    progman, prev,
                    windows::core::w!("WorkerW"), PCWSTR::null(),
                ).unwrap_or(null_hwnd());
                if ww.0.is_null() { break; }

                let defview = FindWindowExW(
                    ww, null_hwnd(),
                    windows::core::w!("SHELLDLL_DefView"), PCWSTR::null(),
                ).unwrap_or(null_hwnd());

                let r = get_window_rect(ww);
                let covers_monitor = (r.right - r.left) >= mw && (r.bottom - r.top) >= mh;

                log += &format!(
                    "  WorkerW child: {}  has_defview={}  covers_monitor={}\n",
                    hwnd_info(ww), !defview.0.is_null(), covers_monitor
                );

                if !defview.0.is_null() {
                    icon_layer_ww = ww;
                    log += "    → icon layer\n";
                } else if covers_monitor && render_ww.0.is_null() {
                    render_ww = ww;
                    log += "    → render target candidate (no DefView, full-screen)\n";
                }

                prev = ww;
            }

            // --- Case A: Windows 11 — DefView is directly under Progman, WorkerW is the render target
            if !render_ww.0.is_null() {
                // Confirm: DefView is under Progman as a direct child (not inside render_ww)
                let progman_defview = FindWindowExW(
                    progman, null_hwnd(),
                    windows::core::w!("SHELLDLL_DefView"), PCWSTR::null(),
                ).unwrap_or(null_hwnd());

                if !progman_defview.0.is_null() {
                    log += "  Win11 pattern: DefView is a direct Progman child; full-screen WorkerW is render target\n";
                    log += &format!("  render target = {}\n", hwnd_info(render_ww));
                    log += "Strategy 2 SUCCESS (Windows 11 variant)\n";
                    eprintln!("[ATMOS]\n{}", log);
                    return (render_ww.0 as isize, log);
                }

                // Also fine: icon WorkerW + render WorkerW are both Progman children (classic variant)
                if !icon_layer_ww.0.is_null() {
                    log += "  Classic variant: icon WorkerW + render WorkerW, both Progman children\n";
                    log += &format!("  render target = {}\n", hwnd_info(render_ww));
                    log += "Strategy 2 SUCCESS (classic Progman-child variant)\n";
                    eprintln!("[ATMOS]\n{}", log);
                    return (render_ww.0 as isize, log);
                }
            }

            // --- Case B: icon WorkerW found, look for the sibling that follows it
            if !icon_layer_ww.0.is_null() {
                let sibling = FindWindowExW(
                    progman, icon_layer_ww,
                    windows::core::w!("WorkerW"), PCWSTR::null(),
                ).unwrap_or(null_hwnd());

                if !sibling.0.is_null() {
                    log += &format!("  classic sibling render target = {}\n", hwnd_info(sibling));
                    log += "Strategy 2 SUCCESS (classic sibling)\n";
                    eprintln!("[ATMOS]\n{}", log);
                    return (sibling.0 as isize, log);
                }
                log += "  no sibling WorkerW after icon layer\n";
            }

            log += "Strategy 2 failed\n";
        }

        // ── Strategy 3: SHELLDLL_DefView directly under Progman ──────────────
        if !progman.0.is_null() {
            log += "\n--- Strategy 3 (DefView direct child of Progman) ---\n";
            let defview = FindWindowExW(
                progman, null_hwnd(),
                windows::core::w!("SHELLDLL_DefView"), PCWSTR::null(),
            ).unwrap_or(null_hwnd());

            if !defview.0.is_null() {
                log += &format!("  DefView under Progman: {}\n", hwnd_info(defview));
                // Find WorkerW that is next after Progman in global Z-order
                let render = FindWindowExW(
                    null_hwnd(), progman,
                    windows::core::w!("WorkerW"), PCWSTR::null(),
                ).unwrap_or(null_hwnd());

                if !render.0.is_null() {
                    log += &format!("  render WorkerW: {}\n", hwnd_info(render));
                    log += "Strategy 3 SUCCESS\n";
                    eprintln!("[ATMOS]\n{}", log);
                    return (render.0 as isize, log);
                }
                log += "  no WorkerW after Progman in Z-order\n";
            } else {
                log += "  no SHELLDLL_DefView directly under Progman\n";
            }
            log += "Strategy 3 failed\n";
        }

        // ── Strategy 4: monitor-sized WorkerW with no SHELLDLL_DefView ───────
        log += "\n--- Strategy 4 (monitor-sized WorkerW heuristic) ---\n";
        let (_, _, mw, mh) = get_primary_monitor_rect();
        let mon_rect = RECT { left: 0, top: 0, right: mw, bottom: mh };
        let mut s4 = S4State { workerw: null_hwnd(), log: String::new(), mon_rect };
        let _ = EnumWindows(
            Some(s4_enum_callback),
            LPARAM(&mut s4 as *mut S4State as isize),
        );
        log += &s4.log;

        if !s4.workerw.0.is_null() {
            log += &format!("Strategy 4 candidate: {}\n", hwnd_info(s4.workerw));
            log += "Strategy 4 SUCCESS (heuristic)\n";
            eprintln!("[ATMOS]\n{}", log);
            return (s4.workerw.0 as isize, log);
        }
        log += "Strategy 4 failed\n";

        // ── Full interesting-window dump for diagnosis ────────────────────────
        log += "\n--- Top-level window dump (WorkerW/Progman/Shell only) ---\n";
        let mut dump = String::new();
        let _ = EnumWindows(
            Some(dump_toplevel_callback),
            LPARAM(&mut dump as *mut String as isize),
        );
        log += &dump;

        eprintln!("[ATMOS] WorkerW NOT FOUND:\n{}", log);
        (0, log)
    }
}

// ── Monitor geometry ──────────────────────────────────────────────────────────

/// Returns (x, y, width, height) of the primary monitor in screen coordinates.
pub fn get_primary_monitor_rect() -> (i32, i32, i32, i32) {
    unsafe {
        let hmon = MonitorFromWindow(null_hwnd(), MONITOR_DEFAULTTOPRIMARY);
        let mut info = MONITORINFO {
            cbSize: std::mem::size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let _ = GetMonitorInfoW(hmon, &mut info);
        let rc = info.rcMonitor;
        (rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top)
    }
}

/// One display: monitor rect and work area (excludes the taskbar), physical px.
#[derive(serde::Serialize, Clone, Debug, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct DisplayInfo {
    pub rect: [i32; 4],
    pub work: [i32; 4],
    pub primary: bool,
}

unsafe extern "system" fn monitor_enum_cb(
    hmon: windows::Win32::Graphics::Gdi::HMONITOR,
    _hdc: windows::Win32::Graphics::Gdi::HDC,
    _rc: *mut RECT,
    lparam: LPARAM,
) -> BOOL {
    unsafe {
        let out = &mut *(lparam.0 as *mut Vec<DisplayInfo>);
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if GetMonitorInfoW(hmon, &mut info).as_bool() {
            let (m, w) = (info.rcMonitor, info.rcWork);
            out.push(DisplayInfo {
                rect: [m.left, m.top, m.right, m.bottom],
                work: [w.left, w.top, w.right, w.bottom],
                primary: info.dwFlags & 1 != 0, // MONITORINFOF_PRIMARY
            });
        }
    }
    BOOL(1)
}

/// All displays (physical pixels, per-monitor-DPI-aware process).
pub fn get_display_layout() -> Vec<DisplayInfo> {
    let mut out: Vec<DisplayInfo> = Vec::new();
    unsafe {
        let _ = windows::Win32::Graphics::Gdi::EnumDisplayMonitors(
            None, None, Some(monitor_enum_cb), LPARAM(&mut out as *mut Vec<DisplayInfo> as isize),
        );
    }
    out
}

// ── Window attachment / detachment ───────────────────────────────────────────

/// Where a child of `parent` must be placed (parent-client coordinates) so that it
/// covers the monitor whose top-left is `monitor_xy` (screen coordinates).
///
/// TASK 053: Explorer's WorkerW spans the whole *virtual* screen, whose origin is
/// the top-left of the leftmost / topmost monitor. With a monitor left of or above
/// the primary that origin is negative (e.g. -1920,0), so client (0,0) is NOT the
/// primary monitor: the layer has to be offset by (monitor - parent origin).
pub fn child_offset(monitor_xy: (i32, i32), parent_client_origin: (i32, i32)) -> (i32, i32) {
    (monitor_xy.0 - parent_client_origin.0, monitor_xy.1 - parent_client_origin.1)
}

/// Screen position of `parent`'s client-area origin (None if the call fails).
unsafe fn client_origin_on_screen(parent: HWND) -> Option<(i32, i32)> {
    use windows::Win32::Foundation::{GetLastError, SetLastError, POINT, WIN32_ERROR};
    use windows::Win32::Graphics::Gdi::MapWindowPoints;
    unsafe {
        SetLastError(WIN32_ERROR(0));
        let mut pts = [POINT { x: 0, y: 0 }];
        let r = MapWindowPoints(parent, HWND(std::ptr::null_mut()), &mut pts);
        // 0 is also a valid result when the origin is (0,0): check the last error.
        if r == 0 && GetLastError().0 != 0 { return None; }
        Some((pts[0].x, pts[0].y))
    }
}

/// Reparents `window_hwnd` into the WorkerW at `workerw` and positions it over the
/// monitor rect (x, y, w, h; screen px). Returns true on success.
pub fn attach_to_desktop(window_hwnd: isize, workerw: isize, (mx, my, w, h): (i32, i32, i32, i32)) -> bool {
    if window_hwnd == 0 || workerw == 0 {
        return false;
    }
    unsafe {
        let hwnd = HWND(window_hwnd as *mut c_void);
        let workerw_hwnd = HWND(workerw as *mut c_void);

        // No focus stealing, no taskbar button
        let ex = GetWindowLongW(hwnd, GWL_EXSTYLE);
        SetWindowLongW(
            hwnd,
            GWL_EXSTYLE,
            ex | WS_EX_NOACTIVATE.0 as i32 | WS_EX_TOOLWINDOW.0 as i32,
        );

        if SetParent(hwnd, workerw_hwnd).is_err() {
            return false;
        }

        let (x, y) = client_origin_on_screen(workerw_hwnd).map(|o| child_offset((mx, my), o)).unwrap_or((0, 0));
        let _ = SetWindowPos(
            hwnd, HWND_BOTTOM,
            x, y, w, h,
            SWP_SHOWWINDOW | SWP_NOACTIVATE,
        );

        true
    }
}

/// Re-place an attached desktop layer after a display change (keeps it behind icons).
pub fn resize_attached(window_hwnd: isize, (mx, my, w, h): (i32, i32, i32, i32)) {
    if window_hwnd == 0 { return; }
    unsafe {
        let hwnd = HWND(window_hwnd as *mut c_void);
        // GetAncestor(GA_PARENT), not GetParent: the layer keeps its popup style after
        // SetParent, and for popup-style windows GetParent returns the OWNER (none).
        let parent = windows::Win32::UI::WindowsAndMessaging::GetAncestor(hwnd, windows::Win32::UI::WindowsAndMessaging::GA_PARENT);
        let (x, y) = if parent.0.is_null() { (mx, my) }
            else { client_origin_on_screen(parent).map(|o| child_offset((mx, my), o)).unwrap_or((0, 0)) };
        let _ = SetWindowPos(hwnd, HWND_BOTTOM, x, y, w, h, SWP_SHOWWINDOW | SWP_NOACTIVATE);
    }
}

/// Screen rect [l, t, r, b] of a window (None if it no longer exists).
pub fn window_screen_rect(window_hwnd: isize) -> Option<[i32; 4]> {
    if window_hwnd == 0 { return None; }
    unsafe {
        let hwnd = HWND(window_hwnd as *mut c_void);
        if !windows::Win32::UI::WindowsAndMessaging::IsWindow(hwnd).as_bool() { return None; }
        let mut r = RECT::default();
        GetWindowRect(hwnd, &mut r).ok()?;
        Some([r.left, r.top, r.right, r.bottom])
    }
}

/// True when a full-screen window's rect is the monitor rect (within `tol` px).
/// TASK 053: used by the display watcher to re-fit the overlay / desktop layer
/// when they drifted, e.g. after a DPI change at the same resolution (Tao keeps
/// the LOGICAL size on WM_DPICHANGED, so the physical size no longer matches).
pub fn rect_matches(actual: [i32; 4], (mx, my, mw, mh): (i32, i32, i32, i32), tol: i32) -> bool {
    (actual[0] - mx).abs() <= tol && (actual[1] - my).abs() <= tol
        && (actual[2] - (mx + mw)).abs() <= tol && (actual[3] - (my + mh)).abs() <= tol
}

/// Hides the desktop window before closing it.
pub fn detach_window(window_hwnd: isize) {
    if window_hwnd == 0 {
        return;
    }
    unsafe {
        let hwnd = HWND(window_hwnd as *mut c_void);
        let _ = ShowWindow(hwnd, SW_HIDE);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    // TASK 053 synthetic multi-monitor layouts (physical px). The primary is always at (0,0).
    #[test]
    fn layer_offset_single_monitor_is_zero() {
        assert_eq!(child_offset((0, 0), (0, 0)), (0, 0));
    }
    #[test]
    fn layer_offset_monitor_left_of_primary() {
        // [secondary 1920x1080 at -1920,0][primary 3840x2400 at 0,0]: WorkerW origin = -1920,0.
        assert_eq!(child_offset((0, 0), (-1920, 0)), (1920, 0));
    }
    #[test]
    fn layer_offset_monitor_above_and_left() {
        // Portrait 1080x1920 at -1080,-840 and a 2560x1440 at 0,-1440: virtual origin = -1080,-1440.
        assert_eq!(child_offset((0, 0), (-1080, -1440)), (1080, 1440));
    }
    #[test]
    fn layer_offset_monitors_right_and_below_only() {
        // Secondaries only to the right / below: the virtual origin stays (0,0), so no offset.
        assert_eq!(child_offset((0, 0), (0, 0)), (0, 0));
    }
    #[test]
    fn rect_match_exact_and_tolerance() {
        let m = (0, 0, 3840, 2400);
        assert!(rect_matches([0, 0, 3840, 2400], m, 0));
        assert!(rect_matches([1, 0, 3840, 2401], m, 2));
        assert!(!rect_matches([0, 0, 3840, 2400], (0, 0, 2560, 1440), 2));
    }
    #[test]
    fn rect_match_detects_dpi_change_drift() {
        // 3840x2400 at 250 % = 1536x960 logical. DPI -> 200 %: Tao keeps the logical size,
        // the window becomes 3072x1920 physical while the monitor is still 3840x2400.
        assert!(!rect_matches([0, 0, 3072, 1920], (0, 0, 3840, 2400), 2));
        // DPI -> 300 %: 4608x2880, larger than the monitor (it would spill onto a neighbour).
        assert!(!rect_matches([0, 0, 4608, 2880], (0, 0, 3840, 2400), 2));
    }
    #[test]
    fn rect_match_negative_coordinates() {
        assert!(rect_matches([-1920, -200, 0, 880], (-1920, -200, 1920, 1080), 0));
        assert!(!rect_matches([-1920, 0, 0, 1080], (-1920, -200, 1920, 1080), 2));
    }
    #[test]
    fn display_layout_equality_detects_changes() {
        let a = vec![DisplayInfo { rect: [0, 0, 3840, 2400], work: [0, 0, 3840, 2340], primary: true }];
        let mut b = a.clone();
        assert_eq!(a, b);
        b.push(DisplayInfo { rect: [-1920, 0, 0, 1080], work: [-1920, 0, 0, 1040], primary: false });
        assert_ne!(a, b, "monitor connected");
        let mut c = a.clone(); c[0].work = [0, 0, 3840, 2400];
        assert_ne!(a, c, "taskbar moved / auto-hide");
        let mut e = a.clone(); e[0].rect = [0, 0, 2560, 1600]; e[0].work = [0, 0, 2560, 1540];
        assert_ne!(a, e, "resolution change");
    }
}
