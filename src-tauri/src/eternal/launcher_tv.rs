//! Core 3.4.0 (his 3.3.0 tour 10, "Second screen: shows launcher on game launch"): a launcher window that opens on the
//! monitor under the TV goes to the TV, where Warp's launch screen covers it. Windows puts a new window on its own
//! primary screen or wherever the program last was, and the launch screen only covers the TV, so a platform launcher
//! (Rockstar, Battle.net, Epic) or a game's own launcher was left in full view on the monitor while the game started.
//!
//! One hook in launch_curtain.rs's cover branch (`keep_on_tv`), asked while Warp covers the launch. It moves only
//! - a launcher Warp already covers (warp_launchers.rs), or a window from the game's own folder that isn't the game's
//!   drawn window yet (a game's own launcher),
//! - when it sits on another screen than Core's window,
//! - never for a game he opened on the monitor (second_open.rs), and never Steam (Steam stays silent).
//!
//! The window keeps its size and goes to the middle of the screen games go to (his screen choice, else the TV), without
//! taking focus or changing the order: Warp's curtain then covers it as on one screen. Each window is moved once, so a
//! launcher the player drags back is left alone. Log prefix `[core:launch]`.

use std::collections::HashSet;
use std::sync::Mutex;

/// Windows already moved in this run (the launch watcher looks several times a second).
static MOVED: Mutex<Option<HashSet<isize>>> = Mutex::new(None);
/// Forget older windows past this many (handles are reused by Windows over a long session).
const REMEMBER: usize = 64;

/// Pure: whether the window's program lives in the game's own folder (a game's own launcher), by path.
pub fn in_game_folder(exe: &str, dir: &str) -> bool {
    let norm = |text: &str| text.replace('/', "\\").trim_end_matches('\\').to_ascii_lowercase();
    let (exe, dir) = (norm(exe), norm(dir));
    !dir.is_empty() && dir.len() > 3 && exe.starts_with(&format!("{dir}\\"))
}

/// Pure: Steam's own programs are never moved (his rule: Steam stays silent and in the background).
pub fn steam_program(exe: &str) -> bool {
    let file = exe.rsplit(['\\', '/']).next().unwrap_or("").to_ascii_lowercase();
    matches!(file.as_str(), "steam.exe" | "steamwebhelper.exe" | "steamservice.exe" | "gameoverlayui.exe")
}

/// Pure: remembers a window as moved; false when it was moved already.
fn first_time(moved: &mut HashSet<isize>, window: isize) -> bool {
    if moved.contains(&window) { return false; }
    if moved.len() >= REMEMBER { moved.clear(); }
    moved.insert(window)
}

/// The launch screen covers the launch and `front` is in front. `covered_launcher`: Warp covers it as a platform
/// launcher; `game_drawn`: front is the game's own identified window; `game_dir`: the game's folder, when known.
#[cfg(windows)]
pub(crate) fn keep_on_tv(app: &tauri::AppHandle, main: isize, front: isize, game_id: &str, covered_launcher: bool,
    game_drawn: bool, game_dir: Option<&str>) {
    use windows_sys::Win32::Graphics::Gdi::{MonitorFromWindow, MONITOR_DEFAULTTONULL};
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, GetWindowThreadProcessId, IsIconic, IsWindowVisible, SM_CMONITORS};
    if main == 0 || front == 0 || main == front || game_drawn { return; }
    if unsafe { GetSystemMetrics(SM_CMONITORS) } < 2 { return; }
    unsafe {
        if IsWindowVisible(front as _) == 0 || IsIconic(front as _) != 0 { return; }
        let here = MonitorFromWindow(main as _, MONITOR_DEFAULTTONULL);
        let there = MonitorFromWindow(front as _, MONITOR_DEFAULTTONULL);
        if here.is_null() || there.is_null() || here == there { return; }
    }
    if crate::eternal::second_open::headed_for_monitor(game_id) { return; }
    let mut pid = 0u32;
    unsafe { GetWindowThreadProcessId(front as _, &mut pid) };
    if pid == 0 || pid == std::process::id() { return; }
    let Some(exe) = crate::launcher::exe_of(pid) else { return };
    if steam_program(&exe) { return; }
    let own_launcher = game_dir.is_some_and(|dir| in_game_folder(&exe, dir));
    if !covered_launcher && !own_launcher { return; }
    {
        let mut moved = MOVED.lock().unwrap_or_else(|error| error.into_inner());
        if !first_time(moved.get_or_insert_with(HashSet::new), front) { return; }
    }
    let file = exe.rsplit(['\\', '/']).next().unwrap_or("").to_owned();
    let Some(output) = crate::display_modes::destination(app).or_else(|| crate::eternal::two_screens::layout(app).tv.map(|screen| screen.id)) else {
        crate::log::info(&format!("[core:launch] {file} opened on another screen; no TV found to move it to"));
        return;
    };
    let moved = crate::display_modes::position_window(front as _, &output, false);
    crate::log::info(&format!("[core:launch] {file} opened on another screen than Core's: {} (under the launch screen, {})",
        if moved { "moved to the TV" } else { "left where it is (the move was refused or it is already there)" },
        if covered_launcher { "a platform launcher" } else { "the game's own launcher" }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_game_s_own_launcher_is_found_by_its_folder() {
        assert!(in_game_folder(r"D:\Games\Red Dead Redemption 2\PlayRDR2.exe", r"D:\Games\Red Dead Redemption 2"));
        assert!(in_game_folder(r"d:/games/foo/bin/Launcher.exe", r"D:\Games\Foo\"));
        assert!(!in_game_folder(r"D:\Games\Foobar\Launcher.exe", r"D:\Games\Foo"));
        assert!(!in_game_folder(r"C:\Windows\explorer.exe", r"C:\"));
        assert!(!in_game_folder(r"D:\Games\Foo\a.exe", ""));
    }

    #[test]
    fn steam_is_never_moved() {
        assert!(steam_program(r"C:\Program Files (x86)\Steam\steam.exe"));
        assert!(steam_program(r"C:\Program Files (x86)\Steam\bin\cef\cef.win7x64\steamwebhelper.exe"));
        assert!(!steam_program(r"C:\Program Files\Rockstar Games\Launcher\Launcher.exe"));
    }

    #[test]
    fn each_window_moves_once() {
        let mut moved = HashSet::new();
        assert!(first_time(&mut moved, 10));
        assert!(!first_time(&mut moved, 10));
        for window in 0..REMEMBER as isize { first_time(&mut moved, 100 + window); }
        assert!(moved.len() <= REMEMBER);
    }
}
