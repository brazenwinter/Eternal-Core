//! Core 3.0.0: Home is the shortcut button (his map, signed off 22 Dec 2026 9:29 PM ET: "approved"; plan "Core shortcuts
//! plan", boards ScHome, ScStick, ScLeft). guide.rs's controller loop is the one reader of Home: the page never sees it.
//!
//! What this file holds, in the order the plan builds it:
//!
//! 1. **Everyone else off Home.** Before Home shortcuts can be safe, Steam's and Game Bar's own Home buttons go off, PC-wide
//!    (his yes, 22 Dec 9:06 PM ET: "Yes, both"), and come back as they were if Core is removed or Gaming Mode is turned off.
//!    - Steam keeps both switches per account in `userdata/<account>/config/localconfig.vdf`, straight under
//!      `UserLocalConfigStore`: "Enable Guide Button Chords for controllers" is `SteamController_Enable_Chord` (default on)
//!      and "Guide button focuses Steam" is `Controller_CheckGuideButton` (default on). Found in Steam's own settings list
//!      (`steammessages_clientsettings.proto`, both `k_EClientSettingStore_ConfigStore_UserLocal`), not guessed. Steam
//!      rewrites that file as it closes, so Core only writes it while Steam is closed, after a copy to
//!      `localconfig.vdf.core-backup`, the way control/steam.rs and steam_tools.rs treat config.vdf.
//!    - Game Bar's Home button is `HKCU\Software\Microsoft\GameBar\UseNexusForGameBarEnabled` (0: off).
//!    - What each was before is kept in `%LOCALAPPDATA%\Core\Shortcuts\home-keys.json` (settings_guard's rules: temp file
//!      and rename, the last copy kept). Only Core's own "0" is ever put back; a value he set since stays his.
//!    - While Steam's chord switch is still on with Steam running, Home + B held closes the game in Steam, so Home + a button
//!      pauses and Core says why (`status().paused`). Home alone (tap, double tap, hold) still works.
//! 2. **The Home reader** (`HomeReader`): a tap is the Control Center, two taps swap the game and Core (the page's
//!    controls/home.ts tells the second tap), held alone and let go is your open windows (on release, never while held), and
//!    Home with a button pressed after it is that shortcut only. A press that took part in a chord is never a tap (review
//!    B5: "Home released: panel requested" beside every volume change). A Home that flickers up for a few milliseconds is
//!    the same press, so a chord can't turn into a tap or a double tap.
//! 3. **The sticks** (`StickReader`): Home + right stick for emulators, Home + left stick for PC games, through the ingame
//!    worker's `runIngameAction` on the page.
//! 4. **Select** (`SelectGate`): held alone 0.6 s, Jarvis listens until it's let go; in a game run through Core Control the
//!    game gets a tap as it's let go, and Select with another button at once, so emulator save combinations keep working.
//!
//! Push to talk on spare buttons waits for the controller part: `push_to_talk` is the one place it will call.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

// ——— 1. Everyone else off Home ———————————————————————————————————————————————————————————————————————————————

/// Steam's two Home switches, as its settings list names them (both live straight under `UserLocalConfigStore`).
pub const STEAM_CHORD: &str = "SteamController_Enable_Chord";
pub const STEAM_GUIDE_FOCUS: &str = "Controller_CheckGuideButton";
const STEAM_KEYS: [&str; 2] = [STEAM_CHORD, STEAM_GUIDE_FOCUS];
const STEAM_ROOT: &str = "UserLocalConfigStore";
const GAME_BAR_KEY: &str = "Software\\Microsoft\\GameBar";
const GAME_BAR_VALUE: &str = "UseNexusForGameBarEnabled";

/// One switch Core turned off: where, and what it was before (None: not written, which means Steam's default, on).
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SteamChange { pub file: String, pub key: String, pub previous: Option<String> }

/// home-keys.json: what Core owes back.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Owed {
    pub steam: Vec<SteamChange>,
    /// Game Bar's value before Core set it to 0: Some(None) when it wasn't written; None when Core owes nothing.
    /// Core 3.4.0 (N0114): kept as `null` in the file for Some(None) and left out for None, so "wasn't written" survives a reload.
    #[serde(skip_serializing_if = "Option::is_none", deserialize_with = "present")]
    pub game_bar: Option<Option<u32>>,
}

/// A field that is in the file is owed, even as `null` (a missing one is the struct's default, None).
fn present<'de, D: serde::Deserializer<'de>>(deserializer: D) -> Result<Option<Option<u32>>, D::Error> {
    Option::<u32>::deserialize(deserializer).map(Some)
}

impl Owed { fn nothing(&self) -> bool { self.steam.is_empty() && self.game_bar.is_none() } }

/// What the Shortcuts page and the log say about it.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    /// Gaming Mode is on, so Core keeps the others off Home.
    pub active: bool,
    pub steam_installed: bool,
    pub steam_running: bool,
    /// Every Steam account on this PC has its chord switch off (None: no Steam, or no account yet).
    pub steam_chords_off: Option<bool>,
    pub steam_guide_focus_off: Option<bool>,
    /// Game Bar's Home button is off (None: not on Windows).
    pub game_bar_off: Option<bool>,
    /// Home + a button waits: Steam's chords are on while Steam runs.
    pub paused: bool,
    /// Core is waiting for Steam to close before it can switch Steam's buttons off.
    pub waiting_for_steam: bool,
}

/// The quoted tokens of a VDF line.
fn quoted(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = line.trim().chars();
    while let Some(ch) = chars.next() {
        if ch != '"' { continue; }
        let mut token = String::new();
        let mut escaped = false;
        for ch in chars.by_ref() {
            if escaped { token.push(ch); escaped = false; }
            else if ch == '\\' { token.push(ch); escaped = true; }
            else if ch == '"' { break; }
            else { token.push(ch); }
        }
        tokens.push(token);
    }
    tokens
}

/// The value of `key` straight under the root block (None: not written).
pub fn vdf_value(text: &str, key: &str) -> Option<String> {
    let mut depth = 0usize;
    for line in text.lines() {
        let trimmed = line.trim();
        if trimmed.starts_with('{') { depth += 1; continue; }
        if trimmed.starts_with('}') { depth = depth.saturating_sub(1); continue; }
        if depth != 1 { continue; }
        let tokens = quoted(trimmed);
        if tokens.len() == 2 && tokens[0].eq_ignore_ascii_case(key) { return Some(tokens[1].clone()); }
    }
    None
}

/// The file with `key` straight under the root block set to `to` (None: the line taken out); every other line as it was.
/// None if the file isn't laid out as Steam writes it (a root named `root` and its block).
pub fn vdf_set(text: &str, root: &str, key: &str, to: Option<&str>) -> Option<String> {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.split(newline).map(str::to_owned).collect();
    let mut depth = 0usize;
    let mut root_open: Option<usize> = None;
    let mut pending_root = false;
    for index in 0..lines.len() {
        let trimmed = lines[index].trim().to_owned();
        if trimmed.starts_with('{') {
            depth += 1;
            if depth == 1 && pending_root { root_open = Some(index); }
            continue;
        }
        if trimmed.starts_with('}') { depth = depth.checked_sub(1)?; continue; }
        let tokens = quoted(&trimmed);
        if depth == 0 { pending_root = tokens.len() == 1 && tokens[0].eq_ignore_ascii_case(root); continue; }
        if depth == 1 && tokens.len() == 2 && tokens[0].eq_ignore_ascii_case(key) {
            match to {
                Some(value) => {
                    let indent: String = lines[index].chars().take_while(|ch| ch.is_whitespace()).collect();
                    lines[index] = format!("{indent}\"{key}\"\t\t\"{value}\"");
                }
                None => { lines.remove(index); }
            }
            return Some(lines.join(newline));
        }
    }
    let open = root_open?;
    let Some(value) = to else { return Some(text.to_owned()) };
    let indent: String = lines[open].chars().take_while(|ch| ch.is_whitespace()).collect();
    lines.insert(open + 1, format!("{indent}\t\"{key}\"\t\t\"{value}\""));
    Some(lines.join(newline))
}

/// A switch reads off only when it's written as "0" (Steam's default for both is on).
fn is_off(value: Option<&str>) -> bool { value.is_some_and(|value| value.trim() == "0") }

fn steam_root() -> Option<PathBuf> { crate::library::steam::steam_client()?.parent().map(PathBuf::from) }

/// Every Steam account's localconfig.vdf on this PC (his rule is PC-wide). Never logged by name: the folder is the
/// account's number.
fn local_configs(root: &Path) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root.join("userdata")) else { return Vec::new() };
    let mut files: Vec<PathBuf> = entries.flatten().map(|entry| entry.path().join("config").join("localconfig.vdf"))
        .filter(|path| path.is_file()).collect();
    files.sort();
    files
}

fn owed_path() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Shortcuts").join("home-keys.json"))
}

fn load_owed() -> Owed {
    owed_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// settings_guard's rules: never before loading (the caller loaded it), a temp file and a rename, the last copy kept.
fn save_owed(owed: &Owed) {
    let Some(path) = owed_path() else { return };
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let Ok(text) = serde_json::to_string_pretty(owed) else { return };
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}

/// The file rewritten through a temp file, a backup kept first. False if anything failed.
fn write_vdf(path: &Path, text: &str) -> bool {
    if std::fs::copy(path, path.with_extension("vdf.core-backup")).is_err() { return false; }
    let temporary = path.with_extension("vdf.core-tmp");
    std::fs::write(&temporary, text).is_ok() && std::fs::rename(&temporary, path).is_ok()
}

/// Pure: Steam's two switches off in one file's text, with what each was. None when nothing needs to change.
pub fn steam_off_text(text: &str) -> Option<(String, Vec<(String, Option<String>)>)> {
    let mut next = text.to_owned();
    let mut was = Vec::new();
    for key in STEAM_KEYS {
        let before = vdf_value(&next, key);
        if is_off(before.as_deref()) { continue; }
        next = vdf_set(&next, STEAM_ROOT, key, Some("0"))?;
        was.push((key.to_owned(), before));
    }
    (!was.is_empty()).then_some((next, was))
}

/// Pure: a switch Core turned off put back, only while it's still Core's "0".
pub fn steam_back_text(text: &str, key: &str, previous: Option<&str>) -> Option<String> {
    if !is_off(vdf_value(text, key).as_deref()) { return Some(text.to_owned()); }
    if is_off(previous) { return Some(text.to_owned()); }
    vdf_set(text, STEAM_ROOT, key, previous)
}

#[cfg(windows)]
mod game_bar {
    use super::{GAME_BAR_KEY, GAME_BAR_VALUE};
    use winreg::{enums::{HKEY_CURRENT_USER, KEY_READ, KEY_SET_VALUE}, RegKey};
    /// Some(value) / Some(None) when not written; None when it can't be read at all.
    pub fn read() -> Option<Option<u32>> {
        let key = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(GAME_BAR_KEY, KEY_READ);
        match key { Ok(key) => Some(key.get_value::<u32, _>(GAME_BAR_VALUE).ok()), Err(_) => Some(None) }
    }
    pub fn write(value: Option<u32>) -> bool {
        let Ok((key, _)) = RegKey::predef(HKEY_CURRENT_USER).create_subkey_with_flags(GAME_BAR_KEY, KEY_SET_VALUE) else { return false };
        match value { Some(value) => key.set_value(GAME_BAR_VALUE, &value).is_ok(), None => key.delete_value(GAME_BAR_VALUE).is_ok() }
    }
}
#[cfg(not(windows))]
mod game_bar {
    pub fn read() -> Option<Option<u32>> { None }
    pub fn write(_value: Option<u32>) -> bool { false }
}

static BUSY: Mutex<()> = Mutex::new(());

/// Switches the others off where they're on. Steam's only while Steam is closed. Returns what changed, for the log.
fn turn_off(owed: &mut Owed) -> Vec<String> {
    let mut said = Vec::new();
    if let Some(now) = game_bar::read() {
        if now != Some(0) && game_bar::write(Some(0)) {
            if owed.game_bar.is_none() { owed.game_bar = Some(now); }
            said.push("Game Bar's Home button off".to_owned());
        }
    }
    let Some(root) = steam_root() else { return said };
    if crate::eternal::steam_tools::steam_running() { return said; }
    let mut accounts = 0;
    for file in local_configs(&root) {
        let Ok(text) = std::fs::read_to_string(&file) else { continue };
        let Some((next, was)) = steam_off_text(&text) else { continue };
        if !write_vdf(&file, &next) { crate::log::warn("[core:home] a Steam settings file couldn't be written, so its Home buttons stay as they were"); continue; }
        accounts += 1;
        let file_name = file.to_string_lossy().into_owned();
        for (key, previous) in was {
            if !owed.steam.iter().any(|change| change.file == file_name && change.key == key) {
                owed.steam.push(SteamChange { file: file_name.clone(), key, previous });
            }
        }
    }
    if accounts > 0 { said.push(format!("Steam's Home chords and \"Guide button focuses Steam\" off ({accounts} account(s), Steam was closed)")); }
    said
}

/// Puts back what Core turned off (only Core's own "0"). Steam's only while Steam is closed: what can't go back yet stays
/// owed. Returns what changed.
fn put_back(owed: &mut Owed) -> Vec<String> {
    let mut said = Vec::new();
    if let Some(previous) = owed.game_bar {
        if game_bar::read() == Some(Some(0)) { if game_bar::write(previous) { said.push("Game Bar's Home button back as it was".to_owned()); owed.game_bar = None; } }
        else { owed.game_bar = None; }
    }
    if owed.steam.is_empty() { return said; }
    if steam_root().is_none() { owed.steam.clear(); return said; } // Steam's gone: nothing to put back
    if crate::eternal::steam_tools::steam_running() { return said; }
    let mut back = 0;
    owed.steam.retain(|change| {
        let path = PathBuf::from(&change.file);
        let Ok(text) = std::fs::read_to_string(&path) else { return false }; // the account is gone
        let Some(next) = steam_back_text(&text, &change.key, change.previous.as_deref()) else { return true };
        if next == text { return false; }
        if write_vdf(&path, &next) { back += 1; false } else { true }
    });
    if back > 0 { said.push(format!("Steam's Home buttons back as they were ({back} switch(es))")); }
    said
}

/// What's true now (reads the files and the registry; changes nothing).
pub fn status() -> Status {
    let root = steam_root();
    let running = root.is_some() && crate::eternal::steam_tools::steam_running();
    let files = root.as_deref().map(local_configs).unwrap_or_default();
    let read = |key: &str| -> Option<bool> {
        let texts: Vec<String> = files.iter().filter_map(|file| std::fs::read_to_string(file).ok()).collect();
        (!texts.is_empty()).then(|| texts.iter().all(|text| is_off(vdf_value(text, key).as_deref())))
    };
    let chords_off = read(STEAM_CHORD);
    let active = crate::gaming_mode::active();
    Status {
        active,
        steam_installed: root.is_some(),
        steam_running: running,
        steam_chords_off: chords_off,
        steam_guide_focus_off: read(STEAM_GUIDE_FOCUS),
        game_bar_off: game_bar::read().map(|value| value == Some(0)),
        paused: paused_by(running, chords_off),
        waiting_for_steam: active && running && chords_off == Some(false),
    }
}

/// Pure: Home + a button waits while Steam runs with its chords on (Home + B held would close the game in Steam).
pub fn paused_by(steam_running: bool, chords_off: Option<bool>) -> bool { steam_running && chords_off == Some(false) }

static PAUSED: AtomicBool = AtomicBool::new(false);
/// Read every frame by guide.rs: Home + a button is paused.
pub fn chords_paused() -> bool { PAUSED.load(Ordering::Relaxed) }

/// One check: off while Gaming Mode is on, back when it's off. Returns the status after it.
pub fn check() -> Status {
    if let Ok(_guard) = BUSY.try_lock() {
        let mut owed = load_owed();
        let before = owed.clone();
        let active = crate::gaming_mode::active();
        let said = if active { turn_off(&mut owed) } else { put_back(&mut owed) };
        if owed != before { save_owed(&owed); }
        for line in said { crate::log::info(&format!("[core:home] {line}")); }
        // Core 3.1.0 (A6): Steam's Desktop layout, by the same rules (Steam closed only, his copy kept).
        crate::eternal::steam_desktop::check(active);
    }
    let now = status();
    PAUSED.store(now.paused, Ordering::Relaxed);
    now
}

/// Core is being removed (Setup's uninstall runs Core with --restore-home-keys): everything Core turned off goes back. Steam
/// is closed for it the way Steam closes itself and started again in the background, because the uninstall is his press.
pub fn restore_for_uninstall() {
    let _guard = BUSY.lock().unwrap_or_else(|e| e.into_inner());
    let mut owed = load_owed();
    let desktop = crate::eternal::steam_desktop::owes() || crate::eternal::steam_quiet::owes(); // Core 3.1.0 (A6); 3.2.0 (P4): the overlay
    if owed.nothing() && !desktop { return; }
    let mut said = put_back(&mut owed);
    let mut desktop_done = false;
    if (!owed.steam.is_empty() || desktop) && crate::eternal::steam_tools::steam_running() {
        // The uninstall runs as administrator: a Steam started from here would run as administrator too (and every game
        // with it). So Steam is only closed here, and Setup's own window, which runs as him, starts it again quietly.
        if process_elevated() {
            match crate::eternal::steam_tools::close() {
                Ok(_) => { said.extend(put_back(&mut owed)); said.push("Steam closed for it; Setup starts it again as you, in the background".to_owned()); }
                Err(error) => crate::log::warn(&format!("[core:home] uninstall: Steam couldn't be closed to put its Home buttons back: {error}")),
            }
        } else {
            let mut later = owed.clone();
            let result = crate::eternal::steam_tools::restart(|| {
                said.extend(put_back(&mut later));
                if desktop { said.extend(crate::eternal::steam_desktop::put_back()); said.extend(crate::eternal::steam_quiet::put_back()); desktop_done = true; }
            });
            owed = later;
            if let Err(error) = result { crate::log::warn(&format!("[core:home] uninstall: Steam couldn't be restarted to put its Home buttons back: {error}")); }
        }
    }
    save_owed(&owed);
    for line in said { crate::log::info(&format!("[core:home] uninstall: {line}")); }
    if desktop && !desktop_done {
        for line in crate::eternal::steam_desktop::put_back().into_iter().chain(crate::eternal::steam_quiet::put_back()) { crate::log::info(&format!("uninstall: {line}")); }
    }
}

/// Whether this process runs as administrator (Setup's uninstall starts it that way).
#[cfg(windows)]
fn process_elevated() -> bool {
    use windows_sys::Win32::Foundation::{CloseHandle, HANDLE};
    use windows_sys::Win32::Security::{GetTokenInformation, TokenElevation, TOKEN_ELEVATION, TOKEN_QUERY};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, OpenProcessToken};
    unsafe {
        let mut token: HANDLE = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token) == 0 { return false; }
        let mut elevation = TOKEN_ELEVATION { TokenIsElevated: 0 };
        let mut size = 0u32;
        let ok = GetTokenInformation(token, TokenElevation, (&mut elevation as *mut TOKEN_ELEVATION).cast(),
            std::mem::size_of::<TOKEN_ELEVATION>() as u32, &mut size) != 0;
        CloseHandle(token);
        ok && elevation.TokenIsElevated != 0
    }
}
#[cfg(not(windows))]
fn process_elevated() -> bool { false }

/// His press on the Shortcuts page ("Restart Steam quietly"): Steam closes the way it closes itself, its Home buttons go
/// off, and it starts again in the background (never its window).
pub fn restart_steam_now() -> Result<Status, String> {
    crate::log::info("[core:home] restarting Steam quietly to switch its Home buttons off (his press)");
    crate::eternal::steam_tools::restart(|| { let _ = check(); })?;
    Ok(check())
}

static WATCHING: AtomicBool = AtomicBool::new(false);
/// Started once from the plugin's setup: a check now and every 20 s, the page told when anything changes.
pub fn start(app: &tauri::AppHandle) {
    if WATCHING.swap(true, Ordering::AcqRel) { return; }
    let app = app.clone();
    std::thread::Builder::new().name("Core home keys".into()).spawn(move || {
        use tauri::Emitter;
        let mut last: Option<Status> = None;
        loop {
            let now = check();
            if last.as_ref() != Some(&now) {
                if now.paused { crate::log::warn("[core:home] Home + a button paused: Steam's own Home chords are on while Steam runs (Home + B held would close the game in Steam)"); }
                else if last.as_ref().is_some_and(|before| before.paused) { crate::log::info("[core:home] Home + a button works again: Steam's chords are off"); }
                let _ = app.emit_to("main", "core-home-keys", &now);
                last = Some(now);
            }
            std::thread::sleep(Duration::from_secs(20));
        }
    }).ok();
}

#[tauri::command(async)] // Core 3.4.0 (N0116): file, registry and process reads off the main thread
pub fn home_keys_status() -> Status { check() }

#[tauri::command]
pub async fn home_keys_restart_steam() -> Result<Status, String> {
    tauri::async_runtime::spawn_blocking(restart_steam_now).await.map_err(|e| e.to_string())?
}

// ——— 2. The Home reader ————————————————————————————————————————————————————————————————————————————————————————

/// The map's hold (HOLD_MS): Home held alone this long and let go is your open windows.
pub const HOLD: Duration = Duration::from_millis(600);
/// A Home that comes back within this is the same press (a flickering report or a mirrored pad).
pub const BOUNCE: Duration = Duration::from_millis(35);
/// After a press that was a chord, a Home back within this is still that chord.
pub const CHORD_TAIL: Duration = Duration::from_millis(150);
/// A stick counts as moved past this (of full), and at rest under REST.
const MOVED: f32 = 0.5;
const REST: f32 = 0.3;

/// SDL's button numbers this file names.
pub mod bits {
    pub const A: u32 = 1 << 0;
    pub const B: u32 = 1 << 1;
    pub const X: u32 = 1 << 2;
    pub const Y: u32 = 1 << 3;
    pub const VIEW: u32 = 1 << 4;
    pub const GUIDE: u32 = 1 << 5;
    pub const START: u32 = 1 << 6;
    pub const L3: u32 = 1 << 7;
    pub const R3: u32 = 1 << 8;
    pub const LB: u32 = 1 << 9;
    pub const RB: u32 = 1 << 10;
    pub const DPAD: u32 = (1 << 11) | (1 << 12) | (1 << 13) | (1 << 14);
    pub const LT: u32 = 1 << 26;
    pub const RT: u32 = 1 << 27;
}

/// One frame of every pad together: Home, the other buttons (SDL bits; View as bit 4 on every pad, the triggers as LT/RT),
/// and the two sticks (SDL's range, Y down).
#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Frame { pub home: bool, pub buttons: u32, pub left: (i16, i16), pub right: (i16, i16) }

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum HomeEvent {
    /// Home went down (a new press, not a flicker of the last one).
    Down,
    /// A tap: the Control Center (the page tells a second tap within 0.45 s).
    Tap { held_ms: u64 },
    /// Held alone and let go: your open windows.
    Windows { held_ms: u64 },
    /// Held alone past the hold: the small strip of what the buttons do shows; and goes.
    StripShow,
    StripHide,
    /// A button (or a stick) joined: this press is a shortcut now, and never a tap.
    Chord,
}

fn magnitude((x, y): (i16, i16)) -> f32 { (f32::from(x) / 32767.0).hypot(f32::from(y) / 32767.0) }

#[derive(Clone, Copy, Debug)]
struct Press {
    since: Instant,
    /// Buttons already down when Home went down: they never count (his rule: "Only a button pressed after Home counts").
    baseline: u32,
    last: u32,
    /// Buttons pressed after Home that are still down.
    after: u32,
    consumed: bool,
    strip: bool,
    /// A stick already leaning when Home went down counts only once it has come back to rest.
    left_armed: bool,
    right_armed: bool,
}

#[derive(Default)]
pub struct HomeReader {
    press: Option<Press>,
    /// A short release waiting for BOUNCE to pass before it's a tap.
    short: Option<(Instant, u64)>,
    /// A chord's press just let go: a Home back within CHORD_TAIL is still it.
    tail: Option<(Instant, Press)>,
    /// Buttons pressed during a chord: kept from the game and Core's page until they're let go, Home or not.
    kept: u32,
    left_kept: bool,
    right_kept: bool,
}

impl HomeReader {
    /// Home is held now (a press under way).
    pub fn held(&self) -> bool { self.press.is_some() && self.short.is_none() }
    /// The buttons that joined Home and are still down (the shortcut reader's chord). Empty when Home isn't held.
    pub fn chord(&self) -> u32 { if self.held() { self.press.map_or(0, |press| press.after) } else { 0 } }
    /// Whether the press under way is a chord.
    pub fn consumed(&self) -> bool { self.press.is_some_and(|press| press.consumed) }
    /// Buttons to keep from the game and the page.
    pub fn kept(&self) -> u32 { self.kept }
    /// Sticks to keep from the game and the page (left, right).
    pub fn sticks_kept(&self) -> (bool, bool) { (self.left_kept, self.right_kept) }
    /// A stick is ready to count in this press (it was at rest at some point since Home went down).
    pub fn armed(&self) -> (bool, bool) { self.press.map_or((false, false), |press| (press.left_armed, press.right_armed)) }
    /// How long Home has been held, for the log.
    pub fn held_for(&self, now: Instant) -> Option<Duration> { self.press.map(|press| now.saturating_duration_since(press.since)) }

    /// Something other than a button marked this press as a chord (the sticks' shortcuts).
    pub fn consume(&mut self) -> bool {
        match self.press.as_mut() { Some(press) if !press.consumed => { press.consumed = true; true } _ => false }
    }

    /// Core 3.3.0 (Aster 1.2's fix): the pad whose Home was down went away (unplugged, off). The press ends as nothing: no tap,
    /// no open windows.
    pub fn abandon(&mut self) -> Vec<HomeEvent> {
        let strip = self.press.take().is_some_and(|press| press.strip);
        (self.short, self.tail) = (None, None);
        if strip { vec![HomeEvent::StripHide] } else { Vec::new() }
    }

    pub fn step(&mut self, now: Instant, frame: Frame) -> Vec<HomeEvent> {
        let mut out = Vec::new();
        self.kept &= frame.buttons;
        if magnitude(frame.left) < REST { self.left_kept = false; }
        if magnitude(frame.right) < REST { self.right_kept = false; }
        // A short release: the same press if Home is back within BOUNCE, else a tap once BOUNCE has passed.
        if let Some((released, held_ms)) = self.short {
            if frame.home { self.short = None; }
            else if now.saturating_duration_since(released) >= BOUNCE {
                self.short = None;
                self.press = None;
                out.push(HomeEvent::Tap { held_ms });
                return out;
            } else { return out; }
        }
        if frame.home {
            if self.press.is_none() {
                // A chord's Home flickering back is still that chord.
                let resumed = self.tail.take().filter(|(at, _)| now.saturating_duration_since(*at) < CHORD_TAIL).map(|(_, press)| press);
                let press = match resumed {
                    Some(mut press) => { press.baseline |= frame.buttons & !press.last; press }
                    None => {
                        out.push(HomeEvent::Down);
                        Press { since: now, baseline: frame.buttons, last: frame.buttons, after: 0, consumed: false, strip: false,
                            left_armed: magnitude(frame.left) < REST, right_armed: magnitude(frame.right) < REST }
                    }
                };
                self.press = Some(press);
            }
            let press = self.press.as_mut().expect("press");
            press.baseline &= frame.buttons; // a button held from before, once let go, counts when pressed again
            let fresh = frame.buttons & !press.last & !press.baseline;
            press.last = frame.buttons;
            press.after = (press.after | fresh) & frame.buttons;
            if magnitude(frame.left) < REST { press.left_armed = true; }
            if magnitude(frame.right) < REST { press.right_armed = true; }
            let left_moved = press.left_armed && magnitude(frame.left) >= MOVED;
            let right_moved = press.right_armed && magnitude(frame.right) >= MOVED;
            if fresh != 0 || left_moved || right_moved {
                self.kept |= fresh;
                self.left_kept |= left_moved;
                self.right_kept |= right_moved;
                if !press.consumed { press.consumed = true; out.push(HomeEvent::Chord); }
                if press.strip { press.strip = false; out.push(HomeEvent::StripHide); }
            }
            if !press.consumed && !press.strip && now.saturating_duration_since(press.since) >= HOLD {
                press.strip = true;
                out.push(HomeEvent::StripShow);
            }
            return out;
        }
        let Some(press) = self.press else { return out };
        let held = now.saturating_duration_since(press.since);
        let held_ms = held.as_millis() as u64;
        if press.strip { out.push(HomeEvent::StripHide); }
        if press.consumed {
            self.press = None;
            self.tail = Some((now, Press { strip: false, ..press }));
            return out;
        }
        if held >= HOLD { self.press = None; out.push(HomeEvent::Windows { held_ms }); return out; }
        if held < BOUNCE { self.press = Some(Press { strip: false, ..press }); self.short = Some((now, held_ms)); return out; }
        self.press = None;
        out.push(HomeEvent::Tap { held_ms });
        out
    }
}

// ——— 2b. Home twice with the monitor on (Core 3.3.0) ————————————————————————————————————————————————————————
//
// His rule (25 Dec, tour32/causes/F-screencontrols.md): "The controls should be locked to each screen", Home pressed twice
// moves a controller to the other screen. With the monitor on, the first tap waits up to `DOUBLE_WAIT` for a second press
// before the Control Center opens, so a double press never flashes the Control Center over the game; a soft glow shows at
// once that the press landed. He accepted the cost ("Lock in both"): the Control Center arrives up to 0.3 s later, only
// while the monitor is on. With the monitor off nothing here changes a thing (`waits` is false: every event passes as is).
// Kept apart from the Control Center's own open path in guide.rs: this only holds a Tap back, or drops it.

/// With the monitor on: how long the first tap waits for a second press before the Control Center opens.
pub const DOUBLE_WAIT: Duration = Duration::from_millis(300);

/// What one frame of the double-press rule asks for, beside the events it lets through.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub struct DoubleOut {
    /// A first press went down while the rule waits: the glow on that controller's screen (within 50 ms).
    pub glow: bool,
    /// A second press went down within the wait: move the controller to the other screen (the Control Center never opens).
    pub double: bool,
    /// A held-back tap was let through this frame, this long after its press was let go (for the log).
    pub opened_after_ms: Option<u64>,
}

#[derive(Default)]
pub struct DoubleHome {
    /// The first tap held back: when it was let go and how long Home was held.
    pending: Option<(Instant, u64)>,
    /// The second press of a double: its own tap or hold-and-let-go opens nothing.
    swallow: bool,
}

impl DoubleHome {
    /// A first tap is waiting for a second press.
    pub fn waiting(&self) -> bool { self.pending.is_some() }

    /// Pure: one frame. `events` are the Home reader's for this frame and come back with a Tap held back, let through late
    /// or dropped. `waits`: the monitor is on and a tap would open the Control Center (no panel showing). `same`: this press
    /// comes from the controller that pressed Home before; another controller's press is a new first press, and one Control
    /// Center opens for the two.
    pub fn step(&mut self, now: Instant, events: &mut Vec<HomeEvent>, waits: bool, same: bool) -> DoubleOut {
        let mut out = DoubleOut::default();
        let mut through = Vec::with_capacity(events.len());
        for event in events.drain(..) {
            match event {
                HomeEvent::Down => {
                    self.swallow = false; // a chord's press ends with no tap: its swallow ends with the next press
                    match self.pending {
                        Some((at, _)) if waits && now.saturating_duration_since(at) < DOUBLE_WAIT => {
                            self.pending = None;
                            self.swallow = same;
                            out.double = same;
                            out.glow = !same;
                        }
                        _ => out.glow = waits,
                    }
                    through.push(event);
                }
                HomeEvent::Tap { .. } | HomeEvent::Windows { .. } if self.swallow => self.swallow = false,
                HomeEvent::Tap { held_ms } if waits => self.pending = Some((now, held_ms)),
                other => through.push(other),
            }
        }
        if let Some((at, held_ms)) = self.pending {
            let waited = now.saturating_duration_since(at);
            if !waits || waited >= DOUBLE_WAIT {
                self.pending = None;
                through.push(HomeEvent::Tap { held_ms });
                out.opened_after_ms = Some(waited.as_millis() as u64);
            }
        }
        *events = through;
        out
    }
}

// ——— 3. The sticks ————————————————————————————————————————————————————————————————————————————————————————————

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Stick { Left, Right }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Direction { Up, Down, Left, Right }

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Phase { Press, Hold, Release }

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum StickEvent {
    /// The dial comes up for this stick (it moved a little).
    Show { stick: Stick },
    /// Where the stick is (-1..1, Y down), while the dial shows.
    Move { stick: Stick, x: f32, y: f32 },
    /// A shortcut's step: the page turns it into runIngameAction(id, phase).
    Fire { stick: Stick, direction: Direction, phase: Phase },
    Hide,
}

/// A full push, and where a push stops counting as full.
const FULL: f32 = 0.85;
const LEFT_FULL: f32 = 0.6;
const DIAL: f32 = 0.3;

/// Pure: the direction a stick leans most toward.
pub fn direction_of((x, y): (i16, i16)) -> Direction {
    let (x, y) = (f32::from(x), f32::from(y));
    if x.abs() > y.abs() { if x > 0.0 { Direction::Right } else { Direction::Left } } else if y > 0.0 { Direction::Down } else { Direction::Up }
}

/// Which of a stick's directions have a hold (the plan: load waits for its ring; rewind lasts while held).
fn waits_for_hold(stick: Stick, direction: Direction) -> bool { stick == Stick::Right && direction == Direction::Down }
fn lasts_while_held(stick: Stick, direction: Direction) -> bool { stick == Stick::Right && direction == Direction::Left }

#[derive(Default)]
pub struct StickReader {
    /// The stick that brought the dial up (the other one is ignored until Home is let go).
    active: Option<Stick>,
    /// The full push under way: its direction, when it began, and whether its hold has fired.
    push: Option<(Direction, Instant, bool)>,
    last_sent: Option<(f32, f32)>,
    /// Core 3.3.0 (tour N3): a push ended without the stick coming back; the next one fires only after it rests near the centre.
    /// A thumb sweeping round the Steam Controller's trackpad fired seven shortcuts in one second.
    needs_rest: bool,
}

impl StickReader {
    pub fn showing(&self) -> bool { self.active.is_some() }

    /// One frame while a game is in front. `home`: Home held; `armed`: which sticks count (HomeReader::armed).
    pub fn step(&mut self, now: Instant, home: bool, armed: (bool, bool), left: (i16, i16), right: (i16, i16)) -> Vec<StickEvent> {
        let mut out = Vec::new();
        if !home {
            if let Some(stick) = self.active.take() {
                if let Some((direction, _, held)) = self.push.take() {
                    if lasts_while_held(stick, direction) || waits_for_hold(stick, direction) && !held {
                        out.push(StickEvent::Fire { stick, direction, phase: Phase::Release });
                    }
                }
                out.push(StickEvent::Hide);
            }
            self.last_sent = None;
            self.needs_rest = false;
            return out;
        }
        if self.active.is_none() {
            let pick = if armed.1 && magnitude(right) >= DIAL { Some(Stick::Right) } else if armed.0 && magnitude(left) >= DIAL { Some(Stick::Left) } else { None };
            let Some(stick) = pick else { return out };
            self.active = Some(stick);
            out.push(StickEvent::Show { stick });
        }
        let stick = self.active.expect("active stick");
        let value = if stick == Stick::Left { left } else { right };
        let (x, y) = (f32::from(value.0) / 32767.0, f32::from(value.1) / 32767.0);
        if self.last_sent.is_none_or(|(lx, ly)| (lx - x).abs() > 0.05 || (ly - y).abs() > 0.05) {
            self.last_sent = Some((x, y));
            out.push(StickEvent::Move { stick, x, y });
        }
        let size = magnitude(value);
        if size < REST { self.needs_rest = false; }
        match self.push {
            None if size >= FULL && !self.needs_rest => {
                let direction = direction_of(value);
                self.push = Some((direction, now, false));
                out.push(StickEvent::Fire { stick, direction, phase: Phase::Press });
            }
            Some((direction, since, held)) => {
                let still = size >= LEFT_FULL && direction_of(value) == direction;
                if !still {
                    self.push = None;
                    self.needs_rest = size >= REST;
                    if lasts_while_held(stick, direction) || waits_for_hold(stick, direction) && !held {
                        out.push(StickEvent::Fire { stick, direction, phase: Phase::Release });
                    }
                } else if waits_for_hold(stick, direction) && !held && now.saturating_duration_since(since) >= HOLD {
                    self.push = Some((direction, since, true));
                    out.push(StickEvent::Fire { stick, direction, phase: Phase::Hold });
                }
            }
            None => {}
        }
        out
    }
}

// ——— 4. Select ————————————————————————————————————————————————————————————————————————————————————————————————

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum TalkEvent { Start, Stop, Cancel }

/// How long a tap of Select is sent to a game that waited for it (a few of the loop's frames).
const TAP_PULSE: Duration = Duration::from_millis(60);

/// Pure: whether a held Select is Jarvis's in the window in front, where Core's own page doesn't read it: in mouse mode, over a
/// game that doesn't keep it for itself, and (3.3.0) over a launcher, a web page or an app the pad drives.
pub fn select_is_jarvis(mouse: bool, over_game: bool, game_keeps_it: bool, in_app: bool) -> bool {
    mouse || (over_game && !game_keeps_it) || in_app
}

/// Select over a game: held alone 0.6 s, Jarvis listens until it's let go. Under Core Control (where Core decides what the
/// game sees), Select waits: a tap reaches the game as it's let go, Select with another button reaches it at once, and a
/// held Select that became Jarvis never does.
#[derive(Default)]
pub struct SelectGate {
    since: Option<Instant>,
    /// Another button joined: Select is the game's for this press.
    joined: bool,
    talking: bool,
    pulse_until: Option<Instant>,
}

impl SelectGate {
    pub fn talking(&self) -> bool { self.talking }

    /// A frame the gate doesn't read (Core in front, Home held, a game that keeps Select): the press it saw ends here, with no
    /// tap for the game, and a talk under way stops. Without this a Select let go meanwhile was never seen, and the next press
    /// over a game began from the old press's time (Jarvis at once) or still counted as joined.
    pub fn pause(&mut self) -> Option<TalkEvent> {
        (self.since, self.joined, self.pulse_until) = (None, false, None);
        std::mem::take(&mut self.talking).then_some(TalkEvent::Stop)
    }

    /// One frame: Select down, and whether another button is down with it. Returns what Jarvis should do, and whether the
    /// game sees Select now (only used when Core decides what the game sees).
    pub fn step(&mut self, now: Instant, select: bool, others: bool) -> (Option<TalkEvent>, bool) {
        let pulse = self.pulse_until.is_some_and(|until| now < until);
        if !pulse { self.pulse_until = None; }
        if !select {
            let Some(since) = self.since.take() else { return (None, pulse) };
            let (joined, talking) = (self.joined, self.talking);
            self.joined = false;
            self.talking = false;
            if talking { return (Some(TalkEvent::Stop), false); }
            if !joined && now.saturating_duration_since(since) < HOLD {
                self.pulse_until = Some(now + TAP_PULSE);
                return (None, true);
            }
            return (None, false);
        }
        let since = *self.since.get_or_insert(now);
        if others && !self.joined {
            self.joined = true;
            if self.talking { self.talking = false; return (Some(TalkEvent::Cancel), true); }
        }
        if self.joined { return (None, true); }
        if !self.talking && now.saturating_duration_since(since) >= HOLD {
            self.talking = true;
            return (Some(TalkEvent::Start), false);
        }
        (None, false)
    }
}

/// The one place push to talk will call, once the controller part maps each pad's spare button (the Steam Controller's
/// and the Pro 3's backs, the Arcade's P1, the DualSense's mute button). Held: Jarvis listens; let go: he answers.
/// Nothing calls it yet; the controller part (not approved yet) joins here.
#[allow(dead_code)]
pub fn push_to_talk(app: &tauri::AppHandle, held: bool) {
    use tauri::Emitter;
    let _ = app.emit_to("main", "core-jarvis-talk", serde_json::json!({ "phase": if held { "start" } else { "stop" }, "from": "spare" }));
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn game_bar_not_written_before_survives_a_reload() {
        let owed = Owed { steam: Vec::new(), game_bar: Some(None) };
        let back: Owed = serde_json::from_str(&serde_json::to_string(&owed).unwrap()).unwrap();
        assert_eq!(back.game_bar, Some(None));
        let none: Owed = serde_json::from_str(&serde_json::to_string(&Owed::default()).unwrap()).unwrap();
        assert_eq!(none.game_bar, None);
        let five: Owed = serde_json::from_str("{\"gameBar\": 5}").unwrap();
        assert_eq!(five.game_bar, Some(Some(5)));
    }

    /// Core 3.3.0: one frame of the double-press rule, from a start instant and a millisecond offset.
    fn double_frame(rule: &mut DoubleHome, start: Instant, ms: u64, events: &[HomeEvent], waits: bool) -> (Vec<HomeEvent>, DoubleOut) {
        let mut events = events.to_vec();
        let out = rule.step(start + Duration::from_millis(ms), &mut events, waits, true);
        (events, out)
    }

    #[test]
    fn with_the_monitor_off_home_passes_exactly_as_today() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        let (events, out) = double_frame(&mut rule, start, 0, &[HomeEvent::Down], false);
        assert_eq!((events, out), (vec![HomeEvent::Down], DoubleOut::default()), "no glow");
        let (events, out) = double_frame(&mut rule, start, 90, &[HomeEvent::Tap { held_ms: 90 }], false);
        assert_eq!(events, vec![HomeEvent::Tap { held_ms: 90 }], "the Control Center opens at once");
        assert_eq!(out, DoubleOut::default());
        let (events, out) = double_frame(&mut rule, start, 200, &[HomeEvent::Down], false);
        assert_eq!(events, vec![HomeEvent::Down]);
        assert!(!out.double, "two taps are today's swap, told by the page");
    }

    #[test]
    fn with_the_monitor_on_a_single_tap_opens_the_control_center_300_ms_after_it_was_let_go() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        let (events, out) = double_frame(&mut rule, start, 0, &[HomeEvent::Down], true);
        assert_eq!(events, vec![HomeEvent::Down]);
        assert!(out.glow, "the glow comes with the press itself");
        let (events, out) = double_frame(&mut rule, start, 80, &[HomeEvent::Tap { held_ms: 80 }], true);
        assert!(events.is_empty() && out.opened_after_ms.is_none() && rule.waiting(), "held back");
        let (events, _) = double_frame(&mut rule, start, 379, &[], true);
        assert!(events.is_empty(), "299 ms: still waiting");
        let (events, out) = double_frame(&mut rule, start, 380, &[], true);
        assert_eq!(events, vec![HomeEvent::Tap { held_ms: 80 }], "the tap, with its own hold");
        assert_eq!(out.opened_after_ms, Some(300));
        assert!(!rule.waiting());
        let (events, _) = double_frame(&mut rule, start, 400, &[], true);
        assert!(events.is_empty(), "once only");
    }

    #[test]
    fn a_second_press_within_the_wait_moves_the_controller_and_never_opens_the_control_center() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        double_frame(&mut rule, start, 0, &[HomeEvent::Down], true);
        double_frame(&mut rule, start, 70, &[HomeEvent::Tap { held_ms: 70 }], true);
        let (events, out) = double_frame(&mut rule, start, 369, &[HomeEvent::Down], true);
        assert!(out.double && !out.glow, "299 ms after the first was let go: a double");
        assert_eq!(events, vec![HomeEvent::Down]);
        let (events, out) = double_frame(&mut rule, start, 430, &[HomeEvent::Tap { held_ms: 61 }], true);
        assert!(events.is_empty() && out == DoubleOut::default(), "the second tap opens nothing");
        let (events, _) = double_frame(&mut rule, start, 900, &[], true);
        assert!(events.is_empty(), "and the first never opens late");
        // The second press held and let go is still part of the double.
        double_frame(&mut rule, start, 2000, &[HomeEvent::Down], true);
        double_frame(&mut rule, start, 2050, &[HomeEvent::Tap { held_ms: 50 }], true);
        double_frame(&mut rule, start, 2100, &[HomeEvent::Down], true);
        let (events, _) = double_frame(&mut rule, start, 2800, &[HomeEvent::Windows { held_ms: 700 }], true);
        assert!(events.is_empty());
    }

    #[test]
    fn a_second_press_after_the_wait_is_a_new_first_tap() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        double_frame(&mut rule, start, 0, &[HomeEvent::Down], true);
        double_frame(&mut rule, start, 60, &[HomeEvent::Tap { held_ms: 60 }], true);
        // The deadline and the next press in the same frame: the first tap opens, the press is a new first press.
        let (events, out) = double_frame(&mut rule, start, 360, &[HomeEvent::Down], true);
        assert!(!out.double && out.glow);
        assert_eq!(events, vec![HomeEvent::Down, HomeEvent::Tap { held_ms: 60 }]);
        let (events, _) = double_frame(&mut rule, start, 420, &[HomeEvent::Tap { held_ms: 60 }], true);
        assert!(events.is_empty() && rule.waiting());
    }

    #[test]
    fn holds_and_chords_never_wait() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        double_frame(&mut rule, start, 0, &[HomeEvent::Down], true);
        let (events, _) = double_frame(&mut rule, start, 700, &[HomeEvent::Windows { held_ms: 700 }], true);
        assert_eq!(events, vec![HomeEvent::Windows { held_ms: 700 }], "your open windows, as today");
        let (events, _) = double_frame(&mut rule, start, 800, &[HomeEvent::Down, HomeEvent::Chord, HomeEvent::StripHide], true);
        assert_eq!(events, vec![HomeEvent::Down, HomeEvent::Chord, HomeEvent::StripHide]);
        // A double whose second press became a chord: the swallow ends with the next press, never eating a later tap.
        double_frame(&mut rule, start, 2000, &[HomeEvent::Tap { held_ms: 40 }], true);
        let (_, out) = double_frame(&mut rule, start, 2100, &[HomeEvent::Down, HomeEvent::Chord], true);
        assert!(out.double);
        double_frame(&mut rule, start, 3000, &[HomeEvent::Down], true);
        let (events, _) = double_frame(&mut rule, start, 3050, &[HomeEvent::Tap { held_ms: 50 }], true);
        assert!(events.is_empty() && rule.waiting(), "a fresh first tap, held back as usual");
    }

    #[test]
    fn two_controllers_pressing_once_each_move_nobody_and_open_one_control_center() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        double_frame(&mut rule, start, 0, &[HomeEvent::Down], true);
        double_frame(&mut rule, start, 60, &[HomeEvent::Tap { held_ms: 60 }], true);
        let mut events = vec![HomeEvent::Down];
        let out = rule.step(start + Duration::from_millis(150), &mut events, true, false);
        assert!(!out.double && out.glow);
        double_frame(&mut rule, start, 210, &[HomeEvent::Tap { held_ms: 60 }], true);
        let (events, _) = double_frame(&mut rule, start, 400, &[], true);
        assert!(events.is_empty(), "the first tap is part of the second's");
        let (events, _) = double_frame(&mut rule, start, 510, &[], true);
        assert_eq!(events, vec![HomeEvent::Tap { held_ms: 60 }]);
    }

    #[test]
    fn a_waiting_tap_opens_at_once_when_the_monitor_goes() {
        let (mut rule, start) = (DoubleHome::default(), Instant::now());
        double_frame(&mut rule, start, 0, &[HomeEvent::Down], true);
        double_frame(&mut rule, start, 50, &[HomeEvent::Tap { held_ms: 50 }], true);
        let (events, out) = double_frame(&mut rule, start, 120, &[], false);
        assert_eq!(events, vec![HomeEvent::Tap { held_ms: 50 }]);
        assert_eq!(out.opened_after_ms, Some(70));
    }

    #[test]
    fn holding_select_calls_jarvis_everywhere_but_in_a_game_that_keeps_it() {
        assert!(select_is_jarvis(false, true, false, false) && !select_is_jarvis(false, true, true, false));
        assert!(select_is_jarvis(true, true, true, false), "mouse mode over that game: it has no pad");
        assert!(select_is_jarvis(false, false, true, true), "a launcher or a web page");
        assert!(!select_is_jarvis(false, false, false, false), "Core in front: its page reads Select");
    }

    const LOCAL: &str = "\"UserLocalConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t}\n\t}\n\t\"system\"\n\t{\n\t\t\"EnableGameOverlay\"\t\t\"1\"\n\t}\n}\n";

    #[test]
    fn steams_switches_are_read_straight_under_the_root_and_default_on() {
        assert_eq!(vdf_value(LOCAL, STEAM_CHORD), None);
        // A key of the same name deeper down is someone else's.
        let deeper = LOCAL.replace("\"EnableGameOverlay\"", "\"SteamController_Enable_Chord\"");
        assert_eq!(vdf_value(&deeper, STEAM_CHORD), None);
        let (off, was) = steam_off_text(LOCAL).expect("changes");
        assert_eq!(vdf_value(&off, STEAM_CHORD).as_deref(), Some("0"));
        assert_eq!(vdf_value(&off, STEAM_GUIDE_FOCUS).as_deref(), Some("0"));
        assert_eq!(was, vec![(STEAM_CHORD.to_owned(), None), (STEAM_GUIDE_FOCUS.to_owned(), None)]);
        assert_eq!(off.lines().count(), LOCAL.lines().count() + 2);
        assert!(steam_off_text(&off).is_none(), "already off: nothing to write");
        // Put back: a switch that wasn't written goes back to not written, the rest of the file untouched.
        let back = steam_back_text(&off, STEAM_CHORD, None).unwrap();
        let back = steam_back_text(&back, STEAM_GUIDE_FOCUS, None).unwrap();
        assert_eq!(back, LOCAL);
    }

    #[test]
    fn only_cores_own_zero_is_put_back() {
        let mine = vdf_set(LOCAL, STEAM_ROOT, STEAM_CHORD, Some("0")).unwrap();
        let his = vdf_set(&mine, STEAM_ROOT, STEAM_CHORD, Some("1")).unwrap();
        assert_eq!(steam_back_text(&his, STEAM_CHORD, None).unwrap(), his, "he turned it on since: it stays his");
        let crlf = mine.replace('\n', "\r\n");
        let back = steam_back_text(&crlf, STEAM_CHORD, Some("1")).unwrap();
        assert_eq!(vdf_value(&back, STEAM_CHORD).as_deref(), Some("1"));
        assert!(back.contains("\r\n"));
        assert!(vdf_set("\"Other\"\n{\n}\n", STEAM_ROOT, STEAM_CHORD, Some("0")).is_none());
    }

    #[test]
    fn home_shortcuts_pause_only_while_steam_runs_with_its_chords_on() {
        assert!(paused_by(true, Some(false)));
        assert!(!paused_by(false, Some(false)));
        assert!(!paused_by(true, Some(true)));
        assert!(!paused_by(true, None));
    }

    fn frame(home: bool, buttons: u32) -> Frame { Frame { home, buttons, ..Frame::default() } }
    fn run(reader: &mut HomeReader, steps: &[(u64, bool, u32)]) -> Vec<HomeEvent> {
        let start = Instant::now();
        steps.iter().flat_map(|&(ms, home, buttons)| reader.step(start + Duration::from_millis(ms), frame(home, buttons))).collect()
    }
    fn actions(events: &[HomeEvent]) -> Vec<&'static str> {
        events.iter().filter_map(|event| match event { HomeEvent::Tap { .. } => Some("tap"), HomeEvent::Windows { .. } => Some("windows"),
            HomeEvent::Chord => Some("chord"), _ => None }).collect()
    }

    #[test]
    fn a_pad_that_goes_away_with_home_down_opens_nothing() {
        let mut reader = HomeReader::default();
        run(&mut reader, &[(0, true, 0), (100, true, 0)]);
        assert!(reader.abandon().is_empty());
        assert!(!reader.held());
        assert_eq!(actions(&run(&mut reader, &[(120, false, 0), (200, false, 0)])), Vec::<&str>::new());
        run(&mut reader, &[(300, true, 0), (1000, true, 0)]);
        assert_eq!(reader.abandon(), vec![HomeEvent::StripHide]);
        assert_eq!(actions(&run(&mut reader, &[(1100, true, 0), (1200, false, 0)])), vec!["tap"], "the next press is an ordinary one");
    }

    #[test]
    fn a_tap_opens_the_control_center_on_release() {
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, 0), (60, true, 0), (120, false, 0)]);
        assert_eq!(events, vec![HomeEvent::Down, HomeEvent::Tap { held_ms: 120 }]);
    }

    #[test]
    fn held_alone_opens_your_windows_only_when_let_go_with_the_strip_between() {
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, 0), (590, true, 0), (610, true, 0), (900, true, 0), (950, false, 0)]);
        assert_eq!(events, vec![HomeEvent::Down, HomeEvent::StripShow, HomeEvent::StripHide, HomeEvent::Windows { held_ms: 950 }]);
    }

    #[test]
    fn home_with_a_button_is_that_shortcut_only_and_letting_go_does_nothing_more() {
        // Review B5: Home + R2 (the volume) also opened the Control Center as Home was let go.
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, 0), (80, true, bits::RT), (100, true, bits::RT), (140, false, bits::RT), (160, false, 0)]);
        assert_eq!(actions(&events), vec!["chord"]);
        // Even held past the hold before the button joined: no windows.
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, 0), (700, true, 0), (720, true, bits::B), (800, false, bits::B), (820, false, 0)]);
        assert_eq!(actions(&events), vec!["chord"]);
        assert!(events.contains(&HomeEvent::StripHide));
    }

    #[test]
    fn a_flickering_home_during_a_chord_is_still_the_chord() {
        // His 2.5.0 log: "Home released: panel requested held_ms=25", then the real press, beside each volume change.
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, 0), (20, false, 0), (30, true, 0), (90, true, bits::RT), (120, false, bits::RT),
            (130, true, bits::RT), (200, true, 0), (260, false, 0), (500, false, 0)]);
        assert_eq!(actions(&events), vec!["chord"]);
        assert_eq!(events.iter().filter(|event| **event == HomeEvent::Down).count(), 1);
    }

    #[test]
    fn a_button_already_held_never_counts_so_the_tap_still_opens_the_control_center() {
        // The plan: "holding a trigger while you tap Home still opens the Control Center. Today that changes your volume".
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, false, bits::LT), (10, true, bits::LT), (60, true, bits::LT), (110, false, bits::LT)]);
        assert_eq!(actions(&events), vec!["tap"]);
        assert_eq!(reader.chord(), 0);
        // Let go and pressed again while Home stays down, it counts.
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, bits::LT), (40, true, 0), (80, true, bits::LT), (120, false, bits::LT)]);
        assert_eq!(actions(&events), vec!["chord"]);
    }

    #[test]
    fn the_chords_button_stays_kept_until_it_is_let_go_and_two_quick_taps_stay_two_taps() {
        let mut reader = HomeReader::default();
        let start = Instant::now();
        reader.step(start, frame(true, 0));
        reader.step(start + Duration::from_millis(50), frame(true, bits::A));
        assert_eq!(reader.chord(), bits::A);
        reader.step(start + Duration::from_millis(100), frame(false, bits::A));
        assert_eq!(reader.kept(), bits::A, "A stays away from the page until it's let go");
        reader.step(start + Duration::from_millis(300), frame(false, 0));
        assert_eq!(reader.kept(), 0);
        let mut reader = HomeReader::default();
        let events = run(&mut reader, &[(0, true, 0), (80, false, 0), (200, true, 0), (280, false, 0)]);
        assert_eq!(actions(&events), vec!["tap", "tap"]);
    }

    #[test]
    fn a_stick_already_leaning_counts_only_after_it_comes_back() {
        let mut reader = HomeReader::default();
        let start = Instant::now();
        let lean = Frame { home: true, right: (0, 32000), ..Frame::default() };
        reader.step(start, lean);
        assert_eq!(reader.armed(), (true, false));
        assert!(!reader.consumed());
        reader.step(start + Duration::from_millis(30), Frame { home: true, ..Frame::default() });
        reader.step(start + Duration::from_millis(60), lean);
        assert!(reader.consumed());
        assert_eq!(reader.sticks_kept(), (false, true));
    }

    fn sticks(steps: &[(u64, bool, (i16, i16), (i16, i16))]) -> Vec<StickEvent> {
        let start = Instant::now();
        let mut reader = StickReader::default();
        steps.iter().flat_map(|&(ms, home, left, right)| reader.step(start + Duration::from_millis(ms), home, (true, true), left, right))
            .filter(|event| !matches!(event, StickEvent::Move { .. })).collect()
    }

    #[test]
    fn right_stick_up_saves_once_per_push() {
        let events = sticks(&[(0, true, (0, 0), (0, -12000)), (30, true, (0, 0), (0, -32000)), (60, true, (0, 0), (0, -32000)), (90, true, (0, 0), (0, 0)),
            (120, false, (0, 0), (0, 0))]);
        assert_eq!(events, vec![StickEvent::Show { stick: Stick::Right },
            StickEvent::Fire { stick: Stick::Right, direction: Direction::Up, phase: Phase::Press }, StickEvent::Hide]);
    }

    #[test]
    fn loading_waits_for_its_ring_and_letting_go_early_loads_nothing() {
        let held = sticks(&[(0, true, (0, 0), (0, 32000)), (300, true, (0, 0), (0, 32000)), (610, true, (0, 0), (0, 32000)), (700, true, (0, 0), (0, 0))]);
        assert_eq!(held[1..], [StickEvent::Fire { stick: Stick::Right, direction: Direction::Down, phase: Phase::Press },
            StickEvent::Fire { stick: Stick::Right, direction: Direction::Down, phase: Phase::Hold }]);
        let early = sticks(&[(0, true, (0, 0), (0, 32000)), (300, true, (0, 0), (0, 0))]);
        assert_eq!(early[1..], [StickEvent::Fire { stick: Stick::Right, direction: Direction::Down, phase: Phase::Press },
            StickEvent::Fire { stick: Stick::Right, direction: Direction::Down, phase: Phase::Release }]);
    }

    #[test]
    fn rewind_lasts_while_held_and_ends_with_home() {
        let events = sticks(&[(0, true, (0, 0), (-32000, 0)), (500, true, (0, 0), (-32000, 0)), (600, false, (0, 0), (-32000, 0))]);
        assert_eq!(events[1..], [StickEvent::Fire { stick: Stick::Right, direction: Direction::Left, phase: Phase::Press },
            StickEvent::Fire { stick: Stick::Right, direction: Direction::Left, phase: Phase::Release }, StickEvent::Hide]);
    }

    #[test]
    fn a_thumb_sweeping_round_the_pad_fires_once_until_it_rests() {
        // His 5:59:25 PM burst: left, down, right, up, left, down, right in one second, never back at the centre.
        let round = [(-32000, 0), (0, 32000), (32000, 0), (0, -32000), (-32000, 0), (0, 32000), (32000, 0)];
        let mut steps: Vec<(u64, bool, (i16, i16), (i16, i16))> = vec![(0, true, (0, 0), (0, 0))];
        steps.extend(round.iter().enumerate().map(|(index, &right)| (40 + index as u64 * 140, true, (0, 0), right)));
        let fires = sticks(&steps).into_iter().filter(|event| matches!(event, StickEvent::Fire { phase: Phase::Press, .. })).count();
        assert_eq!(fires, 1);
        // Back at the centre, the next push fires again.
        let again = sticks(&[(0, true, (0, 0), (0, -32000)), (40, true, (0, 0), (32000, 0)), (80, true, (0, 0), (0, 0)), (120, true, (0, 0), (32000, 0))]);
        assert_eq!(again.iter().filter(|event| matches!(event, StickEvent::Fire { phase: Phase::Press, .. })).count(), 2);
    }

    #[test]
    fn the_first_stick_to_move_owns_the_dial() {
        let events = sticks(&[(0, true, (32000, 0), (0, 0)), (40, true, (32000, 0), (0, -32000))]);
        assert_eq!(events, vec![StickEvent::Show { stick: Stick::Left },
            StickEvent::Fire { stick: Stick::Left, direction: Direction::Right, phase: Phase::Press }]);
    }

    fn select(steps: &[(u64, bool, bool)]) -> Vec<(Option<TalkEvent>, bool)> {
        let start = Instant::now();
        let mut gate = SelectGate::default();
        steps.iter().map(|&(ms, down, others)| gate.step(start + Duration::from_millis(ms), down, others)).collect()
    }

    #[test]
    fn select_held_alone_talks_until_let_go_and_the_game_sees_nothing() {
        let out = select(&[(0, true, false), (300, true, false), (600, true, false), (1500, true, false), (1600, false, false)]);
        assert_eq!(out.iter().filter_map(|(talk, _)| *talk).collect::<Vec<_>>(), vec![TalkEvent::Start, TalkEvent::Stop]);
        assert!(out.iter().all(|(_, game)| !game));
    }

    #[test]
    fn a_tap_of_select_reaches_the_game_as_it_is_let_go() {
        let out = select(&[(0, true, false), (100, true, false), (150, false, false), (180, false, false), (300, false, false)]);
        assert_eq!(out.iter().map(|(_, game)| *game).collect::<Vec<_>>(), vec![false, false, true, true, false]);
        assert!(out.iter().all(|(talk, _)| talk.is_none()));
    }

    #[test]
    fn select_with_another_button_is_the_games_at_once_and_stops_jarvis() {
        let out = select(&[(0, true, false), (100, true, true), (200, true, true), (300, false, false)]);
        assert_eq!(out.iter().map(|(_, game)| *game).collect::<Vec<_>>(), vec![false, true, true, false]);
        let late = select(&[(0, true, false), (700, true, false), (800, true, true)]);
        assert_eq!(late.iter().filter_map(|(talk, _)| *talk).collect::<Vec<_>>(), vec![TalkEvent::Start, TalkEvent::Cancel]);
    }

    #[test]
    fn a_press_let_go_while_the_gate_was_paused_never_carries_over() {
        let start = Instant::now();
        let at = |ms: u64| start + Duration::from_millis(ms);
        let mut gate = SelectGate::default();
        assert_eq!(gate.step(at(0), true, false), (None, false));
        // Core comes to the front; Select is let go there.
        assert_eq!(gate.pause(), None);
        // Seconds later, over the game again: a fresh press, no Jarvis at once.
        assert_eq!(gate.step(at(5000), true, false), (None, false));
        assert_eq!(gate.step(at(5100), true, false), (None, false));
        // A joined press let go elsewhere doesn't hand Select to the game on the next one either.
        let mut gate = SelectGate::default();
        gate.step(at(0), true, false);
        gate.step(at(50), true, true);
        gate.pause();
        assert_eq!(gate.step(at(3000), true, false), (None, false));
        // A talk under way stops.
        let mut gate = SelectGate::default();
        gate.step(at(0), true, false);
        assert_eq!(gate.step(at(700), true, false).0, Some(TalkEvent::Start));
        assert_eq!(gate.pause(), Some(TalkEvent::Stop));
        assert!(!gate.talking());
    }
}
