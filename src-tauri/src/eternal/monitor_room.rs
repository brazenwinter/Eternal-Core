//! Core 4.0.0 (room slice, drawings 79, 80 and 82): the monitor around the house.
//!
//! - Brightness over the cable in small steps (80 "It follows the TV and the evening"): written at most every 300 ms and
//!   never the same value twice, so a stream of steps from the page never floods the slow DDC/CI line.
//! - Smoothness (79 step 3): the monitor tried at 120 Hz and kept there when Windows takes it, else 60 Hz. Never above
//!   120 Hz ("to keep your card cool"), whatever the monitor lists (his Sceptre goes to 180).
//! - Sleep when downloads finish (82): the page reports whether downloads are still waiting and a key that changes with any
//!   progress; this decides. It waits for all of them, and gives up after 30 minutes without progress ("It can't stay on
//!   all night"). It never cancels or changes a download; the page then sleeps the PC through Core's own sleep path.
//! - Night mode on Core's YouTube page (82): one injected script (yt_night.js) that puts a compressor on YouTube's own
//!   video element through WebAudio. It changes nothing on the player and hides nothing; off, it is a straight wire.
//!
//! Log prefix `[core:room]`. Nothing here logs an address or a title.

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Mutex;
use tauri::{AppHandle, Manager};

// ——— Brightness in small steps ———

/// The fewest milliseconds between two brightness writes over the cable.
pub const BRIGHTNESS_GAP_MS: u64 = 300;

/// Pure: decides whether a brightness value may be written now. Never twice the same value, never faster than every 300 ms.
#[derive(Default, Debug, Clone)]
pub struct BrightnessGate { last_value: Option<u32>, last_at: Option<u64> }

impl BrightnessGate {
    pub fn allows(&self, now_ms: u64, value: u32) -> bool {
        if self.last_value == Some(value) { return false; }
        self.last_at.is_none_or(|at| now_ms.saturating_sub(at) >= BRIGHTNESS_GAP_MS)
    }
    pub fn written(&mut self, now_ms: u64, value: u32) { self.last_value = Some(value); self.last_at = Some(now_ms); }
    /// The monitor changed under Core (its own buttons, or it came back): the next value is written even if it repeats.
    pub fn forget(&mut self) { self.last_value = None; }
}

static GATE: Mutex<BrightnessGate> = Mutex::new(BrightnessGate { last_value: None, last_at: None });

fn now_ms() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0)
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct SoftBrightness {
    /// The value went over the cable now.
    pub written: bool,
    /// The monitor answers over the cable; false: the page lays its dark layer instead.
    pub answers: bool,
    /// Skipped: the same value as last time, or too soon after it.
    pub skipped: bool,
}

/// One small step of the monitor's brightness (0 to its maximum). Never blocks the main thread.
#[tauri::command]
pub async fn core_monitor_brightness_soft(app: AppHandle, level: u32, force: Option<bool>) -> Result<SoftBrightness, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let now = now_ms();
        {
            let mut gate = GATE.lock().unwrap_or_else(|error| error.into_inner());
            if force == Some(true) { gate.forget(); }
            if !gate.allows(now, level) { return Ok(SoftBrightness { written: false, answers: true, skipped: true }); }
            gate.written(now, level);
        }
        match super::screen_controls::write_brightness(&app, level) {
            Ok(true) => Ok(SoftBrightness { written: true, answers: true, skipped: false }),
            Ok(false) => {
                GATE.lock().unwrap_or_else(|error| error.into_inner()).forget();
                Ok(SoftBrightness { written: false, answers: false, skipped: false })
            }
            Err(error) => {
                // Not written: the same value may go again at the next step instead of being skipped as already there.
                GATE.lock().unwrap_or_else(|error| error.into_inner()).forget();
                Err(error)
            }
        }
    }).await.map_err(|error| error.to_string())?
}

// ——— Smoothness: 60 or 120 Hz, never above ———

/// The highest refresh Core ever sets on the monitor.
pub const MAX_MONITOR_HZ: u32 = 120;

/// Pure: the refresh to use at this size: the highest the monitor lists at or under 120 Hz (and at or under `wanted`),
/// preferring exactly 120 or 60 where listed. None when nothing at this size is 60 Hz or more.
pub fn pick_hz(modes: &[(u32, u32, u32)], width: u32, height: u32, wanted: u32) -> Option<u32> {
    let cap = wanted.min(MAX_MONITOR_HZ);
    let mut listed: Vec<u32> = modes.iter().filter(|(w, h, hz)| *w == width && *h == height && *hz <= cap && *hz >= 59).map(|(_, _, hz)| *hz).collect();
    listed.sort_unstable();
    listed.dedup();
    if listed.contains(&cap) { return Some(cap); }
    listed.last().copied()
}

fn modes_of(value: &Value) -> (Option<(u32, u32, u32)>, Vec<(u32, u32, u32)>) {
    let mode = |v: &Value| Some((v.get("width")?.as_u64()? as u32, v.get("height")?.as_u64()? as u32, v.get("hz")?.as_u64()? as u32));
    let current = value.get("current").and_then(mode);
    let modes = value.get("modes").and_then(Value::as_array).map(|list| list.iter().filter_map(mode).collect()).unwrap_or_default();
    (current, modes)
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct HzResult { pub hz: Option<u32>, pub tried: Vec<u32>, pub reason: Option<String> }

/// Step 3 of the set-up: try 120 Hz on the monitor (kept when Windows takes it), else 60 Hz. The screen may blink.
#[tauri::command]
pub async fn core_monitor_try_hz(app: AppHandle) -> Result<HzResult, String> {
    let Some(lower) = super::two_screens::layout(&app).lower else { return Err("The monitor isn't on".into()) };
    let id = lower.id.clone();
    let read = { let id = id.clone(); tauri::async_runtime::spawn_blocking(move || crate::display_modes::read_modes(Some(id))).await.map_err(|e| e.to_string())? };
    let snapshot = serde_json::to_value(read.map_err(str::to_owned)?).map_err(|e| e.to_string())?;
    let (current, modes) = modes_of(&snapshot);
    let Some((width, height, now_hz)) = current else { return Err("The monitor's modes can't be read".into()) };
    let mut tried = Vec::new();
    for wanted in [120u32, 60] {
        let Some(hz) = pick_hz(&modes, width, height, wanted) else { continue };
        tried.push(hz);
        if hz == now_hz {
            crate::log::info(&format!("[core:room] monitor smoothness: already {hz} Hz"));
            return Ok(HzResult { hz: Some(hz), tried, reason: None });
        }
        let mode: crate::display_modes::DisplayMode = serde_json::from_value(json!({ "width": width, "height": height, "hz": hz })).map_err(|e| e.to_string())?;
        let expected: crate::display_modes::DisplayMode = serde_json::from_value(json!({ "width": width, "height": height, "hz": now_hz })).map_err(|e| e.to_string())?;
        match crate::display_modes::preview_display_mode(mode, Some(id.clone()), Some(expected)).await {
            Ok(_) => match crate::display_modes::finish_display_mode(true, Some(id.clone())).await {
                Ok(_) => {
                    crate::log::info(&format!("[core:room] monitor smoothness: {hz} Hz kept (was {now_hz} Hz)"));
                    return Ok(HzResult { hz: Some(hz), tried, reason: None });
                }
                Err(reason) => crate::log::warn(&format!("[core:room] monitor smoothness: {hz} Hz not kept ({reason})")),
            },
            Err(reason) => crate::log::warn(&format!("[core:room] monitor smoothness: {hz} Hz refused ({reason})")),
        }
    }
    Ok(HzResult { hz: Some(now_hz.min(MAX_MONITOR_HZ)).filter(|_| now_hz <= MAX_MONITOR_HZ), tried, reason: Some("Windows kept the monitor as it was".into()) })
}

// ——— Sleep when downloads finish ———

/// No progress for this long, and Core sleeps anyway.
pub const STALL_MS: u64 = 30 * 60_000;

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SleepDecision { Wait, Sleep(&'static str) }

/// Pure: the watch. `key` changes with any progress (bytes, a row done, a row gone); `pending` counts what still runs.
#[derive(Debug, Clone, Default)]
pub struct SleepWatch { armed_at: Option<u64>, last_key: String, last_progress_at: u64 }

impl SleepWatch {
    pub fn arm(&mut self, now: u64, key: &str) { self.armed_at = Some(now); self.last_key = key.to_owned(); self.last_progress_at = now; }
    pub fn cancel(&mut self) { self.armed_at = None; }
    pub fn armed(&self) -> bool { self.armed_at.is_some() }
    pub fn tick(&mut self, now: u64, key: &str, pending: u32) -> SleepDecision {
        if self.armed_at.is_none() { return SleepDecision::Wait; }
        if pending == 0 { self.armed_at = None; return SleepDecision::Sleep("everything is downloaded and installed"); }
        if key != self.last_key { self.last_key = key.to_owned(); self.last_progress_at = now; }
        if now.saturating_sub(self.last_progress_at) >= STALL_MS {
            self.armed_at = None;
            return SleepDecision::Sleep("no progress for 30 minutes");
        }
        SleepDecision::Wait
    }
}

static WATCH: Mutex<SleepWatch> = Mutex::new(SleepWatch { armed_at: None, last_key: String::new(), last_progress_at: 0 });

/// The sleep watch: "arm" (X on Sleep), "tick" (every few seconds while armed), "cancel" (any button). Answers "armed",
/// "wait", "sleep" or "off". The page sleeps the PC itself on "sleep", through Core's sleep path.
#[tauri::command]
pub fn core_sleep_watch(action: String, key: Option<String>, pending: Option<u32>) -> String {
    let mut watch = WATCH.lock().unwrap_or_else(|error| error.into_inner());
    let key = key.unwrap_or_default();
    let now = now_ms();
    match action.as_str() {
        "arm" => {
            watch.arm(now, &key);
            crate::log::info(&format!("[core:room] sleep after downloads: armed, {} waiting", pending.unwrap_or(0)));
            "armed".into()
        }
        "cancel" => {
            if watch.armed() { crate::log::info("[core:room] sleep after downloads: cancelled"); }
            watch.cancel();
            "off".into()
        }
        _ => match watch.tick(now, &key, pending.unwrap_or(0)) {
            SleepDecision::Wait if watch.armed() => "wait".into(),
            SleepDecision::Wait => "off".into(),
            SleepDecision::Sleep(why) => { crate::log::info(&format!("[core:room] sleep after downloads: sleeping, {why}")); "sleep".into() }
        },
    }
}

// ——— Night mode on Core's YouTube page ———

const YT_VIEW: &str = "youtube-site";

/// The script Core's YouTube page gets (site_viewer.rs's list of injected scripts, one line).
pub fn yt_night_script(app: &AppHandle) -> String {
    let on = super::two_screens::eternal_value(app, "nightMode").and_then(|v| v.as_bool()).unwrap_or(false);
    format!("window.__coreNightStart = {on};\n{}", include_str!("yt_night.js"))
}

/// Night mode changed: the YouTube page follows at once (false when the page isn't open; it reads the setting when it opens).
#[tauri::command]
pub fn core_night_youtube(app: AppHandle, on: bool) -> bool {
    let Some(view) = app.get_webview(YT_VIEW) else { return false };
    view.eval(format!("window.__coreNight && window.__coreNight.set({on})")).is_ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brightness_is_written_at_most_every_300_ms_and_never_twice_the_same() {
        let mut gate = BrightnessGate::default();
        assert!(gate.allows(0, 40));
        gate.written(0, 40);
        assert!(!gate.allows(1000, 40), "the same value never twice");
        assert!(!gate.allows(299, 39), "too soon");
        assert!(gate.allows(300, 39));
        gate.written(300, 39);
        gate.forget();
        assert!(gate.allows(900, 39), "after the monitor changed under Core, the value goes again");
    }

    #[test]
    fn the_monitor_never_goes_above_120_hz() {
        let modes = [(1920, 1080, 60), (1920, 1080, 100), (1920, 1080, 120), (1920, 1080, 144), (1920, 1080, 180), (1280, 720, 60)];
        assert_eq!(pick_hz(&modes, 1920, 1080, 120), Some(120));
        assert_eq!(pick_hz(&modes, 1920, 1080, 180), Some(120), "180 asked, 120 at most");
        assert_eq!(pick_hz(&modes, 1920, 1080, 60), Some(60));
        assert_eq!(pick_hz(&[(1920, 1080, 60), (1920, 1080, 144)], 1920, 1080, 120), Some(60), "no 120: the highest under it");
        assert_eq!(pick_hz(&[(1920, 1080, 165)], 1920, 1080, 120), None);
        for wanted in [60, 120, 144, 180, 240] {
            assert!(pick_hz(&modes, 1920, 1080, wanted).unwrap_or(0) <= MAX_MONITOR_HZ);
        }
    }

    #[test]
    fn the_sleep_watch_waits_for_all_and_gives_up_after_30_minutes_without_progress() {
        let mut watch = SleepWatch::default();
        assert_eq!(watch.tick(0, "a", 2), SleepDecision::Wait, "not armed: nothing");
        watch.arm(0, "a");
        assert_eq!(watch.tick(10 * 60_000, "b", 2), SleepDecision::Wait, "progress");
        assert_eq!(watch.tick(39 * 60_000, "b", 2), SleepDecision::Wait, "29 minutes since the last progress");
        assert_eq!(watch.tick(40 * 60_000, "b", 1), SleepDecision::Sleep("no progress for 30 minutes"));
        assert!(!watch.armed());
        watch.arm(0, "x");
        assert_eq!(watch.tick(5_000, "y", 0), SleepDecision::Sleep("everything is downloaded and installed"));
        watch.arm(0, "x");
        watch.cancel();
        assert_eq!(watch.tick(STALL_MS * 2, "x", 3), SleepDecision::Wait, "cancelled: never sleeps");
    }
}
