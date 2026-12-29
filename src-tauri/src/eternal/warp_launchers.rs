//! Core 2.0.0, Warp over launchers (Vonn's 1.4.0 tour: "if a launcher is required for the game it still shouldn't
//! take over the screen, warp should stay the focus").
//!
//! Aster's launch watcher (launch_curtain.rs) treats a launcher's drawn window as a page the player has to use and
//! ends the launch scene for it, so the Rockstar Games Launcher (and the others below) took the screen. While Warp
//! is on, a known platform launcher's main window is cover instead: Warp stays in front until the game's own
//! window appears. Core steps aside when the launcher asks for something: at once for a dialog or a window it
//! owns (a sign-in, a licence, an update question), when the player presses A on Warp ("Launcher needs you"),
//! or by itself once the launcher has been up for 20 seconds without the game. One hook in launch_curtain.rs's
//! `configuration_window` asks `covers`.
//!
//! Core 2.1.0 (Vonn's 2.0.0 tour video: the Rockstar Games Launcher was drawn over Warp, then RDR's own grey window
//! for five seconds). 2.0 kept the launcher from ending Warp but not under it: the launch watcher dropped Warp's
//! topmost layer whenever a window it didn't know was in front, and the launcher was one. Now a covered launcher is
//! part of the launch for the curtain's order too (`covering_window`, asked by launch_curtain.rs's cover branch and
//! its `keep_above`), so Warp stays above it, and above every topmost window it raises (Rockstar's white banner),
//! until the game itself has drawn (first_frame.rs). Core never hands Warp over to a launcher by itself any more:
//! when one asks for something (a dialog, a window it owns), Warp says "Launcher needs you" and A shows it over Warp
//! (`show`); B hides it again (`hide`). Only if nothing has happened for 45 seconds does Warp show it by itself, so a
//! launcher waiting on the player is never left hidden. While a launcher is up, the launch counts as busy, so it
//! isn't given up for want of a game process (`busy`). After any raise of the curtain the picture-in-picture video
//! goes back above it (`lift_pip`).

use std::collections::HashMap;
use std::path::Path;
use std::sync::atomic::{AtomicBool, AtomicIsize, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};

/// Warp shows a launcher by itself once it has been up this long without the game (2.0 stepped aside after 20 s).
const PATIENCE: Duration = Duration::from_secs(45);
/// A launcher seen again after this long belongs to a new launch.
const FORGET: Duration = Duration::from_secs(180);
/// A launcher seen within this long is still up (the launch watcher looks several times a second).
const RECENT: Duration = Duration::from_secs(3);

/// Platform launchers that carry on to the game by themselves (no Play button to press): their windows are cover.
/// Rockstar's plain Launcher.exe, PlayGTAV and PlayRDR2 come from Aster's own list (launch_curtain::launcher_image).
const NAMES: [(&str, &str); 9] = [
    ("eadesktop.exe", "EA app"), ("ealauncher.exe", "EA app"),
    ("upc.exe", "Ubisoft Connect"), ("ubisoftconnect.exe", "Ubisoft Connect"), ("uplay.exe", "Ubisoft Connect"),
    ("battle.net.exe", "Battle.net"), ("epicgameslauncher.exe", "Epic Games Launcher"),
    ("rockstar-games-launcher.exe", "Rockstar Games Launcher"), ("socialclubhelper.exe", "Rockstar Games Launcher"),
];

struct Seen {
    first: Instant,
    last: Instant,
    name: &'static str,
    /// When the launcher last put up a dialog or a window it owns: it wants an answer.
    asked: Option<Instant>,
    /// One of its windows, to bring forward when the player asks to see it.
    window: isize,
}

static SEEN: LazyLock<Mutex<HashMap<u32, Seen>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// The player pressed A on Warp ("Show the launcher"), or Warp showed it by itself after `PATIENCE`.
static SHOWN: AtomicBool = AtomicBool::new(false);
/// Warp already showed the launcher by itself once in this launch (it never does twice: B is the player's word).
static SHOWN_BY_ITSELF: AtomicBool = AtomicBool::new(false);
/// The picture-in-picture window, once looked up.
static PIP: AtomicIsize = AtomicIsize::new(0);

/// Core 3.4.0 (N0277): a new launch starts with nothing remembered from the last one (a quick retry kept its launcher's
/// first sighting and its "shown" marks, so the 45 s patience and Warp's own showing went by the earlier launch).
pub(crate) fn reset() {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).clear();
    SHOWN.store(false, Ordering::Relaxed);
    SHOWN_BY_ITSELF.store(false, Ordering::Relaxed);
}

pub(crate) fn known(exe: &Path) -> Option<&'static str> {
    let file = exe.file_name()?.to_string_lossy().to_ascii_lowercase();
    if let Some((_, name)) = NAMES.iter().find(|(entry, _)| *entry == file) { return Some(name); }
    let path = exe.to_string_lossy();
    if crate::launch_curtain::launcher_image(&path) && !file.starts_with("red") { return Some("Rockstar Games Launcher"); }
    None
}

fn note(pid: u32, name: &'static str, window: isize, asking: bool) {
    let now = Instant::now();
    let Ok(mut seen) = SEEN.lock() else { return };
    seen.retain(|_, entry| now.duration_since(entry.last) < FORGET);
    if seen.is_empty() {
        // A new launch: the player's last answer belonged to the previous one.
        SHOWN.store(false, Ordering::Relaxed);
        SHOWN_BY_ITSELF.store(false, Ordering::Relaxed);
    }
    let entry = seen.entry(pid).or_insert_with(|| {
        crate::log::info(&format!("[core] warp: {name} is up; Warp stays in front until the game has drawn"));
        Seen { first: now, last: now, name, asked: None, window }
    });
    entry.last = now;
    if window != 0 && (entry.window == 0 || !asking) { entry.window = window; }
    if asking {
        if entry.asked.is_none_or(|at| now.duration_since(at) > RECENT) {
            crate::log::info(&format!("[core] warp: {name} wants an answer; Warp says so (A shows it)"));
        }
        entry.asked = Some(now);
    }
    if !SHOWN.load(Ordering::Relaxed) && !SHOWN_BY_ITSELF.load(Ordering::Relaxed)
        && now.duration_since(entry.first) >= PATIENCE {
        SHOWN_BY_ITSELF.store(true, Ordering::Relaxed);
        SHOWN.store(true, Ordering::Relaxed);
        crate::log::info(&format!("[core] warp: {name} has been up {} s without the game; showing it", PATIENCE.as_secs()));
        bring_forward(entry.window);
    }
}

/// Whether Warp keeps covering this launcher window (true), so Aster never treats it as a page to use and ends the
/// launch scene for it. 2.1.0: always while Warp is on; asking (a dialog, an owned window) only changes what Warp says.
pub(crate) fn covers(pid: u32, exe: &Path, asking: bool) -> bool {
    if !crate::eternal::warp::warp_on() { return false; }
    let Some(name) = known(exe) else { return false };
    note(pid, name, 0, asking);
    true
}

/// A window of a launcher Warp covers, for the curtain's order: `Some(true)` keeps Warp above it, `Some(false)` lets
/// it stand above Warp (the player asked to see it), `None` when it isn't a covered launcher's window.
#[cfg(windows)]
pub(crate) fn covering_window(hwnd: isize) -> Option<bool> {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetWindow, GetWindowThreadProcessId, GW_OWNER};
    if hwnd == 0 || !crate::eternal::warp::warp_on() { return None; }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(hwnd as _, &mut pid) };
    if pid == 0 || pid == std::process::id() { return None; }
    let exe = crate::launcher::exe_of(pid)?;
    let name = known(Path::new(&exe))?;
    let mut class = [0u16; 16];
    let length = unsafe { GetClassNameW(hwnd as _, class.as_mut_ptr(), class.len() as i32) }.max(0) as usize;
    let dialog = String::from_utf16_lossy(&class[..length]) == "#32770";
    let owned = unsafe { !GetWindow(hwnd as _, GW_OWNER).is_null() };
    note(pid, name, hwnd, dialog || owned);
    Some(!SHOWN.load(Ordering::Relaxed))
}
#[cfg(not(windows))]
pub(crate) fn covering_window(_hwnd: isize) -> Option<bool> { None }

/// A covered launcher is up: the launch is busy, as with a launcher page, and isn't given up for want of a game.
pub(crate) fn busy() -> bool {
    let now = Instant::now();
    SEEN.lock().is_ok_and(|seen| seen.values().any(|entry| now.duration_since(entry.last) < RECENT))
}

/// The game's own window is in front: a launcher the player looked at goes back under Warp.
pub(crate) fn game_in_front() {
    if SHOWN.swap(false, Ordering::Relaxed) { crate::log::info("[core] warp: the game is up; the launcher goes back under Warp"); }
}

#[derive(serde::Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct State {
    /// The launcher Warp is covering now.
    pub covering: Option<String>,
    /// It wants an answer (a dialog, a sign-in) or has been up a long time: "Launcher needs you".
    pub needs_you: bool,
    /// It stands over Warp now (A, or Warp showed it by itself): B hides it again.
    pub shown: bool,
}

/// What Warp's launch screen shows: the launcher it covers, whether it needs the player, whether it's shown.
pub fn state() -> State {
    let now = Instant::now();
    let Ok(seen) = SEEN.lock() else { return State::default() };
    let Some(entry) = seen.values().filter(|entry| now.duration_since(entry.last) < RECENT)
        .max_by_key(|entry| entry.last) else { return State::default() };
    State {
        covering: Some(entry.name.to_string()),
        needs_you: entry.asked.is_some_and(|at| now.duration_since(at) < Duration::from_secs(10))
            || now.duration_since(entry.first) >= Duration::from_secs(20),
        shown: SHOWN.load(Ordering::Relaxed),
    }
}

/// A on Warp while it covers a launcher ("Show the launcher"): the launcher stands over Warp until B or the game.
pub fn show() {
    if SHOWN.swap(true, Ordering::Relaxed) { return; }
    let window = {
        let now = Instant::now();
        SEEN.lock().ok().and_then(|seen| seen.values().filter(|entry| now.duration_since(entry.last) < RECENT)
            .max_by_key(|entry| entry.asked.unwrap_or(entry.first)).map(|entry| (entry.name, entry.window)))
    };
    if let Some((name, window)) = window {
        crate::log::info(&format!("[core] warp: showing {name} over Warp (A)"));
        bring_forward(window);
    }
}

/// B on Warp while a launcher stands over it: Warp covers it again.
pub fn hide() {
    if SHOWN.swap(false, Ordering::Relaxed) { crate::log::info("[core] warp: the launcher goes back under Warp (B)"); }
}

#[cfg(windows)]
fn bring_forward(window: isize) {
    use windows_sys::Win32::UI::WindowsAndMessaging::IsWindow;
    if window == 0 || unsafe { IsWindow(window as _) } == 0 { return; }
    std::thread::spawn(move || { crate::launcher::focus_window_firmly(window as _); });
}
#[cfg(not(windows))]
fn bring_forward(_window: isize) {}

/// After Warp's curtain has been raised to the top of the topmost band, the picture-in-picture video goes back above
/// it (Vonn's video, s18: the video vanished while Warp showed LOADING). Only the window's own place in the order
/// changes, never its position or the focus.
#[cfg(windows)]
pub(crate) fn lift_pip(app: &tauri::AppHandle) {
    use tauri::Manager;
    use windows_sys::Win32::UI::WindowsAndMessaging::{IsWindow, IsWindowVisible, SetWindowPos, HWND_TOPMOST,
        SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER, SWP_NOSIZE};
    if !crate::eternal::pip::is_open() { return; }
    let mut hwnd = PIP.load(Ordering::Relaxed);
    if hwnd == 0 || unsafe { IsWindow(hwnd as _) } == 0 {
        hwnd = app.get_webview_window(crate::eternal::pip::LABEL).and_then(|window| window.hwnd().ok())
            .map_or(0, |handle| handle.0 as isize);
        PIP.store(hwnd, Ordering::Relaxed);
    }
    if hwnd == 0 || unsafe { IsWindowVisible(hwnd as _) } == 0 { return; }
    unsafe { SetWindowPos(hwnd as _, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_NOOWNERZORDER); }
}
#[cfg(not(windows))]
pub(crate) fn lift_pip(_app: &tauri::AppHandle) {}

#[cfg(test)]
mod tests {
    #[test]
    fn knows_platform_launchers_only() {
        assert_eq!(super::known(std::path::Path::new(r"C:\Program Files\Electronic Arts\EA Desktop\EA Desktop\EADesktop.exe")), Some("EA app"));
        assert_eq!(super::known(std::path::Path::new(r"C:\Games\Foo\FooLauncher.exe")), None);
    }
}
