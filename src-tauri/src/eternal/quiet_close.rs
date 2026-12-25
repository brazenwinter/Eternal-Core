//! Core 3.1.0 (review QR1 and H2): closing a suspended game.
//!
//! - **QR1, P3R's small white box.** A suspended game's full close wakes it and asks it to close; a game like Persona 3
//!   Reload answers with its own "Quit?" box (#32770) before Core ends it. 2.5.0's Warp cover hid that box; 3.0.0 rightly
//!   plays no Warp for a suspended game, so the box showed over Core. Now, for that quiet close, Core keeps the game's
//!   windows under its own: every 30 ms each visible window of the game's processes is sent to the bottom of the stack
//!   (`SetWindowPos(HWND_BOTTOM)`, without activating anything and without waiting on the game), and launcher.rs's close
//!   loop checks for the box every 30 ms instead of 250 ms (`poll`). Core's own windows are never touched: no focus is
//!   taken, nothing is made topmost, so Steam's silent rule and the Control Center are left alone.
//! - **H2, the faint boxes over P3R's art.** For the first 2 s of the same close, every window that sits over Core's
//!   window, and every window of the game's that shows, is logged once with its class, program and place
//!   (`[core:over]`), so his next tour shows what they were.
//!
//! It runs until the game's processes have ended, or 15 s.
//!
//! Core 3.3.0 (his 3.2.0 tour I3, "Close fully flashes a bright window"): Close fully in Quick Resume now ends a suspended
//! game at once without waking it (resume.rs `force_close`, his default), so it can't draw at all. For the closes that
//! still wake a game to let it save (an emulated game, and launcher.rs's close of a suspended game), every visible window of
//! the game is moved off screen *before* the thaw, on the caller's thread: the request is queued to the game's own frozen
//! thread (`SWP_ASYNCWINDOWPOS`), so it is the first thing it does when it wakes, before it draws. Moved, never hidden: a
//! close asks only visible windows (launcher.rs `main_windows`), so a hidden game never heard it and was ended unsaved, and
//! an emulator's save key needs a window to go to. The 30 ms push to the bottom still runs after it. A game that is still
//! there at the end (its close failed, or a power off was called off) gets its windows back where they were.

use std::sync::atomic::{AtomicU32, Ordering};
use std::time::{Duration, Instant};

/// How often Core keeps the game's windows down, and the close loop's poll while this runs.
pub const TICK: Duration = Duration::from_millis(30);
/// How long the windows over Core are logged.
const PROBE: Duration = Duration::from_secs(2);
/// The longest it keeps going.
const LIMIT: Duration = Duration::from_secs(15);

/// 3.3.0 (I3): where a woken game's windows wait while it closes (Windows' own "minimised" spot, off every screen).
#[cfg_attr(not(windows), allow(dead_code))]
const OFF_SCREEN: i32 = -32000;

/// Pure: whether a window still waits where `move_away` put it. Not to the pixel: Windows counts the place of a game that
/// ignores its display scaling (an older game on the 4K TV) in that game's own larger pixels, and rounds it.
#[cfg_attr(not(windows), allow(dead_code))]
fn still_away(left: i32, top: i32) -> bool { (left - OFF_SCREEN).abs() <= 16 && (top - OFF_SCREEN).abs() <= 16 }

/// Quiet closes under way (usually 0 or 1).
static ACTIVE: AtomicU32 = AtomicU32::new(0);
/// Closes that failed so far: the quiet close under way ends as this moves on.
static FAILED: AtomicU32 = AtomicU32::new(0);

/// launcher.rs's `close` (one line): it failed, so the game stays and its windows come back at once, not after `LIMIT`.
pub fn failed() { FAILED.fetch_add(1, Ordering::AcqRel); }

/// Pure: whether a quiet close goes on: the game still lives, no close failed since it began, and time is left.
fn goes_on(elapsed: Duration, alive: bool, failed_at_start: u32, failed_now: u32) -> bool {
    alive && failed_at_start == failed_now && elapsed < LIMIT
}

/// launcher.rs's close loop (one line): the poll to use, 30 ms while a quiet close is under way.
pub fn poll(usual: Duration) -> Duration { if ACTIVE.load(Ordering::Acquire) > 0 { usual.min(TICK) } else { usual } }

/// Pure: the probe's line for one window.
pub fn over_line(title_of_game: &str, whose: &str, class: &str, exe: &str, rect: (i32, i32, i32, i32), topmost: bool) -> String {
    format!("[core:over] closing {title_of_game}: {whose} window [{class}] {exe} at {},{} to {},{}{}", rect.0, rect.1, rect.2, rect.3,
        if topmost { " topmost" } else { "" })
}

/// resume.rs's `before_close` (one line): a suspended game is about to be woken to close. Runs on its own thread.
pub fn begin(app: &tauri::AppHandle, title: &str, pids: Vec<u32>) {
    if pids.is_empty() { return; }
    let main = crate::eternal::window_lookup::main_window(app).and_then(|window| window.hwnd().ok()).map_or(0, |hwnd| hwnd.0 as isize);
    let failed_at_start = FAILED.load(Ordering::Acquire);
    // 3.3.0 (I3): moved away before the thaw, not raced by the thread below.
    let away: Vec<Seen> = platform::game_windows(&pids).into_iter().filter(|window| platform::move_away(window.hwnd)).collect();
    let title = title.to_owned();
    crate::log::info(&format!("[core:close] {title}: {} window(s) moved off screen before it wakes", away.len()));
    let kept = away.clone();
    ACTIVE.fetch_add(1, Ordering::AcqRel);
    let spawned = std::thread::Builder::new().name("Core quiet close".into()).spawn(move || {
        crate::log::info(&format!("[core:close] {title}: quiet close, keeping its windows under Core every {} ms", TICK.as_millis()));
        let started = Instant::now();
        let mut pushed = 0u32;
        let mut prompt = false;
        let mut seen: Vec<isize> = Vec::new();
        while goes_on(started.elapsed(), platform::any_alive(&pids), failed_at_start, FAILED.load(Ordering::Acquire)) {
            let found = platform::game_windows(&pids);
            for window in &found {
                if platform::push_down(window.hwnd) { pushed += 1; }
                if window.class == "#32770" && !prompt {
                    prompt = true;
                    crate::log::info(&format!("[core:close] {title}: kept the game's quit box under Core ({} ms in)", started.elapsed().as_millis()));
                }
            }
            if started.elapsed() < PROBE {
                for window in found.iter().chain(platform::over(main).iter()) {
                    if seen.contains(&window.hwnd) { continue; }
                    seen.push(window.hwnd);
                    let whose = if pids.contains(&window.pid) { "the game's" } else { "a" };
                    crate::log::info(&over_line(&title, whose, &window.class, &window.exe, window.rect, window.topmost));
                }
            }
            std::thread::sleep(TICK);
        }
        ACTIVE.fetch_sub(1, Ordering::AcqRel);
        let ended = !platform::any_alive(&pids);
        crate::log::info(&format!("[core:close] {title}: quiet close over after {} ms ({}; {pushed} window move(s), quit box {}, {} window(s) seen in the first 2 s)",
            started.elapsed().as_millis(), if ended { "the game has ended" } else { "gave up waiting" }, if prompt { "seen" } else { "not seen" }, seen.len()));
        if !ended {
            let back = away.iter().filter(|window| platform::move_back(window)).count();
            crate::log::info(&format!("[core:close] {title}: it's still running, {back} window(s) put back where they were"));
        }
    });
    if spawned.is_err() {
        ACTIVE.fetch_sub(1, Ordering::AcqRel);
        for window in &kept { platform::move_back(window); }
    }
}

#[derive(Clone, Debug)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Seen { hwnd: isize, pid: u32, class: String, exe: String, rect: (i32, i32, i32, i32), topmost: bool }

#[cfg(windows)]
mod platform {
    use super::Seen;
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, LPARAM, RECT, STILL_ACTIVE};
    use windows_sys::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows_sys::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
        PROCESS_QUERY_LIMITED_INFORMATION};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetClassNameW, GetWindowLongPtrW, GetWindowRect, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, SetWindowPos, GWL_EXSTYLE, HWND_BOTTOM, SWP_ASYNCWINDOWPOS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER,
        SWP_NOSIZE, SWP_NOZORDER, WS_EX_TOPMOST};
    use super::OFF_SCREEN;

    pub fn any_alive(pids: &[u32]) -> bool {
        pids.iter().any(|&pid| unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() { return false; }
            let mut code = 0u32;
            let running = GetExitCodeProcess(process, &mut code) != 0 && code == STILL_ACTIVE as u32;
            CloseHandle(process);
            running
        })
    }

    fn exe_of(pid: u32) -> String {
        unsafe {
            let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
            if process.is_null() { return String::new(); }
            let mut path = [0u16; 512];
            let mut length = path.len() as u32;
            let named = QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut length) != 0;
            CloseHandle(process);
            if !named { return String::new(); }
            let full = String::from_utf16_lossy(&path[..length as usize]);
            full.rsplit(['\\', '/']).next().unwrap_or(&full).to_string()
        }
    }

    fn describe(hwnd: HWND, pid: u32) -> Option<Seen> {
        unsafe {
            if IsWindowVisible(hwnd) == 0 { return None; }
            let mut cloaked = 0u32;
            if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED as u32, (&mut cloaked as *mut u32).cast(), 4) >= 0 && cloaked != 0 { return None; }
            let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            if GetWindowRect(hwnd, &mut rect) == 0 || rect.right <= rect.left || rect.bottom <= rect.top { return None; }
            let mut class = [0u16; 128];
            let length = GetClassNameW(hwnd, class.as_mut_ptr(), class.len() as i32).max(0) as usize;
            let style = GetWindowLongPtrW(hwnd, GWL_EXSTYLE) as u32;
            Some(Seen { hwnd: hwnd as isize, pid, class: String::from_utf16_lossy(&class[..length]), exe: exe_of(pid),
                rect: (rect.left, rect.top, rect.right, rect.bottom), topmost: style & WS_EX_TOPMOST != 0 })
        }
    }

    /// The game's visible top-level windows.
    pub fn game_windows(pids: &[u32]) -> Vec<Seen> {
        struct Search<'a> { pids: &'a [u32], found: Vec<Seen> }
        unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
            let search = unsafe { &mut *(data as *mut Search) };
            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
            if search.pids.contains(&pid) { if let Some(seen) = describe(hwnd, pid) { search.found.push(seen); } }
            1
        }
        let mut search = Search { pids, found: Vec::new() };
        unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
        search.found
    }

    /// Every visible window above Core's main window, front to back (at most 12).
    pub fn over(main: isize) -> Vec<Seen> {
        if main == 0 { return Vec::new(); }
        struct Search { main: isize, mine: u32, found: Vec<Seen> }
        unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
            let search = unsafe { &mut *(data as *mut Search) };
            if hwnd as isize == search.main { return 0; }
            let mut pid = 0u32;
            unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
            if pid != search.mine { if let Some(seen) = describe(hwnd, pid) { search.found.push(seen); } }
            if search.found.len() >= 12 { 0 } else { 1 }
        }
        let mut search = Search { main, mine: std::process::id(), found: Vec::new() };
        unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
        search.found
    }

    /// 3.3.0 (I3): moves the window off screen, queued to its own (frozen) thread, so it runs first when it wakes. Never
    /// activates anything, never waits on the game. A minimised window shows nothing: it stays as it is.
    pub fn move_away(hwnd: isize) -> bool {
        unsafe {
            IsIconic(hwnd as HWND) == 0 && SetWindowPos(hwnd as HWND, HWND_BOTTOM, OFF_SCREEN, OFF_SCREEN, 0, 0,
                SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS) != 0
        }
    }

    /// A window `move_away` moved, back where it was, unless it's gone or the game has placed it itself since.
    pub fn move_back(window: &Seen) -> bool {
        unsafe {
            let hwnd = window.hwnd as HWND;
            let mut pid = 0u32;
            GetWindowThreadProcessId(hwnd, &mut pid);
            let mut rect = RECT { left: 0, top: 0, right: 0, bottom: 0 };
            pid == window.pid && IsIconic(hwnd) == 0 && GetWindowRect(hwnd, &mut rect) != 0 && super::still_away(rect.left, rect.top)
                && SetWindowPos(hwnd, HWND_BOTTOM, window.rect.0, window.rect.1, 0, 0,
                    SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS) != 0
        }
    }

    /// The window to the bottom of the stack (which also drops "always on top"), never activated, never waited on.
    pub fn push_down(hwnd: isize) -> bool {
        unsafe { SetWindowPos(hwnd as HWND, HWND_BOTTOM, 0, 0, 0, 0,
            SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER | SWP_ASYNCWINDOWPOS) != 0 }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Seen;
    pub fn any_alive(_pids: &[u32]) -> bool { false }
    pub fn game_windows(_pids: &[u32]) -> Vec<Seen> { Vec::new() }
    pub fn over(_main: isize) -> Vec<Seen> { Vec::new() }
    pub fn push_down(_hwnd: isize) -> bool { false }
    pub fn move_away(_hwnd: isize) -> bool { false }
    pub fn move_back(_window: &Seen) -> bool { false }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_close_loop_polls_every_30_ms_only_during_a_quiet_close() {
        assert_eq!(poll(Duration::from_millis(250)), Duration::from_millis(250));
        ACTIVE.fetch_add(1, Ordering::AcqRel);
        assert_eq!(poll(Duration::from_millis(250)), TICK);
        assert_eq!(poll(Duration::from_millis(10)), Duration::from_millis(10));
        ACTIVE.fetch_sub(1, Ordering::AcqRel);
    }

    #[test]
    fn woken_windows_wait_off_every_screen() {
        // 3.3.0 (I3): Windows' own minimised spot; no monitor reaches it.
        assert_eq!(OFF_SCREEN, -32000);
        assert!(still_away(-32000, -32000));
        assert!(still_away(-31998, -32001), "a scaled game's place is rounded");
        assert!(!still_away(0, 0) && !still_away(-1920, 0), "the game has placed it itself, or it's on a screen left of the TV");
    }

    #[test]
    fn a_quiet_close_ends_with_the_game_the_time_or_a_failed_close() {
        assert!(goes_on(Duration::from_secs(3), true, 4, 4));
        assert!(!goes_on(Duration::from_secs(3), false, 4, 4), "the game has ended");
        assert!(!goes_on(Duration::from_secs(3), true, 4, 5), "its close failed: the windows come back at once");
        assert!(!goes_on(LIMIT, true, 4, 4));
    }

    #[test]
    fn the_probe_line_names_class_program_and_place() {
        let text = over_line("Persona 3 Reload", "the game's", "#32770", "P3R.exe", (800, 400, 1120, 560), true);
        assert_eq!(text, "[core:over] closing Persona 3 Reload: the game's window [#32770] P3R.exe at 800,400 to 1120,560 topmost");
    }
}
