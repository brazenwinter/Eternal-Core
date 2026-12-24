//! Core 3.1.0 (T2): a shop's Edge window is followed as a window, not as a process.
//!
//! Buy opens a shop's page with `msedge.exe --app=…` (launcher::open_site_window). When Edge is already running, that
//! process hands the page to the running Edge and exits at once, so a watch tied to it ends before the page is even
//! shown. On the 3.0.0 tour Core took the screen back about four minutes after he closed the Fanatical page.
//!
//! Here Core notes Edge's windows before the link opens, takes the new ones that appear, and polls them. The moment
//! the last of them closes (or is minimised), Core comes forward, unless he has put another program in front on
//! purpose, and says "app-focus-returned" with the same id as Aster's own return watch (the page ignores a second one).
//! Log: `[core] site window closed; Core in front after N ms`.

use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

/// How long Core looks for the new Edge window after opening the link.
const FIND_FOR: Duration = Duration::from_secs(12);
/// How often the window is checked while it's open.
const POLL: Duration = Duration::from_millis(150);
/// A shop's page left open longer than this is no longer followed.
const FOLLOW_AT_MOST: Duration = Duration::from_secs(3 * 3600);

/// The windows that came with the link: those not there before.
pub fn fresh(before: &[isize], now: &[isize]) -> Vec<isize> {
    now.iter().copied().filter(|hwnd| !before.contains(hwnd)).collect()
}

/// What Core does when the shop's windows have gone, given what is in front: nothing when Core already is, come
/// forward over Edge, the desktop or nothing, and stay put when he chose another program.
#[derive(Debug, PartialEq)]
pub enum After { AlreadyFront, ComeForward, LeaveIt }

pub fn after(core_front: bool, front_exe: Option<&str>) -> After {
    if core_front { return After::AlreadyFront; }
    match front_exe.map(str::to_ascii_lowercase).as_deref() {
        None | Some("msedge.exe" | "explorer.exe" | "applicationframehost.exe" | "searchhost.exe" | "shellexperiencehost.exe") => After::ComeForward,
        Some(_) => After::LeaveIt,
    }
}

#[cfg(windows)]
mod native {
    use std::collections::HashMap;
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        EnumWindows, GetForegroundWindow, GetWindow, GetWindowLongPtrW, GetWindowThreadProcessId, IsIconic, IsWindow,
        IsWindowVisible, GWL_EXSTYLE, GW_OWNER, WS_EX_TOOLWINDOW,
    };

    fn owner(hwnd: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        pid
    }

    pub fn exe_name(pid: u32) -> Option<String> {
        let path = crate::launcher::exe_of(pid)?;
        Some(path.rsplit(['\\', '/']).next().unwrap_or(&path).to_string())
    }

    /// Edge's visible top-level windows.
    pub fn edge_windows() -> Vec<isize> {
        struct Scan { edge: HashMap<u32, bool>, found: Vec<isize> }
        unsafe extern "system" fn visit(hwnd: HWND, param: LPARAM) -> i32 {
            let scan = unsafe { &mut *(param as *mut Scan) };
            let shown = unsafe { IsWindowVisible(hwnd) != 0 && GetWindow(hwnd, GW_OWNER).is_null() };
            let tool = unsafe { GetWindowLongPtrW(hwnd, GWL_EXSTYLE) } & WS_EX_TOOLWINDOW as isize != 0;
            if !shown || tool { return 1; }
            let pid = owner(hwnd);
            let edge = *scan.edge.entry(pid).or_insert_with(|| exe_name(pid).is_some_and(|name| name.eq_ignore_ascii_case("msedge.exe")));
            if edge { scan.found.push(hwnd as isize); }
            1
        }
        let mut scan = Scan { edge: HashMap::new(), found: Vec::new() };
        unsafe { EnumWindows(Some(visit), &mut scan as *mut Scan as LPARAM) };
        scan.found
    }

    pub fn open(hwnd: isize) -> bool {
        let hwnd = hwnd as HWND;
        unsafe { IsWindow(hwnd) != 0 && IsWindowVisible(hwnd) != 0 && IsIconic(hwnd) == 0 }
    }

    pub fn front_exe() -> Option<String> {
        let front = unsafe { GetForegroundWindow() };
        if front.is_null() { return None; }
        exe_name(owner(front))
    }
}

/// Edge's windows before a link opens (empty off Windows).
pub fn before() -> Vec<isize> {
    #[cfg(windows)]
    { native::edge_windows() }
    #[cfg(not(windows))]
    { Vec::new() }
}

/// Follows the Edge window(s) a link opened, in a thread of its own, and brings Core forward the moment they close.
pub fn follow(app: AppHandle, before: Vec<isize>, id: String) {
    #[cfg(windows)]
    std::thread::spawn(move || {
        let started = Instant::now();
        let mut windows = Vec::new();
        while started.elapsed() < FIND_FOR {
            windows = fresh(&before, &native::edge_windows());
            if !windows.is_empty() { break; }
            std::thread::sleep(Duration::from_millis(100));
        }
        if windows.is_empty() {
            crate::log::info("[core] site window: no new Edge window seen; Core's usual return watch carries on");
            return;
        }
        crate::log::info(&format!("[core] site window found after {} ms; following it", started.elapsed().as_millis()));
        let opened = Instant::now();
        loop {
            std::thread::sleep(POLL);
            // A second window of the same visit (a shop's sign-in or checkout page) keeps the visit open.
            let now: Vec<isize> = fresh(&before, &native::edge_windows()).into_iter().filter(|hwnd| native::open(*hwnd)).collect();
            if now.is_empty() { break; }
            if opened.elapsed() > FOLLOW_AT_MOST {
                crate::log::info("[core] site window: open for three hours; no longer followed");
                return;
            }
        }
        let closed = Instant::now();
        let front = native::front_exe();
        match after(crate::eternal::procs::core_in_front(), front.as_deref()) {
            After::LeaveIt => {
                crate::log::info(&format!("[core] site window closed; {} is in front, so Core stays behind it", front.unwrap_or_default()));
                return;
            }
            After::ComeForward => crate::launcher::to_front(&app),
            After::AlreadyFront => {}
        }
        while !crate::eternal::procs::core_in_front() && closed.elapsed() < Duration::from_secs(2) {
            std::thread::sleep(Duration::from_millis(30));
        }
        crate::log::info(&format!("[core] site window closed; Core in front after {} ms{}", closed.elapsed().as_millis(),
            if crate::eternal::procs::core_in_front() { "" } else { " (Windows kept another window in front)" }));
        let _ = app.emit("app-focus-returned", id);
    });
    #[cfg(not(windows))]
    { let _ = (app, before, id, Instant::now(), FIND_FOR, POLL, FOLLOW_AT_MOST); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_new_windows_are_followed() {
        assert_eq!(fresh(&[1, 2], &[2, 3, 1, 4]), vec![3, 4]);
        assert!(fresh(&[1], &[1]).is_empty());
    }

    #[test]
    fn core_comes_forward_unless_he_chose_another_program() {
        assert_eq!(after(true, Some("game.exe")), After::AlreadyFront);
        assert_eq!(after(false, None), After::ComeForward);
        assert_eq!(after(false, Some("msedge.exe")), After::ComeForward);
        assert_eq!(after(false, Some("Explorer.EXE")), After::ComeForward);
        assert_eq!(after(false, Some("eldenring.exe")), After::LeaveIt);
    }
}
