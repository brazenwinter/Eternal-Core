//! Core 3.3.0: what the install sheet shows before a download (src/eternal/devices/InstallSheet.tsx, board T25Install):
//! the drives a game can go to with their room, how much there is to download, and Steam's licence text when a game has one.
//!
//! Steam games go to Steam's own libraries. Every other game goes to a folder: the one used last on that drive, else
//! `<drive>\Games`, made only when he installs there. A folder in OneDrive is never offered (core_folders.rs).

use std::path::{Component, Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Place {
    /// What the install is asked with.
    location: String,
    /// The drive as Windows names it: "Games (D:)".
    label: String,
    free_bytes: Option<u64>,
    /// Suggested when he hasn't picked one before.
    is_default: bool,
}

/// `D:` of a full path, in capitals.
fn drive_of(path: &str) -> Option<String> {
    let bytes = path.as_bytes();
    (bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':').then(|| path[..2].to_ascii_uppercase())
}

/// One place a drive: the folder used last there, in the order of `used`; else the drive's own `Games`.
fn folder_on(drive: &str, used: &[String]) -> String {
    used.iter().find(|folder| drive_of(folder).as_deref() == Some(drive)).cloned().unwrap_or_else(|| format!("{drive}\\Games"))
}

/// `X:\Games` and nothing else: the only folder Core makes by itself.
fn is_own_folder(path: &str) -> bool {
    drive_of(path).is_some_and(|drive| path[2..].eq_ignore_ascii_case("\\Games") && !drive.is_empty())
}

#[cfg(windows)]
fn drives() -> Vec<(String, String)> {
    crate::pick::windows_drives().into_iter().filter_map(|drive| Some((drive_of(&drive.path)?, drive.name))).collect()
}

#[tauri::command]
pub async fn install_places(app: AppHandle, id: String) -> Result<Vec<Place>, String> {
    #[cfg(windows)]
    {
        if id.starts_with("steam:") {
            let libraries = crate::steam_install::libraries().await?;
            return tauri::async_runtime::spawn_blocking(move || {
                let names = drives();
                libraries.into_iter().map(|library| {
                    let drive = drive_of(&library.location);
                    let label = names.iter().find(|(letter, _)| Some(letter) == drive.as_ref()).map(|(_, name)| name.clone()).unwrap_or_else(|| library.location.clone());
                    Place { label, location: library.location, free_bytes: library.free_bytes, is_default: library.is_default }
                }).collect()
            }).await.map_err(|error| error.to_string());
        }
        let suggested = crate::store_game_operations::chosen_roots(&app).into_iter().chain(crate::paths::get().game_roots());
        let used: Vec<String> = suggested.filter(|path| path.is_dir() && !super::core_folders::is_onedrive(path))
            .map(|path| path.to_string_lossy().into_owned()).collect();
        tauri::async_runtime::spawn_blocking(move || {
            let first = used.first().and_then(|folder| drive_of(folder));
            drives().into_iter().filter_map(|(drive, label)| {
                let free = crate::store_game_operations::free_bytes(Path::new(&format!("{drive}\\")))?;
                // An empty disc drive or card reader has no room at all.
                (free > 0).then(|| Place { location: folder_on(&drive, &used), label, free_bytes: Some(free), is_default: first.as_deref() == Some(drive.as_str()) })
            }).collect()
        }).await.map_err(|error| error.to_string())
    }
    #[cfg(not(windows))]
    { let _ = (app, id, folder_on("C:", &[])); Ok(Vec::new()) }
}

/// Install was pressed with this folder: Core's own `<drive>\Games` is made if it isn't there; any other must exist.
#[tauri::command]
pub async fn install_place_ready(location: String) -> Result<(), String> {
    let path = PathBuf::from(&location);
    if path.components().any(|part| matches!(part, Component::ParentDir)) || super::core_folders::is_onedrive(&path) {
        return Err("Pick a folder on one of this PC's drives".into());
    }
    if path.is_dir() { return Ok(()); }
    if !is_own_folder(&location) { return Err("That folder isn't there any more".into()); }
    std::fs::create_dir(&path).map_err(|_| "That folder couldn't be made on this drive".to_string())
}

// ---- Steam's licences ----

#[derive(Clone, Debug, PartialEq)]
struct Term { id: String, version: u32, url: String }

/// The agreements in a game's app info (`common.eulas`).
fn terms(entry: &serde_json::Value) -> Vec<Term> {
    let Some(list) = entry.pointer("/appinfo/common/eulas").and_then(serde_json::Value::as_object) else { return Vec::new() };
    list.values().filter_map(|term| {
        let id = term["id"].as_str().filter(|id| !id.is_empty())?.to_owned();
        let version = &term["version"];
        let version = version.as_u64().or_else(|| version.as_str()?.trim().parse().ok())? as u32;
        Some(Term { id, version, url: term["url"].as_str()?.to_owned() })
    }).collect()
}

async fn steam_terms(appid: u32) -> Vec<Term> {
    tauri::async_runtime::spawn_blocking(move || super::steam_size::entry(appid).map(|entry| terms(&entry)).unwrap_or_default()).await.unwrap_or_default()
}

/// Steam's agreements for a game, whole, to read before the download. Empty: it has none Core can read, and the sheet says nothing.
#[tauri::command]
pub async fn steam_licence_before(appid: u32, language: String) -> Vec<String> {
    #[cfg(windows)]
    {
        let language: String = language.chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '_').take(24).collect();
        let mut texts = Vec::new();
        for term in steam_terms(appid).await {
            // One that can't be read leaves the whole thing to Steam, which asks by itself: half a licence is no licence.
            let Some(text) = crate::steam_update_client::licenses::text_before(&term.url, appid, &language).await else { return Vec::new() };
            texts.push(text);
        }
        texts
    }
    #[cfg(not(windows))]
    { let _ = (steam_terms(appid).await, language); Vec::new() }
}

/// His "I agree". False: Steam couldn't be told, and will ask once by itself.
#[tauri::command]
pub async fn steam_licence_agree(app: AppHandle, appid: u32) -> bool {
    let terms: Vec<(String, u32)> = steam_terms(appid).await.into_iter().map(|term| (term.id, term.version)).collect();
    if terms.is_empty() { return false; }
    #[cfg(windows)]
    {
        let told = crate::steam_update_client::licenses::agreed_before(&app, appid, &terms).await;
        crate::log::info(&format!("[core:install] licence for {appid} accepted on the install sheet; {}", if told { "Steam was told" } else { "Steam asks once more" }));
        told
    }
    #[cfg(not(windows))]
    { let _ = app; false }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_drive_offers_the_folder_used_last_there() {
        let used = vec![r"D:\Epic games".to_string(), r"d:\Old".to_string(), r"C:\Users\me\AppData\Local\Aster\Games".to_string()];
        assert_eq!(folder_on("D:", &used), r"D:\Epic games");
        assert_eq!(folder_on("C:", &used), r"C:\Users\me\AppData\Local\Aster\Games");
        assert_eq!(folder_on("E:", &used), r"E:\Games");
    }

    #[test]
    fn only_a_drives_own_games_folder_is_ever_made() {
        assert!(is_own_folder(r"E:\Games") && is_own_folder(r"e:\games"));
        for other in [r"E:\", r"E:\Games\More", r"E:\Program Files", r"\\nas\Games", "Games", ""] { assert!(!is_own_folder(other), "{other}"); }
    }

    #[test]
    fn a_games_agreements_come_from_steams_app_info() {
        let entry = serde_json::json!({ "appinfo": { "common": { "eulas": {
            "0": { "id": "570_eula_0", "name": "Agreement", "url": "https://store.steampowered.com/eula/570_eula_0", "version": "3" },
            "1": { "name": "no id" } } } } });
        assert_eq!(terms(&entry), vec![Term { id: "570_eula_0".into(), version: 3, url: "https://store.steampowered.com/eula/570_eula_0".into() }]);
        assert!(terms(&serde_json::json!({ "appinfo": { "common": {} } })).is_empty());
    }
}
