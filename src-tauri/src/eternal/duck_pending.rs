//! Core 3.4.0 (code check 54, notes N0174/N0177): a level Core lowered for an app that closed before it came back.
//!
//! Picture in picture (pip.rs, the game's sound to 30%) and Jarvis (duck.rs, every app to 20%) lower each app's own audio
//! session. Windows remembers a session's level for the program between runs, so a game that was closed while lowered
//! came back at 30% the next time, and lower again after the next video. Each lowering is now also kept here by the
//! program's path (lower case), in %LOCALAPPDATA%\Core\sound\lowered.json (paths and levels, nothing else). When the
//! program makes sound again at the level Core set, it goes back to the level it had; one changed by hand is left alone.
//! Checked at Core's start, whenever picture in picture lowers or brings back a game, and every 20 s for a few hours
//! while anything waits.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

/// A level read back within this of what Core set counts as untouched.
const SAME: f32 = 0.02;
/// How long the watch looks for a closed program to come back, and how often.
const WATCH_FOR: std::time::Duration = std::time::Duration::from_secs(6 * 3600);
const WATCH_EVERY: std::time::Duration = std::time::Duration::from_secs(20);

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct Kept { pub before: f32, pub set: f32 }

static FILE: Mutex<()> = Mutex::new(());
static WATCHING: AtomicBool = AtomicBool::new(false);

fn path() -> Option<std::path::PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| std::path::PathBuf::from(root).join("Core").join("sound").join("lowered.json"))
}

pub fn key(exe: &str) -> String { exe.trim().to_lowercase() }

fn load() -> HashMap<String, Kept> {
    let Some(path) = path() else { return HashMap::new() };
    std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// Written through a temporary file and a rename, the last copy kept beside it; an empty list removes the file (it is
/// Core's own bookkeeping, nothing of his).
fn save(map: &HashMap<String, Kept>) {
    let Some(path) = path() else { return };
    if map.is_empty() { let _ = std::fs::remove_file(&path); return; }
    if let Some(dir) = path.parent() { let _ = std::fs::create_dir_all(dir); }
    let Ok(text) = serde_json::to_string(map) else { return };
    let temp = path.with_extension("json.tmp");
    if std::fs::write(&temp, text).is_err() { return; }
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.old")); }
    let _ = std::fs::rename(&temp, &path);
}

fn edit<T>(work: impl FnOnce(&mut HashMap<String, Kept>) -> T) -> T {
    let _file = FILE.lock().unwrap_or_else(|e| e.into_inner());
    let mut map = load();
    let before = map.clone();
    let out = work(&mut map);
    if map != before { save(&map); }
    out
}

/// A lowering of `exe`'s sound: kept until it comes back.
pub fn remember(exe: &str, kept: Kept) { edit(|map| { map.insert(key(exe), kept); }); }
/// `exe` came back (or was changed by hand): nothing to keep.
pub fn forget(exe: &str) { edit(|map| { map.remove(&key(exe)); }); }
/// What a previous lowering left for `exe`, if anything.
pub fn kept(exe: &str) -> Option<Kept> {
    let _file = FILE.lock().unwrap_or_else(|e| e.into_inner());
    load().get(&key(exe)).copied()
}

/// Pure: for each running session (program path, process, level), whether it goes back (its level before) or is dropped
/// from the list (changed by hand). Programs not running stay kept.
pub fn plan(kept: &HashMap<String, Kept>, sessions: &[(String, u32, f32)]) -> (Vec<(u32, f32)>, Vec<String>) {
    let mut back = Vec::new();
    let mut done = Vec::new();
    for (exe, pid, level) in sessions {
        let name = key(exe);
        let Some(entry) = kept.get(&name) else { continue };
        if (level - entry.set).abs() <= SAME { back.push((*pid, entry.before)); }
        if !done.contains(&name) { done.push(name); }
    }
    (back, done)
}

/// Puts back every kept program that is making sound now at the level Core set. Not while Core is lowering sound itself
/// (picture in picture or Jarvis): those put their own back.
pub fn check(why: &str) {
    if super::pip::ducking() || super::duck::active() { return; }
    let list = { let _file = FILE.lock().unwrap_or_else(|e| e.into_inner()); load() };
    if list.is_empty() { return; }
    let sessions: Vec<(String, u32, f32)> = super::mixer::app_sessions().into_iter()
        .filter(|session| !session.core)
        .filter_map(|session| Some((session.path?.to_string_lossy().into_owned(), session.pid, session.level)))
        .collect();
    let (back, done) = plan(&list, &sessions);
    if done.is_empty() { return; }
    for (pid, level) in &back { super::mixer::set_pid_volume(*pid, *level); }
    edit(|map| for name in &done { map.remove(name); });
    crate::log::info(&format!("[core:sound] {} program(s) back at their own level after being lowered when they closed ({why}); {} changed by hand, left alone",
        back.len(), done.len().saturating_sub(back.len())));
}

/// While anything waits, looks again now and then (a closed game comes back when he starts it again).
pub fn watch() {
    if cfg!(test) || WATCHING.swap(true, Ordering::AcqRel) { return; }
    let spawned = std::thread::Builder::new().name("core-sound-kept".into()).spawn(|| {
        let began = std::time::Instant::now();
        while began.elapsed() < WATCH_FOR {
            std::thread::sleep(WATCH_EVERY);
            check("program started again");
            let empty = { let _file = FILE.lock().unwrap_or_else(|e| e.into_inner()); load().is_empty() };
            if empty { break; }
        }
        WATCHING.store(false, Ordering::Release);
    });
    if spawned.is_err() { WATCHING.store(false, Ordering::Release); }
}

/// At Core's start (a previous run may have stopped while lowered, or a game closed while lowered).
pub fn start() {
    let _ = std::thread::Builder::new().name("core-sound-kept-start".into()).spawn(|| {
        check("Core started");
        let waiting = { let _file = FILE.lock().unwrap_or_else(|e| e.into_inner()); !load().is_empty() };
        if waiting { watch(); }
    });
}

/// The program path of a process, for duck.rs (which reads sessions by their own ids).
#[cfg(windows)]
pub fn exe_of(pid: u32) -> Option<String> {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let handle = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid);
        if handle.is_null() { return None; }
        let mut buffer = vec![0u16; 1024];
        let mut size = buffer.len() as u32;
        let ok = QueryFullProcessImageNameW(handle, PROCESS_NAME_WIN32, buffer.as_mut_ptr(), &mut size) != 0;
        CloseHandle(handle);
        ok.then(|| String::from_utf16_lossy(&buffer[..size as usize]))
    }
}
#[cfg(not(windows))]
pub fn exe_of(_: u32) -> Option<String> { None }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_program_back_at_the_lowered_level_goes_back_and_one_changed_by_hand_is_left() {
        let mut kept = HashMap::new();
        kept.insert(key(r"C:\Games\Game.exe"), Kept { before: 0.8, set: 0.24 });
        kept.insert(key(r"C:\Games\Other.exe"), Kept { before: 1.0, set: 0.3 });
        kept.insert(key(r"C:\Games\Closed.exe"), Kept { before: 0.5, set: 0.15 });
        let sessions = vec![
            (r"c:\games\GAME.exe".to_owned(), 10, 0.241),
            (r"C:\Games\Other.exe".to_owned(), 11, 0.9),
        ];
        let (back, done) = plan(&kept, &sessions);
        assert_eq!(back, vec![(10, 0.8)]);
        assert_eq!(done.len(), 2);
        assert!(!done.contains(&key(r"C:\Games\Closed.exe")), "a program that isn't running stays kept");
    }
}
