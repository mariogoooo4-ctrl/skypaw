//! Power / visibility state for the effect windows.
//!
//! WebView2 keeps rendering at the display rate while the session is locked or
//! the display is off (the embedding app owns visibility; Chromium's own
//! occlusion tracking does not apply), so a locked PC would keep animating snow
//! for nobody all night. This module reports:
//!   • screen_active — false while the session is locked or the console display
//!     is off; the overlay and desktop layer pause their frame scheduler;
//!   • on_battery / saver — AC unplugged or Windows battery/energy saver on; the
//!     frame caps are lowered (src/engine/performance.ts framePolicy).
//!
//! Sources, all cheap: the input desktop's name (OpenInputDesktop) for the
//! lock state (polled), a PowerSettingRegisterNotification callback for the
//! display state (GUID_CONSOLE_DISPLAY_STATE, no window needed) and
//! GetSystemPowerStatus for AC / saver. Every reading fails open: anything
//! unknown counts as "screen on, AC power", so effects can never freeze by mistake.

use serde::Serialize;
use std::sync::Mutex;

pub const POWER_STATE_EVENT: &str = "atmos://power-state";
/// Poll period of the lock / AC readings.
pub const POLL_MS: u64 = 500;
/// Consecutive "locked" readings before the effects pause (an unlock resumes at once).
pub const LOCK_CONFIRM: u32 = 2;

#[derive(Clone, Copy, Serialize, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PowerState {
    pub screen_active: bool,
    pub on_battery: bool,
    pub saver: bool,
}

impl Default for PowerState {
    fn default() -> Self { PowerState { screen_active: true, on_battery: false, saver: false } }
}

/// Console display state (GUID_CONSOLE_DISPLAY_STATE data).
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub enum Display { Off, On, Dimmed, Unknown }

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
impl Display {
    pub fn from_raw(v: u32) -> Display {
        match v { 0 => Display::Off, 1 => Display::On, 2 => Display::Dimmed, _ => Display::Unknown }
    }
}

/// One set of raw readings.
#[derive(Clone, Copy, Debug)]
pub struct Raw {
    /// Some(true) = locked, Some(false) = unlocked, None = could not be read.
    pub locked: Option<bool>,
    pub display: Display,
    /// SYSTEM_POWER_STATUS.ACLineStatus: 0 offline, 1 online, 255 unknown.
    pub ac_line: u8,
    /// SYSTEM_POWER_STATUS.SystemStatusFlag: 1 = battery saver on.
    pub status_flag: u8,
}

/// Turns raw readings into the reported state (pure; unit-tested).
#[derive(Default)]
pub struct Tracker { lock_streak: u32 }

impl Tracker {
    pub fn update(&mut self, raw: Raw) -> PowerState {
        if raw.locked == Some(true) { self.lock_streak = self.lock_streak.saturating_add(1); } else { self.lock_streak = 0; }
        let locked = self.lock_streak >= LOCK_CONFIRM;
        PowerState {
            screen_active: !locked && raw.display != Display::Off,
            on_battery: raw.ac_line == 0,
            saver: raw.status_flag == 1,
        }
    }
}

static CURRENT: Mutex<PowerState> = Mutex::new(PowerState { screen_active: true, on_battery: false, saver: false });

/// Last reported state (get_power_state command, cursor polling).
pub fn current() -> PowerState { CURRENT.lock().map(|g| *g).unwrap_or_default() }

/// Store a new state; true when it changed.
pub fn store(s: PowerState) -> bool {
    match CURRENT.lock() {
        Ok(mut g) => { let changed = *g != s; *g = s; changed }
        Err(_) => false,
    }
}

#[cfg(target_os = "windows")]
mod win {
    use super::{Display, Raw};
    use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
    use windows::core::GUID;
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::System::Power::{
        GetSystemPowerStatus, PowerSettingRegisterNotification, DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS,
        POWERBROADCAST_SETTING, SYSTEM_POWER_STATUS,
    };
    use windows::Win32::UI::WindowsAndMessaging::{DEVICE_NOTIFY_CALLBACK, PBT_POWERSETTINGCHANGE};

    /// GUID_CONSOLE_DISPLAY_STATE (defined here: the SystemServices feature is large).
    const GUID_CONSOLE_DISPLAY_STATE: GUID = GUID::from_u128(0x6fe69556_704a_47a0_8f24_c28d936fda47);

    /// Display state from the power notification (1 = on until told otherwise).
    static DISPLAY: AtomicU32 = AtomicU32::new(1);
    static REGISTERED: AtomicBool = AtomicBool::new(false);

    unsafe extern "system" fn on_power_setting(_ctx: *const core::ffi::c_void, kind: u32, setting: *const core::ffi::c_void) -> u32 {
        if kind == PBT_POWERSETTINGCHANGE && !setting.is_null() {
            let s = unsafe { &*(setting as *const POWERBROADCAST_SETTING) };
            if s.PowerSetting == GUID_CONSOLE_DISPLAY_STATE && s.DataLength as usize >= std::mem::size_of::<u32>() {
                let v = unsafe { std::ptr::read_unaligned(s.Data.as_ptr() as *const u32) };
                DISPLAY.store(v, Ordering::Relaxed);
            }
        }
        0
    }

    /// Register the display-state callback once for the life of the process.
    pub fn register_display_notification() {
        if REGISTERED.swap(true, Ordering::AcqRel) { return; }
        // Must outlive the registration: leaked on purpose (one small struct per process).
        let params: &'static mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS = Box::leak(Box::new(DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS {
            Callback: Some(on_power_setting),
            Context: std::ptr::null_mut(),
        }));
        let mut handle: *mut core::ffi::c_void = std::ptr::null_mut();
        let err = unsafe {
            PowerSettingRegisterNotification(
                &GUID_CONSOLE_DISPLAY_STATE,
                DEVICE_NOTIFY_CALLBACK,
                HANDLE(params as *mut DEVICE_NOTIFY_SUBSCRIBE_PARAMETERS as *mut core::ffi::c_void),
                &mut handle,
            )
        };
        if err.0 != 0 {
            eprintln!("[ATMOS power] display-state notification unavailable ({})", err.0);
            DISPLAY.store(1, Ordering::Relaxed);
        }
    }

    /// Locked = the input desktop is the secure Winlogon desktop, not "Default".
    ///
    /// WTSQuerySessionInformation(WTSSessionInfoEx).SessionFlags is NOT used: on
    /// this Windows 11 build it reports WTS_SESSIONSTATE_LOCK (0) for an unlocked
    /// session (the reversed-flag defect Microsoft documents for Windows 7), which
    /// paused every effect permanently. The input desktop is unambiguous: while
    /// the lock screen (or another secure desktop) is up, a normal process cannot
    /// open it (access denied) or sees a name other than "Default".
    fn session_locked() -> Option<bool> {
        use windows::Win32::Foundation::{ERROR_ACCESS_DENIED, HANDLE};
        use windows::Win32::System::StationsAndDesktops::{
            CloseDesktop, GetUserObjectInformationW, OpenInputDesktop, DESKTOP_CONTROL_FLAGS,
            DESKTOP_READOBJECTS, UOI_NAME,
        };
        let desk = match unsafe { OpenInputDesktop(DESKTOP_CONTROL_FLAGS(0), false, DESKTOP_READOBJECTS) } {
            Ok(d) => d,
            Err(e) if e.code() == ERROR_ACCESS_DENIED.to_hresult() => return Some(true),
            Err(_) => return None,
        };
        let mut name = [0u16; 64];
        let mut needed = 0u32;
        let ok = unsafe {
            GetUserObjectInformationW(
                HANDLE(desk.0), UOI_NAME, Some(name.as_mut_ptr() as *mut core::ffi::c_void),
                (name.len() * 2) as u32, Some(&mut needed),
            )
        }.is_ok();
        let _ = unsafe { CloseDesktop(desk) };
        if !ok { return None; }
        let len = name.iter().position(|&c| c == 0).unwrap_or(name.len());
        let n = String::from_utf16_lossy(&name[..len]);
        if n.eq_ignore_ascii_case("Default") { Some(false) }
        else if n.eq_ignore_ascii_case("Winlogon") { Some(true) }
        else { None }
    }
    pub fn read() -> Raw {
        let mut st = SYSTEM_POWER_STATUS::default();
        let (ac_line, status_flag) = if unsafe { GetSystemPowerStatus(&mut st) }.is_ok() {
            (st.ACLineStatus, st.SystemStatusFlag)
        } else { (255, 0) };
        Raw {
            locked: session_locked(),
            display: Display::from_raw(DISPLAY.load(Ordering::Relaxed)),
            ac_line,
            status_flag,
        }
    }
}

/// macOS readings, polled (no notification observers, no permission):
///   • locked — the login session's CGSSessionScreenIsLocked flag (CGSessionCopyCurrentDictionary);
///     a session that is not on the console (fast user switching) also counts as locked;
///   • display — CGDisplayIsAsleep for the main display (display sleep);
///   • AC / Low Power Mode are not read: reported as unknown (AC power, no saver), so the frame
///     caps never drop on a Mac (design/MACOS_PORT.md).
#[cfg(target_os = "macos")]
mod mac {
    use super::{Display, Raw};
    use objc2_core_foundation::{CFBoolean, CFDictionary, CFNumber, CFRetained, CFString, CFType};
    use objc2_core_graphics::{CGDisplayIsAsleep, CGMainDisplayID, CGSessionCopyCurrentDictionary};

    fn flag(d: &CFDictionary<CFString, CFType>, key: &'static str) -> Option<bool> {
        let v = d.get(&CFString::from_static_str(key))?;
        if let Some(b) = v.downcast_ref::<CFBoolean>() { return Some(b.as_bool()); }
        v.downcast_ref::<CFNumber>().and_then(|n| n.as_i64()).map(|n| n != 0)
    }

    fn session_locked() -> Option<bool> {
        let d = CGSessionCopyCurrentDictionary()?;
        // SAFETY: the session dictionary has CFString keys.
        let d: CFRetained<CFDictionary<CFString, CFType>> = unsafe { CFRetained::cast_unchecked(d) };
        if flag(&d, "kCGSSessionOnConsoleKey") == Some(false) { return Some(true); }
        Some(flag(&d, "CGSSessionScreenIsLocked").unwrap_or(false))
    }

    pub fn read() -> Raw {
        let display = if CGDisplayIsAsleep(CGMainDisplayID()) { Display::Off } else { Display::On };
        Raw { locked: session_locked(), display, ac_line: 255, status_flag: 0 }
    }
}

/// Raw readings as text (diagnostics: get_power_debug).
#[cfg(target_os = "windows")]
pub fn debug_text() -> String { format!("{:?}", win::read()) }
#[cfg(target_os = "macos")]
pub fn debug_text() -> String { format!("{:?}", mac::read()) }
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn debug_text() -> String { String::from("n/a") }

/// Start watching (Windows): emits POWER_STATE_EVENT to every window whenever the state changes.
#[cfg(target_os = "windows")]
pub fn start(app: tauri::AppHandle) {
    use tauri::Emitter;
    win::register_display_notification();
    tauri::async_runtime::spawn(async move {
        let mut tracker = Tracker::default();
        loop {
            let s = tracker.update(win::read());
            if store(s) {
                eprintln!("[ATMOS power] {s:?}");
                let _ = app.emit(POWER_STATE_EVENT, s);
            }
            tokio::time::sleep(std::time::Duration::from_millis(POLL_MS)).await;
        }
    });
}

/// Start watching (macOS): the same loop and rules as on Windows, fed by the macOS readings.
#[cfg(target_os = "macos")]
pub fn start(app: tauri::AppHandle) {
    use tauri::Emitter;
    tauri::async_runtime::spawn(async move {
        let mut tracker = Tracker::default();
        loop {
            let s = tracker.update(mac::read());
            if store(s) {
                eprintln!("[Skypaw power] {s:?}");
                let _ = app.emit(POWER_STATE_EVENT, s);
            }
            tokio::time::sleep(std::time::Duration::from_millis(POLL_MS)).await;
        }
    });
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn start(_app: tauri::AppHandle) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(locked: Option<bool>, display: Display, ac_line: u8, status_flag: u8) -> Raw {
        Raw { locked, display, ac_line, status_flag }
    }

    #[test]
    fn defaults_fail_open() {
        let mut t = Tracker::default();
        let s = t.update(raw(None, Display::Unknown, 255, 255));
        assert_eq!(s, PowerState::default(), "unknown readings: screen on, AC power, no saver");
    }

    #[test]
    fn lock_needs_confirmation_unlock_is_immediate() {
        let mut t = Tracker::default();
        assert!(t.update(raw(Some(true), Display::On, 1, 0)).screen_active, "one locked reading is not enough");
        assert!(!t.update(raw(Some(true), Display::On, 1, 0)).screen_active, "second reading pauses");
        assert!(!t.update(raw(Some(true), Display::On, 1, 0)).screen_active);
        assert!(t.update(raw(Some(false), Display::On, 1, 0)).screen_active, "unlock resumes at once");
        // An unreadable lock state in between resets the streak (fail open).
        t.update(raw(Some(true), Display::On, 1, 0));
        assert!(t.update(raw(None, Display::On, 1, 0)).screen_active);
        assert!(t.update(raw(Some(true), Display::On, 1, 0)).screen_active);
    }

    #[test]
    fn display_off_pauses_dimmed_does_not() {
        let mut t = Tracker::default();
        assert!(!t.update(raw(Some(false), Display::Off, 1, 0)).screen_active);
        assert!(t.update(raw(Some(false), Display::Dimmed, 1, 0)).screen_active);
        assert!(t.update(raw(Some(false), Display::On, 1, 0)).screen_active);
        assert_eq!(Display::from_raw(0), Display::Off);
        assert_eq!(Display::from_raw(2), Display::Dimmed);
        assert_eq!(Display::from_raw(7), Display::Unknown);
    }

    #[test]
    fn battery_and_saver() {
        let mut t = Tracker::default();
        let s = t.update(raw(Some(false), Display::On, 0, 0));
        assert!(s.on_battery && !s.saver);
        let s = t.update(raw(Some(false), Display::On, 1, 1));
        assert!(!s.on_battery && s.saver);
    }

    #[test]
    fn store_reports_changes_only() {
        let a = PowerState { screen_active: false, on_battery: true, saver: false };
        store(PowerState::default());
        assert!(store(a));
        assert!(!store(a));
        assert_eq!(current(), a);
        assert!(store(PowerState::default()));
    }

    #[test]
    fn payload_is_camel_case() {
        let j = serde_json::to_string(&PowerState::default()).unwrap();
        assert_eq!(j, r#"{"screenActive":true,"onBattery":false,"saver":false}"#);
    }
}
