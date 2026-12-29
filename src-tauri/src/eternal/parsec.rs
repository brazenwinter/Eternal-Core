//! Core 3.4.0 (his 3.3.0 question, tour 37, his answer: "for friends joining his games"): Play together through Parsec.
//!
//! Core only reads and sets Parsec's hosting switch (`app_host` in Parsec's own config.txt), opens Parsec so he can invite,
//! and presses Parsec's accept shortcut (Ctrl+F1) when he asks from the controller. A hosting change needs Parsec to
//! restart, so Core restarts it only when no game runs (the front end says so too): never during a game. Nothing else in
//! Parsec's files is read or written; its sign-in (user.bin) is never opened. The config is written the safe way: never
//! before it was read, never emptied, through a temp file and a rename, with the previous copy kept beside it.
//! How many may join is kept in Core (guests take P2 to P4); Parsec has no guest limit Core knows how to set.

use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ParsecState {
    pub installed: bool,
    pub running: bool,
    /// Parsec's own hosting switch, or None when its config couldn't be read.
    pub hosting: Option<bool>,
}

/// Pure: the hosting switch in Parsec's config text (`app_host = 1`), None when it isn't there.
pub fn read_hosting(text: &str) -> Option<bool> {
    text.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        (key.trim() == "app_host").then(|| value.trim().trim_start_matches('"').starts_with('1'))
    })
}

/// Pure: the config text with the hosting switch set, every other line kept exactly (line endings too).
pub fn with_hosting(text: &str, on: bool) -> String {
    let value = if on { "1" } else { "0" };
    let crlf = text.contains("\r\n");
    let mut found = false;
    let mut lines: Vec<String> = text.lines().map(|line| {
        if line.split_once('=').is_some_and(|(key, _)| key.trim() == "app_host") { found = true; format!("app_host = {value}") } else { line.to_owned() }
    }).collect();
    if !found { lines.push(format!("app_host = {value}")); }
    let mut out = lines.join(if crlf { "\r\n" } else { "\n" });
    if text.ends_with('\n') { out.push_str(if crlf { "\r\n" } else { "\n" }); }
    out
}

fn env_path(name: &str, tail: &[&str]) -> Option<PathBuf> {
    let mut path = PathBuf::from(std::env::var_os(name)?);
    for part in tail { path.push(part); }
    Some(path)
}

/// Parsec's config: the per-user install's first, then the shared install's.
fn config_path() -> Option<PathBuf> {
    [env_path("APPDATA", &["Parsec", "config.txt"]), env_path("ProgramData", &["Parsec", "config.txt"])]
        .into_iter().flatten().find(|path| path.is_file())
}

fn exe_path() -> Option<PathBuf> {
    [env_path("ProgramFiles", &["Parsec", "parsecd.exe"]), env_path("LOCALAPPDATA", &["Parsec", "parsecd.exe"]),
        env_path("APPDATA", &["Parsec", "parsecd.exe"])].into_iter().flatten().find(|path| path.is_file())
}

pub fn state() -> ParsecState {
    let hosting = config_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| read_hosting(&text));
    ParsecState { installed: exe_path().is_some(), running: !super::procs::pids_named("parsecd.exe").is_empty(), hosting }
}

/// Sets hosting on or off. Refused while a game runs (the restart would drop his guests mid-game); Parsec is restarted
/// only when it was running, so the change takes.
pub fn set_hosting(on: bool, game_running: bool) -> Result<ParsecState, String> {
    if game_running { return Err("Change hosting before a game starts: Parsec has to restart for it".into()); }
    let path = config_path().ok_or("Parsec's settings weren't found")?;
    let text = std::fs::read_to_string(&path).map_err(|_| "Parsec's settings couldn't be read".to_owned())?;
    if text.trim().is_empty() { return Err("Parsec's settings were empty, so Core left them alone".into()); }
    if read_hosting(&text) != Some(on) {
        let next = with_hosting(&text, on);
        let backup = path.with_extension("txt.core-before");
        let _ = std::fs::write(&backup, &text);
        let temp = path.with_extension("txt.core-new");
        std::fs::write(&temp, &next).map_err(|_| "Parsec's settings couldn't be saved".to_owned())?;
        std::fs::rename(&temp, &path).map_err(|_| { let _ = std::fs::remove_file(&temp); "Parsec's settings couldn't be saved".to_owned() })?;
        crate::log::info(&format!("[core:parsec] hosting turned {}", if on { "on" } else { "off" }));
        if !super::procs::pids_named("parsecd.exe").is_empty() { restart(); }
    }
    Ok(state())
}

#[cfg(windows)]
fn hidden(command: &mut std::process::Command) -> &mut std::process::Command {
    use std::os::windows::process::CommandExt;
    command.creation_flags(0x0800_0000)
}
#[cfg(not(windows))]
fn hidden(command: &mut std::process::Command) -> &mut std::process::Command { command }

fn restart() {
    let _ = hidden(std::process::Command::new("taskkill").args(["/IM", "parsecd.exe", "/F"])).status();
    std::thread::sleep(std::time::Duration::from_millis(1200));
    if let Some(exe) = exe_path() { let _ = std::process::Command::new(exe).spawn(); }
    crate::log::info("[core:parsec] Parsec restarted so the hosting change takes");
}

/// Opens Parsec (he pressed a button that says it will), to invite friends.
pub fn open() -> Result<(), String> {
    let exe = exe_path().ok_or("Parsec isn't installed")?;
    std::process::Command::new(exe).spawn().map(|_| ()).map_err(|_| "Parsec didn't open".to_owned())
}

/// Parsec's accept shortcut, Ctrl+F1, pressed for him from the controller.
#[cfg(windows)]
pub fn accept() -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP};
    const VK_CONTROL: u16 = 0x11;
    const VK_F1: u16 = 0x70;
    let key = |vk: u16, up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
        wVk: vk, wScan: 0, dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0 } } };
    let keys = [key(VK_CONTROL, false), key(VK_F1, false), key(VK_F1, true), key(VK_CONTROL, true)];
    let sent = unsafe { SendInput(keys.len() as u32, keys.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    crate::log::info("[core:parsec] accept pressed (Ctrl+F1)");
    if sent as usize == keys.len() { Ok(()) } else { Err("Windows didn't take the keys".into()) }
}
#[cfg(not(windows))]
pub fn accept() -> Result<(), String> { Err("Parsec is on Windows only".into()) }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hosting_is_read_and_set_without_touching_other_lines() {
        let text = "# Parsec\r\napp_host = 0\r\nhost_virtual_monitors = 1\r\n";
        assert_eq!(read_hosting(text), Some(false));
        let on = with_hosting(text, true);
        assert_eq!(on, "# Parsec\r\napp_host = 1\r\nhost_virtual_monitors = 1\r\n");
        assert_eq!(read_hosting(&on), Some(true));
        assert_eq!(read_hosting("encoder_bitrate = 10\n"), None);
        assert_eq!(with_hosting("encoder_bitrate = 10\n", true), "encoder_bitrate = 10\napp_host = 1\n");
    }
}
