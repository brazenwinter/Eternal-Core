#![cfg_attr(not(windows), allow(dead_code))]
//! Core 1.4.0 (Vonn's extra, 20 Dec): a save state before a manual close of an emulator.
//!
//! Close skips the emulator's "are you sure" (and any unsaved progress), so before Close, Core asks the
//! emulator to save a state the way the player would: RetroArch through its own network command when that's
//! on, else each emulator's default save-state key, sent to the emulator's own window. Core's slot is the one
//! the emulator saves to by default (RetroArch, PCSX2, DuckStation, PPSSPP: the selected slot), or slot 8 where
//! every slot has its own key (Dolphin, mGBA), so a slot the player uses by hand is left alone where it can be.
//! Emulators Core doesn't know are closed as before. On by default, Settings › Emulation.
//! Where Core's shortcut scheme (emulator_hotkeys.rs) is on and written into the emulator, its save key (F2, the
//! selected slot) is pressed instead, since the scheme may have taken the default key's place.
//!
//! Core 3.5.0 (his 3.4.0 tour, item 4): a press is not a save. After the key Core looks in the emulator's own state
//! folders (beside the program when it runs portable, else its Documents or AppData folder, read from Windows' real known
//! folders so a Documents moved to OneDrive is still found) for a state file written since the press. Only then is it
//! "saved". "missing": the folders are there and nothing new came; "unchecked": Core doesn't know where this emulator
//! keeps its states (mGBA beside the game), so it can't say; "several": two emulators are running (Quick Resume) and Core
//! doesn't guess which one to save. The page says the failures out loud and keeps success in the log.

use serde::Serialize;

#[derive(Clone, Copy)]
enum How {
    /// RetroArch: its network command when enabled, else F2 (save state, default).
    RetroArch,
    /// A key, with Shift or not, as the emulator's default binding has it.
    Key { vk: u16, shift: bool },
}

/// (executable name test, name for the log, how it saves)
const KNOWN: [(&str, &str, How); 6] = [
    ("retroarch", "RetroArch", How::RetroArch),
    ("dolphin", "Dolphin", How::Key { vk: 0x77, shift: true }),       // Shift+F8: Save State Slot 8
    ("pcsx2", "PCSX2", How::Key { vk: 0x70, shift: false }),          // F1: Save State to current slot
    ("duckstation", "DuckStation", How::Key { vk: 0x71, shift: false }), // F2: Save Selected Save State
    ("ppsspp", "PPSSPP", How::Key { vk: 0x71, shift: false }),        // F2: Save State
    ("mgba", "mGBA", How::Key { vk: 0x77, shift: true }),             // Shift+F8: Save State 8
];

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saved {
    /// saved (a state file written since the press was found), unchecked (asked; Core doesn't know where it saves),
    /// missing (asked; its state folders got nothing new), several (more than one emulator running: not guessed),
    /// none (no emulator Core knows is running), failed (couldn't be asked).
    pub state: &'static str,
    pub emulator: Option<&'static str>,
}

fn known(executable: &str) -> Option<(&'static str, How)> {
    let lower = executable.to_ascii_lowercase();
    KNOWN.iter().find(|(test, ..)| lower.starts_with(test)).map(|(_, name, how)| (*name, *how))
}

/// RetroArch answers GET_STATUS on 127.0.0.1:55355 when its network commands are on; then SAVE_STATE goes the same way.
fn retroarch_network_save() -> bool {
    use std::net::UdpSocket;
    use std::time::Duration;
    let Ok(socket) = UdpSocket::bind("127.0.0.1:0") else { return false };
    let _ = socket.set_read_timeout(Some(Duration::from_millis(350)));
    if socket.send_to(b"GET_STATUS", "127.0.0.1:55355").is_err() { return false; }
    let mut buffer = [0u8; 256];
    let Ok((size, _)) = socket.recv_from(&mut buffer) else { return false };
    let answer = String::from_utf8_lossy(&buffer[..size]);
    if !answer.starts_with("GET_STATUS") || answer.contains("CONTENTLESS") { return false; }
    socket.send_to(b"SAVE_STATE", "127.0.0.1:55355").is_ok()
}

/// Where each emulator Core knows writes its save states, as (base, folder below it). Base "exe" is the program's own folder
/// (a portable install), "documents", "roaming" and "local" are Windows' known folders. The first ones that exist are read.
fn state_folders(name: &str) -> &'static [(&'static str, &'static str)] {
    match name {
        "RetroArch" => &[("exe", "states"), ("roaming", "RetroArch/states")],
        "Dolphin" => &[("exe", "User/StateSaves"), ("documents", "Dolphin Emulator/StateSaves"), ("roaming", "Dolphin Emulator/StateSaves")],
        "PCSX2" => &[("exe", "sstates"), ("documents", "PCSX2/sstates")],
        "DuckStation" => &[("exe", "savestates"), ("documents", "DuckStation/savestates"), ("local", "DuckStation/savestates")],
        "PPSSPP" => &[("exe", "memstick/PSP/PPSSPP_STATE"), ("documents", "PPSSPP/PSP/PPSSPP_STATE")],
        // mGBA keeps states beside the game by default: Core can't tell where without the game's own path.
        _ => &[],
    }
}

/// Whether any file in `folders` (and one level of folders inside them, RetroArch's per-core folders) is newer than
/// `since` and not empty. A clock tick of slack: some file systems keep times to two seconds.
pub(crate) fn written_since(folders: &[std::path::PathBuf], since: std::time::SystemTime) -> bool {
    let since = since.checked_sub(std::time::Duration::from_secs(2)).unwrap_or(since);
    fn fresh(path: &std::path::Path, since: std::time::SystemTime, depth: u8) -> bool {
        let Ok(entries) = std::fs::read_dir(path) else { return false };
        entries.flatten().any(|entry| {
            let Ok(meta) = entry.metadata() else { return false };
            if meta.is_dir() { return depth > 0 && fresh(&entry.path(), since, depth - 1); }
            meta.len() > 0 && meta.modified().is_ok_and(|at| at >= since)
        })
    }
    folders.iter().any(|folder| fresh(folder, since, 1))
}

/// The state folders that exist for this emulator, from its program's path and Windows' known folders.
pub(crate) fn existing_state_folders(name: &str, exe: Option<&std::path::Path>, documents: Option<&std::path::Path>,
    roaming: Option<&std::path::Path>, local: Option<&std::path::Path>) -> Vec<std::path::PathBuf> {
    let exe_dir = exe.and_then(|path| path.parent());
    state_folders(name).iter().filter_map(|(base, below)| {
        let root = match *base { "exe" => exe_dir, "documents" => documents, "roaming" => roaming, "local" => local, _ => None }?;
        let folder = root.join(below);
        folder.is_dir().then_some(folder)
    }).collect()
}

#[cfg(windows)]
mod native {
    use windows_sys::Win32::Foundation::{CloseHandle, HWND, INVALID_HANDLE_VALUE, LPARAM, RECT};
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W, TH32CS_SNAPPROCESS};
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, KEYEVENTF_SCANCODE, MAPVK_VK_TO_VSC};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetForegroundWindow, GetWindowRect, GetWindowTextLengthW, GetWindowThreadProcessId, IsWindowVisible, SetForegroundWindow};

    /// Running processes: (pid, executable name).
    pub fn processes() -> Vec<(u32, String)> {
        let mut found = Vec::new();
        unsafe {
            let snapshot = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
            if snapshot == INVALID_HANDLE_VALUE || snapshot.is_null() { return found; }
            let mut entry = PROCESSENTRY32W { dwSize: std::mem::size_of::<PROCESSENTRY32W>() as u32, ..Default::default() };
            let mut more = Process32FirstW(snapshot, &mut entry) != 0;
            while more {
                let end = entry.szExeFile.iter().position(|unit| *unit == 0).unwrap_or(entry.szExeFile.len());
                found.push((entry.th32ProcessID, String::from_utf16_lossy(&entry.szExeFile[..end])));
                more = Process32NextW(snapshot, &mut entry) != 0;
            }
            CloseHandle(snapshot);
        }
        found
    }

    /// The full path of a running program, when Windows tells it.
    pub fn image_path(pid: u32) -> Option<std::path::PathBuf> {
        use windows_sys::Win32::System::Threading::{OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
        let process = unsafe { OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid) };
        if process.is_null() { return None; }
        let mut path = vec![0u16; 32768];
        let mut size = path.len() as u32;
        let named = unsafe { QueryFullProcessImageNameW(process, PROCESS_NAME_WIN32, path.as_mut_ptr(), &mut size) } != 0;
        unsafe { CloseHandle(process) };
        named.then(|| std::path::PathBuf::from(String::from_utf16_lossy(&path[..size as usize])))
    }

    /// Windows' real Documents, Roaming and Local AppData folders (a Documents moved to OneDrive included).
    pub fn known_folders() -> (Option<std::path::PathBuf>, Option<std::path::PathBuf>, Option<std::path::PathBuf>) {
        use windows_sys::Win32::UI::Shell::{FOLDERID_Documents, FOLDERID_LocalAppData, FOLDERID_RoamingAppData};
        (crate::emulator_bios::windows_known_directory(&FOLDERID_Documents),
         crate::emulator_bios::windows_known_directory(&FOLDERID_RoamingAppData),
         crate::emulator_bios::windows_known_directory(&FOLDERID_LocalAppData))
    }

    struct Search { pid: u32, best: HWND, area: i64 }

    unsafe extern "system" fn visit(hwnd: HWND, search: LPARAM) -> i32 {
        let search = unsafe { &mut *(search as *mut Search) };
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        if pid != search.pid || unsafe { IsWindowVisible(hwnd) } == 0 || unsafe { GetWindowTextLengthW(hwnd) } == 0 { return 1; }
        let mut rect: RECT = unsafe { std::mem::zeroed() };
        if unsafe { GetWindowRect(hwnd, &mut rect) } == 0 { return 1; }
        let area = i64::from(rect.right - rect.left) * i64::from(rect.bottom - rect.top);
        if area > search.area { search.area = area; search.best = hwnd; }
        1
    }

    /// The emulator's biggest visible titled window: the one the game is drawn in.
    pub fn main_window(pid: u32) -> Option<HWND> {
        let mut search = Search { pid, best: std::ptr::null_mut(), area: 0 };
        unsafe { EnumWindows(Some(visit), &mut search as *mut Search as LPARAM) };
        (!search.best.is_null()).then_some(search.best)
    }

    fn key(vk: u16, up: bool) -> INPUT {
        let scan = unsafe { MapVirtualKeyW(u32::from(vk), MAPVK_VK_TO_VSC) } as u16;
        INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
            wVk: vk, wScan: scan, dwFlags: KEYEVENTF_SCANCODE | if up { KEYEVENTF_KEYUP } else { 0 }, time: 0, dwExtraInfo: 0,
        } } }
    }

    /// Brings the emulator's window in front and presses its key there, the way the player would.
    pub fn press_in(window: HWND, vk: u16, shift: bool) -> bool {
        unsafe { SetForegroundWindow(window) };
        std::thread::sleep(std::time::Duration::from_millis(250));
        if unsafe { GetForegroundWindow() } != window { return false; }
        const SHIFT: u16 = 0xA0;
        let mut inputs = Vec::new();
        if shift { inputs.push(key(SHIFT, false)); }
        inputs.push(key(vk, false));
        let sent_down = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
        // Emulators read keys once per frame: held for a few frames, as a person presses.
        std::thread::sleep(std::time::Duration::from_millis(120));
        let mut ups = vec![key(vk, true)];
        if shift { ups.push(key(SHIFT, true)); }
        unsafe { SendInput(ups.len() as u32, ups.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
        sent_down as usize == inputs.len()
    }
}

/// Asks the running emulator Core knows for a save state, then gives it time to write it. Blocking.
#[cfg(windows)]
pub fn save_now(app: &tauri::AppHandle) -> Saved {
    let mut found: Vec<(u32, &'static str, How)> = native::processes().into_iter()
        .filter_map(|(pid, exe)| known(&exe).map(|(name, how)| (pid, name, how))).collect();
    // Core 3.4.0 (code check N1259): with Quick Resume two emulators can be alive at once, and the key would go to
    // whichever came first, maybe the game being played rather than the one closing. Core doesn't guess then.
    // Core 3.5.0 (tour item 4): and says so, instead of closing as if nothing happened.
    if found.len() > 1 {
        crate::log::warn(&format!("[core:save] save before close: {} emulators running, not guessing which one", found.len()));
        return Saved { state: "several", emulator: None };
    }
    let Some((pid, name, how)) = found.pop() else {
        return Saved { state: "none", emulator: None };
    };
    // Core's shortcut scheme (emulator_hotkeys.rs), once written into this emulator, moves saving to its own key:
    // that key, not the emulator's default, is the one that saves now.
    let how = match (how, crate::emulators::core_hotkeys::scheme_save_key(app, pid)) {
        (How::Key { .. }, Some(vk)) => How::Key { vk, shift: false },
        (how, _) => how,
    };
    let (documents, roaming, local) = native::known_folders();
    let folders = existing_state_folders(name, native::image_path(pid).as_deref(), documents.as_deref(), roaming.as_deref(), local.as_deref());
    let pressed_at = std::time::SystemTime::now();
    let asked = match how {
        How::RetroArch if retroarch_network_save() => true,
        How::RetroArch => native::main_window(pid).is_some_and(|window| native::press_in(window, 0x71, false)),
        How::Key { vk, shift } => native::main_window(pid).is_some_and(|window| native::press_in(window, vk, shift)),
    };
    if !asked {
        crate::log::warn(&format!("[core:save] save before close: {name} couldn't be asked for a save state"));
        return Saved { state: "failed", emulator: Some(name) };
    }
    // Writing a state takes a moment (a GameCube or PS2 state is tens of megabytes): at least 1.6 s as before, then the
    // folders are read every quarter second up to 5 s after the press.
    std::thread::sleep(std::time::Duration::from_millis(1600));
    if folders.is_empty() {
        crate::log::info(&format!("[core:save] save before close: {name} asked for a save state; its state folder isn't known, so it isn't checked"));
        return Saved { state: "unchecked", emulator: Some(name) };
    }
    let deadline = std::time::Instant::now() + std::time::Duration::from_millis(3400);
    loop {
        if written_since(&folders, pressed_at) {
            crate::log::info(&format!("[core:save] save before close: {name} wrote a save state ({} folder(s) read)", folders.len()));
            return Saved { state: "saved", emulator: Some(name) };
        }
        if std::time::Instant::now() >= deadline { break; }
        std::thread::sleep(std::time::Duration::from_millis(250));
    }
    crate::log::warn(&format!("[core:save] save before close: {name} was asked, but no new save state turned up in its {} state folder(s)", folders.len()));
    Saved { state: "missing", emulator: Some(name) }
}

#[cfg(not(windows))]
pub fn save_now(_app: &tauri::AppHandle) -> Saved { Saved { state: "none", emulator: None } }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_the_emulators_by_their_executables() {
        assert_eq!(known("retroarch.exe").map(|(name, _)| name), Some("RetroArch"));
        assert_eq!(known("Dolphin.exe").map(|(name, _)| name), Some("Dolphin"));
        assert_eq!(known("pcsx2-qt.exe").map(|(name, _)| name), Some("PCSX2"));
        assert_eq!(known("duckstation-qt-x64-ReleaseLTCG.exe").map(|(name, _)| name), Some("DuckStation"));
        assert_eq!(known("PPSSPPWindows64.exe").map(|(name, _)| name), Some("PPSSPP"));
        assert!(known("Cemu.exe").is_none());
    }

    #[test]
    fn a_state_counts_only_when_a_fresh_file_is_there() {
        let root = std::env::temp_dir().join(format!("core-emu-save-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let states = root.join("states");
        std::fs::create_dir_all(states.join("snes9x")).unwrap();
        let later = std::time::SystemTime::now() + std::time::Duration::from_secs(60);
        std::fs::write(states.join("old.state"), b"x").unwrap();
        assert!(!written_since(&[states.clone()], later), "an older file isn't a new save");
        let before = std::time::SystemTime::now() - std::time::Duration::from_secs(1);
        std::fs::write(states.join("snes9x").join("game.state1"), b"state").unwrap();
        assert!(written_since(&[states.clone()], before), "RetroArch's per-core folder is read");
        std::fs::write(states.join("empty.state"), b"").unwrap();
        assert!(!written_since(&[root.join("nowhere")], before));
        // The folders: beside the program first, then the known folders, only those that exist.
        let exe = root.join("retroarch.exe");
        assert_eq!(existing_state_folders("RetroArch", Some(exe.as_path()), None, None, None), vec![states.clone()]);
        assert!(existing_state_folders("mGBA", Some(exe.as_path()), None, None, None).is_empty(), "mGBA saves beside the game");
        assert!(existing_state_folders("Dolphin", Some(exe.as_path()), Some(root.as_path()), None, None).is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }
}
