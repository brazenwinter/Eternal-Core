//! The performance overlay over a game (Core 1.4.0, T13Overlay; 2.0.0, T15Perf, as Core Legacy's overlay): a
//! see-through, click-through window that never takes focus, drawn in one of six spots on the game's screen while
//! the Performance widget's Select has pinned it, as Aster's notices and button hints are drawn over games
//! (app_hints.rs). It shows over borderless and windowed games; exclusive full screen hides everything that
//! isn't the game.
//!
//! Four levels (FPS only, FPS and graph, FPS/CPU/GPU, Full details) in three looks (Glass, OLED, Transparent)
//! and five colours; the page in the window (src/eternal/perf/Overlay.tsx, Figures.tsx) draws them. Every second this side reads the figures (frame rate from
//! presentmon.rs, CPU/GPU/RAM from Aster's own system monitor, video memory from performance.rs) and
//! sends them to that window.

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};

pub const LABEL: &str = "core-perf-overlay";
const EVENT: &str = "core-perf-overlay";

#[derive(Deserialize, Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
pub struct Options {
    pub on: bool,
    /// "fps" | "graph" | "compact" (FPS, CPU and GPU) | "full"
    pub level: String,
    /// "glass" | "oled" | "transparent"
    pub style: String,
    /// "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right"
    #[serde(default)]
    pub position: String,
    /// "white" | "crimson" | "green" | "yellow" | "purple"
    #[serde(default)]
    pub colour: String,
    /// What Lossless Scaling and OptiScaler do for the game in front ("Frame gen ×2", "FSR 4 · Quality").
    pub lossless: Option<String>,
    pub opti: Option<String>,
}

#[derive(Serialize, Clone, Default)]
#[serde(rename_all = "camelCase")]
struct Frame {
    level: String,
    style: String,
    position: String,
    colour: String,
    fps: Option<f64>,
    /// Core 3.4.0: Lossless Scaling's frames beside the game's ("60 → 120"), and its added delay as a live estimate (about one
    /// real frame held back), for the expanded view only. Never a measurement.
    generated: Option<f64>,
    delay_estimate_ms: Option<f64>,
    low: Option<f64>,
    frame_ms: Option<f64>,
    cpu: Option<f64>,
    gpu: Option<f64>,
    ram: Option<f64>,
    ram_used: Option<u64>,
    ram_total: Option<u64>,
    vram_used: Option<u64>,
    vram_total: Option<u64>,
    /// Core 3.5.0 (drawing 49): the card's temperature in °C, from Aster 1.3's sensor (gpu_sensors.rs); None without one.
    gpu_temp: Option<f64>,
    /// The last minute of frame times (ms), one a second, for the graph.
    history: Vec<f64>,
    lossless: Option<String>,
    opti: Option<String>,
    /// PresentMon isn't set up yet, or its reader didn't start.
    fps_note: Option<String>,
    /// The screen's height against 1080 lines, so the page draws at the board's size on any TV.
    scale: f64,
}

static OPTIONS: LazyLock<Mutex<Options>> = LazyLock::new(|| Mutex::new(Options::default()));
static LOOPING: AtomicBool = AtomicBool::new(false);
static SHOWN: AtomicU64 = AtomicU64::new(0);
/// What Core last did to the window with Win32 (2.5.0): shown over a game or not. Only a change is logged.
static VISIBLE: AtomicBool = AtomicBool::new(false);

pub fn set(app: &AppHandle, options: Options) {
    let on = options.on;
    if let Ok(mut current) = OPTIONS.lock() { *current = options; }
    if on && !LOOPING.swap(true, Ordering::SeqCst) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move { run(app).await; LOOPING.store(false, Ordering::SeqCst); });
        crate::log::info("[core] performance overlay: pinned over games");
    }
    if !on {
        // 2.5.0 (his 2.4.0 tour, "still doesn't turn off"): Off always wins. The hide runs whatever a loop pass still
        // in flight does, and the window is closed, so it can't come back with a frozen figure. The line that proves
        // it ("overlay hidden: visible=false") is written after the hide, from what Windows says.
        hide(app, Hide::Off);
    }
}

/// Core 3.5.0 (drawing 49): the card's temperature, read through Aster 1.3's sensor (one reader kept for the overlay).
#[cfg(windows)]
async fn gpu_temperature() -> Option<f64> {
    tauri::async_runtime::spawn_blocking(|| {
        static SENSOR: std::sync::OnceLock<Mutex<Option<crate::system_monitor::VideoMemory>>> = std::sync::OnceLock::new();
        let mut sensor = SENSOR.get_or_init(|| Mutex::new(crate::system_monitor::VideoMemory::open())).lock().ok()?;
        sensor.as_mut()?.temperature().map(f64::from)
    }).await.ok().flatten()
}
#[cfg(not(windows))]
async fn gpu_temperature() -> Option<f64> { None }

fn options() -> Options { OPTIONS.lock().map(|options| options.clone()).unwrap_or_default() }

async fn run(app: AppHandle) {
    let mut history: Vec<f64> = Vec::new();
    let mut memory = sysinfo::System::new();
    loop {
        let options = options();
        if !options.on { hide(&app, Hide::Off); break; }
        let front = game_in_front(&app);
        let status = crate::eternal::presentmon::status();
        let reading = if status.ready { crate::eternal::presentmon::reading() } else { None };
        if let Some(reading) = &reading { history.push(reading.frame_ms); }
        if history.len() > 60 { history.drain(..history.len() - 60); }
        match front {
            Some((hwnd, exe)) => {
                let glance = crate::system_monitor::system_monitor_glance().await.ok()
                    .and_then(|glance| serde_json::to_value(glance).ok());
                let number = |key: &str| glance.as_ref().and_then(|value| value.get(key)).and_then(|value| value.as_f64());
                memory.refresh_memory();
                let vram = crate::eternal::performance::video_memory();
                let gpu_temp = gpu_temperature().await;
                let frame = Frame {
                    level: options.level.clone(), style: options.style.clone(),
                    position: options.position.clone(), colour: options.colour.clone(),
                    fps: reading.as_ref().map(|r| r.fps), low: reading.as_ref().map(|r| r.low), frame_ms: reading.as_ref().map(|r| r.frame_ms),
                    generated: reading.as_ref().and_then(|r| r.generated),
                    delay_estimate_ms: reading.as_ref().filter(|r| r.generated.is_some() && r.fps > 0.0).map(|r| (1000.0 / r.fps).round()),
                    cpu: number("cpu"), gpu: number("gpu"), ram: number("memory"),
                    ram_used: Some(memory.used_memory()).filter(|used| *used > 0), ram_total: Some(memory.total_memory()).filter(|total| *total > 0),
                    vram_used: vram.used, vram_total: vram.total, gpu_temp,
                    history: history.clone(),
                    lossless: options.lossless.clone(), opti: options.opti.clone(),
                    // 2.1.0 (Vonn's 2.0.0 tour): the approval note is the widget's business, never over a game.
                    fps_note: None,
                    scale: 1.0,
                };
                show(&app, hwnd, &exe, &options.level, &options.position, frame);
            }
            // 2.5.0: Core, the Control Center, another app or nothing in front: hidden within this second.
            None => hide(&app, Hide::NotOverGame),
        }
        tokio::time::sleep(Duration::from_millis(1000)).await;
    }
}

/// The window in front, when it's a game's (not Core's, not the desktop's).
///
/// 2.1.0 (Vonn's 2.0.0 tour: the FPS pill came up over Rockstar's launcher during Warp, and over Stremio): only a
/// game Core launched, never an app, never a launcher or helper of the launch (Rockstar's, EA's, an anti-cheat
/// starter), never while Warp still covers the launch, and only once that game's own window is drawing (its
/// PresentMon frames when the capture runs, otherwise its window is the one Warp handed over). A window that merely
/// presents frames (a video player) no longer counts.
#[cfg(windows)]
fn game_in_front(app: &AppHandle) -> Option<(isize, String)> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let hwnd = unsafe { GetForegroundWindow() };
    if hwnd.is_null() { return None; }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
    if pid == 0 || pid == std::process::id() || crate::eternal::resume::parked_pid(pid) { return None; } // 2.1.0: not over a suspended game
    if crate::launch_curtain::covering_main() { return None; }
    let id = crate::launcher::window_game_id(pid)?;
    let exe = crate::launcher::exe_of(pid)?;
    let file = crate::launcher::file_name(&exe).to_ascii_lowercase();
    if crate::launch_curtain::auxiliary(&file) || crate::launch_curtain::launcher_image(&exe)
        || crate::eternal::warp_launchers::known(std::path::Path::new(&exe)).is_some() { return None; }
    let is_app = app.state::<crate::store::AppState>().cache.lock().map(|cache| cache.library.iter()
        .any(|game| game.id == id && game.is_app())).unwrap_or(true);
    if is_app { return None; }
    if crate::eternal::presentmon::status().running && !crate::eternal::presentmon::presenting(pid) { return None; }
    Some((hwnd as isize, file))
}
#[cfg(not(windows))]
fn game_in_front(_app: &AppHandle) -> Option<(isize, String)> { None }

#[cfg(windows)]
fn show(app: &AppHandle, front: isize, exe: &str, level: &str, position: &str, mut frame: Frame) {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
        HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
    let bounds = unsafe {
        let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
        if GetMonitorInfoW(MonitorFromWindow(front as _, MONITOR_DEFAULTTONEAREST), &mut info) == 0 { return; }
        info.rcMonitor
    };
    let (width, height) = (bounds.right - bounds.left, bounds.bottom - bounds.top);
    if height <= 0 || width <= 0 { return; }
    frame.scale = f64::from(height) / 1080.0;
    // Room for the level (board pixels at 1080p, scaled to the screen) in its spot; the rest of the window is
    // see-through and lets the pointer through. The page anchors the figures to the same corner.
    let (board_w, board_h) = match level { "full" => (420.0, 440.0), "graph" | "compact" => (340.0, 180.0), _ => (280.0, 130.0) };
    let (w, h) = (((board_w * frame.scale) as i32).min(width), ((board_h * frame.scale) as i32).min(height));
    let (x, y) = place(position, (bounds.left, bounds.top, width, height), (w, h));
    // 3.3.0 (his 3.2.0 tour, "FPS overlay too low"): 2.5.0 pushed the top spots 112 px down for Core's clock bar, but the
    // overlay hides whenever Core or the Control Center is in front (his log: "overlay hidden" at every open), so the
    // bar and the figures are never on screen together. Only a small inset for the TV's edge stays.
    let y = y + if position.starts_with("bottom") { 0 } else { tv_edge(frame.scale) };
    let shown = SHOWN.fetch_add(1, Ordering::Relaxed) + 1;
    let handle = app.clone();
    let exe = exe.to_string();
    let _ = app.run_on_main_thread(move || {
        if SHOWN.load(Ordering::Relaxed) != shown { return; }
        // 2.3.0 (his 2.2.0 tour, "fps never turns off"): a loop pass that read the options before Off can arrive after
        // Off's hide; read them again here so it never shows the overlay once more. 2.5.0: and make sure it's hidden,
        // since this pass may have stolen Off's turn (SHOWN) before Off's own hide ran.
        if !options().on { hide_now(&handle, Hide::Off); return; }
        let window = handle.get_webview_window(LABEL).or_else(|| {
            let mut builder = WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("index.html?overlay=core-perf".into()))
                .title("Core").visible(false).focused(false).focusable(false).decorations(false)
                .transparent(true).resizable(false).skip_taskbar(true).shadow(false)
                .data_directory(crate::paths::get().main_webview().to_path_buf());
            // Windows sharing a WebView2 profile need the same browser options (app_hints.rs).
            if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                .and_then(|window| window.additional_browser_args.as_deref()) {
                builder = builder.additional_browser_args(args);
            }
            builder.build().map_err(|error| crate::log::warn(&format!("[core] performance overlay: window unavailable ({error})"))).ok()
        });
        let Some(window) = window else { return };
        let _ = window.set_ignore_cursor_events(true);
        // Shown with Win32, and (2.5.0) hidden with Win32 too (hide_now): tao never learns the window is visible, so
        // its own hide() was a no-op, which is why the overlay never went away in 2.4.0.
        let placed = window.hwnd().is_ok_and(|hwnd| unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT) as isize);
            SetWindowPos(hwnd.0, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW) != 0
        });
        if !placed { return; }
        if !VISIBLE.swap(true, Ordering::SeqCst) { crate::log::info(&format!("[core:overlay] shown over {exe}")); }
        let _ = window.emit_to(LABEL, EVENT, frame);
    });
}
#[cfg(not(windows))]
fn show(_app: &AppHandle, _front: isize, _exe: &str, _level: &str, _position: &str, _frame: Frame) {}

#[cfg_attr(not(windows), allow(dead_code))]
/// How far the top spots sit in from the screen's top edge, for a TV's overscan: 16 px at 1080 lines, scaled to the
/// screen (the page adds its own 1.5em margin inside the window). 3.3.0: no longer the clock bar's 112 px.
fn tv_edge(scale: f64) -> i32 { (16.0 * scale).round() as i32 }

#[cfg_attr(not(windows), allow(dead_code))]
/// The window's top-left corner for one of the six spots, flush with the screen's edges (the page keeps its margin).
fn place(position: &str, (left, top, width, height): (i32, i32, i32, i32), (w, h): (i32, i32)) -> (i32, i32) {
    let x = match position {
        "top-left" | "bottom-left" => left,
        "top-center" | "bottom-center" => left + (width - w) / 2,
        _ => left + width - w,
    };
    let y = if position.starts_with("bottom") { top + height - h } else { top };
    (x, y)
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Hide {
    /// The overlay is Off: hide whatever else is in flight, then close the window.
    Off,
    /// On, but no game of Core's is in front (Core, the Control Center, another app).
    NotOverGame,
}

fn hide(app: &AppHandle, why: Hide) {
    let shown = SHOWN.fetch_add(1, Ordering::Relaxed) + 1;
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        // 2.5.0: Off ignores the token. In 2.4.0 a show still in flight bumped it after Off's hide was queued, the hide
        // was skipped, and the show then returned because Off was set: neither ran.
        if must_skip(why, SHOWN.load(Ordering::Relaxed), shown) { return; }
        hide_now(&handle, why);
    });
}

/// A queued hide gives way to a newer show or hide, except Off, which always runs.
fn must_skip(why: Hide, current: u64, mine: u64) -> bool { why != Hide::Off && current != mine }

/// On the main thread: hide the window the same way it was shown (Win32), log what Windows then says, and on Off
/// close it.
fn hide_now(app: &AppHandle, why: Hide) {
    let Some(window) = app.get_webview_window(LABEL) else {
        if why == Hide::Off && VISIBLE.swap(false, Ordering::SeqCst) {
            crate::log::info("[core:overlay] overlay hidden: visible=false (off, no window)");
        }
        return;
    };
    let was = VISIBLE.swap(false, Ordering::SeqCst);
    let visible = hide_window(&window);
    if was || why == Hide::Off || visible {
        let reason = match why { Hide::Off => "off, window closed", Hide::NotOverGame => "no game in front" };
        crate::log::info(&format!("[core:overlay] overlay hidden: visible={visible} ({reason})"));
    }
    if why == Hide::Off { let _ = window.destroy(); }
}

/// SW_HIDE on the window's own handle; answers whether Windows still calls it visible afterwards.
#[cfg(windows)]
fn hide_window(window: &tauri::WebviewWindow) -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsWindowVisible, ShowWindow, SW_HIDE};
    window.hwnd().is_ok_and(|hwnd| unsafe {
        ShowWindow(hwnd.0, SW_HIDE);
        IsWindowVisible(hwnd.0) != 0
    })
}
#[cfg(not(windows))]
fn hide_window(window: &tauri::WebviewWindow) -> bool { let _ = window.hide(); false }

#[cfg(test)]
mod tests {
    #[test]
    fn six_spots() {
        let screen = (0, 0, 1920, 1080);
        assert_eq!(super::place("top-left", screen, (300, 100)), (0, 0));
        assert_eq!(super::place("top-center", screen, (300, 100)), (810, 0));
        assert_eq!(super::place("top-right", screen, (300, 100)), (1620, 0));
        assert_eq!(super::place("bottom-left", screen, (300, 100)), (0, 980));
        assert_eq!(super::place("bottom-center", screen, (300, 100)), (810, 980));
        assert_eq!(super::place("", screen, (300, 100)), (1620, 0));
    }

    #[test]
    fn top_spots_keep_only_a_tv_edge() {
        // 3.3.0 (I1): the clock bar is never on screen with the overlay, so no 112 px drop; a small TV edge only.
        assert_eq!(super::tv_edge(1.0), 16);
        assert_eq!(super::tv_edge(2.0), 32);
        assert_eq!(super::tv_edge(720.0 / 1080.0), 11);
        assert!(super::tv_edge(1.0) < 40);
    }

    #[test]
    fn off_always_hides() {
        use super::{must_skip, Hide};
        // A newer show bumped the token after Off's hide was queued: Off still runs.
        assert!(!must_skip(Hide::Off, 9, 8));
        // A plain "no game in front" hide gives way to a newer show.
        assert!(must_skip(Hide::NotOverGame, 9, 8));
        assert!(!must_skip(Hide::NotOverGame, 8, 8));
    }
}
