//! Core 3.1.0 (Mark III plan, emulation item 10, "disc change while playing"): a Change disc row in Now Playing's options
//! (and Core's in-game menu) for a multi-disc game, emulator by emulator:
//!
//! - RetroArch: its local command port (network_cmd_enable, which Core's shortcut scheme turns on): open the tray, next
//!   disc, close the tray. Only for a game started from its disc list (.m3u), the way RetroArch's cores know all discs.
//! - DuckStation: its own Switch to Next Disc shortcut, which Core's scheme binds to Page Down (Page Up goes back), for a
//!   game started from its disc list.
//! - Dolphin: started from a disc list, Dolphin changes discs by itself when the game asks (`AutoDiscChange`, set for that
//!   launch only), so the row says so and does nothing.
//! - PCSX2 and the rest: Core can't change their disc from outside; the row says how in the emulator's own menu.
//!
//! Which disc is in is counted from the start disc and Core's own changes (the emulators don't say).

use std::collections::HashMap;
use std::path::Path;
use std::sync::{LazyLock, Mutex};
use tauri::{AppHandle, Manager};

fn log(message: &str) { crate::log::info(&format!("[core:disc] {message}")); }

/// The row's facts for one running game.
#[derive(serde::Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct DiscState {
    pub discs: usize,
    pub current: usize,
    /// "retroarch", "duckstation", "dolphin" (by itself) or "none" (Core can't).
    pub way: &'static str,
    /// The row's second line.
    pub line: String,
}

static CURRENT: LazyLock<Mutex<HashMap<String, usize>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn playlist(rom: &Path) -> bool { rom.extension().is_some_and(|ext| ext.eq_ignore_ascii_case("m3u") || ext.eq_ignore_ascii_case("m3u8")) }

/// How this emulator changes discs for a game started from `rom` (pure, tested).
pub(crate) fn way(preset: &str, from_list: bool) -> (&'static str, &'static str) {
    match (preset, from_list) {
        ("retroarch", true) => ("retroarch", "A puts the next disc in"),
        ("duckstation", true) => ("duckstation", "A puts the next disc in"),
        ("dolphin", true) => ("dolphin", "Dolphin changes discs by itself when the game asks"),
        ("dolphin", false) => ("none", "Dolphin changes discs from its own menu: Emulation, then Change Disc"),
        ("retroarch" | "duckstation", false) => ("none", "Only for a game started from its disc list. Install it again from your RomM to get one"),
        ("pcsx2", _) => ("none", "PCSX2 changes discs from its own menu: press Esc, then Change Disc"),
        _ => ("none", "Core can't change this emulator's disc. Its own menu can"),
    }
}

/// The disc after `current` of `count`, round to the first after the last.
pub(crate) fn next_disc(current: usize, count: usize) -> usize { if count == 0 { 1 } else if current >= count { 1 } else { current + 1 } }

/// At each launch (emulators.rs): the start disc is the one in.
pub(crate) fn reset(game_id: &str, rom: &Path) {
    let start = if playlist(rom) { 1 } else {
        rom.file_name().and_then(|name| super::romm_files::disc_number(&name.to_string_lossy())).map_or(1, usize::from)
    };
    if let Ok(mut current) = CURRENT.lock() { current.insert(game_id.to_string(), start); }
}

/// Before a Dolphin launch from a disc list: Dolphin swaps discs itself when the game asks, for this launch only.
pub(crate) fn dolphin_options(rom: &Path) -> Vec<String> {
    if playlist(rom) { vec!["--config".into(), "Dolphin.Core.AutoDiscChange=True".into()] } else { Vec::new() }
}

pub(crate) fn state(app: &AppHandle, game_id: &str) -> Option<DiscState> {
    let setup = {
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().ok()?;
        crate::emulators::core_romm::game_setup(&user, game_id)?
    };
    let discs = crate::emulators::core_romm::disc_paths(&setup).len();
    if discs < 2 { return None; }
    let current = CURRENT.lock().ok().and_then(|map| map.get(game_id).copied()).unwrap_or(1).clamp(1, discs);
    let (way, line) = way(&setup.preset, playlist(&setup.rom));
    let line = if way == "retroarch" || way == "duckstation" { format!("Disc {current} of {discs} · {line}") } else { line.to_string() };
    Some(DiscState { discs, current, way, line })
}

fn retroarch(command: &str) -> Result<(), String> {
    let socket = std::net::UdpSocket::bind("127.0.0.1:0").map_err(|_| "RetroArch didn't answer")?;
    socket.send_to(command.as_bytes(), "127.0.0.1:55355").map(|_| ()).map_err(|_| "RetroArch didn't answer".into())
}

#[cfg(windows)]
fn press(vk: u16) {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_EXTENDEDKEY, KEYEVENTF_KEYUP};
    let event = |up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
        wVk: vk, wScan: 0, dwFlags: KEYEVENTF_EXTENDEDKEY | if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } } };
    unsafe {
        SendInput(1, &event(false), std::mem::size_of::<INPUT>() as i32);
        std::thread::sleep(std::time::Duration::from_millis(80));
        SendInput(1, &event(true), std::mem::size_of::<INPUT>() as i32);
    }
}
#[cfg(not(windows))]
fn press(_vk: u16) {}

/// Waits (up to two seconds) for the emulator's own window to be in front again, once Core's panel has closed.
fn emulator_in_front(executable: &str) -> bool {
    let Some(program) = Path::new(executable).file_name().and_then(|name| name.to_str()) else { return false };
    let pids = super::procs::pids_named(program);
    for _ in 0..20 {
        if super::procs::foreground_pid().is_some_and(|front| pids.contains(&front)) { return true; }
        std::thread::sleep(std::time::Duration::from_millis(100));
    }
    false
}

/// How many steps, and which way, from the disc in to `target` (pure, tested): forward is "next".
pub(crate) fn steps_to(current: usize, target: usize) -> (bool, usize) {
    if target >= current { (true, target - current) } else { (false, current - target) }
}

/// Puts the next disc in (round to disc 1 after the last), or disc `pick` (board M31Disc: the disc he chose in
/// Activities). Blocking: run off the main thread.
pub(crate) fn change(app: &AppHandle, game_id: &str, pick: Option<usize>) -> Result<DiscState, String> {
    let setup = {
        let state = app.state::<crate::store::AppState>();
        let user = state.user.lock().map_err(|_| "busy")?;
        crate::emulators::core_romm::game_setup(&user, game_id).ok_or("This game isn't an emulated game Core knows")?
    };
    let before = state(app, game_id).ok_or("This game has one disc")?;
    let target = pick.map_or_else(|| next_disc(before.current, before.discs), |disc| disc.clamp(1, before.discs));
    // Round to the first disc after the last: back as many times as it takes.
    let (forward, steps) = steps_to(before.current, target);
    if steps == 0 { return Ok(before); }
    match before.way {
        "retroarch" => {
            retroarch("DISK_EJECT_TOGGLE")?;
            std::thread::sleep(std::time::Duration::from_millis(400));
            for _ in 0..steps {
                retroarch(if forward { "DISK_NEXT" } else { "DISK_PREV" })?;
                std::thread::sleep(std::time::Duration::from_millis(150));
            }
            std::thread::sleep(std::time::Duration::from_millis(250));
            retroarch("DISK_EJECT_TOGGLE")?;
        }
        "duckstation" => {
            if !emulator_in_front(&setup.executable) { return Err("DuckStation isn't in front".into()); }
            // Page Down: Switch to Next Disc; Page Up: Previous (Core's shortcut scheme writes both).
            let key = if forward { 0x22u16 } else { 0x21u16 };
            for _ in 0..steps { press(key); std::thread::sleep(std::time::Duration::from_millis(250)); }
        }
        _ => return Err(before.line),
    }
    if let Ok(mut current) = CURRENT.lock() { current.insert(game_id.to_string(), target); }
    log(&format!("{game_id}: disc {} to disc {target} of {} through {}", before.current, before.discs, before.way));
    state(app, game_id).ok_or_else(|| "The disc list went away".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_emulator_says_how_it_changes_discs() {
        assert_eq!(way("retroarch", true).0, "retroarch");
        assert_eq!(way("duckstation", true).0, "duckstation");
        assert_eq!(way("dolphin", true).0, "dolphin");
        assert_eq!(way("duckstation", false).0, "none");
        assert!(way("pcsx2", false).1.contains("Change Disc"));
        assert_eq!(way("flycast", true).0, "none");
    }

    #[test]
    fn steps_to_the_chosen_disc() {
        assert_eq!(steps_to(1, 3), (true, 2));
        assert_eq!(steps_to(3, 1), (false, 2));
        assert_eq!(steps_to(2, 2), (true, 0));
    }

    #[test]
    fn the_next_disc_goes_round() {
        assert_eq!(next_disc(1, 3), 2);
        assert_eq!(next_disc(3, 3), 1);
        assert_eq!(next_disc(1, 0), 1);
    }

    #[test]
    fn dolphin_swaps_by_itself_only_from_a_list() {
        assert_eq!(dolphin_options(Path::new("C:/g/Game.m3u")), vec!["--config".to_string(), "Dolphin.Core.AutoDiscChange=True".to_string()]);
        assert!(dolphin_options(Path::new("C:/g/Game (Disc 1).rvz")).is_empty());
    }

    #[test]
    fn the_start_disc_is_read_from_the_name() {
        reset("custom:x", Path::new("C:/g/Game (Disc 2).iso"));
        assert_eq!(CURRENT.lock().unwrap().get("custom:x"), Some(&2));
        reset("custom:x", Path::new("C:/g/Game.m3u"));
        assert_eq!(CURRENT.lock().unwrap().get("custom:x"), Some(&1));
    }
}
