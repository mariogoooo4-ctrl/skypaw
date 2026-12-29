//! "Use my location" for the weather (asked for only when the user clicks it, or at start-up after they did).
//!
//! The position comes from the operating system's own location service, never from an IP lookup:
//!   - Windows: WinRT `Windows.Devices.Geolocation.Geolocator` (works in an unpackaged Win32 app; Windows
//!     decides with Settings › Privacy & security › Location, and Windows 11 may show its own prompt);
//!   - macOS: CoreLocation `CLLocationManager` with `requestWhenInUseAuthorization` (the usage text is in
//!     src-tauri/Info.plist; the hardened runtime needs the location entitlement in Entitlements.plist).
//!
//! The position is rounded to two decimals (about 1 km) here, before it leaves this module, and it is
//! never logged. Errors are short codes the frontend turns into plain sentences:
//! "denied", "off", "timeout", "unavailable", "unsupported", and on macOS "ask".
//!
//! `prompt: false` (the automatic refresh at start-up and every few hours) never shows the system
//! prompt: when macOS has no answer for Skypaw yet it fails with "ask" instead. That is the state
//! after an update of the ad-hoc signed app (macOS ties the permission to the exact build), so the
//! prompt then waits for the user's own click on "Use my location" and the last place is kept.

use serde::Serialize;

#[derive(Serialize, Debug, Clone, Copy, PartialEq)]
pub struct RoundedPosition {
    pub lat: f64,
    pub lon: f64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[cfg_attr(target_os = "macos", allow(dead_code))]
pub enum LocationError {
    /// The user (or a policy) said no to Skypaw.
    Denied,
    /// Location is switched off for the whole computer.
    Off,
    /// No answer in time (no fix, or the permission prompt was not answered).
    Timeout,
    /// Anything else (no location hardware, the service failed).
    Unavailable,
    /// This system has no location service Skypaw can use.
    Unsupported,
    /// macOS has no answer for Skypaw yet and the caller asked not to show the system prompt.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    NotAsked,
}

impl LocationError {
    pub fn code(self) -> &'static str {
        match self {
            LocationError::Denied => "denied",
            LocationError::Off => "off",
            LocationError::Timeout => "timeout",
            LocationError::Unavailable => "unavailable",
            LocationError::Unsupported => "unsupported",
            LocationError::NotAsked => "ask",
        }
    }
}

/// Two decimals: about 1.1 km north–south (less east–west away from the equator).
pub fn round2(x: f64) -> f64 {
    let r = (x * 100.0).round() / 100.0;
    if r == 0.0 { 0.0 } else { r }   // no "-0"
}

/// A position from the OS → the rounded position Skypaw keeps (out-of-range or NaN → Unavailable).
pub fn rounded(lat: f64, lon: f64) -> Result<RoundedPosition, LocationError> {
    if !(lat.is_finite() && lon.is_finite() && (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)) {
        return Err(LocationError::Unavailable);
    }
    Ok(RoundedPosition { lat: round2(lat), lon: round2(lon) })
}

/// Windows `GeolocationAccessStatus`: 0 Unspecified, 1 Allowed, 2 Denied.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn windows_access(status: i32) -> Result<(), LocationError> {
    match status {
        1 => Ok(()),
        2 => Err(LocationError::Denied),
        _ => Err(LocationError::Unavailable),
    }
}

/// Windows `PositionStatus` after a failed request: 3 Disabled (location off, or off for desktop apps),
/// 5 NotAvailable (no location service on this device).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn windows_position_status(status: i32) -> Option<LocationError> {
    match status {
        3 => Some(LocationError::Off),
        5 => Some(LocationError::Unsupported),
        _ => None,
    }
}

/// The HRESULT of a failed WinRT location call.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn windows_hresult(hr: i32) -> LocationError {
    match hr as u32 {
        0x8007_0005 => LocationError::Denied,                    // E_ACCESSDENIED
        0x8007_0422 => LocationError::Off,                       // ERROR_SERVICE_DISABLED
        0x8007_05B4 | 0x8000_4004 => LocationError::Timeout,     // ERROR_TIMEOUT, E_ABORT
        0x8004_0154 | 0x8000_4002 => LocationError::Unsupported, // REGDB_E_CLASSNOTREG, E_NOINTERFACE
        _ => LocationError::Unavailable,
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum MacAuth {
    /// Not asked yet: ask (the system shows its prompt once).
    Ask,
    Allowed,
}

/// macOS `CLAuthorizationStatus` (0 NotDetermined, 1 Restricted, 2 Denied, 3 Always, 4 WhenInUse) and
/// `locationServicesEnabled`.
pub fn mac_status(status: i32, services_enabled: bool) -> Result<MacAuth, LocationError> {
    if !services_enabled { return Err(LocationError::Off); }
    match status {
        0 => Ok(MacAuth::Ask),
        1 | 2 => Err(LocationError::Denied),
        3 | 4 => Ok(MacAuth::Allowed),
        _ => Err(LocationError::Unavailable),
    }
}

#[cfg(target_os = "windows")]
fn locate_os(_prompt: bool) -> Result<(f64, f64), LocationError> {
    use windows::Devices::Geolocation::{Geolocator, PositionAccuracy};
    use windows::Foundation::TimeSpan;

    let hr = |e: windows::core::Error| windows_hresult(e.code().0);
    let access = Geolocator::RequestAccessAsync().and_then(|op| op.get()).map_err(hr)?;
    windows_access(access.0)?;
    let g = Geolocator::new().map_err(hr)?;
    // Coarse is enough (the weather is for a town): no GPS is switched on for this.
    let _ = g.SetDesiredAccuracy(PositionAccuracy::Default);
    // A position up to 30 minutes old is fine; give up after 20 seconds. TimeSpan counts 100 ns ticks.
    let op = g.GetGeopositionAsyncWithAgeAndTimeout(TimeSpan { Duration: 30 * 60 * 10_000_000 }, TimeSpan { Duration: 20 * 10_000_000 });
    let pos = op.and_then(|op| op.get()).map_err(|e| {
        g.LocationStatus().ok().and_then(|s| windows_position_status(s.0)).unwrap_or_else(|| hr(e))
    })?;
    let p = pos.Coordinate().and_then(|c| c.Point()).and_then(|pt| pt.Position()).map_err(hr)?;
    Ok((p.Latitude, p.Longitude))
}

#[cfg(target_os = "macos")]
fn locate_os(prompt: bool) -> Result<(f64, f64), LocationError> {
    use objc2::rc::Retained;
    use objc2_core_location::{kCLLocationAccuracyKilometer, CLLocationManager};
    use std::cell::{Cell, RefCell};
    use std::time::{Duration, Instant};

    enum Poll { Wait, Ask, Done(f64, f64), Fail(LocationError) }
    thread_local! {
        // The manager lives on the main thread (its run loop delivers the authorization and the fixes).
        static MANAGER: RefCell<Option<Retained<CLLocationManager>>> = const { RefCell::new(None) };
        static ASKED: Cell<bool> = const { Cell::new(false) };
    }
    fn on_main(stop: bool, prompt: bool) -> Poll {
        dispatch2::run_on_main(move |_mtm| MANAGER.with(|cell| {
            let mut slot = cell.borrow_mut();
            // SAFETY: plain CoreLocation calls on the main thread with a manager created there.
            unsafe {
                let mgr = slot.get_or_insert_with(|| {
                    let m = CLLocationManager::new();
                    m.setDesiredAccuracy(kCLLocationAccuracyKilometer);
                    m
                });
                if stop { mgr.stopUpdatingLocation(); return Poll::Wait; }
                match mac_status(mgr.authorizationStatus().0, CLLocationManager::locationServicesEnabled_class()) {
                    Err(e) => Poll::Fail(e),
                    Ok(MacAuth::Ask) if !prompt => Poll::Ask,
                    Ok(MacAuth::Ask) => {
                        if !ASKED.with(|a| a.replace(true)) { mgr.requestWhenInUseAuthorization(); }
                        Poll::Wait
                    }
                    Ok(MacAuth::Allowed) => {
                        if let Some(loc) = mgr.location() {
                            if -loc.timestamp().timeIntervalSinceNow() < 30.0 * 60.0 {
                                let c = loc.coordinate();
                                return Poll::Done(c.latitude, c.longitude);
                            }
                        }
                        mgr.startUpdatingLocation();
                        Poll::Wait
                    }
                }
            }
        }))
    }
    // 60 s: time for the user to answer the system prompt the first time, then for a fix.
    let started = Instant::now();
    let deadline = started + Duration::from_secs(60);
    let result = loop {
        match on_main(false, prompt) {
            Poll::Done(lat, lon) => break Ok((lat, lon)),
            Poll::Fail(e) => break Err(e),
            // Without the prompt: a new manager may report "not determined" for a moment before
            // locationd answers, so give it two seconds before saying macOS has to ask.
            Poll::Ask if started.elapsed() >= Duration::from_secs(2) => break Err(LocationError::NotAsked),
            Poll::Wait if Instant::now() >= deadline => break Err(LocationError::Timeout),
            Poll::Wait | Poll::Ask => std::thread::sleep(Duration::from_millis(300)),
        }
    };
    let _ = on_main(true, prompt);
    result
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn locate_os(_prompt: bool) -> Result<(f64, f64), LocationError> { Err(LocationError::Unsupported) }

/// Ask the OS for the current position, rounded to about 1 km. Called only after the user chose
/// "Use my location" (the frontend keeps that consent). Errors are the short codes above.
/// `prompt` (default true): false for the automatic refresh, which must not show the macOS prompt
/// (see the module comment); ignored on Windows.
#[tauri::command]
pub async fn locate_me(prompt: Option<bool>) -> Result<RoundedPosition, String> {
    let prompt = prompt.unwrap_or(true);
    let (tx, rx) = std::sync::mpsc::channel();
    // Own thread: WinRT `.get()` and the CoreLocation poll block; a stuck OS call cannot hold a runtime worker.
    std::thread::spawn(move || { let _ = tx.send(locate_os(prompt)); });
    let r = tauri::async_runtime::spawn_blocking(move || rx.recv_timeout(std::time::Duration::from_secs(75)))
        .await
        .map_err(|e| e.to_string())?;
    match r {
        Ok(Ok((lat, lon))) => rounded(lat, lon).map_err(|e| e.code().to_string()),
        Ok(Err(e)) => Err(e.code().to_string()),
        Err(_) => Err(LocationError::Timeout.code().to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn positions_are_rounded_to_about_one_kilometre() {
        assert_eq!(rounded(42.697_708, 23.321_867).unwrap(), RoundedPosition { lat: 42.70, lon: 23.32 });
        assert_eq!(rounded(-33.868_82, 151.209_29).unwrap(), RoundedPosition { lat: -33.87, lon: 151.21 });
        assert_eq!(round2(-0.001), 0.0);
        assert!(round2(-0.001).is_sign_positive(), "no negative zero");
        assert_eq!(rounded(f64::NAN, 0.0), Err(LocationError::Unavailable));
        assert_eq!(rounded(91.0, 0.0), Err(LocationError::Unavailable));
        assert_eq!(rounded(0.0, 181.0), Err(LocationError::Unavailable));
        let p = rounded(59.913_868, 10.752_245).unwrap();
        assert_eq!(serde_json::to_string(&p).unwrap(), r#"{"lat":59.91,"lon":10.75}"#);
    }

    #[test]
    fn windows_results_map_to_plain_reasons() {
        assert_eq!(windows_access(1), Ok(()));
        assert_eq!(windows_access(2), Err(LocationError::Denied));
        assert_eq!(windows_access(0), Err(LocationError::Unavailable));
        assert_eq!(windows_position_status(3), Some(LocationError::Off));
        assert_eq!(windows_position_status(5), Some(LocationError::Unsupported));
        assert_eq!(windows_position_status(0), None);
        assert_eq!(windows_hresult(0x8007_0005_u32 as i32), LocationError::Denied);
        assert_eq!(windows_hresult(0x8007_0422_u32 as i32), LocationError::Off);
        assert_eq!(windows_hresult(0x8007_05B4_u32 as i32), LocationError::Timeout);
        assert_eq!(windows_hresult(0x8004_0154_u32 as i32), LocationError::Unsupported);
        assert_eq!(windows_hresult(0x8000_4005_u32 as i32), LocationError::Unavailable);
    }

    #[test]
    fn mac_authorization_maps_to_ask_allowed_or_a_reason() {
        assert_eq!(mac_status(0, true), Ok(MacAuth::Ask));
        assert_eq!(mac_status(4, true), Ok(MacAuth::Allowed));
        assert_eq!(mac_status(3, true), Ok(MacAuth::Allowed));
        assert_eq!(mac_status(2, true), Err(LocationError::Denied));
        assert_eq!(mac_status(1, true), Err(LocationError::Denied));
        assert_eq!(mac_status(4, false), Err(LocationError::Off), "services off wins");
        assert_eq!(mac_status(9, true), Err(LocationError::Unavailable));
    }

    #[test]
    fn error_codes_are_the_ones_the_frontend_knows() {
        let all = [LocationError::Denied, LocationError::Off, LocationError::Timeout, LocationError::Unavailable, LocationError::Unsupported, LocationError::NotAsked];
        let codes: Vec<_> = all.iter().map(|e| e.code()).collect();
        assert_eq!(codes, ["denied", "off", "timeout", "unavailable", "unsupported", "ask"]);
    }
}

#[cfg(all(test, any(target_os = "windows", target_os = "macos")))]
mod live {
    /// Calls the real OS location service (may show a system prompt). Never run automatically:
    /// `cargo test location_live -- --ignored`, by hand, on a machine where that is wanted.
    #[test]
    #[ignore]
    fn location_live_rounded_position() {
        match super::locate_os(true) {
            Ok((lat, lon)) => { let p = super::rounded(lat, lon).unwrap(); println!("LIVE rounded {:?}", p); }
            Err(e) => println!("LIVE location error: {}", e.code()),
        }
    }
}
