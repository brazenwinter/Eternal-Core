//! Core 3.1.0 (Mark III plan, emulation item 14, "start times in the tour report"): how long each emulator takes from
//! Play to its window in front and to its first frame, per game, measured before any promise to speed it up. Nothing in
//! Core's screens shows or promises a time; the numbers go to the log and the tour report only.
//!
//! At each emulated launch (emulators.rs, one call) a watcher thread notes the time, then looks every 100 ms for the
//! emulator's program in front (its window) and, when PresentMon's capture is already running (first_frame.rs reads the
//! same frames; it is never started for this), for that process presenting frames. One line per launch:
//! `[core:start] emulator=duckstation console=psx window_ms=1830 first_frame_ms=2410 game="Crash Bandicoot"`
//! (`first_frame_ms=unread` without PresentMon, `window_ms=none` when no window came in three minutes). The tour report's
//! "Start times" section sums them per emulator and game (`section`).

use std::collections::BTreeMap;
use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, Instant};

const MARK: &str = "[core:start] ";
const LONGEST: Duration = Duration::from_secs(180);
/// After the window is in front, how long to keep waiting for the first frame PresentMon sees.
const FRAME_PATIENCE: Duration = Duration::from_secs(20);

static WATCH: AtomicU64 = AtomicU64::new(0);

/// A title that fits in the line: no quotes or line breaks, at most 80 characters.
pub(crate) fn plain_title(title: &str) -> String {
    title.chars().filter(|c| !c.is_control()).map(|c| if c == '"' { '\'' } else { c }).take(80).collect::<String>().trim().to_string()
}

/// The log line for one launch (pure, tested).
pub(crate) fn line(emulator: &str, console: &str, window_ms: Option<u128>, frame_ms: Option<u128>, presentmon: bool, title: &str) -> String {
    let window = window_ms.map_or("none".to_string(), |ms| ms.to_string());
    let frame = match (frame_ms, presentmon) { (Some(ms), _) => ms.to_string(), (None, true) => "none".into(), (None, false) => "unread".into() };
    format!("{MARK}emulator={emulator} console={console} window_ms={window} first_frame_ms={frame} game=\"{}\"", plain_title(title))
}

/// Starts the watcher for one launch. Never blocks the caller; a newer launch ends an older watcher.
pub(crate) fn begin(title: &str, preset: &str, platform: Option<&str>, executable: &Path) {
    let Some(program) = executable.file_name().and_then(|name| name.to_str()).map(str::to_string) else { return };
    let generation = WATCH.fetch_add(1, Ordering::SeqCst) + 1;
    let (title, preset, console) = (title.to_string(), preset.to_string(), platform.unwrap_or("unknown").to_string());
    let started = Instant::now();
    let _ = std::thread::Builder::new().name("core-start-times".into()).spawn(move || {
        let mut window: Option<Duration> = None;
        let mut frame: Option<Duration> = None;
        let mut pids: Vec<u32> = Vec::new();
        let mut looked = Instant::now() - Duration::from_secs(1);
        let mut presentmon = false;
        while started.elapsed() < LONGEST {
            if WATCH.load(Ordering::SeqCst) != generation { return; }
            if looked.elapsed() >= Duration::from_millis(500) { pids = super::procs::pids_named(&program); looked = Instant::now(); }
            if window.is_none() && super::procs::foreground_pid().is_some_and(|front| pids.contains(&front)) { window = Some(started.elapsed()); }
            presentmon |= super::presentmon::status().running;
            if frame.is_none() && pids.iter().any(|pid| super::presentmon::presenting(*pid)) { frame = Some(started.elapsed()); }
            if frame.is_some() && window.is_some() { break; }
            if window.is_some_and(|at| started.elapsed() > at + FRAME_PATIENCE) { break; }
            std::thread::sleep(Duration::from_millis(100));
        }
        crate::log::info(&line(&preset, &console, window.map(|at| at.as_millis()), frame.map(|at| at.as_millis()), presentmon, &title));
    });
}

/// One `[core:start]` line's numbers.
#[derive(Debug, Clone, PartialEq, Default)]
pub struct StartTime {
    pub emulator: String,
    pub console: String,
    pub game: String,
    pub window_ms: Option<f64>,
    pub frame_ms: Option<f64>,
}

/// Every `[core:start]` line in a log, in order.
pub fn parse(text: &str) -> Vec<StartTime> {
    text.lines().filter_map(|line| {
        let rest = &line[line.find(MARK)? + MARK.len()..];
        let (fields, game) = match rest.find("game=\"") {
            Some(at) => (&rest[..at], rest[at + 6..].rsplit_once('"').map_or(&rest[at + 6..], |(title, _)| title)),
            None => (rest, ""),
        };
        let mut found = StartTime { game: game.chars().take(80).collect(), ..Default::default() };
        for part in fields.split_whitespace() {
            let Some((key, value)) = part.split_once('=') else { continue };
            let number = value.parse::<f64>().ok().filter(|number| number.is_finite() && *number >= 0.0);
            match key {
                "emulator" => found.emulator = value.chars().take(24).collect(),
                "console" => found.console = value.chars().take(24).collect(),
                "window_ms" => found.window_ms = number,
                "first_frame_ms" => found.frame_ms = number,
                _ => {}
            }
        }
        (!found.emulator.is_empty()).then_some(found)
    }).collect()
}

fn seconds(ms: f64) -> String { format!("{:.1} s", ms / 1000.0) }

/// The tour report's "Start times" section (pure, tested). Measured only: no targets, nothing promised.
pub fn section(starts: &[StartTime]) -> String {
    let mut lines = vec!["Start times (each emulated launch: Play to the emulator's window in front, and to its first frame when PresentMon was running):".to_owned()];
    if starts.is_empty() {
        lines.push("  No [core:start] lines in these logs: no emulated game was started while they were written, or Core is older than 3.1.0.".into());
        return lines.join("\r\n") + "\r\n";
    }
    let mut groups: BTreeMap<(String, String), Vec<&StartTime>> = BTreeMap::new();
    for start in starts { groups.entry((start.emulator.clone(), if start.game.is_empty() { "unknown".into() } else { start.game.clone() })).or_default().push(start); }
    let mut last = String::new();
    for ((emulator, game), list) in &groups {
        if *emulator != last {
            let all: Vec<&StartTime> = starts.iter().filter(|start| start.emulator == *emulator).collect();
            let windows: Vec<f64> = all.iter().filter_map(|start| start.window_ms).collect();
            let middle = super::tour_report::median(&windows).map(seconds).unwrap_or_else(|| "no window seen".into());
            lines.push(String::new());
            lines.push(format!("  {emulator} ({} start{}, middle to its window {middle}):", all.len(), if all.len() == 1 { "" } else { "s" }));
            last = emulator.clone();
        }
        let windows: Vec<f64> = list.iter().filter_map(|start| start.window_ms).collect();
        let frames: Vec<f64> = list.iter().filter_map(|start| start.frame_ms).collect();
        let mut parts = vec![format!("{} start{}", list.len(), if list.len() == 1 { "" } else { "s" })];
        if let Some(middle) = super::tour_report::median(&windows) {
            let slowest = windows.iter().copied().fold(0.0, f64::max);
            parts.push(format!("window {} (slowest {})", seconds(middle), seconds(slowest)));
        } else { parts.push("no window seen".into()); }
        match super::tour_report::median(&frames) {
            Some(middle) => parts.push(format!("first frame {}", seconds(middle))),
            None => parts.push("first frame not read (PresentMon off)".into()),
        }
        lines.push(format!("    {game}: {}", parts.join(" · ")));
    }
    lines.join("\r\n") + "\r\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_launch_makes_one_line_the_report_reads_back() {
        let written = line("duckstation", "psx", Some(1830), Some(2410), true, "Crash \"Bandicoot\"\n");
        assert_eq!(written, "[core:start] emulator=duckstation console=psx window_ms=1830 first_frame_ms=2410 game=\"Crash 'Bandicoot'\"");
        let read = parse(&format!("2026-12-24 [INFO] {written}\nother line\n"));
        assert_eq!(read, vec![StartTime { emulator: "duckstation".into(), console: "psx".into(), game: "Crash 'Bandicoot'".into(),
            window_ms: Some(1830.0), frame_ms: Some(2410.0) }]);
        assert!(line("pcsx2", "ps2", None, None, false, "Game").ends_with("window_ms=none first_frame_ms=unread game=\"Game\""));
        assert!(line("pcsx2", "ps2", Some(5), None, true, "Game").contains("first_frame_ms=none"));
    }

    #[test]
    fn the_section_groups_by_emulator_then_game_and_promises_nothing() {
        let text = [
            line("duckstation", "psx", Some(1000), Some(1500), true, "Crash"),
            line("duckstation", "psx", Some(3000), None, false, "Crash"),
            line("pcsx2", "ps2", Some(8000), None, false, "Kingdom Hearts"),
        ].join("\n");
        let section = section(&parse(&text));
        assert!(section.contains("  duckstation (2 starts, middle to its window 2.0 s):"));
        assert!(section.contains("    Crash: 2 starts · window 2.0 s (slowest 3.0 s) · first frame 1.5 s"));
        assert!(section.contains("    Kingdom Hearts: 1 start · window 8.0 s (slowest 8.0 s) · first frame not read (PresentMon off)"));
        assert!(!section.to_lowercase().contains("target"));
        assert!(super::section(&[]).contains("No [core:start] lines"));
    }
}
