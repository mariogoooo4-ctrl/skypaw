//! "Start with Windows": one value in HKCU\Software\Microsoft\Windows\CurrentVersion\Run.
//! On macOS, "Open at login": a LaunchAgent (see the macOS section below).
//!
//! The value is still named "ATMOS" after the rename to Skypaw, so an entry written
//! by an older build keeps working and is never left behind as a second entry; the
//! NSIS hooks (src-tauri/windows/installer-hooks.nsh) use the same name.
//!
//! "Enabled" means the value starts THIS exe. A value left by an old ATMOS install
//! or by another copy (a dev build) reads as off, and turning the option on points
//! it at the running exe, so a login never starts a different copy.

use std::path::Path;

/// Name of the Run value (also used by src-tauri/windows/installer-hooks.nsh).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub const RUN_VALUE: &str = "ATMOS";

/// The command stored in the Run value: the exe path, quoted (paths with spaces).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn run_command_for(exe: &Path) -> String {
    format!("\"{}\"", exe.display())
}

/// The program a Run command starts: the quoted first token, or the whole string
/// when it is unquoted (older builds stored the bare path, which may hold spaces).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn run_command_target(cmd: &str) -> &str {
    let t = cmd.trim();
    match t.strip_prefix('"') {
        Some(rest) => rest.split('"').next().unwrap_or(""),
        None => t,
    }
}

/// Whether the Run command `cmd` starts `exe` (Windows paths: case and slash
/// direction do not matter, nor a `\\?\` prefix).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub fn run_command_starts(cmd: &str, exe: &Path) -> bool {
    let target = normalize(run_command_target(cmd));
    !target.is_empty() && target == normalize(&exe.to_string_lossy())
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn normalize(p: &str) -> String {
    let p = p.trim().replace('/', "\\");
    let p = p.strip_prefix("\\\\?\\").unwrap_or(&p);
    p.to_lowercase()
}

#[cfg(target_os = "windows")]
mod imp {
    use super::*;
    use windows::Win32::Foundation::ERROR_FILE_NOT_FOUND;
    use windows::Win32::System::Registry::*;
    use windows::core::{HSTRING, PCWSTR};

    const RUN_KEY: &str = "SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Run";

    /// The Run value's command, if there is one.
    fn read_run_value() -> Option<String> {
        let key = HSTRING::from(RUN_KEY);
        let name = HSTRING::from(RUN_VALUE);
        unsafe {
            let mut len = 0u32;
            if RegGetValueW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), PCWSTR(name.as_ptr()), RRF_RT_REG_SZ, None, None, Some(&mut len)).is_err() {
                return None;
            }
            let mut buf = vec![0u16; (len as usize).div_ceil(2).max(1)];
            let mut len = (buf.len() * 2) as u32;
            if RegGetValueW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), PCWSTR(name.as_ptr()), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut len)).is_err() {
                return None;
            }
            let end = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            Some(String::from_utf16_lossy(&buf[..end]))
        }
    }

    pub fn get_autostart_state() -> bool {
        let Ok(exe) = std::env::current_exe() else { return false };
        read_run_value().is_some_and(|cmd| run_command_starts(&cmd, &exe))
    }

    pub fn set_autostart_state(enable: bool) -> bool {
        let Ok(exe) = std::env::current_exe() else { return false };
        let key = HSTRING::from(RUN_KEY);
        let name = HSTRING::from(RUN_VALUE);
        unsafe {
            let mut hkey = HKEY::default();
            if RegOpenKeyExW(HKEY_CURRENT_USER, PCWSTR(key.as_ptr()), 0, KEY_SET_VALUE, &mut hkey).is_err() {
                return false;
            }
            let ok = if enable {
                // Overwrites whatever the value held (an old install's path), so there is
                // only ever one entry and it starts this exe.
                let wide: Vec<u16> = run_command_for(&exe).encode_utf16().chain(std::iter::once(0)).collect();
                let bytes = std::slice::from_raw_parts(wide.as_ptr().cast::<u8>(), wide.len() * 2);
                RegSetValueExW(hkey, PCWSTR(name.as_ptr()), 0, REG_SZ, Some(bytes)).is_ok()
            } else {
                let r = RegDeleteValueW(hkey, PCWSTR(name.as_ptr()));
                r.is_ok() || r == ERROR_FILE_NOT_FOUND
            };
            let _ = RegCloseKey(hkey);
            ok
        }
    }
}

#[cfg(target_os = "windows")]
pub use imp::{get_autostart_state, set_autostart_state};

// ── macOS: "Open at login" ───────────────────────────────────────────────────
// A per-user LaunchAgent, ~/Library/LaunchAgents/com.atmos.desktop.plist, that starts the app
// bundle's executable once at login (RunAtLoad, no KeepAlive: quitting Skypaw is not undone).
// It is off unless the user turns it on (Settings or the last onboarding step, unticked on a
// Mac). "Enabled" means the agent starts THIS executable, as on Windows. A copy that runs from
// the disk image (/Volumes/...) or from a Gatekeeper translocation folder cannot be registered:
// that path is gone after the next restart.

/// The LaunchAgent label and file name (the bundle identifier).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub const LAUNCH_AGENT_LABEL: &str = "com.atmos.desktop";

#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
}

/// The LaunchAgent property list that starts `exe` at login.
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn launch_agent_plist(exe: &Path) -> String {
    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n\
<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n\
<plist version=\"1.0\">\n\
<dict>\n\
\t<key>Label</key>\n\t<string>{label}</string>\n\
\t<key>ProgramArguments</key>\n\t<array>\n\t\t<string>{exe}</string>\n\t</array>\n\
\t<key>RunAtLoad</key>\n\t<true/>\n\
\t<key>ProcessType</key>\n\t<string>Interactive</string>\n\
\t<key>LimitLoadToSessionType</key>\n\t<string>Aqua</string>\n\
</dict>\n\
</plist>\n",
        label = LAUNCH_AGENT_LABEL,
        exe = xml_escape(&exe.to_string_lossy()),
    )
}

/// Whether an existing LaunchAgent file starts `exe` (its first program argument).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn launch_agent_starts(plist: &str, exe: &Path) -> bool {
    let Some(args) = plist.split("<key>ProgramArguments</key>").nth(1) else { return false };
    let Some(first) = args.split("<string>").nth(1).and_then(|r| r.split("</string>").next()) else { return false };
    let want = xml_escape(&exe.to_string_lossy());
    !first.trim().is_empty() && first.trim() == want
}

/// Whether `exe` stays where it is: not on a mounted disk image and not in an App
/// Translocation folder (a quarantined app opened in place runs from a random read-only path).
#[cfg_attr(not(target_os = "macos"), allow(dead_code))]
pub fn launch_agent_path_ok(exe: &Path) -> bool {
    let p = exe.to_string_lossy();
    p.starts_with('/') && !p.starts_with("/Volumes/") && !p.contains("/AppTranslocation/") && p.contains(".app/Contents/MacOS/")
}

#[cfg(target_os = "macos")]
mod mac_imp {
    use super::*;
    use std::path::PathBuf;

    fn agent_file() -> Option<PathBuf> {
        let home = std::env::var_os("HOME")?;
        Some(PathBuf::from(home).join("Library/LaunchAgents").join(format!("{LAUNCH_AGENT_LABEL}.plist")))
    }

    pub fn get_autostart_state() -> bool {
        let (Ok(exe), Some(file)) = (std::env::current_exe(), agent_file()) else { return false };
        std::fs::read_to_string(file).is_ok_and(|p| launch_agent_starts(&p, &exe))
    }

    pub fn set_autostart_state(enable: bool) -> bool {
        let (Ok(exe), Some(file)) = (std::env::current_exe(), agent_file()) else { return false };
        if enable {
            if !launch_agent_path_ok(&exe) {
                eprintln!("[Skypaw autostart] not registering {}: move Skypaw to Applications first", exe.display());
                return false;
            }
            let Some(dir) = file.parent() else { return false };
            std::fs::create_dir_all(dir).is_ok() && std::fs::write(&file, launch_agent_plist(&exe)).is_ok()
        } else {
            match std::fs::remove_file(&file) {
                Ok(()) => true,
                Err(e) => e.kind() == std::io::ErrorKind::NotFound,
            }
        }
    }
}

#[cfg(target_os = "macos")]
pub use mac_imp::{get_autostart_state, set_autostart_state};

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn get_autostart_state() -> bool { false }

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
pub fn set_autostart_state(_enable: bool) -> bool { false }

#[cfg(test)]
mod tests {
    use super::*;
    use std::path::PathBuf;

    #[test]
    fn command_is_the_quoted_exe_path() {
        let exe = PathBuf::from(r"C:\Users\Jo Doe\AppData\Local\Skypaw\atmos.exe");
        assert_eq!(run_command_for(&exe), r#""C:\Users\Jo Doe\AppData\Local\Skypaw\atmos.exe""#);
        assert!(run_command_starts(&run_command_for(&exe), &exe));
    }

    #[test]
    fn target_of_quoted_and_bare_commands() {
        assert_eq!(run_command_target(r#""C:\A B\atmos.exe" --flag"#), r"C:\A B\atmos.exe");
        assert_eq!(run_command_target(r"C:\A B\atmos.exe"), r"C:\A B\atmos.exe");
        assert_eq!(run_command_target("  \"C:\\x.exe\"  "), r"C:\x.exe");
        assert_eq!(run_command_target("\"unterminated"), "unterminated");
        assert_eq!(run_command_target(""), "");
    }

    #[test]
    fn an_older_bare_path_value_still_counts() {
        // Builds before this change wrote the path without quotes.
        let exe = PathBuf::from(r"C:\Users\me\AppData\Local\Skypaw\atmos.exe");
        assert!(run_command_starts(r"C:\Users\me\AppData\Local\Skypaw\atmos.exe", &exe));
        assert!(run_command_starts(r"c:/users/ME/appdata/local/skypaw/ATMOS.EXE", &exe));
        assert!(run_command_starts(r"\\?\C:\Users\me\AppData\Local\Skypaw\atmos.exe", &exe));
    }

    #[test]
    fn launch_agent_starts_this_bundle_only() {
        let exe = PathBuf::from("/Applications/Skypaw.app/Contents/MacOS/atmos");
        let plist = launch_agent_plist(&exe);
        assert!(plist.contains("<string>com.atmos.desktop</string>"));
        assert!(plist.contains("<key>RunAtLoad</key>\n\t<true/>"));
        assert!(!plist.contains("KeepAlive"), "quitting Skypaw must not relaunch it");
        assert!(launch_agent_starts(&plist, &exe));
        assert!(!launch_agent_starts(&plist, &PathBuf::from("/Users/jo/Applications/Skypaw.app/Contents/MacOS/atmos")));
        assert!(!launch_agent_starts("<plist></plist>", &exe));
        assert!(!launch_agent_starts("", &exe));
    }

    #[test]
    fn launch_agent_paths_are_escaped() {
        let exe = PathBuf::from("/Users/Jo & Al/Apps/Sky<paw>.app/Contents/MacOS/atmos");
        let plist = launch_agent_plist(&exe);
        assert!(plist.contains("/Users/Jo &amp; Al/Apps/Sky&lt;paw&gt;.app/Contents/MacOS/atmos"));
        assert!(launch_agent_starts(&plist, &exe));
    }

    #[test]
    fn launch_agent_refuses_disk_image_and_translocated_copies() {
        assert!(launch_agent_path_ok(&PathBuf::from("/Applications/Skypaw.app/Contents/MacOS/atmos")));
        assert!(launch_agent_path_ok(&PathBuf::from("/Users/jo/Applications/Skypaw.app/Contents/MacOS/atmos")));
        assert!(!launch_agent_path_ok(&PathBuf::from("/Volumes/Skypaw/Skypaw.app/Contents/MacOS/atmos")));
        assert!(!launch_agent_path_ok(&PathBuf::from("/private/var/folders/x/AppTranslocation/ABC/d/Skypaw.app/Contents/MacOS/atmos")));
        assert!(!launch_agent_path_ok(&PathBuf::from("/Users/jo/src/atmos/target/debug/atmos")), "a dev build is not a bundle");
    }

    #[test]
    fn a_value_for_another_install_is_not_this_one() {
        let exe = PathBuf::from(r"C:\Users\me\AppData\Local\Skypaw\atmos.exe");
        // The old ATMOS install, a dev build, an empty value.
        assert!(!run_command_starts(r#""C:\Users\me\AppData\Local\ATMOS\atmos.exe""#, &exe));
        assert!(!run_command_starts(r"D:\atmos\src-tauri\target\release\atmos.exe", &exe));
        assert!(!run_command_starts("", &exe));
        assert!(!run_command_starts("\"\"", &exe));
    }
}
