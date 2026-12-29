//! In-app updates, the parts the updater plugin leaves to the app (src/components/updateStore.ts):
//!
//!  - `app_install_location`: where the running app is. A Mac app opened straight from its disk
//!    image (/Volumes/…) or from an App Translocation folder (a quarantined app opened where it
//!    was downloaded runs from a random read-only copy under /private/var/folders/…) cannot replace
//!    itself, so the frontend skips the download there and asks the user to move Skypaw to
//!    Applications. Also whether the app runs under Rosetta (an Intel build on Apple silicon, e.g.
//!    after Migration Assistant), so the update brings the Apple silicon build. Windows and other
//!    systems report `supported: false` and nothing changes there.
//!  - `reveal_app_bundle`: shows the app in Finder (for a translocated app, the original the user
//!    downloaded, not the random copy), so it can be dragged to Applications.
//!  - `restart_after_update`: after `install()` on macOS. Closes the effect windows (overlay,
//!    desktop layer) and stops the trackers, then restarts through Tauri, which removes the
//!    single-instance socket BEFORE it starts the new copy with LaunchServices (`open -n <bundle>`)
//!    and then exits, so the new copy never finds the old one still "running" and quits. If Tauri
//!    could not find its own binary (it refuses a path with a symlink, and would then only quit),
//!    the same is done here by hand.
//!
//!  - `set_update_state` / `get_update_state`: the main window's summary ("ready", "installing",
//!    "failed" + version) for the places that work while the main window is closed (hidden):
//!    the tray / menu-bar menu gets an item at the top ("Restart to update to Skypaw X"), and
//!    Quick Controls reads it and listens for UPDATE_STATE_EVENT (src/data/updateUi.ts). The menu
//!    item sends UPDATE_ACTION_EVENT to the main window, which installs.
//!
//! The rules (`assess`, `tray_label`) are pure and tested on every platform; the readings are macOS only.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;

/// Where the running app is (macOS). The frontend decides from this (src/data/updates.ts `moveNeeded`).
#[derive(Serialize, Debug, Clone, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct InstallLocation {
    /// Readings are available (macOS); false everywhere else, where updates need nothing from this.
    pub supported: bool,
    /// The .app bundle path, when the executable sits in one.
    pub bundle_path: Option<String>,
    /// The volume holding the app is mounted read-only (a disk image, a translocated copy).
    pub read_only: bool,
    /// Running from an App Translocation folder.
    pub translocated: bool,
    /// On a disk image or another volume under /Volumes that is read-only.
    pub disk_image: bool,
    /// In /Applications or ~/Applications (or a folder inside one).
    pub in_applications: bool,
    /// The folder holding the app is writable by this user (if not, macOS asks for an
    /// administrator's password during the update).
    pub writable: bool,
    /// An Intel build running under Rosetta on Apple silicon.
    pub rosetta: bool,
}

/// The pure part: what a bundle path and the volume readings mean.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn assess(bundle: &str, read_only: bool, parent_writable: bool, home: Option<&str>) -> InstallLocation {
    let translocated = bundle.contains("/AppTranslocation/");
    let under = |root: &str| {
        let root = root.trim_end_matches('/');
        !root.is_empty() && bundle.len() > root.len() + 1 && bundle.starts_with(root) && bundle.as_bytes()[root.len()] == b'/'
    };
    let home_apps = home.filter(|h| h.starts_with('/')).map(|h| format!("{}/Applications", h.trim_end_matches('/')));
    let in_applications = !translocated && (under("/Applications") || home_apps.as_deref().is_some_and(under));
    InstallLocation {
        supported: true,
        bundle_path: Some(bundle.to_string()),
        read_only,
        translocated,
        disk_image: !translocated && read_only && under("/Volumes"),
        in_applications,
        writable: parent_writable && !read_only,
        rosetta: false,
    }
}

/// The .app bundle that holds `exe` (…/X.app/Contents/MacOS/exe), if any.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn bundle_of(exe: &std::path::Path) -> Option<std::path::PathBuf> {
    let macos = exe.parent()?;
    let contents = macos.parent()?;
    let bundle = contents.parent()?;
    let named = |p: &std::path::Path, n: &str| p.file_name().is_some_and(|f| f == n);
    (named(macos, "MacOS") && named(contents, "Contents") && bundle.extension().is_some_and(|e| e == "app"))
        .then(|| bundle.to_path_buf())
}

#[cfg(target_os = "macos")]
mod mac {
    use super::*;
    use std::ffi::CString;
    use std::os::unix::ffi::OsStrExt;
    use std::path::{Path, PathBuf};

    fn cstr(p: &Path) -> Option<CString> { CString::new(p.as_os_str().as_bytes()).ok() }

    pub fn current_bundle() -> Option<PathBuf> {
        std::env::current_exe().ok().as_deref().and_then(bundle_of)
    }

    fn read_only(p: &Path) -> bool {
        let Some(c) = cstr(p) else { return false };
        // SAFETY: statfs fills the zeroed struct for a valid NUL-terminated path.
        unsafe {
            let mut st: libc::statfs = std::mem::zeroed();
            libc::statfs(c.as_ptr(), &mut st) == 0 && (st.f_flags & libc::MNT_RDONLY as u32) != 0
        }
    }

    fn writable(dir: &Path) -> bool {
        // SAFETY: access only reads the NUL-terminated path.
        cstr(dir).is_some_and(|c| unsafe { libc::access(c.as_ptr(), libc::W_OK) } == 0)
    }

    pub fn rosetta() -> bool {
        let mut v: libc::c_int = 0;
        let mut size = std::mem::size_of::<libc::c_int>();
        // SAFETY: the name is NUL-terminated; v and size are valid for the call. ENOENT (Intel Macs) → false.
        let r = unsafe {
            libc::sysctlbyname(c"sysctl.proc_translated".as_ptr(), (&mut v as *mut libc::c_int).cast(), &mut size, std::ptr::null_mut(), 0)
        };
        r == 0 && v == 1
    }

    /// The original of a translocated app (Security.framework SecTranslocateCreateOriginalPathForURL,
    /// looked up at run time; None if it is missing or fails).
    pub fn original_of_translocated(bundle: &Path) -> Option<PathBuf> {
        use objc2::rc::Retained;
        use objc2_foundation::{NSString, NSURL};
        type Original = unsafe extern "C" fn(*const std::ffi::c_void, *mut *mut std::ffi::c_void) -> *mut std::ffi::c_void;
        // SAFETY: dlopen/dlsym with NUL-terminated names; the symbol, when present, has the
        // signature above (CFURLRef in, CFErrorRef* out, CFURLRef returned under the Create rule).
        unsafe {
            let handle = libc::dlopen(c"/System/Library/Frameworks/Security.framework/Security".as_ptr(), libc::RTLD_LAZY);
            if handle.is_null() { return None; }
            let sym = libc::dlsym(handle, c"SecTranslocateCreateOriginalPathForURL".as_ptr());
            if sym.is_null() { return None; }
            let f: Original = std::mem::transmute(sym);
            let url = NSURL::fileURLWithPath(&NSString::from_str(&bundle.to_string_lossy()));
            let out = f(Retained::as_ptr(&url).cast(), std::ptr::null_mut());
            // NSURL and CFURL are toll-free bridged; from_raw takes over the +1 reference.
            let out: Retained<NSURL> = Retained::from_raw(out.cast::<NSURL>())?;
            out.path().map(|p| PathBuf::from(p.to_string()))
        }
    }

    pub fn location() -> InstallLocation {
        let Some(bundle) = current_bundle() else {
            return InstallLocation { supported: true, rosetta: rosetta(), ..Default::default() };
        };
        let parent_ok = bundle.parent().is_some_and(writable);
        let home = std::env::var("HOME").ok();
        let mut loc = assess(&bundle.to_string_lossy(), read_only(&bundle), parent_ok, home.as_deref());
        loc.rosetta = rosetta();
        loc
    }
}

/// Where the running app is (see the module comment). Other systems: `supported: false`.
#[tauri::command]
pub fn app_install_location() -> InstallLocation {
    #[cfg(target_os = "macos")]
    { mac::location() }
    #[cfg(not(target_os = "macos"))]
    { InstallLocation::default() }
}

/// Show the app in Finder (macOS); false when there is nothing to show or `open` failed.
#[tauri::command]
pub fn reveal_app_bundle() -> bool {
    #[cfg(target_os = "macos")]
    {
        let Some(bundle) = mac::current_bundle() else { return false };
        let shown = if bundle.to_string_lossy().contains("/AppTranslocation/") {
            mac::original_of_translocated(&bundle).unwrap_or(bundle)
        } else {
            bundle
        };
        std::process::Command::new("/usr/bin/open").arg("-R").arg(&shown)
            .stdin(std::process::Stdio::null())
            .status().is_ok_and(|s| s.success())
    }
    #[cfg(not(target_os = "macos"))]
    { false }
}

/// Start the newly installed version (macOS, after `install()`; on Windows the setup restarts
/// Skypaw and this is not called). See the module comment for the order of things.
#[tauri::command]
pub fn restart_after_update(app: tauri::AppHandle) {
    crate::do_cleanup(&app);
    #[cfg(target_os = "macos")]
    if tauri::process::current_binary(&tauri::Manager::env(&app)).is_err() {
        if let Some(bundle) = mac::current_bundle() {
            eprintln!("[Skypaw updates] relaunching {} with open -n", bundle.display());
            tauri_plugin_single_instance::destroy(&app);
            let started = std::process::Command::new("/usr/bin/open").arg("-n").arg(&bundle)
                .stdin(std::process::Stdio::null())
                .status().is_ok_and(|s| s.success());
            if started {
                app.exit(0);
                return;
            }
        }
    }
    app.request_restart();
}

// ── The update state outside the main window ─────────────────────────────────

pub const UPDATE_STATE_EVENT: &str = "atmos://update-state";
pub const UPDATE_ACTION_EVENT: &str = "atmos://update-action";
/// The menu item's id (lib.rs on_menu_event).
pub const TRAY_ITEM_ID: &str = "update";

#[derive(Serialize, Deserialize, Debug, Clone, PartialEq, Eq, Default)]
pub struct UpdateUi {
    /// "none", "ready", "installing" or "failed" (anything else reads as "none").
    pub kind: String,
    pub version: Option<String>,
}

impl UpdateUi {
    /// Unknown kinds, missing or odd versions → none; the version is kept short.
    pub fn normalized(self) -> UpdateUi {
        let version = self.version.map(|v| v.chars().take(40).collect::<String>()).filter(|v| !v.trim().is_empty());
        match (self.kind.as_str(), version) {
            ("ready" | "installing" | "failed", Some(v)) => UpdateUi { kind: self.kind, version: Some(v) },
            _ => UpdateUi { kind: "none".into(), version: None },
        }
    }
}

/// The menu item's text, and whether it can be clicked; None: no item.
pub fn tray_label(u: &UpdateUi) -> Option<(String, bool)> {
    let v = u.version.as_deref()?;
    match u.kind.as_str() {
        "ready" => Some((format!("Restart to update to Skypaw {v}"), true)),
        "installing" => Some((format!("Updating to Skypaw {v}…"), false)),
        "failed" => Some((format!("Skypaw {v} didn’t install: try again"), true)),
        _ => None,
    }
}

static UPDATE_UI: Mutex<Option<UpdateUi>> = Mutex::new(None);

/// The menu's update item and its separator, made in lib.rs setup and put at the top of the
/// menu only while there is something to say.
pub struct TrayUpdate {
    pub menu: tauri::menu::Menu<tauri::Wry>,
    pub item: tauri::menu::MenuItem<tauri::Wry>,
    pub sep: tauri::menu::PredefinedMenuItem<tauri::Wry>,
    pub shown: Mutex<bool>,
}

fn sync_tray(app: &tauri::AppHandle, u: &UpdateUi) {
    use tauri::Manager;
    let Some(t) = app.try_state::<TrayUpdate>() else { return };
    let mut shown = t.shown.lock().unwrap_or_else(|e| e.into_inner());
    match tray_label(u) {
        Some((text, enabled)) => {
            let _ = t.item.set_text(text);
            let _ = t.item.set_enabled(enabled);
            if !*shown && t.menu.insert(&t.item, 0).is_ok() {
                let _ = t.menu.insert(&t.sep, 1);
                *shown = true;
            }
        }
        None if *shown => {
            let _ = t.menu.remove(&t.sep);
            let _ = t.menu.remove(&t.item);
            *shown = false;
        }
        None => {}
    }
}

/// From the main window whenever its update status changes (src/components/updateStore.ts).
#[tauri::command]
pub fn set_update_state(app: tauri::AppHandle, state: UpdateUi) {
    use tauri::Emitter;
    let state = state.normalized();
    {
        let mut g = UPDATE_UI.lock().unwrap_or_else(|e| e.into_inner());
        if g.as_ref() == Some(&state) { return; }
        *g = Some(state.clone());
    }
    sync_tray(&app, &state);
    let _ = app.emit(UPDATE_STATE_EVENT, state);
}

/// For Quick Controls when it opens.
#[tauri::command]
pub fn get_update_state() -> UpdateUi {
    UPDATE_UI.lock().unwrap_or_else(|e| e.into_inner()).clone().unwrap_or_else(|| UpdateUi { kind: "none".into(), version: None })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::Path;

    #[test]
    fn update_state_is_normalized_and_labelled() {
        let u = |k: &str, v: Option<&str>| UpdateUi { kind: k.into(), version: v.map(String::from) }.normalized();
        assert_eq!(u("ready", Some("1.4.0")), UpdateUi { kind: "ready".into(), version: Some("1.4.0".into()) });
        assert_eq!(u("ready", None).kind, "none");
        assert_eq!(u("ready", Some("  ")).kind, "none");
        assert_eq!(u("weird", Some("1.4.0")).kind, "none");
        assert_eq!(u("failed", Some(&"9".repeat(80))).version.unwrap().len(), 40);
        assert_eq!(tray_label(&u("ready", Some("1.4.0"))), Some(("Restart to update to Skypaw 1.4.0".into(), true)));
        assert_eq!(tray_label(&u("installing", Some("1.4.0"))).map(|l| l.1), Some(false));
        assert!(tray_label(&u("failed", Some("1.4.0"))).unwrap().0.contains("try again"));
        assert_eq!(tray_label(&u("none", None)), None);
        let json: UpdateUi = serde_json::from_str(r#"{"kind":"ready","version":"1.4.0"}"#).unwrap();
        assert_eq!(json.normalized().kind, "ready");
    }

    #[test]
    fn applications_folders_are_fine() {
        let a = assess("/Applications/Skypaw.app", false, true, Some("/Users/jo"));
        assert!(a.supported && a.in_applications && a.writable && !a.read_only && !a.translocated && !a.disk_image);
        assert!(assess("/Users/jo/Applications/Skypaw.app", false, true, Some("/Users/jo/")).in_applications);
        assert!(assess("/Applications/Utilities/Skypaw.app", false, true, None).in_applications);
        assert!(!assess("/Applications Old/Skypaw.app", false, true, None).in_applications);
        assert!(!assess("/Users/jo/Downloads/Skypaw.app", false, true, Some("/Users/jo")).in_applications);
        assert!(!assess("/Users/jo/Applications/Skypaw.app", false, true, Some("")).in_applications);
    }

    #[test]
    fn disk_images_and_translocation_are_told_apart() {
        let dmg = assess("/Volumes/Skypaw/Skypaw.app", true, false, Some("/Users/jo"));
        assert!(dmg.disk_image && dmg.read_only && !dmg.writable && !dmg.in_applications && !dmg.translocated);
        // A writable external drive is not a disk image.
        let ext = assess("/Volumes/Work/Apps/Skypaw.app", false, true, None);
        assert!(!ext.disk_image && ext.writable);
        let t = assess("/private/var/folders/xy/abc/T/AppTranslocation/1234-5678/d/Skypaw.app", true, false, None);
        assert!(t.translocated && t.read_only && !t.disk_image && !t.in_applications);
        // A read-only volume makes the folder unwritable whatever access() said.
        assert!(!assess("/Applications/Skypaw.app", true, true, None).writable);
    }

    #[test]
    fn bundle_of_finds_the_app() {
        assert_eq!(bundle_of(Path::new("/Applications/Skypaw.app/Contents/MacOS/atmos")).as_deref(), Some(Path::new("/Applications/Skypaw.app")));
        assert_eq!(bundle_of(Path::new("/usr/local/bin/atmos")), None);
        assert_eq!(bundle_of(Path::new("/x/Skypaw/Contents/MacOS/atmos")), None);
        assert_eq!(bundle_of(Path::new("atmos")), None);
    }

    #[test]
    fn serializes_for_the_frontend() {
        let v = serde_json::to_value(assess("/Volumes/Skypaw/Skypaw.app", true, false, None)).unwrap();
        for k in ["supported", "bundlePath", "readOnly", "translocated", "diskImage", "inApplications", "writable", "rosetta"] {
            assert!(v.get(k).is_some(), "{k}");
        }
        let off = serde_json::to_value(InstallLocation::default()).unwrap();
        assert_eq!(off["supported"], false);
        assert!(off["bundlePath"].is_null());
    }
}
