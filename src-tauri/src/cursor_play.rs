//! Snow cursor play: the state of the primary mouse button, and whether a
//! press landed on the desktop or the taskbar.
//!
//! The overlay is click-through (WS_EX_TRANSPARENT), so it never receives
//! mouse messages. The cursor poll in lib.rs reads the button here and sends
//! it to the overlay with the cursor position; the overlay uses it only to
//! draw its own snow effect (sweeping drifts, rolling snowballs). Nothing is
//! ever sent to other windows: the click goes to whatever is under the cursor
//! exactly as it would without ATMOS.

/// Root window classes on which a press may start a snowball: the desktop
/// (wallpaper and icons) and the taskbars. Everything else is an application,
/// and pressing in an application must never create a snowball.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn is_desktop_or_taskbar_class(class: &str) -> bool {
    matches!(class, "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd")
}

/// Primary mouse button held (the physical right button when the buttons are swapped).
#[cfg(target_os = "windows")]
pub fn primary_button_down() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
    use windows::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
    // GetAsyncKeyState reads the physical buttons.
    let vk = if unsafe { GetSystemMetrics(SM_SWAPBUTTON) } != 0 { VK_RBUTTON } else { VK_LBUTTON };
    (unsafe { GetAsyncKeyState(vk.0 as i32) } as u16 & 0x8000) != 0
}

/// Is the window that receives a click at this screen point (physical px) the
/// desktop or a taskbar? Called once per press, not per poll tick.
#[cfg(target_os = "windows")]
pub fn desktop_at(x: i32, y: i32) -> bool {
    use windows::Win32::Foundation::{HWND, POINT, RECT};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::System::Threading::GetCurrentProcessId;
    use windows::Win32::UI::WindowsAndMessaging::{
        GetAncestor, GetClassNameW, GetWindow, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId,
        IsWindowVisible, WindowFromPoint, GA_ROOT, GWL_EXSTYLE, GW_HWNDNEXT, WS_EX_TRANSPARENT,
    };

    unsafe fn class_of(hwnd: HWND) -> String {
        let mut buf = [0u16; 128];
        let len = unsafe { GetClassNameW(hwnd, &mut buf) };
        String::from_utf16_lossy(&buf[..len.max(0) as usize])
    }
    unsafe fn own(hwnd: HWND) -> bool {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        pid != 0 && pid == unsafe { GetCurrentProcessId() }
    }

    let pt = POINT { x, y };
    let hit = unsafe { WindowFromPoint(pt) };
    if hit.is_invalid() { return false; }
    let root = unsafe { GetAncestor(hit, GA_ROOT) };
    if root.is_invalid() { return false; }
    if !unsafe { own(root) } {
        return is_desktop_or_taskbar_class(&unsafe { class_of(root) });
    }
    // The hit test landed on an ATMOS window. The click-through overlay is
    // normally skipped by WindowFromPoint; if it was not, look at the first
    // visible, uncloaked, hit-testable window below it in z-order instead.
    // ATMOS's own UI (main window, Quick Controls) is never the desktop.
    let mut w = root;
    for _ in 0..256 {
        w = match unsafe { GetWindow(w, GW_HWNDNEXT) } { Ok(n) if !n.is_invalid() => n, _ => return false };
        if !unsafe { IsWindowVisible(w) }.as_bool() { continue; }
        let mut r = RECT::default();
        if unsafe { GetWindowRect(w, &mut r) }.is_err() { continue; }
        if x < r.left || x >= r.right || y < r.top || y >= r.bottom { continue; }
        let ex = unsafe { GetWindowLongW(w, GWL_EXSTYLE) } as u32;
        if ex & WS_EX_TRANSPARENT.0 != 0 { continue; }
        let mut cloaked: u32 = 0;
        let _ = unsafe {
            DwmGetWindowAttribute(w, DWMWA_CLOAKED, std::ptr::addr_of_mut!(cloaked).cast(), std::mem::size_of::<u32>() as u32)
        };
        if cloaked != 0 { continue; }
        // Another (hit-testable) ATMOS window, e.g. the main window: not the desktop.
        if unsafe { own(w) } { return false; }
        return is_desktop_or_taskbar_class(&unsafe { class_of(w) });
    }
    false
}

/// macOS: NSEvent.pressedMouseButtons (no Accessibility permission).
#[cfg(target_os = "macos")]
pub fn primary_button_down() -> bool { crate::macos::primary_button_down() }
/// macOS: the press is on the desktop or the Dock when no other window is under it
/// (CGWindowList, see mac_logic::is_desk_point).
#[cfg(target_os = "macos")]
pub fn desktop_at(x: i32, y: i32) -> bool { crate::macos::desktop_at(x, y) }

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn primary_button_down() -> bool { false }
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn desktop_at(_x: i32, _y: i32) -> bool { false }

/// Cursor poll state: what changed since the previous tick.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct ButtonTracker {
    pub down: bool,
    /// Whether the current press began on the desktop or a taskbar (false while up).
    pub desk: bool,
}

impl ButtonTracker {
    /// Feed one poll sample. `desk_probe` is only called on the press edge.
    /// Returns true when the button state changed (an event must be sent).
    pub fn update(&mut self, down: bool, desk_probe: impl FnOnce() -> bool) -> bool {
        if down == self.down { return false; }
        self.down = down;
        self.desk = down && desk_probe();
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_desktop_and_taskbar_classes_may_start_a_snowball() {
        for c in ["Progman", "WorkerW", "Shell_TrayWnd", "Shell_SecondaryTrayWnd"] {
            assert!(is_desktop_or_taskbar_class(c), "{c}");
        }
        for c in ["Chrome_WidgetWin_1", "CabinetWClass", "Notepad", "ApplicationFrameWindow", "SHELLDLL_DefView", ""] {
            assert!(!is_desktop_or_taskbar_class(c), "{c}");
        }
    }

    #[test]
    fn the_desktop_probe_runs_once_per_press() {
        let mut t = ButtonTracker::default();
        let mut probes = 0;
        assert!(!t.update(false, || { probes += 1; true }), "no change while up");
        assert!(t.update(true, || { probes += 1; true }), "press edge");
        assert!(t.desk);
        assert!(!t.update(true, || { probes += 1; false }), "held: no event, no probe");
        assert!(t.desk, "desk is decided at the press, not while held");
        assert!(t.update(false, || { probes += 1; true }), "release edge");
        assert!(!t.desk, "desk is false while up");
        assert_eq!(probes, 1);
        assert!(t.update(true, || false));
        assert!(!t.desk, "a press in an application is not a desktop press");
    }
}
