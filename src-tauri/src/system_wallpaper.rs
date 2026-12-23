//! Read-only access to the user's current Windows (or macOS) wallpaper.
//!
//! When Rain is on but no ATMOS wallpaper is active, the desktop layer still has
//! to exist (rain is drawn there, behind icons and windows). It then shows the
//! user's own Windows wallpaper so the desktop looks unchanged. Nothing here
//! changes any Windows setting: the wallpaper path, its fit style and the solid
//! background colour are only read.

use serde::Serialize;

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct SystemWallpaper {
    /// data: URL of the wallpaper image, None for a solid colour background.
    pub data_url: Option<String>,
    /// "fill" | "fit" | "stretch" | "tile" | "center" | "span"
    pub style: String,
    /// Solid desktop colour "#rrggbb" (shown behind / instead of the image).
    pub color: String,
    /// Identifies the current wallpaper (file, size, modification time, style, colour).
    pub key: String,
    /// True when `key` equals the caller's known key: the image is not sent again.
    pub unchanged: bool,
}

const MAX_BYTES: u64 = 48 * 1024 * 1024;

fn base64(data: &[u8]) -> String {
    const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity((data.len() + 2) / 3 * 4);
    for chunk in data.chunks(3) {
        let b = [chunk[0], *chunk.get(1).unwrap_or(&0), *chunk.get(2).unwrap_or(&0)];
        let n = ((b[0] as u32) << 16) | ((b[1] as u32) << 8) | b[2] as u32;
        out.push(T[(n >> 18) as usize & 63] as char);
        out.push(T[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 { T[(n >> 6) as usize & 63] as char } else { '=' });
        out.push(if chunk.len() > 2 { T[n as usize & 63] as char } else { '=' });
    }
    out
}

fn mime_of(b: &[u8]) -> Option<&'static str> {
    if b.starts_with(&[0xFF, 0xD8, 0xFF]) { return Some("image/jpeg"); }
    if b.starts_with(&[0x89, b'P', b'N', b'G']) { return Some("image/png"); }
    if b.starts_with(b"BM") { return Some("image/bmp"); }
    if b.starts_with(b"GIF8") { return Some("image/gif"); }
    if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" { return Some("image/webp"); }
    None
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn read_image(path: &std::path::Path) -> Option<String> {
    read_image_as(path, mime_of)
}

fn read_image_as(path: &std::path::Path, mime: fn(&[u8]) -> Option<&'static str>) -> Option<String> {
    let meta = std::fs::metadata(path).ok()?;
    if !meta.is_file() || meta.len() == 0 || meta.len() > MAX_BYTES { return None; }
    let bytes = std::fs::read(path).ok()?;
    let mime = mime(&bytes)?;
    Some(format!("data:{};base64,{}", mime, base64(&bytes)))
}

/// Identifies the current wallpaper (file, size, modification time, style, colour).
#[cfg(target_os = "macos")]
fn wallpaper_key(file: Option<&std::path::Path>, style: &str, color: &str) -> String {
    let stamp = file.and_then(|f| std::fs::metadata(f).ok()).map(|m| {
        let t = m.modified().ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis());
        format!("{}:{}", m.len(), t)
    }).unwrap_or_default();
    format!("{}|{}|{}|{}", file.map(|f| f.display().to_string()).unwrap_or_default(), stamp, style, color)
}

#[cfg(target_os = "windows")]
fn reg_string(subkey: &str, value: &str) -> Option<String> {
    use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_SZ};
    use windows::core::PCWSTR;
    let k: Vec<u16> = subkey.encode_utf16().chain(Some(0)).collect();
    let v: Vec<u16> = value.encode_utf16().chain(Some(0)).collect();
    let mut buf = [0u16; 260];
    let mut len = (buf.len() * 2) as u32;
    unsafe {
        let r = RegGetValueW(
            HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), RRF_RT_REG_SZ,
            None, Some(buf.as_mut_ptr() as *mut _), Some(&mut len),
        );
        if r.is_err() { return None; }
    }
    let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
    Some(String::from_utf16_lossy(&buf[..n]))
}

#[cfg(target_os = "windows")]
pub fn get_system_wallpaper(known: Option<String>) -> SystemWallpaper {
    use windows::Win32::Graphics::Gdi::{GetSysColor, SYS_COLOR_INDEX};
    use windows::Win32::UI::WindowsAndMessaging::{
        SystemParametersInfoW, SPI_GETDESKWALLPAPER, SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS,
    };

    let mut path_buf = [0u16; 1024];
    let path = unsafe {
        let ok = SystemParametersInfoW(
            SPI_GETDESKWALLPAPER, path_buf.len() as u32,
            Some(path_buf.as_mut_ptr() as *mut _), SYSTEM_PARAMETERS_INFO_UPDATE_FLAGS(0),
        ).is_ok();
        let n = path_buf.iter().position(|&c| c == 0).unwrap_or(0);
        if ok && n > 0 { Some(String::from_utf16_lossy(&path_buf[..n])) } else { None }
    };

    // The original file may be gone; Windows keeps its own transcoded copy.
    let mut file = path.as_deref().map(std::path::PathBuf::from).filter(|p| p.is_file());
    if file.is_none() && path.is_some() {
        if let Ok(appdata) = std::env::var("APPDATA") {
            let p = std::path::Path::new(&appdata).join("Microsoft\\Windows\\Themes\\TranscodedWallpaper");
            if p.is_file() { file = Some(p); }
        }
    }

    let style_n = reg_string("Control Panel\\Desktop", "WallpaperStyle").unwrap_or_default();
    let tile = reg_string("Control Panel\\Desktop", "TileWallpaper").unwrap_or_default();
    let style = match (style_n.trim(), tile.trim()) {
        (_, "1") => "tile",
        ("2", _) => "stretch",
        ("6", _) => "fit",
        ("10", _) => "fill",
        ("22", _) => "span",
        ("0", _) => "center",
        _ => "fill",
    }.to_string();

    // COLOR_DESKTOP = 1; COLORREF is 0x00bbggrr.
    let c = unsafe { GetSysColor(SYS_COLOR_INDEX(1)) };
    let color = format!("#{:02x}{:02x}{:02x}", c & 0xff, (c >> 8) & 0xff, (c >> 16) & 0xff);

    let stamp = file.as_ref().and_then(|f| std::fs::metadata(f).ok()).map(|m| {
        let t = m.modified().ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_millis());
        format!("{}:{}", m.len(), t)
    }).unwrap_or_default();
    let key = format!(
        "{}|{}|{}|{}",
        file.as_ref().map(|f| f.display().to_string()).unwrap_or_default(), stamp, style, color,
    );
    if known.as_deref() == Some(key.as_str()) {
        return SystemWallpaper { data_url: None, style, color, key, unchanged: true };
    }
    let data_url = file.as_deref().and_then(read_image);
    SystemWallpaper { data_url, style, color, key, unchanged: false }
}

/// macOS: the primary screen's desktop picture (NSWorkspace desktopImageURLForScreen:, read only;
/// no permission prompt). macOS ships its pictures as HEIC, which WebKit shows from macOS 14. A
/// dynamic or aerial wallpaper may point at a file that is not a single still or is over the
/// size limit; then only the solid colour is shown. The fill colour is not read (black).
#[cfg(target_os = "macos")]
pub fn get_system_wallpaper(known: Option<String>) -> SystemWallpaper {
    use objc2_app_kit::{NSScreen, NSWorkspace, NSWorkspaceDesktopImageAllowClippingKey, NSWorkspaceDesktopImageScalingKey};
    use objc2_foundation::NSNumber;

    let (path, scaling, clipping) = dispatch2::run_on_main(|mtm| {
        let screens = NSScreen::screens(mtm);
        if screens.count() == 0 { return (None, None, None); }
        let screen = screens.objectAtIndex(0);
        let ws = NSWorkspace::sharedWorkspace();
        let path = ws.desktopImageURLForScreen(&screen).and_then(|u| u.path()).map(|p| p.to_string());
        let opts = ws.desktopImageOptionsForScreen(&screen);
        // SAFETY: the option keys are constant NSStrings exported by AppKit.
        let (k_scaling, k_clipping) = unsafe { (NSWorkspaceDesktopImageScalingKey, NSWorkspaceDesktopImageAllowClippingKey) };
        let num = |k| opts.as_ref().and_then(|o| o.objectForKey(k)).and_then(|v| v.downcast::<NSNumber>().ok());
        let scaling = num(k_scaling).map(|n| n.integerValue() as i64);
        let clipping = num(k_clipping).map(|n| n.boolValue());
        (path, scaling, clipping)
    });

    let style = crate::mac_logic::wallpaper_style(scaling, clipping).to_string();
    let color = String::from("#000000");
    let file = path.map(std::path::PathBuf::from).filter(|p| p.is_file());
    let key = wallpaper_key(file.as_deref(), &style, &color);
    if known.as_deref() == Some(key.as_str()) {
        return SystemWallpaper { data_url: None, style, color, key, unchanged: true };
    }
    fn mime_mac(b: &[u8]) -> Option<&'static str> {
        mime_of(b).or_else(|| crate::mac_logic::is_heic(b).then_some("image/heic"))
    }
    let data_url = file.as_deref().and_then(|f| read_image_as(f, mime_mac));
    SystemWallpaper { data_url, style, color, key, unchanged: false }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn get_system_wallpaper(_known: Option<String>) -> SystemWallpaper { SystemWallpaper::default() }

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn base64_matches_rfc4648() {
        assert_eq!(base64(b""), "");
        assert_eq!(base64(b"f"), "Zg==");
        assert_eq!(base64(b"fo"), "Zm8=");
        assert_eq!(base64(b"foo"), "Zm9v");
        assert_eq!(base64(b"foobar"), "Zm9vYmFy");
    }
    #[test]
    fn mime_from_magic() {
        assert_eq!(mime_of(&[0xFF, 0xD8, 0xFF, 0xE0]), Some("image/jpeg"));
        assert_eq!(mime_of(b"\x89PNG\r\n"), Some("image/png"));
        assert_eq!(mime_of(b"hello"), None);
    }
}
