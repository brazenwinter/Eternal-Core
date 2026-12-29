//! Core 3.0.0: the stick shortcuts' dial over the game (boards ScStick, ScLeft): a small window in the bottom right of the
//! game's screen, see-through, click-through, never taking focus, drawn by src/eternal/ingame/Dial.tsx
//! (index.html?overlay=core-ingame). Core's main window is behind the game, so the dial has its own window, like the
//! capture toast and the FPS counter. The page in the main window sends the dial's state; this side places the window
//! once when it comes up and passes every state on.
//!
//! Its spot: 56 px from the right and 54 px from the bottom at 1080 lines (the board's), and just above the FPS counter
//! or picture in picture when either sits there.

use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Emitter, Manager};

pub const LABEL: &str = "core-ingame";
const EVENT: &str = "core-ingame-dial";
/// The window at 1080 lines: the board's 560 × 236 panel plus room for its glow and the load ring.
const BOARD_W: f64 = 600.0;
const BOARD_H: f64 = 276.0;
/// The panel's edge from the screen's right and bottom at 1080 lines, less the window's extra room.
const RIGHT: f64 = 56.0 - 20.0;
const BOTTOM: f64 = 54.0 - 20.0;

static LAST: LazyLock<Mutex<Option<serde_json::Value>>> = LazyLock::new(Default::default);
static VISIBLE: AtomicBool = AtomicBool::new(false);
static TOKEN: AtomicU64 = AtomicU64::new(0);

/// What the page asks for when it has just loaded (a state may have gone before it listened).
pub fn last() -> Option<serde_json::Value> { LAST.lock().unwrap_or_else(|e| e.into_inner()).clone() }

/// A new state for the dial. `visible` false fades it out on the page and hides the window just after.
pub fn set(app: &AppHandle, state: serde_json::Value, visible: bool) {
    *LAST.lock().unwrap_or_else(|e| e.into_inner()) = Some(state.clone());
    let token = TOKEN.fetch_add(1, Ordering::AcqRel) + 1;
    if visible && !VISIBLE.swap(true, Ordering::AcqRel) {
        show(app, state);
        return;
    }
    let _ = app.emit_to(LABEL, EVENT, &state);
    if !visible && VISIBLE.load(Ordering::Acquire) {
        // The page's fade (--core-dur-2) runs first; a new show in between keeps the window.
        let app = app.clone();
        std::thread::spawn(move || {
            std::thread::sleep(std::time::Duration::from_millis(260));
            if TOKEN.load(Ordering::Acquire) != token { return; }
            VISIBLE.store(false, Ordering::Release);
            let handle = app.clone();
            let _ = app.run_on_main_thread(move || hide_now(&handle));
        });
    }
}

/// Where the window goes on a screen of `width` × `height` with its top-left at (left, top): bottom right, raised above
/// any of `taken` (other overlays' rectangles: left, top, right, bottom) it would overlap.
pub fn spot((left, top, width, height): (i32, i32, i32, i32), taken: &[(i32, i32, i32, i32)]) -> (i32, i32, i32, i32) {
    let scale = f64::from(height) / 1080.0;
    let (w, h) = ((BOARD_W * scale).round() as i32, (BOARD_H * scale).round() as i32);
    let x = left + width - w - (RIGHT * scale).round() as i32;
    let mut y = top + height - h - (BOTTOM * scale).round() as i32;
    let gap = (12.0 * scale).round() as i32;
    // Each overlay in the way lifts the dial above it (a few passes, in case one lift meets another).
    for _ in 0..3 {
        let mut moved = false;
        for &(l, t, r, b) in taken {
            let overlaps = x < r && x + w > l && y < b && y + h > t;
            if overlaps { y = t - gap - h + (20.0 * scale).round() as i32; moved = true; }
        }
        if !moved { break; }
    }
    (x, y.max(top), w, h)
}

#[cfg(windows)]
fn others() -> Vec<(i32, i32, i32, i32)> {
    use windows_sys::Win32::Foundation::RECT;
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowRect, IsWindowVisible};
    // The FPS counter's window and picture in picture's, when they show.
    let labels = [crate::eternal::perf_overlay::LABEL, "core-pip"];
    let Some(app) = APP.get() else { return Vec::new() };
    labels.iter().filter_map(|label| app.get_webview_window(label)).filter_map(|window| {
        let hwnd = window.hwnd().ok()?;
        unsafe {
            if IsWindowVisible(hwnd.0) == 0 { return None; }
            let mut rect: RECT = std::mem::zeroed();
            (GetWindowRect(hwnd.0, &mut rect) != 0).then_some((rect.left, rect.top, rect.right, rect.bottom))
        }
    }).collect()
}

static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// Core 3.4.0 (tour 2): builds the dial's window once, hidden, while a game first comes up, so the first Home + stick
/// only shows it (building a WebView2 window took the main thread for a moment, mid-game). Once per run of Core.
pub fn warm(app: &AppHandle) {
    static WARMED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if WARMED.swap(true, Ordering::AcqRel) { return; }
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || { let _ = window(&handle); });
}

/// The dial's window, built hidden the first time.
fn window(handle: &AppHandle) -> Option<tauri::WebviewWindow> {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    handle.get_webview_window(LABEL).or_else(|| {
        let mut builder = WebviewWindowBuilder::new(handle, LABEL, WebviewUrl::App("index.html?overlay=core-ingame".into()))
            .title("Core").visible(false).focused(false).focusable(false).decorations(false)
            .transparent(true).resizable(false).skip_taskbar(true).shadow(false)
            .data_directory(crate::paths::get().main_webview().to_path_buf());
        // Windows sharing a WebView2 profile need the same browser options (app_hints.rs).
        if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
            .and_then(|window| window.additional_browser_args.as_deref()) {
            builder = builder.additional_browser_args(args);
        }
        builder.build().map_err(|error| crate::log::warn(&format!("[core:ingame] dial window unavailable ({error})"))).ok()
    })
}

#[cfg(windows)]
fn show(app: &AppHandle, state: serde_json::Value) {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
        HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
    let _ = APP.set(app.clone());
    let started = std::time::Instant::now();
    let bounds = unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(GetForegroundWindow()), &mut info) == 0 {
            VISIBLE.store(false, Ordering::Release);
            return;
        }
        info.rcMonitor
    };
    let screen = (bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
    if screen.2 <= 0 || screen.3 <= 0 { VISIBLE.store(false, Ordering::Release); return; }
    let (x, y, w, h) = spot(screen, &others());
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        let window = window(&handle);
        let Some(window) = window else { VISIBLE.store(false, Ordering::Release); return };
        let _ = window.set_ignore_cursor_events(true);
        // Shown and hidden with Win32, as the FPS counter's window is (perf_overlay.rs): tao's own hide does nothing then.
        let placed = window.hwnd().is_ok_and(|hwnd| unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT) as isize);
            SetWindowPos(hwnd.0, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW) != 0
        });
        if !placed { VISIBLE.store(false, Ordering::Release); return; }
        let _ = window.emit_to(LABEL, EVENT, &state);
        crate::log::info(&format!("[core:ingame] dial shown at {x},{y} ({w}x{h}) in {} ms", started.elapsed().as_millis()));
    });
}
#[cfg(not(windows))]
fn show(_app: &AppHandle, _state: serde_json::Value) { VISIBLE.store(false, Ordering::Release); }

#[cfg(windows)]
fn hide_now(app: &AppHandle) {
    use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
    if VISIBLE.load(Ordering::Acquire) { return; } // shown again meanwhile
    if let Some(window) = app.get_webview_window(LABEL) {
        if let Ok(hwnd) = window.hwnd() { unsafe { ShowWindow(hwnd.0, SW_HIDE); } }
    }
}
#[cfg(not(windows))]
fn hide_now(_app: &AppHandle) {}

#[cfg(test)]
mod tests {
    use super::spot;

    #[test]
    fn sits_in_the_bottom_right_at_the_boards_margins() {
        // 1080p: the panel's right edge 56 px in, its bottom 54 px up (the window has 20 px of room round it).
        let (x, y, w, h) = spot((0, 0, 1920, 1080), &[]);
        assert_eq!((w, h), (600, 276));
        assert_eq!(x + w - 20, 1920 - 56);
        assert_eq!(y + h - 20, 1080 - 54);
        // 4K scales with the screen.
        let (_, _, w4, h4) = spot((0, 0, 3840, 2160), &[]);
        assert_eq!((w4, h4), (1200, 552));
    }

    #[test]
    fn moves_above_an_overlay_in_that_corner() {
        let fps = (1640, 950, 1920, 1080);
        let (x, y, w, h) = spot((0, 0, 1920, 1080), &[fps]);
        assert!(y + h - 20 <= fps.1 - 12 + 1, "the panel ends above the FPS counter");
        assert_eq!(x + w - 20, 1920 - 56);
        // An overlay elsewhere changes nothing.
        assert_eq!(spot((0, 0, 1920, 1080), &[(0, 0, 200, 100)]), spot((0, 0, 1920, 1080), &[]));
    }
}
