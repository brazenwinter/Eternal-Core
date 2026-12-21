//! Core Control beside Steam (Mark II spec › How it works beside Steam).
//!
//! - Steam's "Xbox Configuration Support" is switched off, so Steam passes Core's virtual Xbox pad to games
//!   untouched. It lives in config/config.vdf (InstallConfigStore › Software › Valve › Steam,
//!   `SteamController_XBoxSupport`). Steam rewrites that file as it closes, so Core changes it only while Steam
//!   is closed, after a copy to config.vdf.core-backup, the way it already handles the Wii Remote
//!   (steam_tools.rs). What it was before is kept in %LOCALAPPDATA%\Core\Control\steam.json.
//! - A Steam game falls back to Steam Input when Steam's store lists it with Steam Input API support (its
//!   in-game actions). The answer is asked once per game and kept in steam-input.json.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::Duration;

const KEY: &str = "SteamController_XBoxSupport";
const TARGET: [&str; 4] = ["InstallConfigStore", "Software", "Valve", "Steam"];

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase", default)]
struct Changed { done: bool, previous: Option<String> }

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

/// Switches Steam's Xbox support off once, while Steam is closed. Returns true when it is off now.
pub fn ensure_xbox_support_off() -> bool {
    let Ok(_guard) = BUSY.try_lock() else { return false };
    let Some(config) = config() else { return false };
    let state_path = folder().map(|dir| dir.join("steam.json"));
    let mut changed: Changed = state_path.as_ref().and_then(|path| std::fs::read_to_string(path).ok())
        .and_then(|text| serde_json::from_str(&text).ok()).unwrap_or_default();
    let Ok(text) = std::fs::read_to_string(&config) else { return false };
    if value(&text).as_deref() == Some("0") { return true; }
    if crate::eternal::steam_tools::steam_running() { return false; }
    let Some(next) = edit(&text, "0") else {
        crate::log::warn("[core] control: Steam's settings file isn't laid out as expected, so Core left it alone");
        return false;
    };
    if std::fs::copy(&config, config.with_extension("vdf.core-backup")).is_err() { return false; }
    let temporary = config.with_extension("vdf.core-tmp");
    if std::fs::write(&temporary, next).is_err() || std::fs::rename(&temporary, &config).is_err() { return false; }
    if !changed.done { changed = Changed { done: true, previous: value(&text) }; }
    if let Some(path) = state_path {
        let _ = std::fs::create_dir_all(path.parent().unwrap_or(&path));
        let _ = std::fs::write(&path, serde_json::to_string(&changed).unwrap_or_default());
    }
    crate::log::info("[core] control: Steam's Xbox configuration support switched off (Steam was closed)");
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
