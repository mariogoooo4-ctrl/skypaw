//! Real weather for the hub (RC2). Two keyless services whose terms allow commercial use:
//!   - MET Norway Locationforecast 2.0 (forecast data, CC BY 4.0 / NLOD; attribution required),
//!   - OpenStreetMap Nominatim (city search on demand only, ODbL; at most 1 request per second, no autocomplete;
//!     "reverse" names the place for "Use my location", from a position rounded to 2 decimals, about 1 km).
//! Both require an identifying User-Agent, which a WebView `fetch` cannot set, so the requests are made
//! here with the system HTTP stack (WinHTTP on Windows, NSURLSession on macOS; system TLS and proxy
//! settings, no extra crate). The frontend cannot pass a URL:
//! it names a request kind and the host and path are built here, so this is not a general HTTP proxy.

use serde::Serialize;
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Identifies ATMOS to MET Norway and Nominatim, as their terms require. Before a public release, add a
/// contact URL or e-mail of the publisher (e.g. "ATMOS/1.0.0 (+https://example.com/atmos)"): MET Norway may
/// throttle clients without one. KNOWN_ISSUES.md W1.
#[cfg(not(target_os = "macos"))]
pub const USER_AGENT: &str = concat!("Skypaw/", env!("CARGO_PKG_VERSION"), " (Windows desktop wallpaper app)");
#[cfg(target_os = "macos")]
pub const USER_AGENT: &str = concat!("Skypaw/", env!("CARGO_PKG_VERSION"), " (macOS desktop wallpaper app)");

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WeatherHttp {
    pub status: u32,
    pub body: String,
    /// The `Expires` header (MET Norway): do not ask again before this time.
    pub expires: Option<String>,
}

static LAST_GEOCODE: Mutex<Option<Instant>> = Mutex::new(None);

fn url_encode(s: &str) -> String {
    let mut out = String::new();
    for b in s.bytes() {
        match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => out.push(b as char),
            b' ' => out.push('+'),
            _ => out.push_str(&format!("%{:02X}", b)),
        }
    }
    out
}

/// Host and path for a request kind. Coordinates are rounded to 4 decimals (MET Norway's rule).
pub fn build_request(kind: &str, query: Option<&str>, lat: Option<f64>, lon: Option<f64>) -> Result<(&'static str, String), String> {
    match kind {
        "forecast" => {
            let (lat, lon) = (lat.ok_or("lat missing")?, lon.ok_or("lon missing")?);
            if !(lat.is_finite() && lon.is_finite() && (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)) {
                return Err("coordinates out of range".into());
            }
            Ok(("api.met.no", format!("/weatherapi/locationforecast/2.0/compact?lat={:.4}&lon={:.4}", lat, lon)))
        }
        "geocode" => {
            let q = query.map(str::trim).unwrap_or("");
            if q.is_empty() || q.chars().count() > 120 { return Err("enter a place name (up to 120 characters)".into()); }
            Ok(("nominatim.openstreetmap.org", format!("/search?format=jsonv2&limit=5&accept-language=en&q={}", url_encode(q))))
        }
        "reverse" => {
            // "Use my location": only a position rounded to 2 decimals (about 1 km) is sent; zoom 10 = town level.
            let (lat, lon) = (lat.ok_or("lat missing")?, lon.ok_or("lon missing")?);
            if !(lat.is_finite() && lon.is_finite() && (-90.0..=90.0).contains(&lat) && (-180.0..=180.0).contains(&lon)) {
                return Err("coordinates out of range".into());
            }
            let (lat, lon) = (crate::location::round2(lat), crate::location::round2(lon));
            Ok(("nominatim.openstreetmap.org", format!("/reverse?format=jsonv2&zoom=10&accept-language=en&lat={:.2}&lon={:.2}", lat, lon)))
        }
        _ => Err("unknown weather request".into()),
    }
}

#[cfg(target_os = "windows")]
fn https_get(host: &str, path: &str) -> Result<WeatherHttp, String> {
    use windows::core::{HSTRING, PCWSTR};
    use windows::Win32::Networking::WinHttp::*;

    struct H(*mut core::ffi::c_void);
    impl Drop for H {
        fn drop(&mut self) { if !self.0.is_null() { unsafe { let _ = WinHttpCloseHandle(self.0); } } }
    }
    let err = |what: &str| format!("{what}: {}", windows::core::Error::from_win32().message());

    unsafe {
        let session = H(WinHttpOpen(&HSTRING::from(USER_AGENT), WINHTTP_ACCESS_TYPE_AUTOMATIC_PROXY, PCWSTR::null(), PCWSTR::null(), 0));
        if session.0.is_null() { return Err(err("WinHttpOpen")); }
        let _ = WinHttpSetTimeouts(session.0, 10_000, 10_000, 15_000, 15_000);
        let connect = H(WinHttpConnect(session.0, &HSTRING::from(host), INTERNET_DEFAULT_HTTPS_PORT, 0));
        if connect.0.is_null() { return Err(err("connect")); }
        let request = H(WinHttpOpenRequest(connect.0, &HSTRING::from("GET"), &HSTRING::from(path), PCWSTR::null(), PCWSTR::null(), std::ptr::null(), WINHTTP_FLAG_SECURE));
        if request.0.is_null() { return Err(err("request")); }
        let headers = HSTRING::from("Accept: application/json\r\n");
        WinHttpSendRequest(request.0, Some(headers.as_wide()), None, 0, 0, 0).map_err(|e| format!("send: {}", e.message()))?;
        WinHttpReceiveResponse(request.0, std::ptr::null_mut()).map_err(|e| format!("response: {}", e.message()))?;

        let mut status: u32 = 0;
        let mut len = std::mem::size_of::<u32>() as u32;
        WinHttpQueryHeaders(request.0, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER, PCWSTR::null(),
            Some(&mut status as *mut u32 as *mut _), &mut len, std::ptr::null_mut()).map_err(|e| format!("status: {}", e.message()))?;

        let mut exp = [0u16; 128];
        let mut exp_len = (exp.len() * 2) as u32;
        let expires = WinHttpQueryHeaders(request.0, WINHTTP_QUERY_EXPIRES, PCWSTR::null(), Some(exp.as_mut_ptr() as *mut _), &mut exp_len, std::ptr::null_mut())
            .ok().map(|_| String::from_utf16_lossy(&exp[..(exp_len as usize / 2)]));

        let mut body: Vec<u8> = Vec::new();
        loop {
            let mut avail: u32 = 0;
            WinHttpQueryDataAvailable(request.0, &mut avail).map_err(|e| format!("read: {}", e.message()))?;
            if avail == 0 { break; }
            if body.len() + avail as usize > 4 * 1024 * 1024 { return Err("response too large".into()); }
            let start = body.len();
            body.resize(start + avail as usize, 0);
            let mut read: u32 = 0;
            WinHttpReadData(request.0, body[start..].as_mut_ptr() as *mut _, avail, &mut read).map_err(|e| format!("read: {}", e.message()))?;
            body.truncate(start + read as usize);
            if read == 0 { break; }
        }
        Ok(WeatherHttp { status, body: String::from_utf8_lossy(&body).into_owned(), expires })
    }
}

/// macOS: NSURLSession (shared session: system TLS, proxies and HTTP cache), waited for here
/// because the command already runs on a blocking thread. HTTPS only (built from a fixed host).
#[cfg(target_os = "macos")]
fn https_get(host: &str, path: &str) -> Result<WeatherHttp, String> {
    use block2::RcBlock;
    use objc2_foundation::{NSData, NSError, NSHTTPURLResponse, NSMutableURLRequest, NSString, NSURLResponse, NSURLSession, NSURL};

    let url = NSURL::URLWithString(&NSString::from_str(&format!("https://{host}{path}"))).ok_or("invalid request URL")?;
    let request = NSMutableURLRequest::requestWithURL(&url);
    request.setValue_forHTTPHeaderField(Some(&NSString::from_str(USER_AGENT)), &NSString::from_str("User-Agent"));
    request.setValue_forHTTPHeaderField(Some(&NSString::from_str("application/json")), &NSString::from_str("Accept"));
    request.setTimeoutInterval(15.0);

    let (tx, rx) = std::sync::mpsc::channel::<Result<WeatherHttp, String>>();
    let tx = Mutex::new(Some(tx));
    let done: RcBlock<dyn Fn(*mut NSData, *mut NSURLResponse, *mut NSError)> =
        RcBlock::new(move |data: *mut NSData, response: *mut NSURLResponse, error: *mut NSError| {
            // SAFETY: NSURLSession passes valid (or null) objects for the duration of the call.
            let result = unsafe {
                if let Some(e) = error.as_ref() {
                    Err(format!("request: {}", e.localizedDescription()))
                } else if let Some(http) = response.as_ref().and_then(|r| r.downcast_ref::<NSHTTPURLResponse>()) {
                    let body = data.as_ref().map(|d| d.to_vec()).unwrap_or_default();
                    if body.len() > 4 * 1024 * 1024 {
                        Err("response too large".to_string())
                    } else {
                        Ok(WeatherHttp {
                            status: http.statusCode().max(0) as u32,
                            body: String::from_utf8_lossy(&body).into_owned(),
                            expires: http.valueForHTTPHeaderField(&NSString::from_str("Expires")).map(|v| v.to_string()),
                        })
                    }
                } else {
                    Err("no HTTP response".to_string())
                }
            };
            if let Some(tx) = tx.lock().ok().and_then(|mut g| g.take()) { let _ = tx.send(result); }
        });
    // SAFETY: the block has the signature NSURLSession expects and lives as long as the task needs it.
    let task = unsafe { NSURLSession::sharedSession().dataTaskWithRequest_completionHandler(&request, &done) };
    task.resume();
    rx.recv_timeout(Duration::from_secs(40)).map_err(|_| "request timed out".to_string())?
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn https_get(_host: &str, _path: &str) -> Result<WeatherHttp, String> { Err("weather is available on Windows and macOS only".into()) }

/// `kind`: "forecast" (lat, lon), "geocode" (query) or "reverse" (lat, lon). Runs off the main thread.
#[tauri::command]
pub async fn weather_request(kind: String, query: Option<String>, lat: Option<f64>, lon: Option<f64>) -> Result<WeatherHttp, String> {
    let (host, path) = build_request(&kind, query.as_deref(), lat, lon)?;
    if kind == "geocode" || kind == "reverse" {
        // Nominatim usage policy: at most one request per second.
        let wait = {
            let mut last = LAST_GEOCODE.lock().map_err(|_| "busy")?;
            let now = Instant::now();
            let next = last.map(|t| t + Duration::from_millis(1100)).unwrap_or(now);
            *last = Some(next.max(now));
            next.saturating_duration_since(now)
        };
        if !wait.is_zero() { tokio::time::sleep(wait).await; }
    }
    tauri::async_runtime::spawn_blocking(move || https_get(host, &path)).await.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn forecast_url_rounds_coordinates_and_rejects_bad_input() {
        let (h, p) = build_request("forecast", None, Some(42.697_708), Some(23.321_867)).unwrap();
        assert_eq!(h, "api.met.no");
        assert_eq!(p, "/weatherapi/locationforecast/2.0/compact?lat=42.6977&lon=23.3219");
        assert!(build_request("forecast", None, Some(91.0), Some(0.0)).is_err());
        assert!(build_request("forecast", None, None, Some(0.0)).is_err());
    }
    #[test]
    fn geocode_url_is_encoded_and_only_known_kinds_are_allowed() {
        let (h, p) = build_request("geocode", Some("  São Paulo & co "), None, None).unwrap();
        assert_eq!(h, "nominatim.openstreetmap.org");
        assert!(p.ends_with("q=S%C3%A3o+Paulo+%26+co"), "{p}");
        assert!(build_request("geocode", Some(""), None, None).is_err());
        assert!(build_request("http", Some("x"), None, None).is_err());
        assert!(USER_AGENT.starts_with("Skypaw/"));
    }
    #[test]
    fn reverse_url_sends_only_a_rounded_position() {
        let (h, p) = build_request("reverse", None, Some(42.697_708), Some(23.321_867)).unwrap();
        assert_eq!(h, "nominatim.openstreetmap.org");
        assert_eq!(p, "/reverse?format=jsonv2&zoom=10&accept-language=en&lat=42.70&lon=23.32");
        let (_, p) = build_request("reverse", Some("ignored"), Some(-0.004), Some(-179.996)).unwrap();
        assert!(p.ends_with("lat=0.00&lon=-180.00"), "{p}");
        assert!(build_request("reverse", None, Some(f64::NAN), Some(0.0)).is_err());
        assert!(build_request("reverse", None, Some(10.0), None).is_err());
        assert!(build_request("reverse", None, Some(-91.0), Some(0.0)).is_err());
    }
}

#[cfg(all(test, any(target_os = "windows", target_os = "macos")))]
mod live {
    /// Network check, run on demand: `cargo test weather_live -- --ignored`.
    #[test]
    #[ignore]
    fn weather_live_geocode_and_forecast() {
        let (h, p) = super::build_request("geocode", Some("Oslo"), None, None).unwrap();
        let g = super::https_get(h, &p).unwrap();
        assert_eq!(g.status, 200, "{}", &g.body[..g.body.len().min(200)]);
        let v: serde_json::Value = serde_json::from_str(&g.body).unwrap();
        let (lat, lon) = (v[0]["lat"].as_str().unwrap().parse::<f64>().unwrap(), v[0]["lon"].as_str().unwrap().parse::<f64>().unwrap());
        let (h, p) = super::build_request("forecast", None, Some(lat), Some(lon)).unwrap();
        let f = super::https_get(h, &p).unwrap();
        assert_eq!(f.status, 200, "{}", &f.body[..f.body.len().min(200)]);
        let v: serde_json::Value = serde_json::from_str(&f.body).unwrap();
        let t0 = &v["properties"]["timeseries"][0]["data"];
        println!("LIVE {} lat={lat} lon={lon} temp={} symbol={} expires={:?}", v[0]["display_name"], t0["instant"]["details"]["air_temperature"], t0["next_1_hours"]["summary"]["symbol_code"], f.expires);
        assert!(t0["instant"]["details"]["air_temperature"].is_number());
    }
}
