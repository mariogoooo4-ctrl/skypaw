//! Lock screen: keep the current Skypaw wallpaper on the system lock screen, as a still
//! picture (the base image; snow and the other effects cannot run there).
//!
//! The main window sends the wallpaper's full-resolution image bytes (any source: a bundled
//! wallpaper or a user's own file) with a stable id. Skypaw writes them to
//! `<app data>/lock-screen/skypaw-<id>-<hash>.<ext>` and hands that file to the system:
//!
//! * Windows: WinRT `Windows.System.UserProfile.LockScreen.SetImageFileAsync(StorageFile)`.
//!   The class is in the Windows Desktop Extension SDK and needs no package identity (it is the
//!   call PowerShell scripts use unpackaged; the only documented restriction is x86 console
//!   apps on x64). Nothing in HKLM, no policy CSP, no admin rights. Before the first change the
//!   previous lock-screen picture is copied out (`LockScreen.GetImageStream`, else the file
//!   behind `LockScreen.OriginalImageFile`) so turning the option off puts it back. Windows
//!   Spotlight cannot be switched back on by an app: when the user had Spotlight, the restore
//!   leaves the last Spotlight picture as a still picture and says so (`note: "spotlight"`).
//! * macOS: Sonoma and later show the desktop picture on the lock screen, so the picture is set
//!   with `NSWorkspace.setDesktopImageURL(_:for:options:)` for every screen. The previous URL and
//!   options of each screen are saved first and set back when the option is turned off.
//!   Skypaw's own desktop layer covers the system picture while Skypaw runs, so the change is
//!   seen on the lock screen and when Skypaw is closed. A moving (aerial) wallpaper comes back
//!   as its still picture; the fill colour is not saved (black is used for letterboxing).
//! * Other systems: every call returns an "unsupported" error and the option is hidden.
//!
//! The file names change with the picture: macOS keeps showing a cached picture when the same
//! path is set again with new content.
//!
//! This file is self-contained (std, serde, tauri and the platform crates only) so the lab
//! example `examples/lockscreen_lab.rs` can include it with `#[path]` and run the very same code.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const DIR_NAME: &str = "lock-screen";
const STATE_FILE: &str = "state.json";
const STATE_VERSION: u32 = 1;
const PICTURE_PREFIX: &str = "skypaw-";
const ORIGINAL_STEM: &str = "original";
/// Largest picture accepted (the 4K PNG masters are well under this).
pub const MAX_BYTES: usize = 64 * 1024 * 1024;

/// One apply / restore at a time (the frontend debounces too).
static BUSY: Mutex<()> = Mutex::new(());

#[cfg(target_os = "windows")]
pub const PLATFORM: &str = "windows";
#[cfg(target_os = "macos")]
pub const PLATFORM: &str = "mac";
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub const PLATFORM: &str = "other";

pub const SUPPORTED: bool = cfg!(any(target_os = "windows", target_os = "macos"));
pub const UNSUPPORTED: &str = "unsupported: this system has no lock screen picture Skypaw can set";

// ── Restore state (pure) ──────────────────────────────────────────────────────

/// What Skypaw changed and what it has to put back. Lives in `<app data>/lock-screen/state.json`
/// from the first change until the option is turned off.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct RestoreState {
    pub version: u32,
    pub platform: String,
    /// The user's picture before Skypaw changed it; None when it could not be read.
    pub original: Option<Original>,
    /// The Skypaw picture now set.
    pub applied: Option<AppliedPicture>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Original {
    /// Windows: file name (in the lock-screen folder) of the copy of the previous picture.
    #[serde(default)]
    pub file: Option<String>,
    /// Windows: `LockScreen.OriginalImageFile` as it was (for the record).
    #[serde(default)]
    pub source_uri: Option<String>,
    /// Windows: the lock screen showed Windows Spotlight.
    #[serde(default)]
    pub spotlight: bool,
    /// macOS: each screen's desktop picture.
    #[serde(default)]
    pub screens: Vec<ScreenPicture>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct ScreenPicture {
    /// `NSScreenNumber` (CGDirectDisplayID).
    pub display_id: Option<u32>,
    pub name: String,
    /// `absoluteString` of the desktop image URL.
    pub url: String,
    /// NSWorkspaceDesktopImageScalingKey (NSImageScaling).
    pub scaling: Option<i64>,
    /// NSWorkspaceDesktopImageAllowClippingKey.
    pub clipping: Option<bool>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AppliedPicture {
    pub id: String,
    pub file: String,
}

/// Answer of the apply / restore commands.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LockScreenReport {
    /// Wallpaper id now on the lock screen (apply).
    pub applied_id: Option<String>,
    /// The user's own picture was put back (restore).
    pub restored: bool,
    /// "spotlight": Spotlight was on and came back as a still picture; "no-original": there was
    /// no copy to put back; "partial": some screens kept Skypaw's picture.
    pub note: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct LockScreenSupport {
    pub supported: bool,
    pub platform: &'static str,
}

/// Saved state, or None when there is none, it is unreadable, from another version or from
/// another system (a copied profile): then nothing is restored from it.
pub fn parse_state(text: &str, platform: &str) -> Option<RestoreState> {
    let s: RestoreState = serde_json::from_str(text).ok()?;
    (s.version == STATE_VERSION && s.platform == platform).then_some(s)
}

/// The user's picture is saved only before the first change. Once a state exists the system
/// already shows a Skypaw picture, and saving again would keep Skypaw's own picture as "theirs".
pub fn needs_backup(state: Option<&RestoreState>) -> bool { state.is_none() }

/// File extension from the picture's first bytes.
pub fn image_kind(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) { return Some("jpg"); }
    if b.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) { return Some("png"); }
    if b.starts_with(b"BM") && b.len() > 26 { return Some("bmp"); }
    if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" { return Some("webp"); }
    if b.len() > 12 && &b[4..8] == b"ftyp" && matches!(&b[8..12], b"heic" | b"heix" | b"mif1" | b"msf1" | b"hevc") {
        return Some("heic");
    }
    None
}

/// Formats each system's lock screen / desktop picture takes.
pub fn accepts(platform: &str, ext: &str) -> bool {
    match platform {
        "windows" => matches!(ext, "jpg" | "png" | "bmp"),
        "mac" => matches!(ext, "jpg" | "png" | "bmp" | "heic" | "webp"),
        _ => false,
    }
}

/// Lower-case ASCII letters, digits and dashes, at most 40 characters ("wallpaper" when empty).
pub fn slug(id: &str) -> String {
    let mut out = String::new();
    let mut dash = false;
    for c in id.chars() {
        if c.is_ascii_alphanumeric() {
            out.push(c.to_ascii_lowercase());
            dash = false;
        } else if !dash && !out.is_empty() {
            out.push('-');
            dash = true;
        }
        if out.len() >= 40 { break; }
    }
    let out = out.trim_end_matches('-').to_string();
    if out.is_empty() { "wallpaper".into() } else { out }
}

/// FNV-1a 64: a stable fingerprint of the picture (not security relevant).
pub fn fingerprint(b: &[u8]) -> u64 {
    let mut h: u64 = 0xcbf2_9ce4_8422_2325;
    for &x in b {
        h ^= x as u64;
        h = h.wrapping_mul(0x0100_0000_01b3);
    }
    h
}

/// `skypaw-<slug>-<8 hex>.<ext>`: a new name for a new picture (see the module note on macOS).
pub fn picture_file_name(id: &str, bytes: &[u8], ext: &str) -> String {
    format!("{PICTURE_PREFIX}{}-{:08x}.{ext}", slug(id), fingerprint(bytes) as u32)
}

/// Earlier Skypaw pictures in the folder that can go once `keep` is set.
pub fn stale_pictures(names: &[String], keep: &str) -> Vec<String> {
    names.iter().filter(|n| n.starts_with(PICTURE_PREFIX) && n.as_str() != keep).cloned().collect()
}

/// The saved picture for a screen: same display id, else same name, else the same position,
/// else the first saved one (a screen plugged in later gets the main screen's picture).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn match_screen<'a>(saved: &'a [ScreenPicture], display_id: Option<u32>, name: &str, index: usize) -> Option<&'a ScreenPicture> {
    if let Some(id) = display_id {
        if let Some(s) = saved.iter().find(|s| s.display_id == Some(id)) { return Some(s); }
    }
    saved.iter().find(|s| !name.is_empty() && s.name == name)
        .or_else(|| saved.get(index))
        .or_else(|| saved.first())
}

/// Decodes the `x-skypaw-id` header (the frontend sends `encodeURIComponent(id)`).
pub fn percent_decode(s: &str) -> String {
    let b = s.as_bytes();
    let mut out = Vec::with_capacity(b.len());
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'%' && i + 2 < b.len() {
            let hex = |c: u8| (c as char).to_digit(16);
            if let (Some(h), Some(l)) = (hex(b[i + 1]), hex(b[i + 2])) {
                out.push((h * 16 + l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(b[i]);
        i += 1;
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Checks a picture before anything is written.
pub fn check_picture(platform: &str, bytes: &[u8]) -> Result<&'static str, String> {
    if bytes.is_empty() { return Err("The picture is empty.".into()); }
    if bytes.len() > MAX_BYTES { return Err("The picture is too large for the lock screen (over 64 MB).".into()); }
    let ext = image_kind(bytes).ok_or_else(|| "This picture's format cannot be used on the lock screen.".to_string())?;
    if !accepts(platform, ext) {
        return Err(format!("The lock screen cannot show {} pictures. Use a JPEG or PNG.", ext.to_uppercase()));
    }
    Ok(ext)
}

/// Short, human text for a Windows error (HRESULT and message from the windows crate).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn windows_error_text(hresult: i32, what: &str) -> String {
    match hresult as u32 {
        0x8007_0005 => "Windows did not let Skypaw change the lock screen. Your organisation may manage it.".into(),
        0x8007_0002 | 0x8007_0003 => "Windows could not find Skypaw's copy of the picture.".into(),
        0x8007_000E | 0x8007_0008 => "Windows ran out of memory while reading the picture.".into(),
        0x8000_4002 | 0x8004_0154 | 0x8007_0032 => "This version of Windows does not let apps set the lock screen picture.".into(),
        _ => format!("Windows did not accept the picture for {what} (0x{:08X}).", hresult as u32),
    }
}

// ── Files ─────────────────────────────────────────────────────────────────────

fn state_path(dir: &Path) -> PathBuf { dir.join(STATE_FILE) }

fn load_state(dir: &Path) -> Option<RestoreState> {
    std::fs::read_to_string(state_path(dir)).ok().and_then(|t| parse_state(&t, PLATFORM))
}

fn save_state(dir: &Path, s: &RestoreState) -> Result<(), String> {
    let text = serde_json::to_string_pretty(s).map_err(|e| e.to_string())?;
    write_atomic(&state_path(dir), text.as_bytes())
}

fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), String> {
    let tmp = path.with_extension("tmp");
    std::fs::write(&tmp, bytes).map_err(|e| format!("Skypaw could not save the picture ({e})."))?;
    let _ = std::fs::remove_file(path);
    std::fs::rename(&tmp, path).map_err(|e| format!("Skypaw could not save the picture ({e})."))
}

fn names_in(dir: &Path) -> Vec<String> {
    std::fs::read_dir(dir).map(|rd| rd.filter_map(|e| e.ok()).filter_map(|e| e.file_name().into_string().ok()).collect())
        .unwrap_or_default()
}

/// Puts `bytes` (wallpaper `id`) on the lock screen. `dir` is `<app data>/lock-screen`.
pub fn apply(dir: &Path, id: &str, bytes: &[u8]) -> Result<LockScreenReport, String> {
    if !SUPPORTED { return Err(UNSUPPORTED.into()); }
    let ext = check_picture(PLATFORM, bytes)?;
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    std::fs::create_dir_all(dir).map_err(|e| format!("Skypaw could not create its lock screen folder ({e})."))?;

    let existing = load_state(dir);
    let mut state = if needs_backup(existing.as_ref()) {
        // First change: keep the user's picture first, and write that down before touching
        // anything, so a crash in between still leaves a way back.
        let original = os::capture_original(dir).ok();
        let s = RestoreState { version: STATE_VERSION, platform: PLATFORM.into(), original, applied: None };
        save_state(dir, &s)?;
        s
    } else {
        existing.unwrap_or_default()
    };

    let name = picture_file_name(id, bytes, ext);
    let path = dir.join(&name);
    write_atomic(&path, bytes)?;
    os::set_picture(&path)?;

    state.applied = Some(AppliedPicture { id: id.to_string(), file: name.clone() });
    save_state(dir, &state)?;
    for old in stale_pictures(&names_in(dir), &name) { let _ = std::fs::remove_file(dir.join(old)); }
    Ok(LockScreenReport { applied_id: Some(id.to_string()), restored: false, note: None })
}

/// Puts the user's own picture back and forgets everything Skypaw stored. Nothing to do when
/// Skypaw never changed the picture.
pub fn restore(dir: &Path) -> Result<LockScreenReport, String> {
    if !SUPPORTED { return Err(UNSUPPORTED.into()); }
    let _busy = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let Some(state) = load_state(dir) else {
        return Ok(LockScreenReport::default());
    };
    let note = match state.original.as_ref() {
        Some(o) => os::restore_original(dir, o)?,
        None => Some("no-original".to_string()),
    };
    let restored = note.as_deref() != Some("no-original");
    // The system keeps its own copy of the picture it shows; Skypaw's files can all go.
    for n in names_in(dir) {
        if n.starts_with(PICTURE_PREFIX) || n.starts_with(ORIGINAL_STEM) || n == STATE_FILE {
            let _ = std::fs::remove_file(dir.join(n));
        }
    }
    Ok(LockScreenReport { applied_id: None, restored, note })
}

/// What the system reports now (lab readback; never used to decide anything).
#[allow(dead_code)]
pub fn read_back() -> String { os::read_back() }

// ── Tauri commands ────────────────────────────────────────────────────────────

fn lock_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    use tauri::Manager;
    app.path().app_data_dir().map(|d| d.join(DIR_NAME)).map_err(|e| format!("Skypaw has no data folder ({e})."))
}

#[tauri::command]
pub fn lock_screen_support() -> LockScreenSupport { LockScreenSupport { supported: SUPPORTED, platform: PLATFORM } }

/// Raw body: the picture's bytes. Header `x-skypaw-id`: the wallpaper id, URI-encoded.
#[tauri::command]
pub async fn set_lock_screen_image(app: tauri::AppHandle, request: tauri::ipc::Request<'_>) -> Result<LockScreenReport, String> {
    if !SUPPORTED { return Err(UNSUPPORTED.into()); }
    let bytes = match request.body() {
        tauri::ipc::InvokeBody::Raw(b) => b.clone(),
        _ => return Err("Skypaw did not receive the picture.".into()),
    };
    let id = request.headers().get("x-skypaw-id").and_then(|v| v.to_str().ok()).map(percent_decode).unwrap_or_default();
    let dir = lock_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || apply(&dir, &id, &bytes)).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn restore_lock_screen(app: tauri::AppHandle) -> Result<LockScreenReport, String> {
    if !SUPPORTED { return Err(UNSUPPORTED.into()); }
    let dir = lock_dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || restore(&dir)).await.map_err(|e| e.to_string())?
}

// ── Windows ───────────────────────────────────────────────────────────────────

#[cfg(target_os = "windows")]
mod os {
    use super::*;
    use windows::core::HSTRING;
    use windows::Storage::StorageFile;
    use windows::Storage::Streams::{DataReader, IRandomAccessStream};
    use windows::System::UserProfile::LockScreen;

    fn err(e: windows::core::Error, what: &str) -> String { windows_error_text(e.code().0, what) }

    fn read_stream(s: &IRandomAccessStream) -> windows::core::Result<Vec<u8>> {
        let size = s.Size()?;
        if size == 0 || size > MAX_BYTES as u64 { return Ok(Vec::new()); }
        let reader = DataReader::CreateDataReader(&s.GetInputStreamAt(0)?)?;
        let n = reader.LoadAsync(size as u32)?.get()?;
        let mut buf = vec![0u8; n as usize];
        reader.ReadBytes(&mut buf)?;
        Ok(buf)
    }

    /// HKCU\…\ContentDeliveryManager RotatingLockScreenEnabled = 1: Spotlight on the lock screen (read only).
    fn spotlight_on() -> bool {
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
        use windows::core::PCWSTR;
        let k: Vec<u16> = "Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager".encode_utf16().chain(Some(0)).collect();
        let v: Vec<u16> = "RotatingLockScreenEnabled".encode_utf16().chain(Some(0)).collect();
        let mut val: u32 = 0;
        let mut len = 4u32;
        let r = unsafe {
            RegGetValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), RRF_RT_REG_DWORD,
                None, Some(&mut val as *mut u32 as *mut _), Some(&mut len))
        };
        r.is_ok() && val == 1
    }

    fn uri_file_path(uri: &str) -> Option<PathBuf> {
        let rest = uri.strip_prefix("file:///")?;
        Some(PathBuf::from(percent_decode(rest).replace('/', "\\")))
    }

    pub fn capture_original(dir: &Path) -> Result<Original, String> {
        let source_uri = LockScreen::OriginalImageFile().ok().and_then(|u| u.AbsoluteUri().ok()).map(|h| h.to_string());
        let mut bytes = LockScreen::GetImageStream().and_then(|s| read_stream(&s)).unwrap_or_default();
        if image_kind(&bytes).is_none() {
            bytes = source_uri.as_deref().and_then(uri_file_path).and_then(|p| std::fs::read(p).ok()).unwrap_or_default();
        }
        let file = match image_kind(&bytes) {
            Some(ext) => {
                let name = format!("{ORIGINAL_STEM}.{ext}");
                write_atomic(&dir.join(&name), &bytes).ok().map(|_| name)
            }
            None => None,
        };
        Ok(Original { file, source_uri, spotlight: spotlight_on(), screens: Vec::new() })
    }

    pub fn set_picture(path: &Path) -> Result<(), String> {
        let what = "the lock screen";
        // StorageFile refuses '/' separators (0x800700A1, seen on the GitHub lab), so pass a
        // plain absolute Windows path.
        let path = super::windows_storage_path(path);
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path.as_str()))
            .and_then(|op| op.get()).map_err(|e| err(e, what))?;
        LockScreen::SetImageFileAsync(&file).and_then(|op| op.get()).map_err(|e| err(e, what))
    }

    pub fn restore_original(dir: &Path, o: &Original) -> Result<Option<String>, String> {
        let Some(name) = o.file.as_deref() else { return Ok(Some("no-original".into())) };
        let path = dir.join(name);
        if !path.is_file() { return Ok(Some("no-original".into())); }
        set_picture(&path)?;
        Ok(o.spotlight.then(|| "spotlight".to_string()))
    }

    pub fn read_back() -> String {
        let uri = LockScreen::OriginalImageFile().ok().and_then(|u| u.AbsoluteUri().ok()).map(|h| h.to_string());
        let size = LockScreen::GetImageStream().and_then(|s| s.Size()).ok();
        let fp = LockScreen::GetImageStream().and_then(|s| read_stream(&s)).ok().map(|b| format!("{:016x}", fingerprint(&b)));
        format!("OriginalImageFile={} streamSize={} streamFingerprint={} spotlight={}",
            uri.unwrap_or_else(|| "(none)".into()), size.map_or("(none)".into(), |s| s.to_string()),
            fp.unwrap_or_else(|| "(none)".into()), spotlight_on())
    }
}

// ── macOS ─────────────────────────────────────────────────────────────────────

#[cfg(target_os = "macos")]
mod os {
    use super::*;
    use objc2::rc::Retained;
    use objc2::runtime::AnyObject;
    use objc2_app_kit::{NSScreen, NSWorkspace, NSWorkspaceDesktopImageAllowClippingKey, NSWorkspaceDesktopImageScalingKey};
    use objc2_foundation::{NSDictionary, NSNumber, NSString, NSURL};

    /// NSImageScaleProportionallyUpOrDown + clipping: the picture fills the screen (like "Fill").
    const FILL_SCALING: i64 = 3;

    fn display_id(s: &NSScreen) -> Option<u32> {
        let d = s.deviceDescription();
        d.objectForKey(&NSString::from_str("NSScreenNumber")).and_then(|o| o.downcast::<NSNumber>().ok()).map(|n| n.unsignedIntValue())
    }

    fn options(scaling: Option<i64>, clipping: Option<bool>) -> Retained<NSDictionary<NSString, AnyObject>> {
        // SAFETY: the option keys are constant NSStrings exported by AppKit.
        let (k_scaling, k_clipping) = unsafe { (NSWorkspaceDesktopImageScalingKey, NSWorkspaceDesktopImageAllowClippingKey) };
        let mut keys: Vec<&NSString> = Vec::new();
        let mut vals: Vec<Retained<NSNumber>> = Vec::new();
        if let Some(v) = scaling { keys.push(k_scaling); vals.push(NSNumber::new_isize(v as isize)); }
        if let Some(v) = clipping { keys.push(k_clipping); vals.push(NSNumber::new_bool(v)); }
        let objs: Vec<&AnyObject> = vals.iter().map(|n| { let o: &AnyObject = n; o }).collect();
        NSDictionary::from_slices(&keys, &objs)
    }

    fn set_url(ws: &NSWorkspace, url: &NSURL, screen: &NSScreen, opts: &NSDictionary<NSString, AnyObject>) -> Result<(), String> {
        // SAFETY: `opts` maps NSWorkspaceDesktopImageOptionKey strings to NSNumber values, as documented.
        unsafe { ws.setDesktopImageURL_forScreen_options_error(url, screen, opts) }
            .map_err(|e| format!("macOS did not accept the desktop picture ({}).", e.localizedDescription()))
    }

    pub fn capture_original(_dir: &Path) -> Result<Original, String> {
        let screens = dispatch2::run_on_main(|mtm| {
            let ws = NSWorkspace::sharedWorkspace();
            // SAFETY: constant NSStrings exported by AppKit.
            let (k_scaling, k_clipping) = unsafe { (NSWorkspaceDesktopImageScalingKey, NSWorkspaceDesktopImageAllowClippingKey) };
            NSScreen::screens(mtm).iter().filter_map(|s| {
                let url = ws.desktopImageURLForScreen(&s)?.absoluteString()?.to_string();
                let opts = ws.desktopImageOptionsForScreen(&s);
                let num = |k: &NSString| opts.as_ref().and_then(|o| o.objectForKey(k)).and_then(|v| v.downcast::<NSNumber>().ok());
                Some(ScreenPicture {
                    display_id: display_id(&s),
                    name: s.localizedName().to_string(),
                    url,
                    scaling: num(k_scaling).map(|n| n.integerValue() as i64),
                    clipping: num(k_clipping).map(|n| n.boolValue()),
                })
            }).collect::<Vec<_>>()
        });
        if screens.is_empty() { return Err("macOS did not report a desktop picture.".into()); }
        Ok(Original { screens, ..Default::default() })
    }

    pub fn set_picture(path: &Path) -> Result<(), String> {
        let p = path.to_string_lossy().into_owned();
        dispatch2::run_on_main(move |mtm| {
            let ws = NSWorkspace::sharedWorkspace();
            let url = NSURL::fileURLWithPath(&NSString::from_str(&p));
            let opts = options(Some(FILL_SCALING), Some(true));
            let list = NSScreen::screens(mtm);
            if list.count() == 0 { return Err("macOS did not report any screen.".to_string()); }
            let mut last_err = None;
            let mut ok = 0;
            for s in list.iter() {
                match set_url(&ws, &url, &s, &opts) { Ok(()) => ok += 1, Err(e) => last_err = Some(e) }
            }
            if ok == 0 { Err(last_err.unwrap_or_default()) } else { Ok(()) }
        })
    }

    pub fn restore_original(_dir: &Path, o: &Original) -> Result<Option<String>, String> {
        let saved = o.screens.clone();
        if saved.is_empty() { return Ok(Some("no-original".into())); }
        dispatch2::run_on_main(move |mtm| {
            let ws = NSWorkspace::sharedWorkspace();
            let mut skipped = 0;
            let mut ok = 0;
            let mut last_err = None;
            for (i, s) in NSScreen::screens(mtm).iter().enumerate() {
                let Some(pic) = match_screen(&saved, display_id(&s), &s.localizedName().to_string(), i) else { skipped += 1; continue };
                let Some(url) = NSURL::URLWithString(&NSString::from_str(&pic.url)) else { skipped += 1; continue };
                if url.isFileURL() && !url.path().map(|p| Path::new(&p.to_string()).exists()).unwrap_or(false) { skipped += 1; continue; }
                match set_url(&ws, &url, &s, &options(pic.scaling, pic.clipping)) { Ok(()) => ok += 1, Err(e) => { skipped += 1; last_err = Some(e) } }
            }
            if ok == 0 {
                return match last_err { Some(e) => Err(e), None => Ok(Some("no-original".to_string())) };
            }
            Ok((skipped > 0).then(|| "partial".to_string()))
        })
    }

    pub fn read_back() -> String {
        dispatch2::run_on_main(|mtm| {
            let ws = NSWorkspace::sharedWorkspace();
            NSScreen::screens(mtm).iter().enumerate().map(|(i, s)| {
                let url = ws.desktopImageURLForScreen(&s).and_then(|u| u.absoluteString()).map(|u| u.to_string());
                format!("screen{i} id={:?} url={}", display_id(&s), url.unwrap_or_else(|| "(none)".into()))
            }).collect::<Vec<_>>().join("\n")
        })
    }
}

// ── Other systems ─────────────────────────────────────────────────────────────

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
mod os {
    use super::*;
    pub fn capture_original(_dir: &Path) -> Result<Original, String> { Err(UNSUPPORTED.into()) }
    pub fn set_picture(_path: &Path) -> Result<(), String> { Err(UNSUPPORTED.into()) }
    pub fn restore_original(_dir: &Path, _o: &Original) -> Result<Option<String>, String> { Err(UNSUPPORTED.into()) }
    pub fn read_back() -> String { UNSUPPORTED.into() }
}

// ── Tests (pure logic only: nothing here calls the lock screen or desktop picture APIs) ──

/// An absolute path in the form WinRT's StorageFile accepts: backslashes only, no `\\?\`
/// prefix, no doubled separators.
#[cfg_attr(not(windows), allow(dead_code))]
fn windows_storage_path(path: &Path) -> String {
    let s = path.to_string_lossy().replace('/', "\\");
    let s = s.strip_prefix("\\\\?\\").map(str::to_string).unwrap_or(s);
    let mut out = String::with_capacity(s.len());
    for (i, c) in s.chars().enumerate() {
        if c == '\\' && out.ends_with('\\') && i > 1 { continue; }
        out.push(c);
    }
    out
}

#[cfg(test)]
mod tests {
    #[test]
    fn storage_paths_use_backslashes_only() {
        use std::path::Path;
        assert_eq!(super::windows_storage_path(Path::new("D:\\a\\_temp/skypaw-lab\\lock-screen/x.png")), "D:\\a\\_temp\\skypaw-lab\\lock-screen\\x.png");
        assert_eq!(super::windows_storage_path(Path::new("\\\\?\\C:\\Users\\a\\\\b.jpg")), "C:\\Users\\a\\b.jpg");
        assert_eq!(super::windows_storage_path(Path::new("C:\\x\\y.jpg")), "C:\\x\\y.jpg");
    }

    use super::*;

    const PNG: &[u8] = b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR";
    const JPG: &[u8] = &[0xFF, 0xD8, 0xFF, 0xE0, 0, 0x10];

    #[test]
    fn kinds_from_magic_bytes() {
        assert_eq!(image_kind(PNG), Some("png"));
        assert_eq!(image_kind(JPG), Some("jpg"));
        assert_eq!(image_kind(b"RIFF\0\0\0\0WEBPVP8 "), Some("webp"));
        assert_eq!(image_kind(b"\0\0\0\x18ftypheic\0\0\0\0"), Some("heic"));
        assert_eq!(image_kind(b"BM"), None, "a BMP header needs its full size");
        assert_eq!(image_kind(b"<svg"), None);
        assert_eq!(image_kind(b""), None);
    }

    #[test]
    fn formats_per_system() {
        assert!(accepts("windows", "jpg") && accepts("windows", "png") && accepts("windows", "bmp"));
        assert!(!accepts("windows", "webp") && !accepts("windows", "heic"));
        assert!(accepts("mac", "heic") && accepts("mac", "webp") && accepts("mac", "png"));
        assert!(!accepts("other", "png"));
    }

    #[test]
    fn check_picture_says_why() {
        assert_eq!(check_picture("windows", PNG), Ok("png"));
        assert!(check_picture("windows", b"").unwrap_err().contains("empty"));
        assert!(check_picture("windows", b"hello").unwrap_err().contains("format"));
        assert!(check_picture("windows", b"RIFF\0\0\0\0WEBPVP8 ").unwrap_err().contains("JPEG or PNG"));
        assert_eq!(check_picture("mac", b"RIFF\0\0\0\0WEBPVP8 "), Ok("webp"));
    }

    #[test]
    fn slugs_are_safe_file_name_parts() {
        assert_eq!(slug("winter-lake"), "winter-lake");
        assert_eq!(slug("User/My Photo (1).JPG"), "user-my-photo-1-jpg");
        assert_eq!(slug("../../etc"), "etc");
        assert_eq!(slug("Зима"), "wallpaper");
        assert_eq!(slug(""), "wallpaper");
        assert!(slug(&"a".repeat(200)).len() <= 40);
    }

    #[test]
    fn picture_names_change_with_the_picture() {
        let a = picture_file_name("winter-lake", b"one", "jpg");
        let b = picture_file_name("winter-lake", b"two", "jpg");
        assert!(a.starts_with("skypaw-winter-lake-") && a.ends_with(".jpg"));
        assert_ne!(a, b);
        assert_eq!(a, picture_file_name("winter-lake", b"one", "jpg"), "stable for the same bytes");
        assert_eq!(a.len(), "skypaw-winter-lake-".len() + 8 + ".jpg".len());
    }

    #[test]
    fn stale_pictures_keep_the_new_one_and_the_original() {
        let names: Vec<String> = ["skypaw-a-1.jpg", "skypaw-b-2.png", "original.jpg", "state.json"].iter().map(|s| s.to_string()).collect();
        assert_eq!(stale_pictures(&names, "skypaw-b-2.png"), vec!["skypaw-a-1.jpg".to_string()]);
    }

    #[test]
    fn state_round_trip_and_rejects() {
        let s = RestoreState {
            version: STATE_VERSION, platform: "windows".into(),
            original: Some(Original { file: Some("original.jpg".into()), source_uri: Some("file:///C:/x.jpg".into()), spotlight: true, screens: vec![] }),
            applied: Some(AppliedPicture { id: "winter-lake".into(), file: "skypaw-winter-lake-0000abcd.jpg".into() }),
        };
        let text = serde_json::to_string(&s).unwrap();
        assert!(text.contains("\"sourceUri\"") && text.contains("\"spotlight\":true"));
        assert_eq!(parse_state(&text, "windows"), Some(s.clone()));
        assert_eq!(parse_state(&text, "mac"), None, "another system's state is not used");
        assert_eq!(parse_state("{not json", "windows"), None);
        assert_eq!(parse_state(&text.replace("\"version\":1", "\"version\":9"), "windows"), None);
        // Missing optional fields (a state written before a field existed) still parse.
        let minimal = r#"{"version":1,"platform":"mac","original":{"screens":[{"displayId":1,"name":"Built-in","url":"file:///a.heic","scaling":null,"clipping":null}]},"applied":null}"#;
        let m = parse_state(minimal, "mac").unwrap();
        assert_eq!(m.original.unwrap().screens[0].url, "file:///a.heic");
    }

    #[test]
    fn backup_only_before_the_first_change() {
        assert!(needs_backup(None));
        let s = RestoreState { version: 1, platform: "windows".into(), original: None, applied: None };
        assert!(!needs_backup(Some(&s)), "an unreadable original is not replaced by Skypaw's own picture later");
    }

    #[test]
    fn screens_match_by_id_then_name_then_position() {
        let pic = |id: u32, name: &str, url: &str| ScreenPicture { display_id: Some(id), name: name.into(), url: url.into(), scaling: None, clipping: None };
        let saved = vec![pic(1, "Built-in Retina Display", "file:///a"), pic(7, "DELL U2720Q", "file:///b")];
        assert_eq!(match_screen(&saved, Some(7), "x", 0).unwrap().url, "file:///b");
        assert_eq!(match_screen(&saved, Some(99), "DELL U2720Q", 0).unwrap().url, "file:///b");
        assert_eq!(match_screen(&saved, None, "", 1).unwrap().url, "file:///b");
        assert_eq!(match_screen(&saved, Some(42), "LG", 5).unwrap().url, "file:///a", "a new screen gets the main picture");
        assert!(match_screen(&[], Some(1), "x", 0).is_none());
    }

    #[test]
    fn header_ids_are_decoded() {
        assert_eq!(percent_decode("winter-lake"), "winter-lake");
        assert_eq!(percent_decode("user%3A%D0%97%D0%B8%D0%BC%D0%B0"), "user:Зима");
        assert_eq!(percent_decode("100%"), "100%");
        assert_eq!(percent_decode("%zz"), "%zz");
    }

    #[test]
    fn windows_errors_are_short() {
        assert!(windows_error_text(0x8007_0005u32 as i32, "the lock screen").contains("organisation"));
        assert!(windows_error_text(0x8000_4005u32 as i32, "the lock screen").contains("0x80004005"));
    }

    #[test]
    fn unsupported_text_is_marked() {
        assert!(UNSUPPORTED.starts_with("unsupported"));
    }
}
