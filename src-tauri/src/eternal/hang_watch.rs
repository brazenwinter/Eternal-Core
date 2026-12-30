//! Core 4.0.0 (his 3.5.0 tour, item 27: "Core stopped answering three times, 5 to 7 seconds each, at 4:04, 4:06 and 6:10 PM").
//!
//! What his 29 Dec log shows: each time the main thread sat in a message loop of its own (user32 GetMessageA) inside one of the
//! app's tasks on the main thread, the same stack all three times. That is how a WebView2 page is made from Rust: the window's
//! WebView2 controller is created on the main thread, which pumps messages until WebView2 answers (the same kind of wait as
//! 3.3.0's cookie read, web_cookies.rs). At 4:04 the hold (6.3 s) ended the second the Steam friends list's read finished
//! ("first read took about 7 s"), and that read opens a hidden Steam page every time (steam_account_web.rs `read`). The 4:06 and
//! 6:10 holds have no line beside them that names the page. So this records, for every hold over 2 s: when, how long, what the
//! main thread's breadcrumb said (main_watch), and which Core windows (webviews) appeared during it, by label. The page's own
//! stalls (its script not running for over 2 s) come from the main window (system/hangWatch.ts). The record is kept on disk
//! (the last 30) and goes into the tour report as hangs.txt. Nothing secret: labels, step names and times only.

use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// A hold this long is recorded (the brief's "over 2 s").
pub const HANG_MS: u64 = 2_000;
/// How many records are kept.
pub const KEEP: usize = 30;

pub fn worth_a_record(ms: u64) -> bool { ms > HANG_MS }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Hang {
    /// "main thread" or "page".
    pub kind: String,
    /// Unix seconds when it ended, and the local clock then ("16:04:12").
    pub ended: u64,
    pub clock: String,
    pub ms: u64,
    /// The main thread's breadcrumb (last step, page command, run loop's last event), or the page's view.
    pub what: String,
    /// Core windows that appeared while it held (labels).
    pub opened: Vec<String>,
}

static PENDING: Mutex<Vec<(u64, String)>> = Mutex::new(Vec::new());
static APP: std::sync::OnceLock<AppHandle> = std::sync::OnceLock::new();

/// main_watch's tick: a hold ended. Only queued here (that thread must never wait); the watch thread writes it.
pub fn main_ended(ms: u64, what: String) {
    if let Ok(mut pending) = PENDING.try_lock() { pending.push((ms, what)); }
}

/// Pure: the labels that are new since the snapshot.
pub fn opened_since(before: &[String], now: &[String]) -> Vec<String> {
    let mut out: Vec<String> = now.iter().filter(|label| !before.contains(label)).cloned().collect();
    out.sort();
    out.dedup();
    out
}

/// Pure: a page's view name, kept short and plain (letters, digits, - _ : .).
pub fn plain_view(view: &str) -> String {
    view.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | ':' | '.')).take(40).collect()
}

/// Pure: one line of the record.
pub fn line(hang: &Hang) -> String {
    let opened = if hang.opened.is_empty() { String::new() } else { format!("; windows opened meanwhile: {}", hang.opened.join(", ")) };
    format!("{} {} didn't answer for {:.1} s ({}){opened}", hang.clock, hang.kind, hang.ms as f64 / 1000.0, hang.what)
}

/// Pure: the newest KEEP records, oldest first.
pub fn kept_list(mut list: Vec<Hang>, more: Hang) -> Vec<Hang> {
    list.push(more);
    let extra = list.len().saturating_sub(KEEP);
    list.drain(..extra);
    list
}

fn file() -> std::path::PathBuf { crate::paths::get().data().join("core-hangs.json") }

fn read() -> Vec<Hang> { std::fs::read(file()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default() }

fn write(list: &[Hang]) {
    let path = file();
    let Ok(bytes) = serde_json::to_vec_pretty(list) else { return };
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, bytes).and_then(|()| std::fs::rename(&temporary, &path)).is_err() { let _ = std::fs::remove_file(&temporary); }
}

fn clock() -> String {
    #[cfg(windows)]
    {
        use windows_sys::Win32::System::SystemInformation::GetLocalTime;
        let mut time: windows_sys::Win32::Foundation::SYSTEMTIME = unsafe { std::mem::zeroed() };
        unsafe { GetLocalTime(&mut time) };
        format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", time.wYear, time.wMonth, time.wDay, time.wHour, time.wMinute, time.wSecond)
    }
    #[cfg(not(windows))]
    { String::new() }
}

fn record(hang: Hang) {
    crate::log::warn(&format!("[core:hang] {}", line(&hang)));
    write(&kept_list(read(), hang));
}

fn labels(app: &AppHandle) -> Vec<String> { app.webviews().into_keys().collect() }

/// Started once from the plugin's setup: keeps a snapshot of Core's windows while the main thread answers, and writes the
/// holds main_watch queues, with the windows that appeared during them.
pub fn start(app: &AppHandle) {
    if APP.set(app.clone()).is_err() { return; }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("core-hang-watch".into()).spawn(move || {
        let mut before = labels(&app);
        loop {
            std::thread::sleep(Duration::from_millis(500));
            let stalled = super::main_watch::waiting_ms() >= 1_000;
            let pending = PENDING.lock().map(|mut pending| std::mem::take(&mut *pending)).unwrap_or_default();
            // A window made by the held task is there once the main thread answers again.
            let now = if stalled { None } else { Some(labels(&app)) };
            for (ms, what) in pending {
                let opened = now.as_ref().map(|now| opened_since(&before, now)).unwrap_or_default();
                record(Hang { kind: "main thread".into(), ended: crate::model::now().max(0) as u64, clock: clock(), ms, what, opened });
            }
            if let Some(now) = now { before = now; }
        }
    });
}

/// The page's own stall (its script stood still), noted by the main window after it ended.
#[tauri::command]
pub async fn core_hang_note(ms: u64, view: String) {
    if !worth_a_record(ms) || ms > 10 * 60_000 { return; }
    let hang = Hang { kind: "page".into(), ended: crate::model::now().max(0) as u64, clock: clock(), ms, what: format!("view {}", plain_view(&view)), opened: Vec::new() };
    let _ = tauri::async_runtime::spawn_blocking(move || record(hang)).await;
}

/// For the tour report (tour_report.rs adds it as hangs.txt).
pub fn report_text() -> String {
    let list = read();
    let mut text = String::from("Core stopped answering: every hold over 2 seconds (Core 4.0.0 hang watch), oldest first\r\n\r\n");
    if list.is_empty() { text.push_str("None recorded.\r\n"); }
    for hang in &list { text.push_str(&line(hang)); text.push_str("\r\n"); }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_holds_over_two_seconds_are_recorded() {
        assert!(!worth_a_record(1_999));
        assert!(!worth_a_record(2_000));
        assert!(worth_a_record(2_001));
        assert!(worth_a_record(6_300), "his 4:04 PM hold");
    }

    #[test]
    fn the_window_made_during_the_hold_is_named() {
        let before = vec!["main".to_owned(), "core-dock".to_owned()];
        let now = vec!["main".to_owned(), "core-dock".to_owned(), "steam-community-read".to_owned()];
        assert_eq!(opened_since(&before, &now), vec!["steam-community-read".to_owned()]);
        assert!(opened_since(&now, &before).is_empty());
    }

    #[test]
    fn a_record_line_says_when_how_long_and_what() {
        let hang = Hang { kind: "main thread".into(), ended: 1, clock: "2026-12-29 16:04:12".into(), ms: 6_300,
            what: "last step Home: a task on the main thread (3943.4 s ago)".into(), opened: vec!["steam-community-read".into()] };
        assert_eq!(line(&hang), "2026-12-29 16:04:12 main thread didn't answer for 6.3 s (last step Home: a task on the main thread (3943.4 s ago)); windows opened meanwhile: steam-community-read");
        assert_eq!(plain_view("settings/../x?token=1"), "settings..xtoken1");
        let list = (0..40).fold(Vec::new(), |list, n| kept_list(list, Hang { ms: n, ..Hang::default() }));
        assert_eq!(list.len(), KEEP);
        assert_eq!(list[0].ms, 10, "the oldest go first");
    }
}
