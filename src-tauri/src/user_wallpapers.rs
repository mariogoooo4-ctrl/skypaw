//! My wallpapers: the user's own pictures, stored in the app's data folder.
//!
//! `<app data>/user-wallpapers/<id>.<variant>.<ext>` plus `index.json` (a copy of the metadata the
//! main window keeps in localStorage, so titles survive a lost WebView profile).
//!
//! Safety rules:
//! * ids are generated here (`uw-` + 16 lowercase hex); the user's file name never reaches a path;
//! * every id, variant and format is checked against a fixed pattern before a path is built, so
//!   nothing can point outside the folder (no separators, no `..`, no drive letters);
//! * the bytes must start like the format they claim (JPEG / PNG / WebP magic), and are capped;
//! * files are written to a temporary name and renamed, so a reader never sees half a picture.
//!
//! The webviews load the pictures through the asset protocol, whose scope in tauri.conf.json is
//! only this folder (`$APPDATA/user-wallpapers/**`).

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use tauri::{AppHandle, Manager};

pub const DIR_NAME: &str = "user-wallpapers";
const INDEX_FILE: &str = "index.json";
/// Largest picture accepted (the frontend sends ≤ 3840 px JPEGs, usually 1–4 MB).
const MAX_BYTES: usize = 40 * 1024 * 1024;
const MAX_INDEX_BYTES: usize = 4 * 1024 * 1024;
pub const VARIANTS: [&str; 4] = ["source", "full", "preview", "thumb"];
pub const FORMATS: [&str; 3] = ["jpg", "png", "webp"];

// ── Pure rules (unit-tested) ─────────────────────────────────────────────────

/// `uw-` followed by 6–40 lowercase letters or digits. Nothing else is ever used in a path.
pub fn valid_id(id: &str) -> bool {
    let Some(rest) = id.strip_prefix("uw-") else { return false };
    (6..=40).contains(&rest.len()) && rest.bytes().all(|b| b.is_ascii_digit() || b.is_ascii_lowercase())
}

pub fn valid_variant(v: &str) -> bool { VARIANTS.contains(&v) }
pub fn valid_format(f: &str) -> bool { FORMATS.contains(&f) }

/// The file name for an id, variant and format, or None if any part is not allowed.
pub fn file_name(id: &str, variant: &str, format: &str) -> Option<String> {
    (valid_id(id) && valid_variant(variant) && valid_format(format)).then(|| format!("{id}.{variant}.{format}"))
}

/// Split a stored file name back into (id, variant, format); None for anything else (index.json, temp files, strangers).
pub fn parse_file_name(name: &str) -> Option<(String, String, String)> {
    let mut parts = name.split('.');
    let (id, variant, format) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() { return None; }
    file_name(id, variant, format).map(|_| (id.to_string(), variant.to_string(), format.to_string()))
}

/// The format the bytes really are (magic numbers), if one we store.
pub fn sniff_format(b: &[u8]) -> Option<&'static str> {
    if b.len() >= 3 && b[0] == 0xFF && b[1] == 0xD8 && b[2] == 0xFF { return Some("jpg"); }
    if b.len() >= 8 && b[..8] == [0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A] { return Some("png"); }
    if b.len() >= 12 && &b[..4] == b"RIFF" && &b[8..12] == b"WEBP" { return Some("webp"); }
    None
}

/// A fresh id from the clock, a counter and the process's random hasher keys (no user input).
pub fn new_id() -> String {
    use std::collections::hash_map::RandomState;
    use std::hash::{BuildHasher, Hasher};
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_nanos()).unwrap_or(0);
    let mut h = RandomState::new().build_hasher();
    h.write_u128(nanos);
    h.write_u64(COUNTER.fetch_add(1, Ordering::Relaxed));
    h.write_u32(std::process::id());
    format!("uw-{:016x}", h.finish())
}

/// Index content check: a JSON object, not too large.
pub fn valid_index(text: &str) -> bool {
    text.len() <= MAX_INDEX_BYTES && matches!(serde_json::from_str::<serde_json::Value>(text), Ok(serde_json::Value::Object(_)))
}

// ── Folder ───────────────────────────────────────────────────────────────────

fn folder(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_data_dir().map_err(|e| e.to_string())?.join(DIR_NAME);
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir)
}

fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> Result<(), String> {
    let tmp = dir.join(format!("{name}.tmp"));
    std::fs::write(&tmp, bytes).map_err(|e| e.to_string())?;
    std::fs::rename(&tmp, dir.join(name)).map_err(|e| { let _ = std::fs::remove_file(&tmp); e.to_string() })
}

fn header<'a>(req: &'a tauri::ipc::Request<'_>, name: &str) -> Result<&'a str, String> {
    req.headers().get(name).and_then(|v| v.to_str().ok()).ok_or_else(|| format!("missing {name}"))
}

// ── Commands ─────────────────────────────────────────────────────────────────

/// The folder's absolute path (created if needed), for convertFileSrc in the webviews.
#[tauri::command]
pub fn user_wallpapers_dir(app: AppHandle) -> Result<String, String> {
    folder(&app).map(|p| p.to_string_lossy().into_owned())
}

#[tauri::command]
pub fn user_wallpaper_new_id() -> String { new_id() }

/// Store one variant of a picture. Raw body = the image bytes; headers x-skypaw-id, x-skypaw-variant,
/// x-skypaw-format. Replaces the same variant in another format. Returns the stored file name.
#[tauri::command]
pub async fn user_wallpaper_write(app: AppHandle, request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else { return Err("expected the picture bytes".into()) };
    let (id, variant, format) = (header(&request, "x-skypaw-id")?, header(&request, "x-skypaw-variant")?, header(&request, "x-skypaw-format")?);
    let name = file_name(id, variant, format).ok_or("not a valid picture name")?;
    if bytes.is_empty() || bytes.len() > MAX_BYTES { return Err("the picture is empty or too large".into()); }
    if sniff_format(bytes) != Some(format) { return Err("the bytes are not a picture of that format".into()); }
    let dir = folder(&app)?;
    write_atomic(&dir, &name, bytes)?;
    for f in FORMATS.iter().filter(|f| **f != format) {
        if let Some(other) = file_name(id, variant, f) { let _ = std::fs::remove_file(dir.join(other)); }
    }
    Ok(name)
}

/// The bytes of one stored file (the creator re-reads the original when a picture is edited).
#[tauri::command]
pub fn user_wallpaper_read(app: AppHandle, file: String) -> Result<tauri::ipc::Response, String> {
    if parse_file_name(&file).is_none() { return Err("not a stored picture".into()); }
    let bytes = std::fs::read(folder(&app)?.join(&file)).map_err(|e| e.to_string())?;
    Ok(tauri::ipc::Response::new(bytes))
}

#[derive(Serialize)]
pub struct StoredFile { pub file: String, pub bytes: u64 }

/// Every stored picture file (recovery of entries whose metadata was lost).
#[tauri::command]
pub fn user_wallpaper_list(app: AppHandle) -> Result<Vec<StoredFile>, String> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(folder(&app)?).map_err(|e| e.to_string())?.flatten() {
        let name = e.file_name().to_string_lossy().into_owned();
        if parse_file_name(&name).is_some() {
            out.push(StoredFile { file: name, bytes: e.metadata().map(|m| m.len()).unwrap_or(0) });
        }
    }
    out.sort_by(|a, b| a.file.cmp(&b.file));
    Ok(out)
}

/// Delete every file of one id. Returns how many were removed.
#[tauri::command]
pub fn user_wallpaper_delete(app: AppHandle, id: String) -> Result<u32, String> {
    if !valid_id(&id) { return Err("not a valid id".into()); }
    let dir = folder(&app)?;
    let mut n = 0;
    for v in VARIANTS { for f in FORMATS {
        if let Some(name) = file_name(&id, v, f) { if std::fs::remove_file(dir.join(name)).is_ok() { n += 1; } }
    } }
    Ok(n)
}

/// Keep a copy of the metadata next to the files (titles, seasons, order; the rename lands here too).
#[tauri::command]
pub fn user_wallpapers_save_index(app: AppHandle, json: String) -> Result<(), String> {
    if !valid_index(&json) { return Err("not a valid index".into()); }
    write_atomic(&folder(&app)?, INDEX_FILE, json.as_bytes())
}

#[tauri::command]
pub fn user_wallpapers_load_index(app: AppHandle) -> Result<Option<String>, String> {
    match std::fs::read_to_string(folder(&app)?.join(INDEX_FILE)) {
        Ok(t) if valid_index(&t) => Ok(Some(t)),
        Ok(_) => Ok(None),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_strict() {
        assert!(valid_id("uw-0123456789abcdef"));
        assert!(valid_id("uw-abc123"));
        for bad in ["", "uw-", "uw-abc", "uw-ABCDEF12", "UW-abcdef12", "../uw-abcdef12", "uw-abcdef12/..", "uw-abc.def12",
                    "uw-abcdef12\\x", "uw-abcdef12 ", "c:uw-abcdef12", "uw-äbcdef12", "wallpaper-abcdef12",
                    "uw-0123456789012345678901234567890123456789x"] {
            assert!(!valid_id(bad), "{bad:?} must be refused");
        }
    }

    #[test]
    fn names_never_leave_the_folder() {
        assert_eq!(file_name("uw-abcdef12", "full", "jpg").as_deref(), Some("uw-abcdef12.full.jpg"));
        assert_eq!(file_name("..", "full", "jpg"), None);
        assert_eq!(file_name("uw-abcdef12", "../full", "jpg"), None);
        assert_eq!(file_name("uw-abcdef12", "full", "jpg/../../x"), None);
        assert_eq!(file_name("uw-abcdef12", "original", "jpg"), None);
        assert_eq!(file_name("uw-abcdef12", "full", "exe"), None);
        for v in VARIANTS { for f in FORMATS {
            let n = file_name("uw-abcdef12", v, f).unwrap();
            assert!(!n.contains('/') && !n.contains('\\') && !n.contains("..") && !n.contains(':'));
            assert_eq!(Path::new(&n).components().count(), 1);
        } }
    }

    #[test]
    fn stored_names_parse_back_and_strangers_do_not() {
        assert_eq!(parse_file_name("uw-abcdef12.thumb.webp"), Some(("uw-abcdef12".into(), "thumb".into(), "webp".into())));
        for bad in ["index.json", "uw-abcdef12.full.jpg.tmp", "uw-abcdef12.full", "holiday.jpg", "uw-abcdef12.full.jpg.exe", "..\\uw-abcdef12.full.jpg"] {
            assert_eq!(parse_file_name(bad), None, "{bad}");
        }
    }

    #[test]
    fn generated_ids_are_valid_and_unique() {
        let ids: std::collections::HashSet<String> = (0..500).map(|_| new_id()).collect();
        assert_eq!(ids.len(), 500);
        assert!(ids.iter().all(|i| valid_id(i)));
    }

    #[test]
    fn bytes_must_match_the_format() {
        assert_eq!(sniff_format(&[0xFF, 0xD8, 0xFF, 0xE0, 0, 0]), Some("jpg"));
        assert_eq!(sniff_format(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0]), Some("png"));
        assert_eq!(sniff_format(b"RIFF\x10\x00\x00\x00WEBPVP8 "), Some("webp"));
        assert_eq!(sniff_format(b"MZ\x90\x00"), None);
        assert_eq!(sniff_format(b"<svg"), None);
        assert_eq!(sniff_format(&[]), None);
    }

    #[test]
    fn index_must_be_a_json_object() {
        assert!(valid_index(r#"{"v":1,"items":[]}"#));
        assert!(!valid_index("[1,2]"));
        assert!(!valid_index("not json"));
        assert!(!valid_index(&format!("{{\"x\":\"{}\"}}", "a".repeat(MAX_INDEX_BYTES))));
    }

    #[test]
    fn atomic_write_replaces_and_leaves_no_temp_file() {
        let dir = std::env::temp_dir().join(format!("skypaw-uw-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        write_atomic(&dir, "uw-abcdef12.full.jpg", b"one").unwrap();
        write_atomic(&dir, "uw-abcdef12.full.jpg", b"two").unwrap();
        assert_eq!(std::fs::read(dir.join("uw-abcdef12.full.jpg")).unwrap(), b"two");
        assert!(!dir.join("uw-abcdef12.full.jpg.tmp").exists());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
