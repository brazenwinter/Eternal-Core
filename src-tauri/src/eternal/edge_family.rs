//! Core 2.0.0 (1.4.0 tour: "Controller stops on a second Edge page"). While Core is tracking a page it opened in
//! Edge (Buy's shop pages, websites on the Apps tab), a new top-level window of the same Edge process is taken in
//! too: a shop that opens its sign-in or checkout in a second window keeps the pad, and when that window closes the
//! pad goes back to the first one rather than Core giving up on the page. Called from launcher.rs's
//! app_return::observe (two small hooks, listed in UPSTREAM.md).

use std::sync::Mutex;

/// The other windows of the tracked Edge, newest last, for one hand-off ticket.
static FAMILY: Mutex<(u64, Vec<isize>)> = Mutex::new((0, Vec::new()));

#[cfg(windows)]
fn owner_of(hwnd: isize) -> u32 {
    use windows_sys::Win32::UI::WindowsAndMessaging::GetWindowThreadProcessId;
    let mut pid = 0;
    if hwnd != 0 { unsafe { GetWindowThreadProcessId(hwnd as _, &mut pid); } }
    pid
}
#[cfg(not(windows))]
fn owner_of(_: isize) -> u32 { 0 }

/// A new window `root` of the tracked browser's own process: Some((root, owner)), and the window that was tracked
/// joins the family. Only for pages opened in a browser, and only while the process is the one Core started (when
/// Core knows its birth).
pub fn adopt(ticket: u64, browser: bool, presented: Option<(isize, u32)>, root: isize, birth: Option<u64>) -> Option<(isize, u32)> {
    let (tracked, owner) = presented?;
    if !browser || root == 0 || root == tracked || owner == 0 || owner_of(root) != owner { return None; }
    #[cfg(windows)]
    if birth.is_some() && crate::launch_curtain::live_process_creation(owner) != birth { return None; }
    #[cfg(not(windows))]
    let _ = birth;
    let mut family = FAMILY.lock().unwrap_or_else(|e| e.into_inner());
    if family.0 != ticket { *family = (ticket, Vec::new()); }
    family.1.retain(|hwnd| *hwnd != root && *hwnd != tracked);
    family.1.push(tracked);
    family.1.truncate(8);
    crate::log::info("[core] edge: a second window of the same Edge joined; the controller follows it");
    Some((root, owner))
}

/// When the tracked window closed: the newest other window of the family that is still up, if any.
pub fn survivor(ticket: u64, closed: isize, owner: u32, usable: impl Fn(isize) -> bool) -> Option<(isize, u32)> {
    let mut family = FAMILY.lock().unwrap_or_else(|e| e.into_inner());
    if family.0 != ticket { return None; }
    family.1.retain(|hwnd| *hwnd != closed && owner_of(*hwnd) == owner && usable(*hwnd));
    let next = family.1.pop()?;
    crate::log::info("[core] edge: one window closed; the controller goes back to the other");
    Some((next, owner))
}
