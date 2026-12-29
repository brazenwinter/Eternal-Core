//! Core 3.3.0 (S3, boards Tour32Dock, DockLooks, DockBoth): the dock, a quiet page on the monitor under the TV. Home's clock
//! and Quick Resume, a game's frame rate and party, what's on in Stremio, a song's art and lyrics, then a dim clock and
//! black when nothing happens. The main window feeds it (src/eternal/screens/dock/feed.ts); this file owns the window and
//! the frame-cost gate.
//!
//! The gate (his rule for the dock beside a running game): the dock stays off beside a game until a 60 second check on his
//! PC shows it costs the game under 1% of its frame time. The check reads PresentMon's frame times for the game in front:
//! 30 seconds with the dock hidden, 30 with it shown. The result is kept in Core's own folder (temp file and rename, the
//! previous copy kept), logged as `[core:dock]` and goes in the tour report. Without the monitor nothing here runs.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

pub const LABEL: &str = "core-dock";
/// Under this share of the game's frame time, the dock may stay on beside a game.
pub const LIMIT_PERCENT: f64 = 1.0;
const HALF: Duration = Duration::from_secs(30);

static VISIBLE: AtomicBool = AtomicBool::new(false);
static MEASURING: AtomicBool = AtomicBool::new(false);
/// Core 3.3.0 (review): the screen the dock should be on (Windows' name for it), while it should show at all.
static WANTED: Mutex<Option<String>> = Mutex::new(None);
/// Windows moved the dock off its screen (the monitor unplugged or renumbered) and it was hidden at once.
static ASIDE: AtomicBool = AtomicBool::new(false);
/// Core 3.5.0 (his 3.4.0 tour 3, board T34Dock): why the monitor can't take a controller now, as the main window last said
/// ("dockOff", "twoScreens"); empty when it can. control/screens.rs reads it before moving one, so a controller never lands on
/// a screen that won't answer it: it stays on the TV and Core says why.
static REFUSAL: Mutex<String> = Mutex::new(String::new());
/// Core 3.5.0 (T34Dock): a film opened on the monitor takes a controller there (its pause and time line, dock_pad.rs).
static FILM: AtomicBool = AtomicBool::new(false);
fn wanted() -> std::sync::MutexGuard<'static, Option<String>> { WANTED.lock().unwrap_or_else(|error| error.into_inner()) }

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gate {
    /// The check ran and the dock cost under 1%.
    pub passed: bool,
    /// The measured cost, in percent of the game's frame time (negative: within noise, faster with the dock).
    pub cost: Option<f64>,
    pub frame_ms_off: Option<f64>,
    pub frame_ms_on: Option<f64>,
    pub fps_off: Option<f64>,
    pub fps_on: Option<f64>,
    /// The game it was measured beside (its program name).
    pub game: Option<String>,
    /// Seconds since 1970.
    pub at: Option<u64>,
}

/// Pure: the dock's cost from the game's average frame time without it and with it, in percent.
pub fn cost(off_ms: f64, on_ms: f64) -> Option<f64> {
    (off_ms.is_finite() && on_ms.is_finite() && off_ms > 0.0 && on_ms > 0.0).then(|| (on_ms - off_ms) / off_ms * 100.0)
}

/// Pure: whether a measured cost lets the dock stay on beside games.
pub fn passes(cost: Option<f64>) -> bool { cost.is_some_and(|cost| cost < LIMIT_PERCENT) }

/// Pure: the mean of the samples, once there are enough of them (a game that stopped drawing halfway isn't measured).
pub fn mean(samples: &[f64], at_least: usize) -> Option<f64> {
    let good: Vec<f64> = samples.iter().copied().filter(|value| value.is_finite() && *value > 0.0).collect();
    (good.len() >= at_least).then(|| good.iter().sum::<f64>() / good.len() as f64)
}

fn gate_path() -> Option<PathBuf> { super::core_folders::root().map(|root| root.join("dock-gate.json")) }

pub fn gate() -> Gate {
    gate_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

pub fn gate_passed() -> bool { gate().passed }

/// Core 3.4.0 (dock_pad.rs): whether the dock is on the monitor now, so a controller moved there drives it.
pub fn visible() -> bool { VISIBLE.load(Ordering::Relaxed) }

/// Kept like Core's other own files: temp file, rename, the previous copy beside it; never in OneDrive.
fn save_gate(gate: &Gate) -> Result<(), String> {
    let path = gate_path().ok_or("Core's folder isn't there")?;
    if super::core_folders::is_onedrive(&path) { return Err("Core's folder is in OneDrive".into()); }
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    let text = serde_json::to_vec_pretty(gate).map_err(|error| error.to_string())?;
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    if path.is_file() { let _ = std::fs::copy(&path, path.with_extension("json.previous")); }
    std::fs::rename(&temp, &path).map_err(|error| error.to_string())
}

/// What the tour report says about the dock.
pub fn report() -> serde_json::Value {
    let gate = gate();
    serde_json::json!({
        "dockShown": VISIBLE.load(Ordering::Relaxed),
        "dockBesideGames": if gate.passed { "allowed" } else if gate.cost.is_some() { "off: the check measured too much" } else { "off until the 60 s check runs" },
        "dockCostPercent": gate.cost.map(|cost| (cost * 100.0).round() / 100.0),
        "dockMeasuredBeside": gate.game,
        "dockFps": gate.fps_off.zip(gate.fps_on).map(|(off, on)| format!("{off:.1} without, {on:.1} with")),
    })
}

/// Pure: the refusal word as kept (anything unknown counts as none, so a controller is never refused by a typo).
pub fn refusal_word(why: &str) -> Option<&'static str> {
    match why { "dockOff" => Some("dockOff"), "twoScreens" => Some("twoScreens"), _ => None }
}

/// Why the monitor can't take a controller now, if it can't (control/screens.rs).
pub fn refusal() -> Option<&'static str> { refusal_word(&REFUSAL.lock().unwrap_or_else(|error| error.into_inner())) }

/// A film opened on the monitor takes a controller's presses there (dock_pad.rs).
pub fn film_takes() -> bool { FILM.load(Ordering::Relaxed) }

/// Pure: whether the dock may show. Beside a game only once the gate passed, while the check itself runs, or (3.5.0, tour 3)
/// while a controller is on the monitor: it answers that controller at once, and the check still says what it costs later.
pub fn may_show(lower: bool, beside_game: bool, gate_passed: bool, measuring: bool, hands: bool) -> bool {
    lower && (!beside_game || gate_passed || measuring || hands)
}

/// Shows the dock on the lower screen, or hides it. Beside a game it shows only once the gate passed (or while the check
/// itself runs, or a controller is there). Answers whether it shows.
pub fn set_shown(app: &AppHandle, show: bool, beside_game: bool) -> bool {
    let lower = if show { super::two_screens::layout(app).lower } else { None };
    let allowed = may_show(lower.is_some(), beside_game, gate_passed(), MEASURING.load(Ordering::Relaxed), super::control::screens::any_on_monitor());
    match lower.filter(|_| allowed) {
        Some(screen) => { *wanted() = Some(screen.device.clone()); place(app, screen); true }
        None => { hide(app); false }
    }
}

#[cfg(windows)]
fn place(app: &AppHandle, screen: super::screen_choice::Screen) {
    use tauri::{WebviewUrl, WebviewWindowBuilder};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, HWND_NOTOPMOST,
        SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW};
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if wanted().is_none() { return; } // hidden again before this ran
        let window = handle.get_webview_window(LABEL).or_else(|| {
            let mut builder = WebviewWindowBuilder::new(&handle, LABEL, WebviewUrl::App("index.html?overlay=core-dock".into()))
                .title("Core dock").visible(false).focused(false).focusable(false).decorations(false)
                .resizable(false).skip_taskbar(true).shadow(false).background_color(tauri::window::Color(0, 0, 0, 255))
                .data_directory(crate::paths::get().main_webview().to_path_buf());
            // Windows sharing a WebView2 profile need the same browser options (app_hints.rs).
            if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                .and_then(|window| window.additional_browser_args.as_deref()) {
                builder = builder.additional_browser_args(args);
            }
            let window = builder.build().map_err(|error| crate::log::warn(&format!("[core:dock] window unavailable ({error})"))).ok()?;
            // Core 3.3.0 (review): when the monitor goes, Windows moves its windows onto the TV, over the game. The dock hides in
            // that same moment, not when the watch has made sure four seconds later (which also brings it back).
            let watched = window.clone();
            window.on_window_event(move |event| {
                if !matches!(event, tauri::WindowEvent::Moved(_)) { return; }
                let Ok(hwnd) = watched.hwnd() else { return };
                if wanted().as_deref().is_some_and(|device| on_device(hwnd.0 as isize).is_none_or(|now| now.eq_ignore_ascii_case(device))) { return; }
                ASIDE.store(true, Ordering::Release);
                unsafe { windows_sys::Win32::UI::WindowsAndMessaging::ShowWindow(hwnd.0, windows_sys::Win32::UI::WindowsAndMessaging::SW_HIDE) };
            });
            Some(window)
        });
        let Some(window) = window else { return };
        // Never takes the focus from the TV: the game or Core there keeps the controller and the keyboard.
        let placed = window.hwnd().is_ok_and(|hwnd| unsafe {
            let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
            SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW) as isize);
            let set = |flags| SetWindowPos(hwnd.0, HWND_NOTOPMOST, screen.x, screen.y, screen.width as i32, screen.height as i32, SWP_NOACTIVATE | flags) != 0;
            // Placed first and shown once there. The second call is the size: coming from a TV with another scale, the window
            // answers its new scale by resizing itself, and would fill only part of the monitor.
            set(0);
            ASIDE.store(false, Ordering::Release);
            set(SWP_SHOWWINDOW)
        });
        if placed && !VISIBLE.swap(true, Ordering::SeqCst) {
            crate::log::info(&format!("[core:dock] shown on {} ({}x{})", screen.name, screen.width, screen.height));
            let _ = handle.emit_to("main", "core-dock", serde_json::json!({ "shown": true }));
        }
    });
}
#[cfg(not(windows))]
fn place(_app: &AppHandle, _screen: super::screen_choice::Screen) {}

/// Windows' name for the screen a window is on.
#[cfg(windows)]
fn on_device(hwnd: isize) -> Option<String> {
    use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITORINFOEXW, MONITOR_DEFAULTTONEAREST};
    let mut info = MONITORINFOEXW::default();
    info.monitorInfo.cbSize = std::mem::size_of::<MONITORINFOEXW>() as u32;
    if unsafe { GetMonitorInfoW(MonitorFromWindow(hwnd as _, MONITOR_DEFAULTTONEAREST), (&mut info as *mut MONITORINFOEXW).cast::<MONITORINFO>()) } == 0 { return None; }
    let end = info.szDevice.iter().position(|unit| *unit == 0).unwrap_or(info.szDevice.len());
    Some(String::from_utf16_lossy(&info.szDevice[..end]))
}

/// The watch's look while the monitor is on (two_screens.rs): a dock Windows had moved away goes back to its screen.
pub fn back_in_place(app: &AppHandle, screen: &super::screen_choice::Screen) {
    if ASIDE.load(Ordering::Acquire) { follow(app, screen); }
}

/// The dock on this screen as it is now, if it should show.
fn follow(app: &AppHandle, screen: &super::screen_choice::Screen) {
    {
        let mut wanted = wanted();
        if wanted.is_none() { return; }
        *wanted = Some(screen.device.clone());
    }
    place(app, screen.clone());
}

pub fn hide(app: &AppHandle) {
    *wanted() = None;
    let handle = app.clone();
    let _ = app.run_on_main_thread(move || {
        if wanted().is_some() { return; } // shown again before this ran
        let Some(window) = handle.get_webview_window(LABEL) else { VISIBLE.store(false, Ordering::SeqCst); return };
        #[cfg(windows)]
        {
            use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            if let Ok(hwnd) = window.hwnd() { unsafe { ShowWindow(hwnd.0, SW_HIDE) }; }
        }
        #[cfg(not(windows))]
        let _ = window;
        if VISIBLE.swap(false, Ordering::SeqCst) {
            crate::log::info("[core:dock] hidden");
            let _ = handle.emit_to("main", "core-dock", serde_json::json!({ "shown": false }));
        }
    });
}

static LAST_ERROR: Mutex<Option<String>> = Mutex::new(None);

/// The 60 second check, beside the game in front. Blocking: run it off the main thread.
fn measure(app: &AppHandle) -> Result<Gate, String> {
    if super::two_screens::layout(app).lower.is_none() { return Err("The monitor isn't on".into()); }
    // 3.5.0 (tour 3): the check hides the dock for 30 seconds, so it waits while a controller works it.
    if super::control::screens::any_on_monitor() { return Err("A controller is on the monitor. Bring it back with Home, then run the check".into()); }
    let first = super::presentmon::reading().filter(|reading| reading.pid != std::process::id())
        .ok_or("No game is drawing frames now. Start a game, then run the check")?;
    if MEASURING.swap(true, Ordering::SeqCst) { return Err("The check is already running".into()); }
    let game = first.app.clone();
    crate::log::info(&format!("[core:dock] frame-cost check beside {game}: 30 s without the dock, then 30 s with it"));
    let sample = |count: u64| -> (Vec<f64>, Vec<f64>) {
        let (mut frames, mut fps) = (Vec::new(), Vec::new());
        for _ in 0..count {
            std::thread::sleep(Duration::from_secs(1));
            if let Some(reading) = super::presentmon::reading().filter(|reading| reading.pid == first.pid) {
                frames.push(reading.frame_ms);
                fps.push(reading.fps);
            }
        }
        (frames, fps)
    };
    hide(app);
    std::thread::sleep(Duration::from_secs(2)); // the game's frame times settle without the dock
    let (off_frames, off_fps) = sample(HALF.as_secs());
    let shown = set_shown(app, true, true);
    std::thread::sleep(Duration::from_secs(2));
    let (on_frames, on_fps) = if shown { sample(HALF.as_secs()) } else { Default::default() };
    MEASURING.store(false, Ordering::SeqCst);
    // Core 3.3.0 (review): the second half only counts with the dock really there; else "no cost" would let it stay beside games.
    if !shown || !VISIBLE.load(Ordering::SeqCst) || ASIDE.load(Ordering::Acquire) {
        crate::log::warn(&format!("[core:dock] frame-cost check beside {game}: the dock didn't stay on the monitor; nothing was measured"));
        if !gate_passed() { hide(app); }
        return Err("The dock didn't stay on the monitor, so nothing was measured".into());
    }
    let (off, on) = (mean(&off_frames, 20), mean(&on_frames, 20));
    let measured = off.zip(on).and_then(|(off, on)| cost(off, on));
    let gate = Gate {
        passed: passes(measured), cost: measured, frame_ms_off: off, frame_ms_on: on, fps_off: mean(&off_fps, 20), fps_on: mean(&on_fps, 20),
        game: Some(game.clone()), at: SystemTime::now().duration_since(UNIX_EPOCH).ok().map(|d| d.as_secs()),
    };
    match measured {
        Some(value) => crate::log::info(&format!("[core:dock] frame-cost check beside {game}: {:.2} ms without, {:.2} ms with, cost {value:.2}% ({})",
            off.unwrap_or_default(), on.unwrap_or_default(), if gate.passed { "under 1%: the dock stays on beside games" } else { "1% or more: the dock stays off beside games" })),
        None => crate::log::warn(&format!("[core:dock] frame-cost check beside {game}: the game didn't draw steadily enough to measure; the dock stays off beside games")),
    }
    if !gate.passed && !super::control::screens::any_on_monitor() { hide(app); }
    save_gate(&gate).map_err(|error| { crate::log::warn(&format!("[core:dock] the check's result wasn't saved: {error}")); error })?;
    let _ = app.emit_to("main", "core-dock-gate", &gate);
    Ok(gate)
}

/// Shows or hides the dock. `besideGame`: a game runs on the TV (the gate decides then). 3.5.0: `why`, why the monitor can't
/// take a controller now ("" when it can); `film`, a film opened on the monitor takes one.
#[tauri::command]
pub async fn core_dock_show(app: AppHandle, show: bool, beside_game: bool, why: Option<String>, film: Option<bool>) -> Result<bool, String> {
    if let Some(why) = why {
        let mut kept = REFUSAL.lock().unwrap_or_else(|error| error.into_inner());
        if *kept != why { crate::log::info(&format!("[core:dock] the monitor {}", match refusal_word(&why) { Some(word) => format!("can't take a controller now ({word})"), None => "can take a controller".into() })); }
        *kept = why;
    }
    if let Some(film) = film { FILM.store(film, Ordering::Relaxed); }
    tauri::async_runtime::spawn_blocking(move || set_shown(&app, show, beside_game)).await.map_err(|error| error.to_string())
}

/// The gate as it stands (Settings and the Screens card).
#[tauri::command]
pub async fn core_dock_gate() -> Gate { gate() }

/// Runs the 60 second frame-cost check beside the game in front.
#[tauri::command]
pub async fn core_dock_measure(app: AppHandle) -> Result<Gate, String> {
    let result = tauri::async_runtime::spawn_blocking(move || measure(&app)).await.map_err(|error| error.to_string())?;
    if let Err(error) = &result { *LAST_ERROR.lock().unwrap_or_else(|e| e.into_inner()) = Some(error.clone()); }
    result
}

/// The monitor went away: the dock goes with it (two_screens.rs's watch). Core 3.3.0 (review): or it is somewhere
/// else on the desktop now (the TV's resolution changed, the main screen swapped, Windows renumbered): it follows.
pub fn monitor_changed(app: &AppHandle, here: bool) {
    if !here { return hide(app); }
    if let Some(screen) = super::two_screens::last().and_then(|layout| layout.lower) { follow(app, &screen); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_cost_is_the_share_of_frame_time() {
        assert_eq!(cost(10.0, 10.05).map(|c| (c * 100.0).round() / 100.0), Some(0.5));
        assert_eq!(cost(0.0, 10.0), None);
        assert!(passes(cost(8.33, 8.36)));
        assert!(!passes(cost(8.33, 8.50)));
        assert!(passes(cost(8.33, 8.30))); // faster with the dock: noise, passes
        assert!(!passes(None));
    }

    #[test]
    fn a_controller_shows_the_dock_beside_a_game_before_the_check() {
        assert!(!may_show(true, true, false, false, false), "beside a game the gate decides");
        assert!(may_show(true, true, false, false, true), "a controller there shows it at once");
        assert!(!may_show(false, true, true, true, true), "never without the monitor");
        assert!(may_show(true, false, false, false, false));
    }

    #[test]
    fn only_known_refusals_keep_a_controller_on_the_tv() {
        assert_eq!(refusal_word("dockOff"), Some("dockOff"));
        assert_eq!(refusal_word("twoScreens"), Some("twoScreens"));
        assert_eq!(refusal_word(""), None);
        assert_eq!(refusal_word("something else"), None);
    }

    #[test]
    fn a_game_that_stopped_drawing_isnt_measured() {
        assert_eq!(mean(&[8.0, 8.0, 8.0], 2), Some(8.0));
        assert_eq!(mean(&[8.0, 0.0, f64::NAN], 2), None);
    }

    #[test]
    fn the_gate_round_trips() {
        let gate = Gate { passed: true, cost: Some(0.4), game: Some("game.exe".into()), ..Default::default() };
        let text = serde_json::to_string(&gate).unwrap();
        assert!(text.contains("\"passed\":true"));
        assert_eq!(serde_json::from_str::<Gate>(&text).unwrap(), gate);
    }
}
