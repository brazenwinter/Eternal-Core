//! Core 3.3.0: how long each start of Core takes and what Core costs while it stays open, for the tour report. Measured
//! only: nothing on Core's screens shows it.
//!
//! One thread per start, asleep in between, that looks twice. Two minutes in it reads this start's own `startup native` and
//! `startup web` lines (startup_trace.rs, src/startupTrace.ts) and Core's processes once, and writes
//! `[core:startup] start version=3.3.0 load_ms=210 window_ms=640 page_ms=900 ready_ms=1500 home_ms=5200` and
//! `[core:startup] at_min=2 procs=8 private_mb=410 commit_mb=690 threads=310 handles=4100 cpu_s=21.4 cpu_pct=17.8 front=yes`;
//! ten minutes in, the second line again, its `cpu_pct` for the time since the first look. 100% is one processor core.
//!
//! - load: Core's saved data read. window: the window shown. page: the page's file loaded. ready: settings and library in
//!   the page. home: the welcome over, the first screen (Home, or Setup) free to use. All from the program's start.
//! - Core's processes are Core itself, its own helpers (aster*.exe) and the web views under them. A game, launcher or
//!   emulator started from Core is never counted. No names, no paths, no window titles: numbers only.

use std::collections::{HashMap, HashSet};
#[cfg(windows)]
use std::time::{Duration, Instant};

const MARK: &str = "[core:startup] ";
/// When Core's processes are read, in minutes after the start.
#[cfg(windows)]
const LOOKS: [u64; 2] = [2, 10];
/// The most starts the report lists one by one (the newest).
const LISTED: usize = 12;

// ---------------------------------------------------------------------------------------------------------------------
// This start's marks (pure, tested).

/// Milliseconds from the program's start to each step; None when the log has no such line.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Marks { pub load: Option<u64>, pub window: Option<u64>, pub page: Option<u64>, pub ready: Option<u64>, pub home: Option<u64> }

/// The marks from one start's part of the log. The page counts from its own beginning, which is the
/// `webview-page-started` line on the program's clock.
pub fn marks(run: &str) -> Marks {
    let (mut native, mut web) = (HashMap::new(), HashMap::new());
    for line in run.lines() {
        let (into, rest) = if let Some((_, rest)) = line.split_once("startup native ") { (&mut native, rest) }
            else if let Some((_, rest)) = line.split_once("startup web ") { (&mut web, rest) } else { continue };
        let Some((phase, rest)) = rest.split_once(" elapsed_ms=") else { continue };
        let digits: String = rest.chars().take_while(char::is_ascii_digit).collect();
        if let Ok(ms) = digits.parse::<u64>() { into.entry(phase.to_owned()).or_insert(ms); }
    }
    let at = |phase: &str| native.get(phase).copied();
    let page = |phase: &str| Some(at("webview-page-started")? + web.get(phase).copied()?);
    Marks { load: at("library-cache-ready"), window: at("window-shown"), page: at("webview-page-finished"),
        ready: page("initial-state-ready"), home: page("welcome-finished") }
}

/// What Core's processes hold at one look.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Cost { pub procs: u32, pub private: u64, pub commit: u64, pub threads: u32, pub handles: u32, pub cpu_ms: u64 }

fn start_line(version: &str, marks: &Marks) -> String {
    let ms = |value: Option<u64>| value.map_or("none".to_owned(), |ms| ms.to_string());
    format!("{MARK}start version={version} load_ms={} window_ms={} page_ms={} ready_ms={} home_ms={}",
        ms(marks.load), ms(marks.window), ms(marks.page), ms(marks.ready), ms(marks.home))
}

/// `used_ms` of processor time over `over_ms`: since the start at the first look, since the first look at the second.
fn cost_line(minute: u64, cost: &Cost, used_ms: u64, over_ms: u64, front: bool) -> String {
    let mb = |bytes: u64| bytes / (1024 * 1024);
    format!("{MARK}at_min={minute} procs={} private_mb={} commit_mb={} threads={} handles={} cpu_s={:.1} cpu_pct={:.1} front={}",
        cost.procs, mb(cost.private), mb(cost.commit), cost.threads, cost.handles, cost.cpu_ms as f64 / 1000.0,
        used_ms as f64 * 100.0 / over_ms.max(1) as f64, if front { "yes" } else { "no" })
}

/// One process of the snapshot: pid, parent, program (lower case), threads.
pub type Row = (u32, u32, String, u32);

/// Core's own processes: itself, and below it only its helpers (aster*.exe) and web views, each reached
/// through another of Core's. A game's own web views are below the game, so they are never reached.
pub fn own_tree(rows: &[Row], root: u32) -> Vec<&Row> {
    let mut mine: HashSet<u32> = HashSet::from([root]);
    loop {
        let before = mine.len();
        for (pid, parent, name, _) in rows {
            if *pid != 0 && mine.contains(parent) && (name == "msedgewebview2.exe" || name.starts_with("aster")) { mine.insert(*pid); }
        }
        if mine.len() == before { break; }
    }
    rows.iter().filter(|row| mine.contains(&row.0)).collect()
}

// ---------------------------------------------------------------------------------------------------------------------
// The two looks.

#[cfg(windows)]
pub(crate) fn start(app: &tauri::AppHandle) {
    let version = app.package_info().version.to_string();
    let begun = Instant::now();
    let _ = std::thread::Builder::new().name("core-boot-report".into()).spawn(move || {
        let mut last = (0u64, 0u64); // processor ms, and when
        for minute in LOOKS {
            std::thread::sleep(Duration::from_secs(minute * 60).saturating_sub(begun.elapsed()));
            if minute == LOOKS[0] { crate::log::info(&start_line(&version, &marks(&this_run()))); }
            let (cost, now) = (native::cost(std::process::id()), begun.elapsed().as_millis() as u64);
            // A web view that closed in between takes its processor time with it: never below zero.
            let used = cost.cpu_ms.saturating_sub(last.0);
            crate::log::info(&cost_line(minute, &cost, used, now.saturating_sub(last.1), super::procs::core_in_front()));
            last = (cost.cpu_ms, now);
        }
    });
}
#[cfg(not(windows))]
pub(crate) fn start(_app: &tauri::AppHandle) {}

/// This start's lines: the log from where this run began (its first megabyte, the marks are at its top).
#[cfg(windows)]
fn this_run() -> String {
    use std::io::{Read, Seek, SeekFrom};
    let path = crate::paths::get().logs().join("aster.log");
    let Some(from) = crate::log::run_start(&path) else { return String::new() };
    let Ok(mut file) = std::fs::File::open(&path) else { return String::new() };
    let mut bytes = Vec::new();
    if file.seek(SeekFrom::Start(from)).is_err() || file.take(1024 * 1024).read_to_end(&mut bytes).is_err() { return String::new(); }
    String::from_utf8_lossy(&bytes).into_owned()
}

#[cfg(windows)]
mod native {
    use super::{own_tree, Cost, Row};
    use windows_sys::Win32::Foundation::{CloseHandle, FILETIME, HANDLE, INVALID_HANDLE_VALUE};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{GetProcessHandleCount, GetProcessTimes, OpenProcess, PROCESS_QUERY_LIMITED_INFORMATION};

    #[link(name = "kernel32")]
    unsafe extern "system" {
        fn K32GetProcessMemoryInfo(process: HANDLE, counters: *mut Counters, size: u32) -> i32;
    }

    /// PROCESS_MEMORY_COUNTERS_EX2 (Windows 10 22H2 and later); the first `EX` bytes are PROCESS_MEMORY_COUNTERS_EX.
    #[repr(C)]
    #[derive(Default)]
    struct Counters {
        cb: u32,
        page_fault_count: u32,
        peak_working_set: usize,
        working_set: usize,
        quotas: [usize; 4],
        pagefile_usage: usize,
        peak_pagefile_usage: usize,
        private_usage: usize,
        private_working_set: usize,
        shared_commit: u64,
    }
    const EX: u32 = std::mem::offset_of!(Counters, private_working_set) as u32;

    /// (private working set, commit). A Windows without the private figure gives the whole working set.
    fn memory(process: HANDLE) -> (u64, u64) {
        for size in [std::mem::size_of::<Counters>() as u32, EX] {
            let mut read = Counters { cb: size, ..Default::default() };
            if unsafe { K32GetProcessMemoryInfo(process, &mut read, size) } == 0 { continue; }
            let private = if size == EX { read.working_set } else { read.private_working_set };
            return (private as u64, read.private_usage as u64);
        }
        (0, 0)
    }

    fn cpu_ms(process: HANDLE) -> u64 {
        let zero = FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 };
        let (mut created, mut ended, mut kernel, mut user) = (zero, zero, zero, zero);
        if unsafe { GetProcessTimes(process, &mut created, &mut ended, &mut kernel, &mut user) } == 0 { return 0; }
        let ticks = |time: FILETIME| (u64::from(time.dwHighDateTime) << 32) | u64::from(time.dwLowDateTime);
        (ticks(kernel) + ticks(user)) / 10_000
    }

    fn snapshot() -> Vec<Row> {
        let mut rows = Vec::new();
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() { return rows; }
            let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                let end = entry.szExeFile.iter().position(|unit| *unit == 0).unwrap_or(entry.szExeFile.len());
                rows.push((entry.th32ProcessID, entry.th32ParentProcessID,
                    String::from_utf16_lossy(&entry.szExeFile[..end]).to_ascii_lowercase(), entry.cntThreads));
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        rows
    }

    pub(super) fn cost(root: u32) -> Cost {
        let rows = snapshot();
        let mut total = Cost::default();
        for (pid, _, _, threads) in own_tree(&rows, root) {
            let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, *pid) };
            if process.is_null() { continue; }
            let ((private, commit), mut handles) = (memory(process), 0u32);
            unsafe { GetProcessHandleCount(process, &mut handles) };
            total.procs += 1;
            total.private += private;
            total.commit += commit;
            total.threads += threads;
            total.handles += handles;
            total.cpu_ms += cpu_ms(process);
            unsafe { CloseHandle(process) };
        }
        total
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The tour report's section (pure, tested).

/// One start's `[core:startup]` lines read back: its numbers by name, and each look's by minute.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Boot { pub version: String, pub start: HashMap<String, f64>, pub looks: Vec<(u64, HashMap<String, f64>)> }

/// Every start's `[core:startup]` lines in a log, in order.
pub fn parse(text: &str) -> Vec<Boot> {
    let mut found: Vec<Boot> = Vec::new();
    for line in text.lines() {
        let Some((_, rest)) = line.split_once(MARK) else { continue };
        let mut numbers = HashMap::new();
        let mut version = String::new();
        for (key, value) in rest.split_whitespace().filter_map(|part| part.split_once('=')) {
            if key == "version" { version = value.chars().take(24).collect(); continue; }
            if let Some(number) = value.parse::<f64>().ok().filter(|number| number.is_finite() && *number >= 0.0) { numbers.insert(key.to_owned(), number); }
        }
        if rest.starts_with("start ") { found.push(Boot { version, start: numbers, looks: Vec::new() }); }
        else if let Some(minute) = numbers.remove("at_min") {
            // The older log ended between the two lines: the look still counts.
            if found.is_empty() { found.push(Boot::default()); }
            if let Some(boot) = found.last_mut() { boot.looks.push((minute as u64, numbers)); }
        }
    }
    found
}

/// The tour report's "Core's own starts" section. Oldest first in `boots`; the newest are listed.
pub fn section(boots: &[Boot]) -> String {
    let mut lines = vec!["Core's own starts (from the program's start; then what Core's processes hold, web views included, games not; 100% is one processor core):".to_owned()];
    if boots.is_empty() {
        lines.push("  No [core:startup] lines in these logs: Core wasn't open for two minutes while they were written, or it is older than 3.3.0.".into());
        return lines.join("\r\n") + "\r\n";
    }
    let seconds = |boot: &Boot, key: &str| boot.start.get(key).map_or("-".to_owned(), |ms| format!("{:.1} s", ms / 1000.0));
    let homes: Vec<f64> = boots.iter().filter_map(|boot| boot.start.get("home_ms").copied()).collect();
    if let Some(middle) = super::tour_report::median(&homes) {
        lines.push(format!("  {} start{}, middle to the first screen {:.1} s (slowest {:.1} s).", homes.len(), if homes.len() == 1 { "" } else { "s" },
            middle / 1000.0, homes.iter().copied().fold(0.0, f64::max) / 1000.0));
    }
    for boot in &boots[boots.len().saturating_sub(LISTED)..] {
        lines.push(format!("  {}: data {} · window {} · page {} · library {} · first screen {}",
            if boot.version.is_empty() { "start" } else { &boot.version }, seconds(boot, "load_ms"), seconds(boot, "window_ms"),
            seconds(boot, "page_ms"), seconds(boot, "ready_ms"), seconds(boot, "home_ms")));
        for (minute, look) in &boot.looks {
            let of = |key: &str| look.get(key).map_or("-".to_owned(), |number| format!("{number:.0}"));
            lines.push(format!("    after {minute} min: {} MB private, {} MB committed, {} processes, {} threads, {} handles, {}% processor",
                of("private_mb"), of("commit_mb"), of("procs"), of("threads"), of("handles"),
                look.get("cpu_pct").map_or("-".to_owned(), |number| format!("{number:.1}"))));
        }
    }
    lines.join("\r\n") + "\r\n"
}

#[cfg(test)]
mod tests {
    use super::*;

    const RUN: &str = "1 INFO  startup native enter elapsed_ms=40\n1 INFO  startup native library-cache-ready elapsed_ms=310\n\
        2 INFO  startup native webview-page-started elapsed_ms=700\n2 INFO  startup native window-shown elapsed_ms=650\n\
        2 INFO  startup native webview-page-finished elapsed_ms=990\n2 INFO  [ui] startup web initial-state-ready elapsed_ms=800\n\
        6 INFO  [ui] startup web welcome-finished elapsed_ms=5200\n";

    #[test]
    fn the_pages_marks_count_from_the_programs_start() {
        let found = marks(RUN);
        assert_eq!(found, Marks { load: Some(310), window: Some(650), page: Some(990), ready: Some(1500), home: Some(5900) });
        assert_eq!(start_line("3.3.0", &found), "[core:startup] start version=3.3.0 load_ms=310 window_ms=650 page_ms=990 ready_ms=1500 home_ms=5900");
        assert!(start_line("3.3.0", &marks("")).ends_with("ready_ms=none home_ms=none"));
        // A page that measured a step says so after the time; that isn't part of it.
        assert_eq!(marks("startup native webview-page-started elapsed_ms=5\nstartup web initial-state-ready elapsed_ms=7 duration_ms=3 outcome=ok").ready, Some(12));
    }

    #[test]
    fn a_game_started_from_core_is_not_core() {
        let row = |pid, parent, name: &str| (pid, parent, name.to_owned(), 1);
        let rows = vec![row(50, 40, "msedgewebview2.exe"), row(10, 1, "aster.exe"), row(40, 10, "msedgewebview2.exe"), row(41, 10, "aster-ffmpeg.exe"),
            row(60, 10, "game.exe"), row(61, 60, "msedgewebview2.exe"), row(62, 60, "aster-ffmpeg.exe"), row(70, 1, "msedgewebview2.exe"), row(0, 10, "msedgewebview2.exe")];
        let mut pids: Vec<u32> = own_tree(&rows, 10).iter().map(|row| row.0).collect();
        pids.sort_unstable();
        assert_eq!(pids, vec![10, 40, 41, 50]);
    }

    #[test]
    fn the_report_reads_the_lines_back() {
        let cost = Cost { procs: 8, private: 410 << 20, commit: 690 << 20, threads: 310, handles: 4100, cpu_ms: 21_400 };
        let look = cost_line(2, &cost, 21_400, 120_000, true);
        assert_eq!(look, "[core:startup] at_min=2 procs=8 private_mb=410 commit_mb=690 threads=310 handles=4100 cpu_s=21.4 cpu_pct=17.8 front=yes");
        let text = format!("1 INFO  {}\n1 INFO  {look}\nother\n9 INFO  {}\n", start_line("3.3.0", &marks(RUN)), cost_line(10, &cost, 4_800, 480_000, false));
        let boots = parse(&text);
        assert_eq!(boots.len(), 1);
        assert_eq!(boots[0].looks.iter().map(|look| look.0).collect::<Vec<_>>(), vec![2, 10]);
        let section = section(&boots);
        assert!(section.contains("  1 start, middle to the first screen 5.9 s (slowest 5.9 s)."));
        assert!(section.contains("  3.3.0: data 0.3 s · window 0.7 s · page 1.0 s · library 1.5 s · first screen 5.9 s"), "{section}");
        assert!(section.contains("    after 2 min: 410 MB private, 690 MB committed, 8 processes, 310 threads, 4100 handles, 17.8% processor"));
        assert!(section.contains("    after 10 min: 410 MB private, 690 MB committed, 8 processes, 310 threads, 4100 handles, 1.0% processor"));
        assert!(super::section(&[]).contains("No [core:startup] lines"));
    }

    #[cfg(windows)]
    #[test]
    fn this_process_is_read() {
        let cost = native::cost(std::process::id());
        assert!(cost.procs >= 1 && cost.threads >= 1 && cost.handles > 0);
        assert!(cost.private > 0 && cost.commit > 0);
    }
}
