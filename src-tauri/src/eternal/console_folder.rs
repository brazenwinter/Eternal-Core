//! Core 3.4.0 (his 26 Dec "Azahar has no game folder yet", "Retroarch has no game folder yet for SNES install"): a console set
//! up with no games found never got a game folder, so RomM installs for it were refused. Core makes `<games folder>\<console>`
//! (EmuDeck's names: `psx`, `snes`, `3ds`...) beside the console folders it already reads, and the setup links the console's
//! emulator to it. Never in OneDrive; a folder that is there is only linked, never touched.

use std::collections::HashMap;
use std::path::{Path, PathBuf};

/// The folder a console's games go in, by EmuDeck's names, which the scan reads as that console's.
pub fn usual_name(console: &str) -> &str {
    match console {
        "ps1" => "psx",
        "mega-drive" => "genesis",
        "master-system" => "mastersystem",
        "sega-cd" => "segacd",
        other => other,
    }
}

/// Pure: the games folder the saved game folders share. A console's folder (`roms\snes`) gives its parent, a library root
/// (`C:\Emulation`) its `roms`, a folder of console folders itself. The most common answer wins.
pub fn games_root(folders: &[(PathBuf, Option<&str>)]) -> Option<PathBuf> {
    let mut count: HashMap<PathBuf, usize> = HashMap::new();
    for (folder, kind) in folders {
        let root = match *kind {
            Some("console") => folder.parent().map(Path::to_path_buf),
            Some("library") => Some(folder.join("roms")),
            Some("games") => Some(folder.clone()),
            _ => None,
        };
        if let Some(root) = root { *count.entry(root).or_default() += 1; }
    }
    count.into_iter().max_by(|a, b| a.1.cmp(&b.1).then_with(|| b.0.cmp(&a.0))).map(|(root, _)| root)
}

fn kind_of(folder: &Path) -> Option<&'static str> {
    let named = |path: &Path| path.file_name().and_then(|name| name.to_str())
        .and_then(crate::emulation_catalog::console_by_alias).is_some();
    if named(folder) { return Some("console"); }
    if crate::emulators::rom_discovery::emudeck_root(folder) == Some(folder) { return Some("library"); }
    let console_children = std::fs::read_dir(folder).ok()?.flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()) && named(&entry.path())).count();
    (console_children > 0).then_some("games")
}

/// The game folder for `console`, made if it isn't there. None when Core can't tell where his games are kept.
pub fn ensure(settings: &crate::store::Settings, console: &str) -> Result<Option<PathBuf>, String> {
    if crate::emulation_catalog::console_by_id(console).is_none() { return Err("Not a console Core knows".into()); }
    let saved: Vec<PathBuf> = settings.aster.as_ref().and_then(|aster| aster.get("emulatorProfiles"))
        .and_then(serde_json::Value::as_array).into_iter().flatten()
        .filter_map(|profile| profile.get("folder").and_then(serde_json::Value::as_str))
        .map(str::trim).filter(|folder| !folder.is_empty()).map(PathBuf::from)
        .filter(|folder| folder.is_absolute() && folder.is_dir()).collect();
    let kinds: Vec<(PathBuf, Option<&str>)> = saved.iter().map(|folder| (folder.clone(), kind_of(folder))).collect();
    let root = games_root(&kinds).or_else(|| {
        // Nothing saved yet: EmuDeck's usual place, while it is there.
        let usual = PathBuf::from(r"C:\Emulation\roms");
        usual.is_dir().then_some(usual)
    });
    let Some(root) = root else {
        crate::log::info(&format!("[core:setup] {console}: no game folder made (no games folder known yet)"));
        return Ok(None);
    };
    if crate::eternal::core_folders::is_onedrive(&root) {
        crate::log::warn(&format!("[core:setup] {console}: the games folder is in OneDrive, so no folder is made there"));
        return Ok(None);
    }
    // A folder for the console already there, by any of its names, is used as it is.
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().into_owned();
            if entry.file_type().is_ok_and(|kind| kind.is_dir())
                && crate::emulation_catalog::console_by_alias(&name).is_some_and(|found| found.id == console) {
                return Ok(Some(entry.path()));
            }
        }
    }
    let folder = root.join(usual_name(console));
    std::fs::create_dir_all(&folder).map_err(|error| format!("Couldn't make the game folder: {error}"))?;
    crate::log::info(&format!("[core:setup] {console}: game folder made at {}", folder.display()));
    Ok(Some(folder))
}

/// Settings › Emulation and the RomM install: the console's game folder, made when needed (None when Core can't tell where).
#[tauri::command]
pub async fn emu_console_folder(app: tauri::AppHandle, console: String) -> Result<Option<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = crate::eternal::romm::settings_of(&app)?;
        ensure(&settings, &console).map(|folder| folder.map(|path| path.to_string_lossy().into_owned()))
    }).await.map_err(|error| error.to_string())?
}

/// Core 3.4.0 (his "Original Xbox games found but not added"): a saved emulator whose program isn't on this PC any more,
/// the console it was for, and that console's usual emulator as Core's installer names it (xbased for the Xbox).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DeadEmulator { id: String, preset: String, console: String, usual: String }

fn dead(settings: &crate::store::Settings) -> Vec<DeadEmulator> {
    let list = settings.aster.as_ref().and_then(|aster| aster.get("emulatorProfiles")).and_then(serde_json::Value::as_array).cloned().unwrap_or_default();
    list.iter().filter_map(|value| {
        let text = |key: &str| value.get(key).and_then(serde_json::Value::as_str).unwrap_or_default().to_owned();
        let (id, preset, executable) = (text("id"), text("preset"), text("executable"));
        if id.is_empty() || executable.is_empty() || std::path::Path::new(&executable).exists() || preset == "retroarch" { return None; }
        let console = value.get("platform").and_then(serde_json::Value::as_str).and_then(crate::emulation_catalog::console_by_id)
            .or_else(|| crate::emulation_catalog::CONSOLES.iter().find(|console| console.default_emulator == preset
                || console.legacy_preset == Some(preset.as_str()) || console.alternatives.contains(&preset.as_str())))?;
        let usual = crate::emulators::core_romm::installer_preset(console.default_emulator).to_owned();
        Some(DeadEmulator { id, preset, console: console.id.to_owned(), usual })
    }).collect()
}

/// Settings › Emulation, at set-up and after each scan: the saved emulators whose program is gone.
#[tauri::command]
pub async fn emu_dead_emulators(app: tauri::AppHandle) -> Result<Vec<DeadEmulator>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let settings = crate::eternal::romm::settings_of(&app)?;
        let found = dead(&settings);
        for one in &found { crate::log::info(&format!("[core:setup] {}: its {} isn't on this PC any more", one.console, one.preset)); }
        Ok(found)
    }).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_games_folder_is_where_the_console_folders_already_are() {
        let roms = PathBuf::from(r"C:\Emulation\roms");
        let folders = vec![(roms.join("snes"), Some("console")), (roms.join("gc"), Some("console")), (PathBuf::from(r"D:\Other\n64"), Some("console"))];
        assert_eq!(games_root(&folders), Some(roms.clone()));
        assert_eq!(games_root(&[(PathBuf::from(r"C:\Emulation"), Some("library"))]), Some(roms));
        assert_eq!(games_root(&[(PathBuf::from(r"C:\Games"), None)]), None);
        assert_eq!(usual_name("ps1"), "psx");
        assert_eq!(usual_name("3ds"), "3ds");
    }
}
