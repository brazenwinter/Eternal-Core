//! Core 1.4.0, the closing side of Warp:
//!
//! - **No "are you sure"** (Vonn, 20 Dec: "if I manually pressed close I know the risks"). While Core's closing
//!   animation covers the game, the game gets a short grace to quit by itself instead of Aster's five seconds,
//!   and the moment it puts up a Windows dialog (a "Quit?" or "unsaved progress" box) its processes are ended at
//!   once. Two one-line hooks in launcher.rs's close loop call `close_grace` and `prompt_up`.
//! - **Launchers after a game**: the EA app, Ubisoft Connect, the Rockstar Games Launcher and Battle.net close
//!   once the game they came up for has ended, unless they're downloading. Only a launcher that started during
//!   the game's session is touched: one that was already open before the launch is the player's.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::Duration;

static SKIP_PROMPTS: AtomicBool = AtomicBool::new(false);

/// Set from Core's settings (Warp on, Core's marks on).
pub fn set_skip_prompts(on: bool) { SKIP_PROMPTS.store(on, Ordering::Relaxed); }

/// Warp is on (the same setting: Core's frontend sends it with `warp_settings`). Read by warp_launchers.rs.
pub(crate) fn warp_on() -> bool { SKIP_PROMPTS.load(Ordering::Relaxed) }

/// How long a closing game gets to quit by itself before its processes are ended.
pub(crate) fn close_grace(aster: Duration) -> Duration {
    let grace = if SKIP_PROMPTS.load(Ordering::Relaxed) { aster.min(Duration::from_millis(2500)) } else { aster };
    super::app_close::grace(grace) // Core 2.3.0: an app forced closed from the Apps page gets no grace
}

/// True when one of these processes shows a standard Windows dialog box (#32770): the game asking whether to quit.
#[cfg(windows)]
pub(crate) fn prompt_up(pids: &[u32]) -> bool {
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowThreadProcessId, IsWindowVisible};
    if !SKIP_PROMPTS.load(Ordering::Relaxed) || pids.is_empty() { return false; }
    struct Search<'a> { pids: &'a [u32], found: bool }
    unsafe extern "system" fn visit(hwnd: HWND, lparam: LPARAM) -> i32 {
        let search = &mut *(lparam as *mut Search);
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if !search.pids.contains(&pid) || IsWindowVisible(hwnd) == 0 { return 1; }
        let mut class = [0u16; 32];
        let length = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32);
        if length > 0 && String::from_utf16_lossy(&class[..length as usize]) == "#32770" {
            search.found = true;
            return 0;
        }
        1
    }
    let mut search = Search { pids, found: false };
    unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
    if search.found { crate::log::info("[core] warp: the game asked before quitting; ending it now"); }
    search.found
}
#[cfg(not(windows))]
pub(crate) fn prompt_up(_pids: &[u32]) -> bool { false }

// ---- Launchers after a game -------------------------------------------------------------------------------------

/// The launchers' main programs. Rockstar's is a plain "Launcher.exe", so its folder must say Rockstar.
const LAUNCHERS: [(&str, &str); 6] = [
    ("EADesktop.exe", "EA app"),
    ("upc.exe", "Ubisoft Connect"),
    ("UbisoftConnect.exe", "Ubisoft Connect"),
    ("Battle.net.exe", "Battle.net"),
    ("Launcher.exe", "Rockstar Games Launcher"),
    ("RockstarService.exe", "Rockstar Games Launcher"),
];

/// Launchers already open when a session began (pid and start time): the player's, never closed.
static BEFORE: Mutex<Option<HashSet<(u32, u64)>>> = Mutex::new(None);
/// Core 3.4.0 (code check 35): counts game launches, so the clean-up after one session stops the moment another
/// begins (it could end a launcher, or a launcher's child, that the next game needed).
static SESSION: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

fn launcher_name(process: &sysinfo::Process) -> Option<&'static str> {
    let exe = process.name().to_string_lossy().into_owned();
    let (_, name) = LAUNCHERS.iter().find(|(file, _)| file.eq_ignore_ascii_case(&exe))?;
    if exe.eq_ignore_ascii_case("Launcher.exe") {
        let path = process.exe().map(|path| path.to_string_lossy().to_ascii_lowercase()).unwrap_or_default();
        if !path.contains("rockstar") { return None; }
    }
    Some(*name)
}

fn launchers(system: &sysinfo::System) -> Vec<(u32, u64, &'static str)> {
    system.processes().iter().filter_map(|(pid, process)| {
        launcher_name(process).map(|name| (pid.as_u32(), process.start_time(), name))
    }).collect()
}

fn refresh(system: &mut sysinfo::System) {
    system.refresh_processes_specifics(sysinfo::ProcessesToUpdate::All, true,
        sysinfo::ProcessRefreshKind::nothing().with_exe(sysinfo::UpdateKind::OnlyIfNotSet).with_disk_usage());
}

fn snapshot() -> sysinfo::System {
    let mut system = sysinfo::System::new();
    refresh(&mut system);
    system
}

/// A game launch begins: remember which launchers are already open. `fresh`: no game is running, so this starts a
/// new session (a launch that never got going leaves no stale list behind); otherwise a second game started
/// meanwhile keeps the first one's list.
pub fn mark(fresh: bool) {
    SESSION.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if fresh { super::warp_launchers::reset(); } // 3.4.0 (N0277)
    let mut before = BEFORE.lock().unwrap_or_else(|e| e.into_inner());
    if before.is_some() && !fresh { return; }
    let system = snapshot();
    *before = Some(launchers(&system).into_iter().map(|(pid, start, _)| (pid, start)).collect());
}

/// The last game ended (`others_running`: another game is still on). Closes the launchers that came up during the
/// session, unless one is downloading; a downloading launcher is checked again every few minutes for an hour.
pub fn after_game(others_running: bool) {
    if others_running { return; }
    let Some(before) = BEFORE.lock().unwrap_or_else(|e| e.into_inner()).take() else { return };
    let session = SESSION.load(std::sync::atomic::Ordering::SeqCst);
    std::thread::spawn(move || {
        // The launcher often writes its playtime and cloud saves as the game exits: give it a moment.
        std::thread::sleep(Duration::from_secs(6));
        for round in 0..13 {
            if SESSION.load(std::sync::atomic::Ordering::SeqCst) != session {
                crate::log::info("[core] launchers: another game started; the clean-up after the last one stops");
                return;
            }
            let busy = close_idle(&before, session);
            if busy == 0 { return; }
            if round == 12 { crate::log::info("[core] launchers: still downloading after an hour; left open"); return; }
            std::thread::sleep(Duration::from_secs(300));
        }
    });
}

/// Ends each launcher that started during the session and isn't downloading. Answers how many were left busy.
fn close_idle(before: &HashSet<(u32, u64)>, session: u64) -> usize {
    let mut system = snapshot();
    let candidates: Vec<_> = launchers(&system).into_iter().filter(|(pid, start, _)| !before.contains(&(*pid, *start))).collect();
    if candidates.is_empty() { return 0; }
    // Downloading: a few MB written or read in four seconds.
    std::thread::sleep(Duration::from_secs(4));
    if SESSION.load(std::sync::atomic::Ordering::SeqCst) != session { return 0; }
    refresh(&mut system);
    let mut busy = 0;
    let mut closed: Vec<&str> = Vec::new();
    for (pid, start, name) in candidates {
        let Some(process) = system.process(sysinfo::Pid::from_u32(pid)).filter(|process| process.start_time() == start) else { continue };
        let usage = process.disk_usage();
        if usage.written_bytes + usage.read_bytes > 6 * 1024 * 1024 {
            busy += 1;
            crate::log::info(&format!("[core] launchers: {name} is busy (downloading?); left open for now"));
            continue;
        }
        // Its helpers (web views, crash handlers) go with it.
        let helpers: Vec<_> = system.processes().iter()
            .filter(|(_, child)| child.parent() == Some(sysinfo::Pid::from_u32(pid)))
            .map(|(child, _)| *child).collect();
        for helper in helpers { if let Some(child) = system.process(helper) { let _ = child.kill(); } }
        if process.kill() && !closed.contains(&name) { closed.push(name); }
    }
    if !closed.is_empty() { crate::log::info(&format!("[core] launchers: closed {} after the game", closed.join(", "))); }
    busy
}
