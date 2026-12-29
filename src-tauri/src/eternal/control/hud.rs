//! Core Control's small windows over a game (Core 3.0.0): Jarvis's panel while Select is held (board M3Jarvis), the radial menu
//! (M3Radial) and a button set's name (M3Sets). Core's main window sits behind the game, so these are their own see-through,
//! click-through windows that never take focus, like the performance overlay and the mic badge (perf_overlay.rs, mic.rs).
//! Exclusive full screen hides them, as it hides every overlay; Jarvis still listens and answers aloud.
//!
//! - `core-hud-jarvis` (index.html?overlay=core-hud&role=jarvis): top left, always, clear of the clock, Core's notes and the
//!   stick shortcuts. The main window's voice panel tells Rust what it shows (`control_hud_jarvis`), and the window mirrors it.
//! - `core-hud-pad` (role=pad): the radial menu at the bottom right (like the stick shortcuts, and only one of the two opens), or
//!   a set's or a pick's name under the clock for two seconds, red like Core's other notes.
//!
//! Nothing runs in the windows but drawing what they're sent (the settings-safety rule: no background jobs in overlay windows).

use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::AppHandle;

pub const JARVIS: &str = "core-hud-jarvis";
pub const PAD: &str = "core-hud-pad";
const EVENT: &str = "core-hud";

/// A trackpad tick: this long, this strong (light, strong).
pub const TICK: Duration = Duration::from_millis(16);
pub fn tick_strength(level: u8) -> (u16, u16) { if level >= 2 { (26_000, 26_000) } else { (12_000, 12_000) } }

/// How long a set's or a pick's name shows.
pub const NOTE: Duration = Duration::from_secs(2);

#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct RadialView { pub picks: Vec<(String, String)>, pub under: Option<usize> }

/// What the pad window shows.
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PadView { pub radial: Option<RadialView>, pub note: Option<String> }

/// What Jarvis's panel shows (the voice panel's own words, M3Jarvis).
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct JarvisView {
    /// idle (hidden), listening, thinking, answer, command, muted, trouble.
    pub phase: String,
    pub words: String,
    pub answer: String,
    pub note: Option<String>,
    /// home when home answers.
    pub from: Option<String>,
    /// 3.2.0 (M32Natural): the follow-up's ring: when the mic opened (epoch ms; 0 while it opens), None without one.
    pub ring_at: Option<u64>,
    /// 3.2.0: he answered (the ring bursts).
    pub burst: bool,
    /// Core 3.2.0 (M32Party, M32Reply): the party line under him, the card as friends hear him again, or a spoken reply waiting
    /// for Home then A (src/eternal/party/hudView.ts). Only drawn, never acted on, here.
    pub extra: Option<serde_json::Value>,
}

/// Core 3.2.0: the window's size for what it carries (board pixels at 1080p): the panel, the panel with the party line under it,
/// a spoken reply, or the "Friends can hear you" card.
pub fn jarvis_size(view: &JarvisView) -> (f64, f64) {
    match view.extra.as_ref().and_then(|extra| extra.get("kind")).and_then(|kind| kind.as_str()) {
        Some("party") => (932.0, 264.0),
        Some("reply") => (812.0, 214.0),
        Some("back") => (592.0, 144.0),
        _ => (600.0, 168.0),
    }
}

/// One loop's wishes from every player (mod.rs gathers them).
#[derive(Clone, Debug, Default, PartialEq)]
pub struct Frame { pub radial: Option<RadialView>, pub note: Option<String> }

impl Frame {
    pub fn take(&mut self, extra: &super::engine::Extra) {
        if self.radial.is_none() {
            if let Some((picks, under)) = &extra.radial { self.radial = Some(RadialView { picks: picks.clone(), under: *under }); }
        }
        if let Some(name) = extra.set_changed.as_ref().or(extra.picked.as_ref()) { self.note = Some(name.clone()); }
    }
}

/// The pad window's state across loops: sends only changes.
#[derive(Default)]
pub struct PadHud { shown: PadView, note_at: Option<Instant> }

impl PadHud {
    pub fn show(&mut self, app: &AppHandle, frame: Frame, now: Instant) {
        let mut next = PadView { radial: frame.radial, note: self.shown.note.clone() };
        if let Some(note) = frame.note {
            crate::log::info(&format!("[core:control] over the game: {note}"));
            next.note = Some(note);
            self.note_at = Some(now);
        }
        if self.note_at.is_some_and(|at| now.saturating_duration_since(at) >= NOTE) { next.note = None; self.note_at = None; }
        if next == self.shown { return; }
        if next.radial.is_some() != self.shown.radial.is_some() {
            crate::log::info(&format!("[core:trackpad] radial menu {}", if next.radial.is_some() { "open" } else { "closed" }));
        }
        self.shown = next.clone();
        let (role, size) = if next.radial.is_some() { (Spot::BottomRight, (440.0, 500.0)) } else { (Spot::UnderClock, (420.0, 72.0)) };
        set_last(PAD, serde_json::to_value(&next).unwrap_or_default());
        if next.radial.is_none() && next.note.is_none() { platform::hide(app, PAD); } else { platform::show(app, PAD, role, size, serde_json::to_value(&next).unwrap_or_default()); }
    }
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Spot { TopLeft, UnderClock, BottomRight }

/// A window's place on the game's screen (board pixels at 1080p, scaled): top left clear of the screen's edge; under the clock at
/// the top right (Core's clock bar is 7rem, 112 px, as the performance overlay's top spots drop); the bottom right like the stick
/// shortcuts.
pub fn place(spot: Spot, (left, top, width, height): (i32, i32, i32, i32), size: (f64, f64)) -> (i32, i32, i32, i32) {
    let scale = f64::from(height) / 1080.0;
    let (w, h) = (((size.0 * scale) as i32).min(width), ((size.1 * scale) as i32).min(height));
    let margin = (48.0 * scale) as i32;
    match spot {
        Spot::TopLeft => (left + margin, top + margin, w, h),
        Spot::UnderClock => (left + width - w - margin, top + (112.0 * scale) as i32, w, h),
        Spot::BottomRight => (left + width - w - margin, top + height - h - margin, w, h),
    }
}

static LAST: Mutex<Vec<(&'static str, serde_json::Value)>> = Mutex::new(Vec::new());
static TURN: AtomicU64 = AtomicU64::new(0);

fn set_last(label: &'static str, value: serde_json::Value) {
    let mut last = LAST.lock().unwrap_or_else(|error| error.into_inner());
    last.retain(|(name, _)| *name != label);
    last.push((label, value));
}

/// What a window should show now (it asks when it opens, in case an event went before it listened).
#[tauri::command]
pub fn control_hud_state(role: String) -> serde_json::Value {
    let label = if role == "jarvis" { JARVIS } else { PAD };
    LAST.lock().map(|last| last.iter().find(|(name, _)| *name == label).map(|(_, value)| value.clone())).ok().flatten().unwrap_or(serde_json::Value::Null)
}

/// The voice panel's state, while Jarvis was called over a game (src/eternal/control/gyro/jarvisHud.ts): shown over the game in
/// its own small window, hidden when the panel closes or Core comes to the front.
/// Core 3.4.0 (code check 33): async, so building the window the first time never runs on the main thread (a plain
/// command did, and waited there on window messages only the main thread delivers).
#[tauri::command]
pub async fn control_hud_jarvis(app: AppHandle, view: JarvisView) {
    let _ = tauri::async_runtime::spawn_blocking(move || jarvis_now(&app, view)).await;
}

fn jarvis_now(app: &AppHandle, view: JarvisView) {
    let app = app.clone();
    let hidden = view.phase == "idle" || view.phase.is_empty() || !platform::game_in_front();
    let before = control_hud_state("jarvis".into());
    let value = serde_json::to_value(&view).unwrap_or_default();
    if before.get("phase") != value.get("phase") {
        crate::log::info(&format!("[core:jarvis] over the game: {}{}", if view.phase.is_empty() { "idle" } else { &view.phase }, if hidden && view.phase != "idle" { " (Core in front, not shown)" } else { "" }));
    }
    set_last(JARVIS, value.clone());
    if hidden { platform::hide(&app, JARVIS); } else { platform::show(&app, JARVIS, Spot::TopLeft, jarvis_size(&view), value); }
}

#[cfg(windows)]
mod platform {
    use super::{place, Spot, EVENT, TURN};
    use std::sync::atomic::Ordering;
    use tauri::{AppHandle, Emitter, Manager};

    /// A program other than Core is in front (a game).
    pub fn game_in_front() -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() { return false; }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        pid != 0 && pid != std::process::id()
    }

    pub fn show(app: &AppHandle, label: &'static str, spot: Spot, size: (f64, f64), payload: serde_json::Value) {
        use tauri::{WebviewUrl, WebviewWindowBuilder};
        use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
            HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
        let bounds = unsafe {
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
            if GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(GetForegroundWindow()), &mut info) == 0 { return; }
            info.rcMonitor
        };
        let screen = (bounds.left, bounds.top, bounds.right - bounds.left, bounds.bottom - bounds.top);
        if screen.2 <= 0 || screen.3 <= 0 { return; }
        let (x, y, w, h) = place(spot, screen, size);
        let turn = TURN.fetch_add(1, Ordering::Relaxed) + 1;
        let handle = app.clone();
        let role = if label == super::JARVIS { "jarvis" } else { "pad" };
        let _ = app.run_on_main_thread(move || {
            let _ = turn;
            let window = handle.get_webview_window(label).or_else(|| {
                let url = format!("index.html?overlay=core-hud&role={role}");
                let mut builder = WebviewWindowBuilder::new(&handle, label, WebviewUrl::App(url.into()))
                    .title("Core").visible(false).focused(false).focusable(false).decorations(false)
                    .transparent(true).resizable(false).skip_taskbar(true).shadow(false)
                    .data_directory(crate::paths::get().main_webview().to_path_buf());
                // Windows sharing a WebView2 profile need the same browser options (app_hints.rs, perf_overlay.rs).
                if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                    .and_then(|window| window.additional_browser_args.as_deref()) {
                    builder = builder.additional_browser_args(args);
                }
                builder.build().map_err(|error| crate::log::warn(&format!("[core:control] {label} window unavailable ({error})"))).ok()
            });
            let Some(window) = window else { return };
            let _ = window.set_ignore_cursor_events(true);
            let _ = window.hwnd().map(|hwnd| unsafe {
                let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
                SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT) as isize);
                SetWindowPos(hwnd.0, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW)
            });
            let _ = window.emit_to(label, EVENT, payload);
        });
    }

    pub fn hide(app: &AppHandle, label: &'static str) {
        TURN.fetch_add(1, Ordering::Relaxed);
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            let Some(window) = handle.get_webview_window(label) else { return };
            // Shown with Win32, so hidden with Win32 too (tao never learns it was shown: perf_overlay.rs, 2.5.0).
            use windows_sys::Win32::UI::WindowsAndMessaging::{ShowWindow, SW_HIDE};
            let _ = window.hwnd().map(|hwnd| unsafe { ShowWindow(hwnd.0, SW_HIDE) });
            let _ = window.emit_to(label, EVENT, serde_json::Value::Null);
        });
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Spot;
    use tauri::AppHandle;
    pub fn game_in_front() -> bool { false }
    pub fn show(_: &AppHandle, _: &'static str, _: Spot, _: (f64, f64), _: serde_json::Value) {}
    pub fn hide(_: &AppHandle, _: &'static str) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spots_scale_with_the_screen_and_keep_clear_of_the_clock() {
        let hd = (0, 0, 1920, 1080);
        assert_eq!(place(Spot::TopLeft, hd, (600.0, 168.0)), (48, 48, 600, 168));
        assert_eq!(place(Spot::UnderClock, hd, (420.0, 72.0)), (1920 - 420 - 48, 112, 420, 72));
        assert_eq!(place(Spot::BottomRight, hd, (440.0, 500.0)), (1920 - 440 - 48, 1080 - 500 - 48, 440, 500));
        let uhd = (0, 0, 3840, 2160);
        assert_eq!(place(Spot::TopLeft, uhd, (600.0, 168.0)), (96, 96, 1200, 336));
    }

    #[test]
    fn a_frame_keeps_the_first_radial_and_the_latest_name() {
        let mut frame = Frame::default();
        let mut extra = crate::eternal::control::engine::Extra { radial: Some((vec![("Bow".into(), "bow".into())], Some(0))), ..Default::default() };
        extra.set_changed = Some("Driving".into());
        frame.take(&extra);
        assert_eq!(frame.radial.as_ref().map(|radial| radial.under), Some(Some(0)));
        assert_eq!(frame.note.as_deref(), Some("Driving"));
        assert_eq!(tick_strength(2), (26_000, 26_000));
    }

    #[test]
    fn the_jarvis_window_grows_for_the_party_line_and_a_spoken_reply() {
        let mut view = JarvisView { phase: "listening".into(), ..Default::default() };
        assert_eq!(jarvis_size(&view), (600.0, 168.0));
        view.extra = Some(serde_json::json!({ "kind": "party" }));
        assert_eq!(jarvis_size(&view), (932.0, 264.0));
        view.extra = Some(serde_json::json!({ "kind": "reply" }));
        assert_eq!(jarvis_size(&view), (812.0, 214.0));
        view.extra = Some(serde_json::json!({ "kind": "back" }));
        assert_eq!(jarvis_size(&view), (592.0, 144.0));
        // What the page sends deserialises with the extra kept, and without it as before.
        let parsed: JarvisView = serde_json::from_str(r#"{"phase":"reply","words":"","answer":"","note":null,"from":null,"extra":{"kind":"reply","to":"R"}}"#).unwrap();
        assert_eq!(jarvis_size(&parsed), (812.0, 214.0));
        let old: JarvisView = serde_json::from_str(r#"{"phase":"answer","words":"","answer":"Hi"}"#).unwrap();
        assert!(old.extra.is_none());
    }
}
