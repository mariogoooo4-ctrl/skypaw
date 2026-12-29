use serde::Serialize;
use std::sync::{Mutex, LazyLock};
use tauri::{Emitter, Manager, WebviewWindow};

mod weather_http;
mod location;
mod user_wallpapers;
#[cfg(target_os = "windows")]
mod desktop_wallpaper;
mod system_wallpaper;
mod power_state;
mod cursor_play;
mod autostart;
mod single_instance;
mod lock_screen;
// In-app updates: install location, reveal in Finder, restart after install (macOS).
mod update_support;

use autostart::{get_autostart_state, set_autostart_state};

#[cfg(target_os = "windows")]
mod window_tracker;

// macOS port (design/MACOS_PORT.md): pure rules (compiled and tested everywhere) + AppKit layer.
mod mac_logic;
#[cfg(target_os = "macos")]
mod macos;

// ── Overlay origin (physical pixels of the overlay window top-left) ──────────
static OVERLAY_ORIGIN: LazyLock<Mutex<(i32, i32)>> = LazyLock::new(|| Mutex::new((0, 0)));

// ── Monitor detection ─────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
struct MonitorInfo {
    id: usize,
    name: Option<String>,
    width: u32,
    height: u32,
    x: i32,
    y: i32,
    #[serde(rename = "scaleFactor")]
    scale_factor: f64,
    #[serde(rename = "isPrimary")]
    is_primary: bool,
}

#[tauri::command]
fn get_monitors(window: WebviewWindow) -> Result<Vec<MonitorInfo>, String> {
    let primary = window.primary_monitor().map_err(|e| e.to_string())?;
    let primary_pos = primary
        .as_ref()
        .map(|m| (m.position().x, m.position().y));

    let monitors = window.available_monitors().map_err(|e| e.to_string())?;

    Ok(monitors
        .into_iter()
        .enumerate()
        .map(|(i, m)| {
            let is_primary = primary_pos
                .map(|(px, py)| m.position().x == px && m.position().y == py)
                .unwrap_or(false);
            MonitorInfo {
                id: i,
                name: m.name().cloned(),
                width: m.size().width,
                height: m.size().height,
                x: m.position().x,
                y: m.position().y,
                scale_factor: m.scale_factor(),
                is_primary,
            }
        })
        .collect())
}

#[tauri::command]
fn greet(name: &str) -> String {
    format!("Hello, {}! You've been greeted from Rust!", name)
}

// ── App settings (managed state) ──────────────────────────────────────────────

#[derive(Serialize, Clone)]
struct AppSettings {
    #[serde(rename = "effectsEnabled")]
    effects_enabled: bool,
    #[serde(rename = "effectsPaused")]
    effects_paused: bool,
    #[serde(rename = "startWithWindows")]
    start_with_windows: bool,
    #[serde(rename = "snowPlayMode")]
    snow_play_mode: bool,
}

#[derive(Serialize, Clone)]
struct EffectsStatePayload {
    enabled: bool,
    paused: bool,
}

#[derive(Serialize, Clone)]
struct SnowPlayModePayload {
    enabled: bool,
}

// ── Overlay configuration sync ────────────────────────────────────────────────
// The main window pushes its full effects configuration here; Rust keeps the
// latest copy so a (re)started overlay can pull it, and forwards every update
// to the overlay. Shape is defined by OverlayConfig in src/data/overlaySync.ts.

const OVERLAY_CONFIG_EVENT: &str = "atmos://overlay-config";

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct OverlayConfig {
    seq: u64,
    effects: serde_json::Value,
    snow_play: serde_json::Value,
    diagnostics: bool,
}

#[derive(Default)]
struct OverlayConfigStore(Mutex<Option<OverlayConfig>>);

#[tauri::command]
fn sync_overlay_config(
    app: tauri::AppHandle,
    store: tauri::State<OverlayConfigStore>,
    effects: serde_json::Value,
    snow_play: serde_json::Value,
    diagnostics: bool,
) -> Result<u64, String> {
    if !effects.is_object() || !snow_play.is_object() {
        return Err("overlay config must contain effects and snowPlay objects".into());
    }
    let cfg = {
        let mut slot = store.0.lock().map_err(|e| e.to_string())?;
        let seq = slot.as_ref().map_or(1, |c| c.seq + 1);
        let cfg = OverlayConfig { seq, effects, snow_play, diagnostics };
        *slot = Some(cfg.clone());
        cfg
    };
    let _ = app.emit_to("atmos-overlay", OVERLAY_CONFIG_EVENT, &cfg);
    // The desktop layer draws atmospheric rain behind icons and windows from the same snapshot.
    let _ = app.emit_to("atmos-desktop", OVERLAY_CONFIG_EVENT, &cfg);
    Ok(cfg.seq)
}

/// Mac lab (SKYPAW_LAB set): the overlay logs what it sees. Always false on Windows.
#[tauri::command]
fn lab_enabled() -> bool {
    #[cfg(target_os = "macos")]
    { macos::lab() }
    #[cfg(not(target_os = "macos"))]
    { false }
}

#[tauri::command]
fn lab_log(line: String) {
    if lab_enabled() { eprintln!("[lab-js] {line}"); }
}

#[tauri::command]
fn get_overlay_config(store: tauri::State<OverlayConfigStore>) -> Option<OverlayConfig> {
    store.0.lock().ok().and_then(|s| s.clone())
}

// ── Snow Play Mode (single source of truth for tray, panel and overlay) ──────

struct TrayItems {
    /// RC8 "Play with snow": mirrors the snow effect's cursor play (the main window owns the value).
    snowplay: tauri::menu::CheckMenuItem<tauri::Wry>,
    pause:    tauri::menu::CheckMenuItem<tauri::Wry>,
}

/// Keep the tray check marks in step when effects are toggled from the UI or Quick Controls.
/// RC8: one "Pause effects" item; an old disabled state reads as paused.
fn sync_tray_effects(app: &tauri::AppHandle, enabled: bool, paused: bool) {
    if let Some(items) = app.try_state::<TrayItems>() {
        let _ = items.pause.set_checked(paused || !enabled);
    }
}

/// RC8: the main window reports "Play with snow" so the tray check mark matches it.
#[tauri::command]
fn set_tray_snow_play(app: tauri::AppHandle, checked: bool) {
    if let Some(items) = app.try_state::<TrayItems>() {
        let _ = items.snowplay.set_checked(checked);
    }
}

#[cfg(target_os = "windows")]
fn set_overlay_click_through(overlay: &tauri::WebviewWindow, click_through: bool) -> Result<(), String> {
    overlay.set_ignore_cursor_events(click_through).map_err(|e| e.to_string())?;

    // Also set/clear WS_EX_TRANSPARENT directly for reliability.
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    let hwnd_val = match overlay.window_handle().map_err(|e| e.to_string())?.as_raw() {
        RawWindowHandle::Win32(h) => h.hwnd.get(),
        _ => return Err("Not Win32".to_string()),
    };
    unsafe {
        use windows::Win32::Foundation::HWND as WinHWND;
        use windows::Win32::UI::WindowsAndMessaging::{
            GetWindowLongW, SetWindowLongW, SetWindowPos, GWL_EXSTYLE,
            SWP_NOSIZE, SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED,
            WS_EX_TRANSPARENT, WS_EX_TOOLWINDOW, WS_EX_NOACTIVATE, WS_EX_APPWINDOW,
        };
        let hw = WinHWND(hwnd_val as *mut std::ffi::c_void);
        // Tao rewrites the extended style on set_ignore_cursor_events, dropping
        // our bits: re-assert tool window + no-activate (the overlay must never
        // take focus or appear in Alt+Tab, also during Snow Play).
        let ex = (GetWindowLongW(hw, GWL_EXSTYLE) as u32 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) & !WS_EX_APPWINDOW.0;
        let new_ex = if click_through { ex | WS_EX_TRANSPARENT.0 } else { ex & !WS_EX_TRANSPARENT.0 };
        SetWindowLongW(hw, GWL_EXSTYLE, new_ex as i32);
        let _ = SetWindowPos(
            hw, None, 0, 0, 0, 0,
            SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
        );
    }
    Ok(())
}

/// Set by the overlay while automatic large-window suspension hides the snow:
/// Snow Play keeps its setting, but the overlay stops capturing the mouse so
/// the large application underneath stays fully usable.
static SNOW_INPUT_SUSPENDED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The overlay captures input only while Snow Play is on and not suspended.
fn overlay_should_capture(app: &tauri::AppHandle) -> bool {
    let play = app.try_state::<Mutex<AppSettings>>()
        .and_then(|s| s.lock().ok().map(|s| s.snow_play_mode)).unwrap_or(false);
    play && !SNOW_INPUT_SUSPENDED.load(std::sync::atomic::Ordering::Relaxed)
}

#[cfg(target_os = "windows")]
fn refresh_overlay_input(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(overlay) = app.get_webview_window("atmos-overlay") {
        set_overlay_click_through(&overlay, !overlay_should_capture(app))?;
    }
    raise_quick_controls(app);
    Ok(())
}
/// macOS: the overlay's NSWindow ignoresMouseEvents (Quick Controls sits one level above it).
#[cfg(target_os = "macos")]
fn refresh_overlay_input(app: &tauri::AppHandle) -> Result<(), String> {
    if let Some(overlay) = app.get_webview_window("atmos-overlay") {
        overlay.set_ignore_cursor_events(!overlay_should_capture(app)).map_err(|e| e.to_string())?;
    }
    Ok(())
}
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn refresh_overlay_input(_app: &tauri::AppHandle) -> Result<(), String> { Ok(()) }

#[tauri::command]
fn set_snow_input_suspended(app: tauri::AppHandle, suspended: bool) -> Result<(), String> {
    let prev = SNOW_INPUT_SUSPENDED.swap(suspended, std::sync::atomic::Ordering::Relaxed);
    if prev != suspended { refresh_overlay_input(&app)?; }
    Ok(())
}

fn apply_snow_play(app: &tauri::AppHandle, enable: bool) -> Result<(), String> {
    if let Some(state) = app.try_state::<Mutex<AppSettings>>() {
        state.lock().map_err(|e| e.to_string())?.snow_play_mode = enable;
    }
    refresh_overlay_input(app)?;
    let _ = app.emit("atmos://snow-play-mode", SnowPlayModePayload { enabled: enable });
    Ok(())
}

// ── Cleanup helper ────────────────────────────────────────────────────────────

#[cfg(target_os = "windows")]
fn do_cleanup(app: &tauri::AppHandle) {
    use tauri::Manager;
    window_tracker::stop_tracking();
    if let Some(state) = desktop_wallpaper::get_state() {
        desktop_wallpaper::detach_window(state.window_hwnd);
        desktop_wallpaper::set_state(None);
    }
    if let Some(w) = app.get_webview_window("atmos-overlay") { let _ = w.close(); }
    if let Some(w) = app.get_webview_window("atmos-desktop") { let _ = w.close(); }
}

#[cfg(target_os = "macos")]
fn do_cleanup(app: &tauri::AppHandle) {
    macos::stop_tracking();
    if let Ok(mut g) = macos::DESKTOP_WALLPAPER.lock() { *g = None; }
    if let Some(w) = app.get_webview_window("atmos-overlay") { let _ = w.close(); }
    if let Some(w) = app.get_webview_window("atmos-desktop") { let _ = w.close(); }
}

#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn do_cleanup(_app: &tauri::AppHandle) {}

// ── New tray-driven commands ──────────────────────────────────────────────────

/// Screen on/locked/off and battery state (src/hooks/useFramePolicy.ts).
#[tauri::command]
fn get_power_state() -> power_state::PowerState {
    power_state::current()
}

/// Raw lock / display / AC readings behind get_power_state (diagnostics).
#[tauri::command]
fn get_power_debug() -> String {
    power_state::debug_text()
}

#[tauri::command]
fn get_app_settings(state: tauri::State<Mutex<AppSettings>>) -> AppSettings {
    state.lock().unwrap().clone()
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    do_cleanup(&app);
    app.exit(0);
}

/// Tell WebView2 whether the main window can be seen. Hiding the window to the
/// tray only hides the HWND: without this the page stays "visible" to Chromium,
/// keeps running its animations (Home/Effects previews) and keeps its
/// compositor surfaces. IsVisible = false makes the page hidden (animation
/// frames stop) and lets WebView2 release rendering resources.
///
/// TASK 042: while hidden, the page's memory-usage target is also set to LOW,
/// so WebView2 trims the renderer's memory; it goes back to NORMAL on show.
/// The page is NOT suspended (TrySuspend): the main window is the settings
/// store and must keep handling Quick Controls intents while in the tray.
fn set_webview_visible(win: &tauri::WebviewWindow, visible: bool) {
    #[cfg(target_os = "windows")]
    {
        let _ = win.with_webview(move |w| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::{
                ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL,
            };
            use windows_core::Interface;
            let controller = w.controller();
            let _ = controller.SetIsVisible(visible);
            if let Ok(core) = controller.CoreWebView2() {
                if let Ok(c19) = core.cast::<ICoreWebView2_19>() {
                    let level = if visible { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW };
                    let _ = c19.SetMemoryUsageTargetLevel(level);
                }
            }
        });
    }
    #[cfg(not(target_os = "windows"))]
    { let _ = (win, visible); }
}

/// Last seen minimized state of the main window (TASK 052; see on_window_event).
static MAIN_MINIMIZED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Bring the main window back from the tray (visible to WebView2 first).
fn reveal_main(win: &tauri::WebviewWindow) {
    set_webview_visible(win, true);
    let _ = win.unminimize();
    let _ = win.show();
    let _ = win.set_focus();
}

#[tauri::command]
fn show_main_window(app: tauri::AppHandle) -> Result<(), String> {
    use tauri::Manager;
    if let Some(win) = app.get_webview_window("main") { reveal_main(&win); }
    Ok(())
}

#[tauri::command]
fn set_global_effects(
    app: tauri::AppHandle,
    enabled: bool,
    state: tauri::State<Mutex<AppSettings>>,
) {
    let paused = {
        let mut s = state.lock().unwrap();
        s.effects_enabled = enabled;
        s.effects_paused
    };
    sync_tray_effects(&app, enabled, paused);
    let _ = app.emit("atmos://effects-state", EffectsStatePayload { enabled, paused });
}

#[tauri::command]
fn set_global_pause(
    app: tauri::AppHandle,
    paused: bool,
    state: tauri::State<Mutex<AppSettings>>,
) {
    let enabled = {
        let mut s = state.lock().unwrap();
        s.effects_paused = paused;
        s.effects_enabled
    };
    sync_tray_effects(&app, enabled, paused);
    let _ = app.emit("atmos://effects-state", EffectsStatePayload { enabled, paused });
}

#[tauri::command]
fn set_start_with_windows(
    enabled: bool,
    state: tauri::State<Mutex<AppSettings>>,
) -> bool {
    let ok = set_autostart_state(enabled);
    if ok {
        state.lock().unwrap().start_with_windows = enabled;
    }
    ok
}

// ── Desktop wallpaper engine ──────────────────────────────────────────────────

#[tauri::command]
async fn apply_to_desktop(
    app: tauri::AppHandle,
    wallpaper_id: String,
) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::{Manager, WebviewWindowBuilder, WebviewUrl};

        // Close any existing desktop window cleanly
        if let Some(existing) = app.get_webview_window("atmos-desktop") {
            desktop_wallpaper::detach_window(
                desktop_wallpaper::get_state()
                    .map(|s| s.window_hwnd)
                    .unwrap_or(0),
            );
            desktop_wallpaper::set_state(None);
            // May already be destroyed with its WorkerW parent.
            let _ = existing.close();
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }

        let (workerw, diag_log) = desktop_wallpaper::find_worker_w_with_diagnostics();
        if workerw == 0 {
            return Err(format!(
                "Could not find WorkerW behind desktop icons.\n\n\
                 Make sure Windows Explorer (desktop shell) is running.\n\n\
                 --- Diagnostic ---\n{}",
                diag_log
            ));
        }

        let (mx, my, mw, mh) = desktop_wallpaper::get_primary_monitor_rect();

        let desktop_window = WebviewWindowBuilder::new(
            &app,
            "atmos-desktop",
            WebviewUrl::App("index.html".into()),
        )
        .title("Skypaw Desktop")
        .decorations(false)
        // No shadow: Tao insets the client rect of an undecorated window that has
        // one (see the overlay), which left uncovered strips at the screen edges.
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .inner_size(mw as f64, mh as f64)
        .position(mx as f64, my as f64)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;
        // Builder sizes are logical; the monitor rect is physical.
        desktop_window.set_position(tauri::PhysicalPosition::new(mx, my)).map_err(|e| e.to_string())?;
        desktop_window.set_size(tauri::PhysicalSize::new(mw.max(1) as u32, mh.max(1) as u32)).map_err(|e| e.to_string())?;

        tokio::time::sleep(std::time::Duration::from_millis(600)).await;

        let hwnd: isize = {
            use raw_window_handle::{HasWindowHandle, RawWindowHandle};
            match desktop_window
                .window_handle()
                .map_err(|e| e.to_string())?
                .as_raw()
            {
                RawWindowHandle::Win32(h) => h.hwnd.get(),
                _ => return Err("Not a Win32 window".to_string()),
            }
        };

        if hwnd == 0 {
            return Err("Got null HWND for desktop window".to_string());
        }

        if !desktop_wallpaper::attach_to_desktop(hwnd, workerw, (mx, my, mw, mh)) {
            let _ = desktop_window.close();
            return Err("SetParent into WorkerW failed".to_string());
        }

        desktop_wallpaper::set_state(Some(desktop_wallpaper::DesktopWindowState {
            window_hwnd: hwnd,
            wallpaper_id: wallpaper_id.clone(),
        }));

        Ok(())
    }

    // macOS: a borderless window one level above the system wallpaper, behind the desktop
    // icons, on every Space (macos::make_desktop_layer). Covers the primary screen.
    #[cfg(target_os = "macos")]
    {
        use tauri::{Manager, WebviewWindowBuilder, WebviewUrl};

        if let Some(existing) = app.get_webview_window("atmos-desktop") {
            if let Ok(mut g) = macos::DESKTOP_WALLPAPER.lock() { *g = None; }
            let _ = existing.close();
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
        }

        let screen = macos::primary_points().ok_or("No display found.")?;
        let desktop_window = WebviewWindowBuilder::new(
            &app,
            "atmos-desktop",
            WebviewUrl::App("index.html".into()),
        )
        .title("Skypaw Desktop")
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .inner_size(screen.w, screen.h)
        .position(screen.x, screen.y)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

        macos::make_desktop_layer(&desktop_window)?;
        // As on Windows: give the page a moment to paint before the layer appears (no white flash).
        tokio::time::sleep(std::time::Duration::from_millis(600)).await;
        macos::order_front(&desktop_window)?;

        if let Ok(mut g) = macos::DESKTOP_WALLPAPER.lock() { *g = Some(wallpaper_id); }
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = (app, wallpaper_id);
        Err("Desktop wallpaper engine requires Windows.".to_string())
    }
}

/// Switch the wallpaper shown by an already running desktop layer. The layer
/// reads the new id from shared localStorage (storage event), so the window is
/// not recreated; this only keeps the reported status in step.
#[tauri::command]
fn set_desktop_wallpaper_id(wallpaper_id: String) -> bool {
    #[cfg(target_os = "windows")]
    {
        if let Some(mut s) = desktop_wallpaper::get_state() {
            s.wallpaper_id = wallpaper_id;
            desktop_wallpaper::set_state(Some(s));
            return true;
        }
        false
    }
    #[cfg(target_os = "macos")]
    {
        match macos::DESKTOP_WALLPAPER.lock() {
            Ok(mut g) if g.is_some() => { *g = Some(wallpaper_id); true }
            _ => false,
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    { let _ = wallpaper_id; false }
}

#[tauri::command]
async fn stop_desktop(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;

        if let Some(state) = desktop_wallpaper::get_state() {
            desktop_wallpaper::detach_window(state.window_hwnd);
        }
        desktop_wallpaper::set_state(None);

        if let Some(win) = app.get_webview_window("atmos-desktop") {
            win.close().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        if let Ok(mut g) = macos::DESKTOP_WALLPAPER.lock() { *g = None; }
        if let Some(win) = app.get_webview_window("atmos-desktop") {
            win.close().map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = app;
        Err("Desktop wallpaper engine requires Windows.".to_string())
    }
}

// ── Floating Quick Controls ───────────────────────────────────────────────────
// One small, transparent, topmost tool window (label "atmos-quick"). It never
// takes focus (WS_EX_NOACTIVATE), is not in the taskbar or Alt+Tab, and is
// excluded from the window tracker (no snow surface, no occluder, never the
// "large foreground window"). Its page sizes/positions it via quick_set_bounds.

const QUICK_LABEL: &str = "atmos-quick";
/// macOS: a press outside Quick Controls (the panel closes; see the cursor poll).
#[cfg(target_os = "macos")]
const QUICK_OUTSIDE_PRESS_EVENT: &str = "atmos://quick-outside-press";

#[cfg(target_os = "windows")]
fn hwnd_of(win: &tauri::WebviewWindow) -> Option<isize> {
    use raw_window_handle::{HasWindowHandle, RawWindowHandle};
    match win.window_handle().ok()?.as_raw() {
        RawWindowHandle::Win32(h) => Some(h.hwnd.get()),
        _ => None,
    }
}

#[cfg(target_os = "windows")]
fn raise_quick_controls(app: &tauri::AppHandle) {
    use windows::Win32::Foundation::HWND as WinHWND;
    use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE};
    if let Some(h) = app.get_webview_window(QUICK_LABEL).as_ref().and_then(hwnd_of) {
        unsafe { let _ = SetWindowPos(WinHWND(h as *mut std::ffi::c_void), HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE); }
    }
}
#[cfg(not(target_os = "windows"))]
#[allow(dead_code)]
fn raise_quick_controls(_app: &tauri::AppHandle) {}

#[tauri::command]
async fn show_quick_controls(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::{WebviewWindowBuilder, WebviewUrl};
        if app.get_webview_window(QUICK_LABEL).is_some() { return Ok(()); }
        let win = WebviewWindowBuilder::new(&app, QUICK_LABEL, WebviewUrl::App("index.html".into()))
            .title("Skypaw Quick Controls")
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            .inner_size(64.0, 64.0)
            .visible(false)        // the page positions it, then shows it
            .build()
            .map_err(|e| e.to_string())?;
        if let Some(h) = hwnd_of(&win) {
            use windows::Win32::Foundation::HWND as WinHWND;
            use windows::Win32::UI::WindowsAndMessaging::{
                GetWindowLongW, SetWindowLongW, GWL_EXSTYLE, WS_EX_APPWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW,
            };
            unsafe {
                let hw = WinHWND(h as *mut std::ffi::c_void);
                let ex = (GetWindowLongW(hw, GWL_EXSTYLE) as u32 | WS_EX_TOOLWINDOW.0 | WS_EX_NOACTIVATE.0) & !WS_EX_APPWINDOW.0;
                SetWindowLongW(hw, GWL_EXSTYLE, ex as i32);
            }
            window_tracker::set_excluded(h, true);
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::{WebviewWindowBuilder, WebviewUrl};
        if app.get_webview_window(QUICK_LABEL).is_some() { return Ok(()); }
        let win = WebviewWindowBuilder::new(&app, QUICK_LABEL, WebviewUrl::App("index.html".into()))
            .title("Skypaw Quick Controls")
            .decorations(false)
            .shadow(false)
            .transparent(true)
            .always_on_top(true)
            .skip_taskbar(true)
            .resizable(false)
            .focused(false)
            // The first click on the button works even while another app is active (a
            // WKWebView in a window that is not key otherwise only takes the click as focus).
            .accept_first_mouse(true)
            .inner_size(64.0, 64.0)
            .visible(false)        // the page positions it, then shows it
            .build()
            .map_err(|e| e.to_string())?;
        // Above the overlay, on every Space; not a tracked window (its level is not 0).
        macos::make_quick_controls(&win)?;
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    { let _ = app; Err("Quick Controls require Windows.".into()) }
}

#[tauri::command]
fn hide_quick_controls(app: tauri::AppHandle) -> Result<(), String> {
    if let Some(win) = app.get_webview_window(QUICK_LABEL) {
        #[cfg(target_os = "windows")]
        if let Some(h) = hwnd_of(&win) { window_tracker::set_excluded(h, false); }
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Move + resize Quick Controls in one step (physical px), staying topmost and
/// never activating. `show` makes it visible (first placement).
#[tauri::command]
fn quick_set_bounds(app: tauri::AppHandle, x: i32, y: i32, w: i32, h: i32, show: bool) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::Foundation::HWND as WinHWND;
        use windows::Win32::UI::WindowsAndMessaging::{SetWindowPos, HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW};
        let win = app.get_webview_window(QUICK_LABEL).ok_or("quick controls not open")?;
        let hw = hwnd_of(&win).ok_or("no hwnd")?;
        let flags = if show { SWP_NOACTIVATE | SWP_SHOWWINDOW } else { SWP_NOACTIVATE };
        unsafe {
            SetWindowPos(WinHWND(hw as *mut std::ffi::c_void), HWND_TOPMOST, x, y, w.max(1), h.max(1), flags)
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        let win = app.get_webview_window(QUICK_LABEL).ok_or("quick controls not open")?;
        win.set_position(tauri::PhysicalPosition::new(x, y)).map_err(|e| e.to_string())?;
        win.set_size(tauri::PhysicalSize::new(w.max(1) as u32, h.max(1) as u32)).map_err(|e| e.to_string())?;
        // Shown without becoming the key window (never takes focus from the user's app).
        if show { macos::order_front(&win)?; }
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    { let _ = (app, x, y, w, h, show); Ok(()) }
}

/// Bring up the main window on a given page (Quick Controls → "Open ATMOS", "Library").
#[tauri::command]
fn open_main_page(app: tauri::AppHandle, page: String) -> Result<(), String> {
    if let Some(win) = app.get_webview_window("main") {
        reveal_main(&win);
        let _ = app.emit_to("main", "atmos://navigate", page);
    }
    Ok(())
}

/// Re-apply the monitor rect to the overlay and the desktop layer after a
/// display change (physical pixels; the layer is positioned inside its WorkerW).
#[cfg(target_os = "windows")]
fn refit_fullscreen_windows(app: &tauri::AppHandle, (mx, my, mw, mh): (i32, i32, i32, i32)) {
    eprintln!("[ATMOS] refit full-screen windows to {mx},{my} {mw}×{mh}");
    if let Ok(mut origin) = OVERLAY_ORIGIN.lock() { *origin = (mx, my); }
    if let Some(overlay) = app.get_webview_window("atmos-overlay") {
        let _ = overlay.set_position(tauri::PhysicalPosition::new(mx, my));
        let _ = overlay.set_size(tauri::PhysicalSize::new(mw.max(1) as u32, mh.max(1) as u32));
    }
    if let Some(state) = desktop_wallpaper::get_state() {
        desktop_wallpaper::resize_attached(state.window_hwnd, (mx, my, mw, mh));
    }
}

/// Which full-screen ATMOS window no longer covers the primary monitor exactly
/// (TASK 053). Tao keeps a window's LOGICAL size on WM_DPICHANGED, so after a DPI
/// change at the same resolution the overlay's physical size no longer matches the
/// monitor, and the primary rect itself did not change: the old watcher missed it.
#[cfg(target_os = "windows")]
fn fullscreen_drift(app: &tauri::AppHandle, primary: (i32, i32, i32, i32)) -> Option<String> {
    let mut out = Vec::new();
    if let Some(overlay) = app.get_webview_window("atmos-overlay") {
        if let Some(r) = hwnd_of(&overlay).and_then(desktop_wallpaper::window_screen_rect) {
            if !desktop_wallpaper::rect_matches(r, primary, 2) { out.push(format!("overlay {:?}", r)); }
        }
    }
    if let Some(state) = desktop_wallpaper::get_state() {
        if let Some(r) = desktop_wallpaper::window_screen_rect(state.window_hwnd) {
            if !desktop_wallpaper::rect_matches(r, primary, 2) { out.push(format!("desktop {:?}", r)); }
        }
    }
    if out.is_empty() { None } else { Some(out.join(", ")) }
}

// ── Weather overlay window ────────────────────────────────────────────────────

#[tauri::command]
async fn start_weather_overlay(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::{Manager, WebviewWindowBuilder, WebviewUrl};

        window_tracker::start_tracking(app.clone())
            .map_err(|e| format!("Window tracker error: {e}"))?;

        if app.get_webview_window("atmos-overlay").is_some() {
            return Ok(());
        }

        let (mx, my, mw, mh) = desktop_wallpaper::get_primary_monitor_rect();
        eprintln!("[ATMOS overlay] monitor rect: x={mx} y={my} w={mw} h={mh}");

        // Store physical origin so cursor polling can convert coordinates.
        if let Ok(mut origin) = OVERLAY_ORIGIN.lock() { *origin = (mx, my); }

        let overlay = WebviewWindowBuilder::new(
            &app,
            "atmos-overlay",
            WebviewUrl::App("index.html".into()),
        )
        .title("Skypaw Overlay")
        .decorations(false)
        // An undecorated window with a shadow gets its client rect inset by the
        // invisible resize frame (Tao WM_NCCALCSIZE): at 250 % the canvas began
        // at physical (16,3), so every snow pile was drawn ~6 CSS px right of
        // its window and the left screen strip was uncovered. No shadow → the
        // client area is exactly the monitor rect.
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .transparent(true)
        .always_on_top(true)
        .inner_size(mw as f64, mh as f64)
        .position(mx as f64, my as f64)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

        // The builder's inner_size/position are LOGICAL units, but the monitor
        // rect is PHYSICAL. Apply the exact physical geometry so the canvas
        // matches the monitor at every display scaling (100–250 %).
        overlay.set_position(tauri::PhysicalPosition::new(mx, my)).map_err(|e| e.to_string())?;
        overlay.set_size(tauri::PhysicalSize::new(mw.max(1) as u32, mh.max(1) as u32)).map_err(|e| e.to_string())?;

        tokio::time::sleep(std::time::Duration::from_millis(300)).await;

        let hwnd: isize = {
            use raw_window_handle::{HasWindowHandle, RawWindowHandle};
            match overlay.window_handle().map_err(|e| e.to_string())?.as_raw() {
                RawWindowHandle::Win32(h) => h.hwnd.get(),
                _ => return Err("Not a Win32 window".to_string()),
            }
        };

        eprintln!("[ATMOS overlay] hwnd={hwnd} monitor=({mx},{my} {mw}×{mh})");

        unsafe {
            use windows::Win32::Foundation::HWND as WinHWND;
            use windows::Win32::UI::WindowsAndMessaging::{
                GetWindowLongW, SetWindowLongW, SetWindowPos,
                GWL_EXSTYLE, SWP_NOSIZE, SWP_NOMOVE, SWP_NOZORDER, SWP_NOACTIVATE, SWP_FRAMECHANGED,
                WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT,
            };
            let hw = WinHWND(hwnd as *mut std::ffi::c_void);
            let ex = GetWindowLongW(hw, GWL_EXSTYLE);
            SetWindowLongW(
                hw,
                GWL_EXSTYLE,
                ex  | WS_EX_TRANSPARENT.0 as i32
                    | WS_EX_NOACTIVATE.0 as i32
                    | WS_EX_TOOLWINDOW.0 as i32,
            );
            let _ = SetWindowPos(
                hw, None, 0, 0, 0, 0,
                SWP_NOSIZE | SWP_NOMOVE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_FRAMECHANGED,
            );
        }

        // The overlay is ours and full-screen: the window tracker must never
        // treat it as an application window or an occluder.
        window_tracker::set_excluded(hwnd, true);

        overlay.show().map_err(|e| e.to_string())?;
        // Applies click-through via Tao, then re-asserts tool-window/no-activate.
        set_overlay_click_through(&overlay, !overlay_should_capture(&app))?;
        // The (topmost) overlay was just shown: keep Quick Controls above it.
        raise_quick_controls(&app);
        Ok(())
    }

    // macOS: transparent, click-through, NSFloatingWindowLevel on every Space
    // (macos::make_overlay explains the level). Covers the primary screen.
    #[cfg(target_os = "macos")]
    {
        use tauri::{Manager, WebviewWindowBuilder, WebviewUrl};

        macos::start_tracking(app.clone());

        if app.get_webview_window("atmos-overlay").is_some() {
            return Ok(());
        }

        let screen = macos::primary_points().ok_or("No display found.")?;
        let (mx, my, mw, mh) = macos::primary_rect_physical();
        eprintln!("[Skypaw overlay] screen: {mx},{my} {mw}×{mh} px");
        if let Ok(mut origin) = OVERLAY_ORIGIN.lock() { *origin = (mx, my); }

        let overlay = WebviewWindowBuilder::new(
            &app,
            "atmos-overlay",
            WebviewUrl::App("index.html".into()),
        )
        .title("Skypaw Overlay")
        .decorations(false)
        .shadow(false)
        .skip_taskbar(true)
        .resizable(false)
        .transparent(true)
        .always_on_top(true)
        .focused(false)
        .inner_size(screen.w, screen.h)
        .position(screen.x, screen.y)
        .visible(false)
        .build()
        .map_err(|e| e.to_string())?;

        macos::make_overlay(&overlay)?;
        overlay.set_ignore_cursor_events(!overlay_should_capture(&app)).map_err(|e| e.to_string())?;
        macos::order_front(&overlay)?;
        Ok(())
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = app;
        Err("Weather overlay requires Windows.".to_string())
    }
}

#[tauri::command]
async fn stop_weather_overlay(app: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        use tauri::Manager;
        use raw_window_handle::{HasWindowHandle, RawWindowHandle};
        window_tracker::stop_tracking();
        if let Some(win) = app.get_webview_window("atmos-overlay") {
            if let Ok(RawWindowHandle::Win32(h)) = win.window_handle().map(|wh| wh.as_raw()) {
                window_tracker::set_excluded(h.hwnd.get(), false);
            }
            win.close().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(target_os = "macos")]
    {
        use tauri::Manager;
        macos::stop_tracking();
        if let Some(win) = app.get_webview_window("atmos-overlay") {
            win.close().map_err(|e| e.to_string())?;
        }
        Ok(())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    { let _ = app; Ok(()) }
}

#[tauri::command]
fn get_tracked_windows() -> Vec<serde_json::Value> {
    #[cfg(target_os = "windows")]
    {
        window_tracker::get_all_windows()
            .into_iter()
            .map(|w| serde_json::to_value(w).unwrap_or_default())
            .collect()
    }
    #[cfg(target_os = "macos")]
    {
        macos::get_all_windows()
            .into_iter()
            .map(|w| serde_json::to_value(w).unwrap_or_default())
            .collect()
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    vec![]
}

/// Monitors with full rect and work area (physical px) — large-window detection.
#[tauri::command]
fn get_display_layout() -> serde_json::Value {
    #[cfg(target_os = "windows")]
    { serde_json::to_value(desktop_wallpaper::get_display_layout()).unwrap_or_default() }
    #[cfg(target_os = "macos")]
    { serde_json::to_value(macos::display_layout()).unwrap_or_default() }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    { serde_json::json!([]) }
}

/// The user's current Windows wallpaper (read-only), shown by the desktop layer
/// when it runs for Rain without an ATMOS wallpaper.
#[tauri::command]
async fn get_system_wallpaper(known: Option<String>) -> system_wallpaper::SystemWallpaper {
    tauri::async_runtime::spawn_blocking(move || system_wallpaper::get_system_wallpaper(known)).await.unwrap_or_default()
}

#[tauri::command]
fn get_desktop_status() -> serde_json::Value {
    #[cfg(target_os = "windows")]
    {
        // The layer is a child of Explorer's WorkerW. Explorer can destroy that
        // window (desktop switch / wallpaper transition / shell restart), which
        // takes our window with it: report the layer as gone so the main window
        // re-creates it instead of trusting stale state.
        if let Some(s) = desktop_wallpaper::get_state() {
            let alive = unsafe {
                windows::Win32::UI::WindowsAndMessaging::IsWindow(
                    windows::Win32::Foundation::HWND(s.window_hwnd as *mut std::ffi::c_void),
                ).as_bool()
            };
            if !alive {
                eprintln!("[desktop] layer window {} was destroyed externally", s.window_hwnd);
                desktop_wallpaper::set_state(None);
            }
        }
        match desktop_wallpaper::get_state() {
            Some(s) => serde_json::json!({
                "active": true,
                "wallpaperId": s.wallpaper_id,
            }),
            None => serde_json::json!({ "active": false }),
        }
    }

    #[cfg(target_os = "macos")]
    {
        match macos::DESKTOP_WALLPAPER.lock().ok().and_then(|g| g.clone()) {
            Some(id) => serde_json::json!({ "active": true, "wallpaperId": id }),
            None => serde_json::json!({ "active": false }),
        }
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        serde_json::json!({ "active": false, "unavailable": true })
    }
}

// ── Snow Play Mode ────────────────────────────────────────────────────────────

#[tauri::command]
async fn toggle_snow_play_mode(enable: bool, app: tauri::AppHandle) -> Result<(), String> {
    apply_snow_play(&app, enable)
}

// ── Taskbar info query ────────────────────────────────────────────────────────

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct TaskbarInfo {
    /// [left, top, right, bottom] in physical screen pixels
    rect: [i32; 4],
    /// Which screen edge: "bottom" | "top" | "left" | "right"
    edge: String,
    /// True when taskbar is in auto-hide mode (rect is very thin when hidden)
    auto_hide: bool,
}

/// Returns rich taskbar information: rect, edge position, and auto-hide state.
/// Uses FindWindowW(Shell_TrayWnd) + GetWindowRect + screen metrics heuristic.
#[tauri::command]
fn get_taskbar_info() -> Option<TaskbarInfo> {
    #[cfg(target_os = "windows")]
    {
        use windows::Win32::UI::WindowsAndMessaging::{
            FindWindowW, GetWindowRect, GetSystemMetrics,
            SM_CXSCREEN, SM_CYSCREEN,
        };
        use windows::Win32::Foundation::RECT;
        use windows::core::PCWSTR;

        unsafe {
            let class: Vec<u16> = "Shell_TrayWnd\0".encode_utf16().collect();
            let hwnd = FindWindowW(PCWSTR(class.as_ptr()), PCWSTR::null()).ok()?;
            let mut rect = RECT::default();
            GetWindowRect(hwnd, &mut rect).ok()?;

            let left   = rect.left;
            let top    = rect.top;
            let right  = rect.right;
            let bottom = rect.bottom;
            let tw = right - left;
            let th = bottom - top;

            // Screen size for primary monitor (physical px)
            let sw = GetSystemMetrics(SM_CXSCREEN);
            let sh = GetSystemMetrics(SM_CYSCREEN);

            // Auto-hide: taskbar collapses to 2-4px when hidden
            let auto_hide = th <= 8 || tw <= 8;

            // Edge detection: compare taskbar edges to screen edges
            let edge = if tw >= th * 2 {
                // Wider than tall → bottom or top edge
                if bottom >= sh - 10 { "bottom" } else { "top" }
            } else {
                // Taller than wide → left or right edge
                if right >= sw - 10 { "right" } else { "left" }
            };

            Some(TaskbarInfo {
                rect: [left, top, right, bottom],
                edge: edge.to_string(),
                auto_hide,
            })
        }
    }

    // macOS: the Dock at the bottom of the primary screen is the ground (mac_logic::dock_ground).
    #[cfg(target_os = "macos")]
    {
        macos::dock_rect_physical().map(|rect| TaskbarInfo {
            rect,
            edge: "bottom".to_string(),
            auto_hide: rect[3] - rect[1] <= 8,
        })
    }

    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    None
}

/// Backward-compat shim — returns just the rect. Frontend now calls get_taskbar_info.
#[tauri::command]
fn get_taskbar_rect() -> Option<[i32; 4]> {
    get_taskbar_info().map(|i| i.rect)
}

// ── App entry point ───────────────────────────────────────────────────────────

/// Windows opens Skypaw on a left click of the tray icon and shows the menu on a right click.
/// A Mac menu-bar item shows its menu on a click (it has "Open Skypaw" first).
const TRAY_MENU_ON_LEFT_CLICK: bool = cfg!(target_os = "macos");

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let initial_autostart = get_autostart_state();

    let settings = Mutex::new(AppSettings {
        effects_enabled: true,
        effects_paused: false,
        start_with_windows: initial_autostart,
        snow_play_mode: false,
    });

    // Single instance, registered first as the plugin requires: a second launch
    // (Start menu / desktop shortcut while the app sits in the tray, the
    // installer's "Run Skypaw", the login Run entry) brings up the running app's
    // main window and exits before it creates a tray, overlay or desktop layer.
    let mut builder = tauri::Builder::default();
    if single_instance::enforced() {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(win) = app.get_webview_window("main") { reveal_main(&win); }
        }));
    }

    builder
        .plugin(tauri_plugin_opener::init())
        // In-app updates from GitHub Releases (tauri.conf.json > plugins.updater; src/components/updateStore.ts).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .manage(settings)
        .manage(OverlayConfigStore::default())
        .setup(|app| {
            use tauri::menu::{CheckMenuItemBuilder, MenuBuilder, MenuItemBuilder, PredefinedMenuItem};
            use tauri::tray::TrayIconBuilder;

            // ── Screen locked / display off / battery (atmos://power-state) ──
            power_state::start(app.handle().clone());
            #[cfg(target_os = "macos")]
            macos::lab_start(app.handle().clone());

            // ── Global cursor polling (physical coords → atmos://cursor-pos) ──
            // Only the overlay's effects (Snow, Rain, Autumn Leaves) use the cursor:
            // without an overlay, or while the screen is locked or off, the poll
            // drops to 4 Hz and sends nothing.
            {
                /// atmos://cursor-pos payload. Physical screen pixels; TypeScript converts
                /// with window.devicePixelRatio and window.screenLeft/Top.
                #[derive(Clone, Serialize)]
                struct CursorPos {
                    x: i32,
                    y: i32,
                    /// Primary mouse button held (Snow: sweep / roll a snowball).
                    down: bool,
                    /// The current press began on the desktop or a taskbar, not in an
                    /// application (decided once at the press; false while up).
                    desk: bool,
                }
                let app_handle_cursor = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let mut last_x = i32::MIN;
                    let mut last_y = i32::MIN;
                    let mut button = cursor_play::ButtonTracker::default();
                    // macOS: Quick Controls' panel closes on a press anywhere outside it (a Mac
                    // popover does; its window never becomes key, so it gets no blur to close on).
                    #[cfg(target_os = "macos")]
                    let mut quick_was_down = false;
                    loop {
                        let overlay_open = app_handle_cursor.get_webview_window("atmos-overlay").is_some();
                        #[cfg(target_os = "macos")]
                        let quick_open = app_handle_cursor.get_webview_window(QUICK_LABEL).is_some();
                        #[cfg(not(target_os = "macos"))]
                        let quick_open = false;
                        let wanted = power_state::current().screen_active && (overlay_open || quick_open);
                        tokio::time::sleep(std::time::Duration::from_millis(if wanted { 16 } else { 250 })).await;
                        if !wanted { last_x = i32::MIN; last_y = i32::MIN; button = Default::default(); continue; }
                        if !overlay_open { last_x = i32::MIN; last_y = i32::MIN; button = Default::default(); }
                        #[cfg(target_os = "windows")]
                        {
                            use windows::Win32::Foundation::POINT;
                            use windows::Win32::UI::WindowsAndMessaging::GetCursorPos;
                            let mut pt = POINT { x: 0, y: 0 };
                            if unsafe { GetCursorPos(&mut pt) }.is_ok() {
                                // Sent only when the cursor moved or the button changed:
                                // nothing at all while the mouse is still.
                                let pressed = cursor_play::primary_button_down();
                                let button_changed = button.update(pressed, || cursor_play::desktop_at(pt.x, pt.y));
                                if button_changed || pt.x != last_x || pt.y != last_y {
                                    last_x = pt.x;
                                    last_y = pt.y;
                                    let _ = app_handle_cursor.emit(
                                        "atmos://cursor-pos",
                                        CursorPos { x: pt.x, y: pt.y, down: button.down, desk: button.desk },
                                    );
                                }
                            }
                        }
                        #[cfg(target_os = "macos")]
                        {
                            // NSEvent.mouseLocation in physical px of the primary screen (top-left).
                            if let Some((x, y)) = macos::cursor_physical() {
                                let pressed = cursor_play::primary_button_down();
                                if pressed && !quick_was_down {
                                    if let Some(q) = app_handle_cursor.get_webview_window(QUICK_LABEL) {
                                        if macos::press_outside(&q, x, y) {
                                            let _ = app_handle_cursor.emit_to(QUICK_LABEL, QUICK_OUTSIDE_PRESS_EVENT, ());
                                        }
                                    }
                                }
                                quick_was_down = pressed;
                            }
                            if let (true, Some((x, y))) = (overlay_open, macos::cursor_physical()) {
                                let pressed = cursor_play::primary_button_down();
                                let button_changed = button.update(pressed, || cursor_play::desktop_at(x, y));
                                if button_changed && macos::lab() {
                                    eprintln!("[lab] button down={} desk={} at {x},{y}", button.down, button.desk);
                                }
                                if button_changed || x != last_x || y != last_y {
                                    last_x = x;
                                    last_y = y;
                                    let _ = app_handle_cursor.emit(
                                        "atmos://cursor-pos",
                                        CursorPos { x, y, down: button.down, desk: button.desk },
                                    );
                                }
                            }
                        }
                    }
                });
            }

            // ── Display changes (macOS): keep the overlay and the desktop layer on the primary screen.
            #[cfg(target_os = "macos")]
            {
                let app_handle_mon = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    let mut last = macos::cached_screens();
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                        let wanted = app_handle_mon.get_webview_window("atmos-overlay").is_some()
                            || app_handle_mon.get_webview_window("atmos-desktop").is_some();
                        if !wanted { continue; }
                        let now = macos::screens();
                        if now.is_some() && now != last {
                            eprintln!("[Skypaw] display layout changed: refit the overlay and the desktop layer");
                            macos::refit_layers(&app_handle_mon);
                            last = now;
                        }
                    }
                });
            }

            // ── Display changes (resolution / scaling) ─────────────────────
            // Keep the full-screen overlay and the desktop wallpaper layer exactly
            // on the primary monitor rect; their pages re-frame on the resize.
            #[cfg(target_os = "windows")]
            {
                let app_handle_mon = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    // TASK 053: watch the whole layout (monitors connected / removed,
                    // primary changed, resolution, taskbar) and the windows themselves
                    // (DPI change at the same resolution), not only the primary rect.
                    // The layer's position inside the WorkerW depends on every monitor
                    // left of / above the primary. A refit that does not take is retried
                    // at most 3 times per layout, so a window Windows will not move cannot
                    // cause a refit every 2 s.
                    let mut last = desktop_wallpaper::get_display_layout();
                    let mut retries = 0u32;
                    loop {
                        tokio::time::sleep(std::time::Duration::from_secs(2)).await;
                        let layout = desktop_wallpaper::get_display_layout();
                        if layout.is_empty() { continue; }   // transient during a display change
                        let primary = desktop_wallpaper::get_primary_monitor_rect();
                        if layout != last {
                            eprintln!("[ATMOS] display layout changed: {} display(s), primary {primary:?}", layout.len());
                            last = layout;
                            retries = 0;
                            refit_fullscreen_windows(&app_handle_mon, primary);
                        } else if let Some(what) = fullscreen_drift(&app_handle_mon, primary) {
                            if retries < 3 {
                                retries += 1;
                                eprintln!("[ATMOS] full-screen window drifted ({what}); refit {retries}/3");
                                refit_fullscreen_windows(&app_handle_mon, primary);
                            }
                        } else {
                            retries = 0;
                        }
                    }
                });
            }

            // ── Build the tray context menu ────────────────────────────────
            // RC8: five items (design/UX_SIMPLIFY.md §8). Start with Windows lives in Settings and
            // the first run; "Effects Enabled" and "Pause Effects" are one item.
            let item_show      = MenuItemBuilder::with_id("show", "Open Skypaw").build(app)?;
            let item_next      = MenuItemBuilder::with_id("next", "Next look").build(app)?;
            let sep1           = PredefinedMenuItem::separator(app)?;
            let item_pause     = CheckMenuItemBuilder::with_id("pause", "Pause effects")
                                     .checked(false).build(app)?;
            let item_snowplay  = CheckMenuItemBuilder::with_id("snowplay", "Play with snow")
                                     .checked(true).build(app)?;
            let sep2           = PredefinedMenuItem::separator(app)?;
            let item_exit      = MenuItemBuilder::with_id("exit", "Quit Skypaw").build(app)?;

            let menu = MenuBuilder::new(app)
                .items(&[
                    &item_show,
                    &item_next,
                    &sep1,
                    &item_pause,
                    &item_snowplay,
                    &sep2,
                    &item_exit,
                ])
                .build()?;

            app.manage(TrayItems { snowplay: item_snowplay.clone(), pause: item_pause.clone() });
            // In-app updates: "Restart to update to Skypaw X" goes at the top of this menu while an
            // update is ready (update_support.rs set_update_state), so it is reachable with the
            // main window closed.
            app.manage(update_support::TrayUpdate {
                menu: menu.clone(),
                item: MenuItemBuilder::with_id(update_support::TRAY_ITEM_ID, "Restart to update").build(app)?,
                sep: PredefinedMenuItem::separator(app)?,
                shown: Mutex::new(false),
            });

            // ── Create tray icon ──────────────────────────────────────────
            let icon = app.default_window_icon()
                .ok_or("No app icon configured")?
                .clone();

            let _tray = TrayIconBuilder::new()
                .icon(icon)
                .menu(&menu)
                .tooltip("Skypaw — Ambient Effects")
                .show_menu_on_left_click(TRAY_MENU_ON_LEFT_CLICK)
                .on_menu_event(move |app, event| {
                    match event.id.as_ref() {
                        "show" => {
                            use tauri::Manager;
                            if let Some(win) = app.get_webview_window("main") { reveal_main(&win); }
                        }

                        "next" => {
                            // The main window steps to the next look of the season (as Quick Controls ▶).
                            let _ = app.emit_to("main", "atmos://quick-action", serde_json::json!({ "type": "nextLook", "dir": 1 }));
                        }

                        "pause" => {
                            // One stop idea: paused (or an old disabled state) resumes; otherwise pause.
                            let now = {
                                let state = app.state::<Mutex<AppSettings>>();
                                let mut s = state.lock().unwrap();
                                if !s.effects_enabled || s.effects_paused {
                                    s.effects_enabled = true;
                                    s.effects_paused = false;
                                } else {
                                    s.effects_paused = true;
                                }
                                (s.effects_enabled, s.effects_paused)
                            };
                            let _ = item_pause.set_checked(now.1);
                            let _ = app.emit("atmos://effects-state", EffectsStatePayload {
                                enabled: now.0,
                                paused: now.1,
                            });
                        }

                        "snowplay" => {
                            // The menu has already flipped the check mark: send that value to the
                            // main window, the only writer of the effects (it reports back with
                            // set_tray_snow_play, so a refused change is put right).
                            let checked = item_snowplay.is_checked().unwrap_or(true);
                            let _ = app.emit_to("main", "atmos://quick-action", serde_json::json!({
                                "type": "effectPatch", "key": "snow", "patch": { "snowCursorPlay": checked }
                            }));
                        }

                        "exit" => {
                            do_cleanup(app);
                            app.exit(0);
                        }

                        update_support::TRAY_ITEM_ID => {
                            // The main window (hidden or not) owns the updater: it installs, or tries again.
                            let _ = app.emit_to("main", update_support::UPDATE_ACTION_EVENT, serde_json::json!({ "type": "go" }));
                        }

                        _ => {}
                    }
                })
                .on_tray_icon_event(|tray, event| {
                    use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
                    // RC8: a single left click opens Skypaw (Windows convention); a double click still does.
                    let open = !TRAY_MENU_ON_LEFT_CLICK && matches!(event,
                        TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. }
                        | TrayIconEvent::DoubleClick { .. });
                    if open {
                        use tauri::Manager;
                        if let Some(win) = tray.app_handle().get_webview_window("main") { reveal_main(&win); }
                    }
                })
                .build(app)?;

            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                // Hide to tray on close instead of quitting.
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    api.prevent_close();
                    let _ = window.hide();
                    use tauri::Manager;
                    if let Some(win) = window.app_handle().get_webview_window("main") { set_webview_visible(&win, false); }
                }
                // TASK 052: a minimized main window is treated like the tray. WebView2 does
                // not hide the page on minimize by itself, so the Effects previews kept
                // animating (measured: ~34 % of one core minimized vs ~19 % in the tray).
                // Only the transitions are acted on (Resized also fires during drags).
                if let tauri::WindowEvent::Resized(_) = event {
                    use std::sync::atomic::Ordering;
                    use tauri::Manager;
                    let minimized = window.is_minimized().unwrap_or(false);
                    let was = MAIN_MINIMIZED.swap(minimized, Ordering::AcqRel);
                    if minimized != was {
                        if let Some(win) = window.app_handle().get_webview_window("main") {
                            if minimized { set_webview_visible(&win, false); }
                            else if window.is_visible().unwrap_or(false) { set_webview_visible(&win, true); }
                        }
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            greet,
            get_monitors,
            apply_to_desktop,
            stop_desktop,
            get_desktop_status,
            start_weather_overlay,
            stop_weather_overlay,
            get_tracked_windows,
            // new tray/lifecycle commands
            get_app_settings,
            get_power_state,
            get_power_debug,
            quit_app,
            show_main_window,
            set_global_effects,
            set_global_pause,
            set_start_with_windows,
            toggle_snow_play_mode,
            set_tray_snow_play,
            sync_overlay_config,
            get_overlay_config,
            get_taskbar_rect,
            get_taskbar_info,
            // Task 037
            get_display_layout,
            set_desktop_wallpaper_id,
            set_snow_input_suspended,
            show_quick_controls,
            hide_quick_controls,
            quick_set_bounds,
            open_main_page,
            // Rain desktop layer
            get_system_wallpaper,
            // RC2: real weather (MET Norway + Nominatim via WinHTTP)
            weather_http::weather_request,
            location::locate_me,
            lab_enabled,
            lab_log,
            lock_screen::lock_screen_support,
            lock_screen::set_lock_screen_image,
            lock_screen::restore_lock_screen,
            // My wallpapers: the user's own pictures (user_wallpapers.rs)
            user_wallpapers::user_wallpapers_dir,
            user_wallpapers::user_wallpaper_new_id,
            user_wallpapers::user_wallpaper_write,
            user_wallpapers::user_wallpaper_read,
            user_wallpapers::user_wallpaper_list,
            user_wallpapers::user_wallpaper_delete,
            user_wallpapers::user_wallpapers_save_index,
            user_wallpapers::user_wallpapers_load_index,
            // In-app updates (update_support.rs; src/components/updateStore.ts)
            update_support::app_install_location,
            update_support::reveal_app_bundle,
            update_support::restart_after_update,
            update_support::set_update_state,
            update_support::get_update_state,
        ])
        .build(tauri::generate_context!())
        .expect("error while running tauri application")
        .run(|app, event| {
            // macOS: clicking the Dock icon while the main window is hidden brings it back.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = event {
                if let Some(win) = app.get_webview_window("main") { reveal_main(&win); }
            }
            #[cfg(not(target_os = "macos"))]
            let _ = (app, event);
        });
}
