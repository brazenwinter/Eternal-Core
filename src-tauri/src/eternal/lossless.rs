//! Lossless Scaling (Vonn, 19 Dec 2026). It has no API, so Core does what other companion tools do:
//! it presses Lossless Scaling's own scale key, and only while the game's window is in front, never
//! while Core is. Core reads the key from Lossless Scaling's settings file and never writes that file
//! (its format changes with updates and it keeps no backup of your profiles).
//!
//! Lossless Scaling toggles on each press, so Core keeps what it believes: scaling since its last
//! press, for that game, until the game or Lossless Scaling closes.

use serde::Serialize;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const APP_ID: u32 = 993090;
const EXE: &str = "LosslessScaling.exe";

/// The game Core believes is being scaled.
static SCALING: Mutex<Option<String>> = Mutex::new(None);
/// Whether Lossless Scaling is installed, looked up at most once a minute (it reads Steam's library files).
static INSTALLED: Mutex<Option<(Instant, bool)>> = Mutex::new(None);

fn installed() -> bool {
    let mut cached = INSTALLED.lock().unwrap_or_else(|e| e.into_inner());
    if let Some((at, found)) = *cached { if at.elapsed() < Duration::from_secs(60) { return found; } }
    let found = exe_path().is_some();
    *cached = Some((Instant::now(), found));
    found
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct State {
    pub installed: bool,
    pub running: bool,
    pub scaling: bool,
    pub scaling_game: Option<String>,
    /// The scale key as Lossless Scaling's settings have it, e.g. "Ctrl+Alt+S".
    pub hotkey: String,
    /// A profile in Lossless Scaling's settings would match Core's own program.
    pub profile_matches_core: bool,
    /// Lossless Scaling runs (or starts) as administrator and Core doesn't: Windows may drop the key press.
    pub admin_mismatch: bool,
}

/// The key and modifiers from Settings.xml (`Hotkey`, `HotkeyModifierKeys`, WPF key names).
#[derive(Clone, Debug, PartialEq)]
struct Hotkey { key: u16, ctrl: bool, alt: bool, shift: bool, win: bool, label: String }

impl Default for Hotkey {
    fn default() -> Self { Self { key: 0x53, ctrl: true, alt: true, shift: false, win: false, label: "Ctrl+Alt+S".into() } }
}

struct Settings { hotkey: Hotkey, start_as_admin: bool, profile_matches_core: bool }

fn settings_path() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join("Lossless Scaling").join("Settings.xml"))
}

/// WPF `Key` names to Windows virtual-key codes, for the keys a scale hotkey can use.
fn virtual_key(name: &str) -> Option<u16> {
    let name = name.trim();
    let bytes = name.as_bytes();
    if bytes.len() == 1 && bytes[0].is_ascii_alphabetic() { return Some(bytes[0].to_ascii_uppercase() as u16); }
    if bytes.len() == 2 && bytes[0] == b'D' && bytes[1].is_ascii_digit() { return Some(bytes[1] as u16); }
    if let Some(number) = name.strip_prefix('F').and_then(|n| n.parse::<u16>().ok()).filter(|n| (1..=24).contains(n)) {
        return Some(0x6f + number);
    }
    if let Some(number) = name.strip_prefix("NumPad").and_then(|n| n.parse::<u16>().ok()).filter(|n| *n <= 9) {
        return Some(0x60 + number);
    }
    Some(match name {
        "Space" => 0x20, "Tab" => 0x09, "Return" | "Enter" => 0x0d, "Escape" => 0x1b, "Back" => 0x08,
        "PageUp" | "Prior" => 0x21, "PageDown" | "Next" => 0x22, "End" => 0x23, "Home" => 0x24,
        "Left" => 0x25, "Up" => 0x26, "Right" => 0x27, "Down" => 0x28, "Insert" => 0x2d, "Delete" => 0x2e,
        "Pause" => 0x13, "Scroll" => 0x91, "PrintScreen" | "Snapshot" => 0x2c,
        "Multiply" => 0x6a, "Add" => 0x6b, "Subtract" => 0x6d, "Decimal" => 0x6e, "Divide" => 0x6f,
        "OemTilde" | "Oem3" => 0xc0, "OemMinus" => 0xbd, "OemPlus" => 0xbb, "OemComma" => 0xbc, "OemPeriod" => 0xbe,
        _ => return None,
    })
}

fn hotkey(key: Option<&str>, modifiers: Option<&str>) -> Hotkey {
    let Some(name) = key.map(str::trim).filter(|name| !name.is_empty()) else { return Hotkey::default() };
    let Some(code) = virtual_key(name) else { return Hotkey::default() };
    let mut hotkey = Hotkey { key: code, ctrl: false, alt: false, shift: false, win: false, label: String::new() };
    for part in modifiers.unwrap_or("").split([',', ' ', '|', '+']).filter(|part| !part.is_empty()) {
        match part {
            "Control" | "Ctrl" => hotkey.ctrl = true,
            "Alt" => hotkey.alt = true,
            "Shift" => hotkey.shift = true,
            "Windows" | "Win" => hotkey.win = true,
            _ => {}
        }
    }
    let shown = name.strip_prefix('D').filter(|rest| rest.len() == 1 && rest.as_bytes()[0].is_ascii_digit()).unwrap_or(name);
    let parts: Vec<&str> = [(hotkey.ctrl, "Ctrl"), (hotkey.alt, "Alt"), (hotkey.shift, "Shift"), (hotkey.win, "Win")]
        .into_iter().filter(|(on, _)| *on).map(|(_, label)| label).chain(std::iter::once(shown)).collect();
    hotkey.label = parts.join("+");
    hotkey
}

/// Reads (never writes) Lossless Scaling's settings. Missing or unreadable: its defaults.
fn read_settings() -> Settings {
    let fallback = Settings { hotkey: Hotkey::default(), start_as_admin: false, profile_matches_core: false };
    let Some(text) = settings_path().and_then(|path| std::fs::read_to_string(path).ok()) else { return fallback };
    parse_settings(&text, &core_names()).unwrap_or(fallback)
}

fn core_names() -> Vec<String> {
    let exe = std::env::current_exe().ok();
    let file = exe.as_ref().and_then(|path| path.file_name()).map(|name| name.to_string_lossy().to_lowercase());
    let stem = exe.as_ref().and_then(|path| path.file_stem()).map(|name| name.to_string_lossy().to_lowercase());
    file.into_iter().chain(stem).collect()
}

fn parse_settings(text: &str, core: &[String]) -> Option<Settings> {
    let document = roxmltree::Document::parse(text).ok()?;
    let root = document.root_element();
    let child = |name: &str| root.children().find(|node| node.is_element() && node.tag_name().name() == name).and_then(|node| node.text());
    let profile_matches_core = root.descendants().filter(|node| node.is_element() && node.tag_name().name() == "Profile")
        .any(|profile| profile.descendants().filter_map(|node| node.text()).any(|text| {
            let value = text.trim().to_lowercase();
            let file = value.rsplit(['\\', '/']).next().unwrap_or(&value).to_string();
            core.iter().any(|name| *name == file)
        }));
    Some(Settings {
        hotkey: hotkey(child("Hotkey"), child("HotkeyModifierKeys")),
        start_as_admin: child("StartAsAdmin").is_some_and(|value| value.trim().eq_ignore_ascii_case("true")),
        profile_matches_core,
    })
}

/// Lossless Scaling's program: in its Steam library folder, or its usual place.
fn exe_path() -> Option<PathBuf> {
    let from_steam = crate::library::steam::manifest_path(APP_ID).and_then(|manifest| {
        let text = std::fs::read_to_string(&manifest).ok()?;
        let folder = text.lines().find(|line| line.trim_start().starts_with("\"installdir\""))
            .and_then(|line| line.split('"').nth(3)).unwrap_or("Lossless Scaling").to_string();
        Some(manifest.parent()?.join("common").join(folder).join(EXE))
    });
    from_steam.into_iter()
        .chain(crate::library::steam::steam_root().map(|root| root.join(r"steamapps\common\Lossless Scaling").join(EXE)))
        .chain([PathBuf::from(r"C:\Program Files (x86)\Steam\steamapps\common\Lossless Scaling").join(EXE)])
        .find(|path| path.is_file())
}

fn running_pid() -> Option<u32> { crate::eternal::procs::pids_named(EXE).into_iter().next() }

/// Whether a process runs as administrator; None when Windows won't say (usually: it does, and Core doesn't).
#[cfg(windows)]
fn elevated(pid: Option<u32>) -> Option<bool> {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcess, OpenProcessToken, PROCESS_QUERY_LIMITED_INFORMATION};
    unsafe {
        let (process, own) = match pid {
            Some(pid) => (OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, 0, pid), false),
            None => (GetCurrentProcess(), true),
        };
        if process.is_null() { return None; }
        let mut token: HANDLE = std::ptr::null_mut();
        let opened = OpenProcessToken(process, TOKEN_QUERY, &mut token) != 0;
        if !own { CloseHandle(process); }
        if !opened { return None; }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut size = 0u32;
        let ok = GetTokenInformation(token, TokenElevation, (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut size) != 0;
        CloseHandle(token);
        ok.then_some(elevation.TokenIsElevated != 0)
    }
}
#[cfg(not(windows))]
fn elevated(_pid: Option<u32>) -> Option<bool> { Some(false) }

pub fn state() -> State {
    let settings = read_settings();
    let pid = running_pid();
    let running = pid.is_some();
    if !running { *SCALING.lock().unwrap_or_else(|e| e.into_inner()) = None; }
    let core_admin = elevated(None).unwrap_or(false);
    let admin_mismatch = !core_admin && match pid {
        Some(pid) => elevated(Some(pid)) != Some(false),
        None => settings.start_as_admin,
    };
    let scaling_game = SCALING.lock().unwrap_or_else(|e| e.into_inner()).clone();
    State {
        installed: running || installed(),
        running,
        scaling: scaling_game.is_some(),
        scaling_game,
        hotkey: settings.hotkey.label,
        profile_matches_core: settings.profile_matches_core,
        admin_mismatch,
    }
}

/// Starts Lossless Scaling minimised and waits for it, if it isn't running.
fn ensure_running() -> Result<(), String> {
    if running_pid().is_some() { return Ok(()); }
    if read_settings().start_as_admin && !elevated(None).unwrap_or(false) {
        return Err("Lossless Scaling is set to start as administrator, so Core can't start it. Open it once yourself.".into());
    }
    let exe = exe_path().ok_or("Lossless Scaling isn't installed")?;
    start_minimised(&exe)?;
    let deadline = Instant::now() + Duration::from_secs(15);
    while Instant::now() < deadline {
        std::thread::sleep(Duration::from_millis(500));
        if running_pid().is_some() {
            // Time to register its scale key.
            std::thread::sleep(Duration::from_secs(3));
            return Ok(());
        }
    }
    Err("Lossless Scaling didn't start".into())
}

#[cfg(windows)]
fn start_minimised(exe: &std::path::Path) -> Result<(), String> {
    use windows_sys::Win32::UI::Shell::ShellExecuteW;
    use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWMINNOACTIVE;
    let wide = |text: &std::ffi::OsStr| { use std::os::windows::ffi::OsStrExt; text.encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>() };
    let file = wide(exe.as_os_str());
    let folder = exe.parent().map(|dir| wide(dir.as_os_str()));
    let verb = wide(std::ffi::OsStr::new("open"));
    let result = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(),
        folder.as_ref().map_or(std::ptr::null(), |dir| dir.as_ptr()), SW_SHOWMINNOACTIVE) };
    if result as usize > 32 { Ok(()) } else { Err("Couldn't start Lossless Scaling".into()) }
}
#[cfg(not(windows))]
fn start_minimised(_exe: &std::path::Path) -> Result<(), String> { Err("Lossless Scaling needs Windows".into()) }

/// The window in front belongs to this game (or, with no game named, to anything but Core).
fn game_in_front(app: &tauri::AppHandle, game: Option<&str>) -> bool {
    let Some(pid) = crate::eternal::procs::foreground_pid() else { return false };
    if pid == std::process::id() { return false; }
    let Some(game) = game else { return true };
    #[cfg(windows)]
    {
        if crate::launcher::window_game_id(pid).as_deref() == Some(game) { return true; }
        // A game whose window comes from a child process Aster doesn't track: its folder says.
        use tauri::Manager;
        let folder = crate::find_game(&app.state::<crate::store::AppState>(), game).and_then(|found| found.install_dir);
        let exe = crate::launcher::exe_of(pid);
        if let (Some(folder), Some(exe)) = (folder, exe) {
            let (folder, exe) = (folder.to_lowercase().replace('/', "\\"), exe.to_lowercase().replace('/', "\\"));
            let folder = folder.trim_end_matches('\\').to_string() + "\\";
            return exe.starts_with(&folder);
        }
        false
    }
    #[cfg(not(windows))]
    { let _ = (app, game); false }
}

#[cfg(windows)]
fn press(hotkey: &Hotkey) -> Result<(), String> {
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{MapVirtualKeyW, SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYEVENTF_KEYUP, MAPVK_VK_TO_VSC};
    let key = |code: u16, up: bool| INPUT { r#type: INPUT_KEYBOARD, Anonymous: INPUT_0 { ki: KEYBDINPUT {
        wVk: code, wScan: unsafe { MapVirtualKeyW(u32::from(code), MAPVK_VK_TO_VSC) } as u16,
        dwFlags: if up { KEYEVENTF_KEYUP } else { 0 }, ..KEYBDINPUT::default()
    } } };
    let modifiers: Vec<u16> = [(hotkey.ctrl, 0x11u16), (hotkey.alt, 0x12), (hotkey.shift, 0x10), (hotkey.win, 0x5b)]
        .into_iter().filter(|(on, _)| *on).map(|(_, code)| code).collect();
    let mut inputs: Vec<INPUT> = modifiers.iter().map(|code| key(*code, false)).collect();
    inputs.push(key(hotkey.key, false));
    inputs.push(key(hotkey.key, true));
    inputs.extend(modifiers.iter().rev().map(|code| key(*code, true)));
    let sent = unsafe { SendInput(inputs.len() as u32, inputs.as_ptr(), std::mem::size_of::<INPUT>() as i32) };
    if sent as usize == inputs.len() { Ok(()) } else { Err("Windows didn't take the key press".into()) }
}
#[cfg(not(windows))]
fn press(_hotkey: &Hotkey) -> Result<(), String> { Err("Lossless Scaling needs Windows".into()) }

/// Presses the scale key for `game` once its window is in front: starts Lossless Scaling first if
/// needed, waits up to `wait_secs` for the game, then `delay_ms` more, and checks again that the game
/// (not Core) is in front right before the press. Returns whether Core now believes it's scaling.
pub fn toggle(app: &tauri::AppHandle, game: Option<String>, delay_ms: u64, wait_secs: u64, only_start: bool) -> Result<bool, String> {
    let current = SCALING.lock().unwrap_or_else(|e| e.into_inner()).clone();
    // The automatic press only ever turns scaling on.
    if only_start && current.is_some() { return Ok(true); }
    ensure_running()?;
    let deadline = Instant::now() + Duration::from_secs(wait_secs.min(180));
    while !game_in_front(app, game.as_deref()) {
        if Instant::now() >= deadline { return Err("The game isn't in front".into()); }
        std::thread::sleep(Duration::from_millis(500));
    }
    std::thread::sleep(Duration::from_millis(delay_ms.min(20_000)));
    if crate::eternal::procs::core_in_front() || !game_in_front(app, game.as_deref()) {
        return Err("The game isn't in front".into());
    }
    // Core 3.4.0 (code check N0144): the wait above can last minutes, and he may turn scaling on himself meanwhile. The last step
    // runs under the lock (so two presses never cross) and reads the state again: the automatic press never turns scaling off.
    let hotkey = read_settings().hotkey;
    let mut scaling = SCALING.lock().unwrap_or_else(|e| e.into_inner());
    if only_start && scaling.is_some() {
        crate::log::info("[core] lossless scaling: already on by the time the game was ready; the automatic press is skipped");
        return Ok(true);
    }
    press(&hotkey)?;
    *scaling = if scaling.is_some() { None } else { Some(game.unwrap_or_default()) };
    crate::log::info(&format!("[core] lossless scaling: key pressed, scaling={}", scaling.is_some()));
    Ok(scaling.is_some())
}

/// The game closed: Lossless Scaling stops with it, so Core forgets it. Core 4.0.0 (code check N0149): a scaling started without a
/// game name (kept as "") is forgotten with any game that closes.
pub fn forget(game: &str) {
    let mut scaling = SCALING.lock().unwrap_or_else(|e| e.into_inner());
    if scaling.as_deref() == Some(game) || scaling.as_deref() == Some("") { *scaling = None; }
}

/// Core 4.0.0: the game Core believes the shortcut way scales now, if any.
pub fn scaling_game() -> Option<String> { SCALING.lock().unwrap_or_else(|e| e.into_inner()).clone() }

// ——— Core 4.0.0 (his 3.5.0 tour, item 18: Lossless Scaling in Quick Resume) ———
// 3.5.0's direct way (Aster's lossless_scaling.rs runs Lossless Scaling's own library) refused while Lossless Scaling itself was
// open, and his starts with Windows, so the button on the running game's card never worked (twice at 6:11 PM, Red Dead
// Redemption), and the notice said Core had no reason. Now Core closes Lossless Scaling quietly first and opens it again,
// minimised, once the scaling ends. Where it can't be closed (it runs as administrator and Core doesn't), Core uses the older
// way beside it, its shortcut key, as 3.4.0 did.

/// What `make_room` found.
#[derive(Debug, PartialEq)]
pub enum Room {
    /// Lossless Scaling wasn't open.
    Free,
    /// Core closed it, and opens it again when the scaling ends.
    Closed,
    /// It stays open; the reason, in plain words. The shortcut way goes on beside it.
    Kept(String),
}

/// Pure: what to do when Lossless Scaling's own program is open. `admin_mismatch`: it runs as administrator and Core doesn't,
/// so Windows won't let Core close it.
pub fn room_plan(open: bool, admin_mismatch: bool) -> Result<bool, String> {
    if !open { return Ok(false); }
    if admin_mismatch {
        return Err("Lossless Scaling runs as administrator, so Core can't close it. Core uses its shortcut instead".into());
    }
    Ok(true)
}

/// Whether Core closed Lossless Scaling for its direct way, so it opens it again afterwards.
static CLOSED_BY_CORE: Mutex<bool> = Mutex::new(false);

/// Makes room for the direct way: closes Lossless Scaling's own program quietly (its window asked to close first, then the
/// process ended if it stays), never when it runs as administrator. Blocking: call from a worker thread.
pub fn make_room() -> Room {
    let pids = crate::eternal::procs::pids_named(EXE);
    let mismatch = !pids.is_empty() && !elevated(None).unwrap_or(false) && pids.iter().any(|pid| elevated(Some(*pid)) != Some(false));
    match room_plan(!pids.is_empty(), mismatch) {
        Ok(false) => Room::Free,
        Err(reason) => { crate::log::info(&format!("[core:lossless] its own program stays open: {reason}")); Room::Kept(reason) }
        Ok(true) => {
            close_quietly(&pids);
            let deadline = Instant::now() + Duration::from_secs(4);
            while Instant::now() < deadline && running_pid().is_some() { std::thread::sleep(Duration::from_millis(200)); }
            if running_pid().is_some() {
                crate::log::warn("[core:lossless] its own program didn't close; Core uses its shortcut beside it");
                return Room::Kept("Lossless Scaling didn't close, so Core uses its shortcut instead".into());
            }
            *CLOSED_BY_CORE.lock().unwrap_or_else(|e| e.into_inner()) = true;
            *SCALING.lock().unwrap_or_else(|e| e.into_inner()) = None;
            crate::log::info("[core:lossless] closed its own program quietly for the direct way; it comes back when the scaling ends");
            Room::Closed
        }
    }
}

/// The scaling ended (the game closed, or he turned it off): Lossless Scaling opens again, minimised, if Core closed it.
pub fn give_back() {
    let mut closed = CLOSED_BY_CORE.lock().unwrap_or_else(|e| e.into_inner());
    if !std::mem::take(&mut *closed) || running_pid().is_some() { return; }
    drop(closed);
    match exe_path().ok_or_else(|| "it isn't installed".to_owned()).and_then(|exe| start_minimised(&exe)) {
        Ok(()) => crate::log::info("[core:lossless] its own program is open again, minimised, as it was"),
        Err(error) => crate::log::warn(&format!("[core:lossless] its own program didn't open again: {error}")),
    }
}

#[cfg(windows)]
fn close_quietly(pids: &[u32]) {
    use windows_sys::Win32::Foundation::{HWND, LPARAM};
    use windows_sys::Win32::UI::WindowsAndMessaging::{EnumWindows, GetWindowThreadProcessId, PostMessageW, WM_CLOSE};
    unsafe extern "system" fn each(window: HWND, wanted: LPARAM) -> i32 {
        let pids = unsafe { &*(wanted as *const Vec<u32>) };
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(window, &mut pid) };
        if pids.contains(&pid) { unsafe { PostMessageW(window, WM_CLOSE, 0, 0) }; }
        1
    }
    let list: Vec<u32> = pids.to_vec();
    unsafe { EnumWindows(Some(each), &list as *const Vec<u32> as LPARAM) };
    std::thread::sleep(Duration::from_millis(1500));
    // A program that only hides in the tray on close is ended; it keeps its settings in its own file.
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    for pid in crate::eternal::procs::pids_named(EXE) {
        let handle = unsafe { OpenProcess(PROCESS_TERMINATE, 0, pid) };
        if handle.is_null() { continue; }
        unsafe { TerminateProcess(handle, 0); CloseHandle(handle); }
    }
}
#[cfg(not(windows))]
fn close_quietly(_pids: &[u32]) {}

/// Core 4.0.0 (tour 5): Health's "Open Lossless Scaling": its window, where its own Run as administrator switch is. Running
/// already, Windows hands the open to the program that's there; set to start as administrator, Windows asks first.
pub fn open_window() -> Result<(), String> {
    let exe = exe_path().ok_or("Lossless Scaling isn't installed")?;
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::Shell::ShellExecuteW;
        use windows_sys::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;
        let wide = |text: &std::ffi::OsStr| { use std::os::windows::ffi::OsStrExt; text.encode_wide().chain(std::iter::once(0)).collect::<Vec<u16>>() };
        let (file, verb) = (wide(exe.as_os_str()), wide(std::ffi::OsStr::new("open")));
        let folder = exe.parent().map(|dir| wide(dir.as_os_str()));
        let result = unsafe { ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), std::ptr::null(),
            folder.as_ref().map_or(std::ptr::null(), |dir| dir.as_ptr()), SW_SHOWNORMAL) };
        if result as usize > 32 { crate::log::info("[core:health] opened Lossless Scaling for its administrator switch"); Ok(()) }
        else { Err("Couldn't open Lossless Scaling".into()) }
    }
    #[cfg(not(windows))]
    { let _ = exe; Err("Lossless Scaling needs Windows".into()) }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_scale_key_and_profiles() {
        let xml = r#"<?xml version="1.0" encoding="utf-8"?>
<Settings xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <Hotkey>F10</Hotkey>
  <HotkeyModifierKeys>Control Shift</HotkeyModifierKeys>
  <StartAsAdmin>false</StartAsAdmin>
  <GameProfiles><Profile><Title>Core</Title><Filter>Core.exe</Filter><AutoScale>true</AutoScale></Profile></GameProfiles>
</Settings>"#;
        let settings = parse_settings(xml, &["core.exe".into(), "core".into()]).unwrap();
        assert_eq!(settings.hotkey.key, 0x79);
        assert!(settings.hotkey.ctrl && settings.hotkey.shift && !settings.hotkey.alt);
        assert_eq!(settings.hotkey.label, "Ctrl+Shift+F10");
        assert!(settings.profile_matches_core);
        assert!(!settings.start_as_admin);
        let other = parse_settings(xml, &["aster.exe".into()]).unwrap();
        assert!(!other.profile_matches_core);
    }

    #[test]
    fn its_own_program_open_is_never_a_refusal_without_a_reason() {
        // Core 4.0.0 (tour 18): his starts with Windows; 3.5.0 refused every press while it was open.
        assert_eq!(room_plan(false, false), Ok(false), "not open: nothing to do");
        assert_eq!(room_plan(false, true), Ok(false));
        assert_eq!(room_plan(true, false), Ok(true), "open: Core closes it quietly first");
        let kept = room_plan(true, true).unwrap_err();
        assert!(kept.contains("administrator") && kept.contains("shortcut"), "kept open: the real reason and the old way: {kept}");
    }

    #[test]
    fn a_nameless_scaling_is_forgotten_with_the_game() {
        *SCALING.lock().unwrap() = Some(String::new());
        forget("steam:1");
        assert_eq!(scaling_game(), None);
        *SCALING.lock().unwrap() = Some("steam:2".into());
        forget("steam:1");
        assert_eq!(scaling_game().as_deref(), Some("steam:2"));
        forget("steam:2");
        assert_eq!(scaling_game(), None);
    }

    #[test]
    fn falls_back_to_ctrl_alt_s() {
        assert_eq!(hotkey(None, None), Hotkey::default());
        assert_eq!(hotkey(Some("Bogus"), Some("Alt")), Hotkey::default());
        assert_eq!(hotkey(Some("D5"), Some("Alt")).label, "Alt+5");
    }
}
