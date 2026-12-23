//! One copy of the app per Windows session (tauri-plugin-single-instance, see run()).
//!
//! The plugin's lock is named after the identifier (com.atmos.desktop), so a dev or
//! QA build counts as the same app as the installed copy: started next to it, the
//! build would only bring up the installed copy's window and exit. QA can start it
//! anyway with SKYPAW_ALLOW_MULTIPLE_INSTANCES=1.

pub const ALLOW_MULTIPLE_ENV: &str = "SKYPAW_ALLOW_MULTIPLE_INSTANCES";

/// Whether this process enforces a single instance.
pub fn enforced() -> bool {
    enforced_with(std::env::var_os(ALLOW_MULTIPLE_ENV).as_deref())
}

fn enforced_with(allow_multiple: Option<&std::ffi::OsStr>) -> bool {
    !allow_multiple.is_some_and(|v| v == "1")
}

#[cfg(test)]
mod tests {
    use super::enforced_with;
    use std::ffi::OsStr;

    #[test]
    fn on_unless_explicitly_allowed() {
        assert!(enforced_with(None));
        assert!(enforced_with(Some(OsStr::new(""))));
        assert!(enforced_with(Some(OsStr::new("0"))));
        assert!(enforced_with(Some(OsStr::new("true"))));
        assert!(!enforced_with(Some(OsStr::new("1"))));
    }
}
