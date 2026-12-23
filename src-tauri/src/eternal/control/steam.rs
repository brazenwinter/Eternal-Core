//! Core Control beside Steam (Mark II spec › How it works beside Steam).
//!
//! - Steam's "Xbox Configuration Support" is switched off while a Core Control game runs, so Steam passes Core's
//!   virtual Xbox pad to that game untouched, and put back as it was once the session ends (2.1.0, tour review:
//!   in 2.0.0 it stayed off for good, which broke Steam Input in Steam itself and in Steam-mode games). It lives
//!   in config/config.vdf (InstallConfigStore › Software › Valve › Steam, `SteamController_XBoxSupport`). Steam
//!   rewrites that file as it closes, so Core changes it only while Steam is closed, after a copy to
//!   config.vdf.core-backup, the way it already handles the Wii Remote (steam_tools.rs). With Steam open at either
//!   end, the change waits until Steam is closed. What it was before, and whether Core still owes it back, is kept
//!   in %LOCALAPPDATA%\Core\Control\steam.json.
//! - A Steam game falls back to Steam Input when Steam's store lists it with Steam Input API support (its
//!   in-game actions). The answer is asked once per game and kept in steam-input.json.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

const KEY: &str = "SteamController_XBoxSupport";
const TARGET: [&str; 4] = ["InstallConfigStore", "Software", "Valve", "Steam"];

/// steam.json. `done`: Core switched Steam's Xbox support off and owes it back (2.0.0 wrote the same shape when it
/// switched it off for good, so a 2.0.0 install is put back after its first session-free check).
#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Changed { done: bool, previous: Option<String> }

fn state_path() -> Option<PathBuf> { folder().map(|dir| dir.join("steam.json")) }

fn load_changed() -> Changed {
    state_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default()
}

/// Written through a temporary file and a rename, the last copy kept beside it (settings_guard's rules).
fn save_changed(changed: &Changed) {
    let Some(path) = state_path() else { return };
    let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
    let Ok(text) = serde_json::to_string(changed) else { return };
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.bak")); }
    let temporary = path.with_extension("json.tmp");
    if std::fs::write(&temporary, text).is_ok() { let _ = std::fs::rename(&temporary, &path); }
}

/// config.vdf rewritten with Steam's Xbox support set to `to`, a backup kept first. False if anything failed.
fn write_value(config: &std::path::Path, text: &str, to: &str) -> bool {
    let Some(next) = edit(text, to) else {
        crate::log::warn("[core] control: Steam's settings file isn't laid out as expected, so Core left it alone");
        return false;
    };
    if std::fs::copy(config, config.with_extension("vdf.core-backup")).is_err() { return false; }
    let temporary = config.with_extension("vdf.core-tmp");
    std::fs::write(&temporary, next).is_ok() && std::fs::rename(&temporary, config).is_ok()
}

fn folder() -> Option<PathBuf> { std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("Control")) }

fn config() -> Option<PathBuf> {
    crate::library::steam::steam_client()?.parent().map(|root| root.join("config").join("config.vdf"))
}

/// The quoted tokens of a VDF line.
fn quoted(line: &str) -> Vec<String> {
    let mut tokens = Vec::new();
    let mut chars = line.trim().chars();
    while let Some(ch) = chars.next() {
        if ch != '"' { continue; }
        let mut token = String::new();
        for ch in chars.by_ref() { if ch == '"' { break; } token.push(ch); }
        tokens.push(token);
    }
    tokens
}

/// The current value of Steam's Xbox support (None: not written, which Steam treats as on).
pub fn value(text: &str) -> Option<String> {
    text.lines().find_map(|line| { let t = quoted(line); (t.len() == 2 && t[0].eq_ignore_ascii_case(KEY)).then(|| t[1].clone()) })
}

/// config.vdf with Steam's Xbox support set to `to`; every other line as it was. None if the shape is unexpected.
pub fn edit(text: &str, to: &str) -> Option<String> {
    let newline = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let mut lines: Vec<String> = text.split(newline).map(str::to_owned).collect();
    if let Some(at) = lines.iter().position(|line| { let t = quoted(line); t.len() == 2 && t[0].eq_ignore_ascii_case(KEY) }) {
        let indent: String = lines[at].chars().take_while(|ch| ch.is_whitespace()).collect();
        lines[at] = format!("{indent}\"{KEY}\"\t\t\"{to}\"");
        return Some(lines.join(newline));
    }
    let mut path: Vec<String> = Vec::new();
    let mut pending: Option<String> = None;
    for index in 0..lines.len() {
        let trimmed = lines[index].trim();
        if trimmed == "{" {
            path.push(pending.take().unwrap_or_default());
            if path.len() == TARGET.len() && path.iter().zip(TARGET).all(|(a, b)| a.eq_ignore_ascii_case(b)) {
                let indent: String = lines[index].chars().take_while(|ch| ch.is_whitespace()).collect();
                lines.insert(index + 1, format!("{indent}\t\"{KEY}\"\t\t\"{to}\""));
                return Some(lines.join(newline));
            }
        } else if trimmed == "}" {
            path.pop()?;
        } else if trimmed.starts_with('"') {
            let tokens = quoted(trimmed);
            pending = (tokens.len() == 1).then(|| tokens[0].clone());
        }
    }
    None
}

static BUSY: Mutex<()> = Mutex::new(());
/// Core 2.5.0 (2.4.0 tour log: the line came every 20 seconds for an hour): "Steam is open" is said once per game session.
static SAID_STEAM_OPEN: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// A new game session starts (mod.rs `prepare`): its first "Steam is open" may be said again.
pub fn new_session() { SAID_STEAM_OPEN.store(false, std::sync::atomic::Ordering::Release); }

/// True the first time it's asked in a session, so a repeating line is written once.
fn first_time(flag: &std::sync::atomic::AtomicBool) -> bool { !flag.swap(true, std::sync::atomic::Ordering::AcqRel) }

/// For a Core Control game session: switches Steam's Xbox support off, while Steam is closed. Returns true when it
/// is off now. Off by the player's own choice stays theirs: Core then owes nothing back.
pub fn ensure_xbox_support_off() -> bool {
    let Ok(_guard) = BUSY.try_lock() else { return false };
    let Some(config) = config() else { return false };
    let changed = load_changed();
    let Ok(text) = std::fs::read_to_string(&config) else { return false };
    if value(&text).as_deref() == Some("0") { return true; }
    if crate::eternal::steam_tools::steam_running() {
        if first_time(&SAID_STEAM_OPEN) {
            crate::log::info("[core] control: Steam is open, so its Xbox configuration support stays as it is for this game");
        }
        return false;
    }
    if !write_value(&config, &text, "0") { return false; }
    if !changed.done { save_changed(&Changed { done: true, previous: value(&text) }); }
    crate::log::info("[core] control: Steam's Xbox configuration support switched off for this game (Steam was closed)");
    true
}

/// Whether Core switched Steam's Xbox support off and still has to put it back.
pub fn owes_restore() -> bool { load_changed().done }

/// After the last Core Control game: puts Steam's Xbox support back as it was, while Steam is closed. True when
/// nothing is owed any more.
pub fn restore_xbox_support() -> bool {
    let Ok(_guard) = BUSY.try_lock() else { return false };
    let changed = load_changed();
    if !changed.done { return true; }
    let Some(config) = config() else { save_changed(&Changed::default()); return true }; // Steam's gone: nothing to put back
    if crate::eternal::steam_tools::steam_running() { return false; }
    let Ok(text) = std::fs::read_to_string(&config) else { return false };
    // Only Core's own "0" is undone: a value Steam or the player set since then stays.
    if value(&text).as_deref() == Some("0") {
        let to = changed.previous.clone().filter(|previous| previous != "0").unwrap_or_else(|| "1".into());
        if !write_value(&config, &text, &to) { return false; }
    }
    save_changed(&Changed::default());
    crate::log::info("[core] control: Steam's Xbox configuration support put back as it was");
    true
}

/// Whether Steam's Xbox support is off now (None: Steam isn't installed).
pub fn xbox_support_off() -> Option<bool> {
    let text = std::fs::read_to_string(config()?).ok()?;
    Some(value(&text).as_deref() == Some("0"))
}

// ——— Steam Input API games ———

static KNOWN: Mutex<Option<BTreeMap<u32, bool>>> = Mutex::new(None);

fn cache_path() -> Option<PathBuf> { folder().map(|dir| dir.join("steam-input.json")) }

fn with_cache<T>(f: impl FnOnce(&mut BTreeMap<u32, bool>) -> T) -> T {
    let mut slot = KNOWN.lock().unwrap_or_else(|error| error.into_inner());
    let cache = slot.get_or_insert_with(|| cache_path().and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default());
    f(cache)
}

/// What is known (without asking) about a Steam game's use of Steam Input's own actions.
pub fn known(appid: u32) -> Option<bool> { with_cache(|cache| cache.get(&appid).copied()) }

/// Whether Steam's store lists the game with Steam Input API support (asked once, then kept).
pub async fn uses_steam_input(appid: u32) -> Option<bool> {
    if let Some(known) = known(appid) { return Some(known); }
    let client = reqwest::Client::builder().user_agent("Core (Eternal) Core Control").timeout(Duration::from_secs(12)).build().ok()?;
    let url = format!("https://store.steampowered.com/api/appdetails?appids={appid}&filters=categories&l=english");
    let body: serde_json::Value = client.get(url).send().await.ok()?.json().await.ok()?;
    let data = body.get(appid.to_string())?;
    if data.get("success").and_then(|v| v.as_bool()) != Some(true) { return None; }
    let categories = data.pointer("/data/categories").and_then(|v| v.as_array()).cloned().unwrap_or_default();
    let uses = categories.iter().any(|category| category.get("description").and_then(|v| v.as_str())
        .is_some_and(|text| text.to_ascii_lowercase().contains("steam input api")));
    with_cache(|cache| {
        cache.insert(appid, uses);
        if let Some(path) = cache_path() {
            let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
            let temporary = path.with_extension("json.tmp");
            if std::fs::write(&temporary, serde_json::to_string(cache).unwrap_or_default()).is_ok() { let _ = std::fs::rename(&temporary, &path); }
        }
    });
    Some(uses)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repeating_line_is_said_once_until_the_next_session() {
        let flag = std::sync::atomic::AtomicBool::new(false);
        assert!(first_time(&flag));
        assert!(!first_time(&flag));
        assert!(!first_time(&flag));
        flag.store(false, std::sync::atomic::Ordering::Release);
        assert!(first_time(&flag));
    }

    const CONFIG: &str = "\"InstallConfigStore\"\n{\n\t\"Software\"\n\t{\n\t\t\"Valve\"\n\t\t{\n\t\t\t\"Steam\"\n\t\t\t{\n\t\t\t\t\"AutoUpdateWindowEnabled\"\t\t\"0\"\n\t\t\t}\n\t\t}\n\t}\n}\n";

    #[test]
    fn adds_then_changes_the_value() {
        assert_eq!(value(CONFIG), None);
        let off = edit(CONFIG, "0").unwrap();
        assert_eq!(value(&off).as_deref(), Some("0"));
        assert_eq!(off.lines().count(), CONFIG.lines().count() + 1);
        let on = edit(&off, "1").unwrap();
        assert_eq!(value(&on).as_deref(), Some("1"));
        assert_eq!(on.lines().count(), off.lines().count());
        assert!(edit("\"Other\"\n{\n}\n", "0").is_none());
    }
}
