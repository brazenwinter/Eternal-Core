//! Core 3.4.0 (boards M34FourK, M34FourKGames; plan "4K 120" and "Filling in the game's menu"): the game's own settings file,
//! for the games he plays most. Core fills in 4K, borderless window and heavy effects down, only in a layout it knows: an
//! Unreal Engine game's GameUserSettings.ini (%LOCALAPPDATA%\<Project>\Saved\Config\Windows or WindowsNoEditor). Every other
//! game keeps its own menu, and the 4K 120 page says exactly what to pick there.
//!
//! How the file is treated (his rules): a copy of the old one is kept first (beside it, `.core-before`), and put back when 4K
//! 120 is turned off; only while the game is closed; only the lines Core knows; never if the file looks different than
//! expected; never in a game with anti-cheat; never in OneDrive. Writes go through a file beside it, then a rename. If Steam
//! Cloud brings the old file back, `check` sees Core's lines gone and says so.

use serde::Serialize;
use std::path::{Path, PathBuf};

const SECTION: &str = "[/Script/Engine.GameUserSettings]";
const BACKUP: &str = "core-before";

/// One line Core changes: what it reads now and what Core writes.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Change { pub what: &'static str, pub key: &'static str, pub before: String, pub after: String }

/// What Core would write, by key, and the line's name for the page. Heavy effects come down one step from Epic or Cinematic
/// (3 and 4) to High (2); lower settings are left as they are.
const RESOLUTION: [(&str, &str, &str); 4] = [
    ("ResolutionSizeX", "Resolution", "3840"), ("ResolutionSizeY", "Resolution", "2160"),
    ("LastUserConfirmedResolutionSizeX", "Resolution", "3840"), ("LastUserConfirmedResolutionSizeY", "Resolution", "2160"),
];
const WINDOW: [(&str, &str, &str); 3] = [
    ("FullscreenMode", "Window", "1"), ("LastConfirmedFullscreenMode", "Window", "1"), ("PreferredFullscreenMode", "Window", "1"),
];
const HEAVY: [(&str, &str); 4] = [("sg.ShadowQuality", "Shadows"), ("sg.GlobalIlluminationQuality", "Lighting"),
    ("sg.ReflectionQuality", "Reflections"), ("sg.VolumetricFogQuality", "Fog")];

/// Pure: the new file and the lines changed, or None when the layout isn't the one Core knows (no Unreal section, or none of
/// its resolution keys) or nothing needs changing.
pub fn plan(text: &str) -> Option<(String, Vec<Change>)> {
    let lines: Vec<&str> = text.split_inclusive('\n').collect();
    let start = lines.iter().position(|line| line.trim() == SECTION)?;
    let end = lines.iter().enumerate().skip(start + 1).find(|(_, line)| line.trim_start().starts_with('[')).map(|(at, _)| at).unwrap_or(lines.len());
    let value_at = |key: &str| (start + 1..end).find_map(|at| {
        let (name, value) = lines[at].split_once('=')?;
        (name.trim() == key).then(|| (at, value.trim().to_string()))
    });
    if value_at("ResolutionSizeX").is_none() { return None; }
    let mut out: Vec<String> = lines.iter().map(|line| line.to_string()).collect();
    let mut changes = Vec::new();
    let mut set = |key: &'static str, what: &'static str, after: String| {
        if let Some((at, before)) = value_at(key) {
            if before != after {
                let ending = if out[at].ends_with("\r\n") { "\r\n" } else if out[at].ends_with('\n') { "\n" } else { "" };
                out[at] = format!("{key}={after}{ending}");
                changes.push(Change { what, key, before, after });
            }
        }
    };
    for (key, what, value) in RESOLUTION.iter().chain(WINDOW.iter()) { set(key, what, (*value).to_string()); }
    for (key, what) in HEAVY {
        if let Some((_, before)) = value_at(key) {
            if before.parse::<i32>().is_ok_and(|level| level >= 3) { set(key, what, "2".into()); }
        }
    }
    (!changes.is_empty()).then(|| (out.concat(), changes))
}

/// Pure: whether Core's lines are still in the file (Steam Cloud may bring the old one back).
pub fn still_filled(text: &str) -> bool {
    plan(text).is_none_or(|(_, changes)| changes.iter().all(|change| change.what != "Resolution" && change.what != "Window"))
}

/// Pure: the Unreal project name from the game's program ("Neon-Win64-Shipping.exe", or "<Project>\Binaries\Win64\x.exe").
pub fn project_of(exe: &Path) -> Option<String> {
    let file = exe.file_stem()?.to_string_lossy().to_string();
    if let Some(project) = file.strip_suffix("-Win64-Shipping").or_else(|| file.strip_suffix("-WinGDK-Shipping")) { return Some(project.to_string()); }
    let win64 = exe.parent()?;
    let binaries = win64.parent()?;
    if binaries.file_name()?.to_string_lossy().eq_ignore_ascii_case("binaries") {
        return Some(binaries.parent()?.file_name()?.to_string_lossy().to_string());
    }
    None
}

/// The game's GameUserSettings.ini under Local AppData (never Documents, which OneDrive can move).
fn settings_file(exe: &Path) -> Option<PathBuf> {
    let project = project_of(exe)?;
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    ["Windows", "WindowsNoEditor", "WinGDK"].iter()
        .map(|folder| local.join(&project).join("Saved").join("Config").join(folder).join("GameUserSettings.ini"))
        .find(|path| path.is_file())
}

#[derive(Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    /// "unreal": Core can fill in its file; "none": the game's own menu is his.
    pub kind: &'static str,
    pub changes: Vec<Change>,
    /// Core's copy of the old file is there (4K 120 filled it in).
    pub filled: bool,
    /// Filled before, and Core's lines are gone again (Steam Cloud brought the old file back, or the game reset it).
    pub reverted: bool,
    pub anti_cheat: Option<String>,
    pub running: bool,
    pub why_not: Option<String>,
}

fn game_exe(app: &tauri::AppHandle, game: &str) -> Option<(PathBuf, PathBuf)> {
    use tauri::Manager;
    let found = crate::find_game(&app.state::<crate::store::AppState>(), game)?;
    let root = PathBuf::from(found.install_dir?);
    let exe = crate::eternal::optiscaler::game_exe_in(&root)?;
    Some((root, exe))
}

fn backup_of(file: &Path) -> PathBuf { file.with_extension(format!("ini.{BACKUP}")) }

fn running(exe: &Path) -> bool {
    exe.file_name().map(|name| name.to_string_lossy().to_string()).is_some_and(|name| crate::eternal::procs::running(&name))
}

/// Core 3.5.0: the shared anti-cheat check (eternal/anticheat.rs). 4K 120 leaves a game's files alone where it says no.
fn blocked_by(app: &tauri::AppHandle, game: &str) -> Option<String> {
    let answer = crate::eternal::anticheat::check_id(app, game);
    answer.no().then(|| answer.product.unwrap_or_else(|| "anti-cheat".into()))
}

pub fn check(app: &tauri::AppHandle, game: &str) -> Check {
    let Some((_, exe)) = game_exe(app, game) else { return Check { kind: "none", why_not: Some("Core can't find this game's program".into()), ..Check::default() } };
    let anti_cheat = blocked_by(app, game);
    let Some(file) = settings_file(&exe) else { return Check { kind: "none", anti_cheat, running: running(&exe), ..Check::default() } };
    let text = std::fs::read_to_string(&file).unwrap_or_default();
    let filled = backup_of(&file).is_file();
    let changes = plan(&text).map(|(_, changes)| changes).unwrap_or_default();
    Check { kind: "unreal", reverted: filled && !still_filled(&text), changes, filled, anti_cheat, running: running(&exe), why_not: None }
}

fn replace(file: &Path, text: &str) -> Result<(), String> {
    crate::eternal::lossless_profile::replace_file(file, text.as_bytes()).map_err(|error| format!("The game's settings couldn't be written ({error})"))
}

/// Fills the file in: copy first, then only Core's lines. Refused while the game runs, with anti-cheat, in OneDrive, or when
/// the layout looks different.
pub fn fill(app: &tauri::AppHandle, game: &str) -> Result<Vec<Change>, String> {
    let (_, exe) = game_exe(app, game).ok_or("Core can't find this game's program")?;
    if let Some(name) = blocked_by(app, game) { return Err(format!("It has anti-cheat ({name}), so Core leaves its files alone")); }
    if running(&exe) { return Err("Close the game first. Core only changes its settings while it's closed".into()); }
    let file = settings_file(&exe).ok_or("Core doesn't know this game's settings file")?;
    if crate::eternal::core_folders::is_onedrive(&file) { return Err("Its settings are in OneDrive, so Core leaves them alone".into()); }
    let text = std::fs::read_to_string(&file).map_err(|error| format!("The game's settings couldn't be read ({error})"))?;
    let (next, changes) = plan(&text).ok_or("The settings file looks different than expected, so Core leaves it alone")?;
    let backup = backup_of(&file);
    if !backup.is_file() { std::fs::copy(&file, &backup).map_err(|error| format!("Core couldn't keep a copy of the old settings ({error})"))?; }
    replace(&file, &next)?;
    crate::log::info(&format!("[core:4k] {game}: filled in {} line(s) of its settings file; the old file is kept beside it", changes.len()));
    Ok(changes)
}

/// Puts the old file back (4K 120 off). The copy becomes the file again; nothing is deleted for good.
pub fn restore(app: &tauri::AppHandle, game: &str) -> Result<bool, String> {
    let (_, exe) = game_exe(app, game).ok_or("Core can't find this game's program")?;
    if running(&exe) { return Err("Close the game first. Core only changes its settings while it's closed".into()); }
    let Some(file) = settings_file(&exe) else { return Ok(false) };
    let backup = backup_of(&file);
    if !backup.is_file() { return Ok(false); }
    std::fs::rename(&backup, &file).map_err(|error| format!("The old settings couldn't be put back ({error})"))?;
    crate::log::info(&format!("[core:4k] {game}: its old settings file is back"));
    Ok(true)
}

#[tauri::command]
pub async fn four_k_check(app: tauri::AppHandle, game: String) -> Check {
    tauri::async_runtime::spawn_blocking(move || check(&app, &game)).await.unwrap_or_default()
}

#[tauri::command]
pub async fn four_k_fill(app: tauri::AppHandle, game: String) -> Result<Vec<Change>, String> {
    tauri::async_runtime::spawn_blocking(move || fill(&app, &game)).await.map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn four_k_restore(app: tauri::AppHandle, game: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || restore(&app, &game)).await.map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    const INI: &str = "[ScalabilityGroups]\r\nsg.ShadowQuality=3\r\n\r\n[/Script/Engine.GameUserSettings]\r\nsg.ShadowQuality=4\r\nsg.ReflectionQuality=1\r\nResolutionSizeX=2560\r\nResolutionSizeY=1440\r\nLastUserConfirmedResolutionSizeX=2560\r\nLastUserConfirmedResolutionSizeY=1440\r\nFullscreenMode=0\r\nLastConfirmedFullscreenMode=0\r\nPreferredFullscreenMode=0\r\nbUseVSync=False\r\n";

    #[test]
    fn fills_in_4k_borderless_and_heavy_effects_only_in_the_unreal_section() {
        let (out, changes) = plan(INI).unwrap();
        assert!(out.contains("ResolutionSizeX=3840\r\nResolutionSizeY=2160\r\n"));
        assert!(out.contains("FullscreenMode=1\r\n"));
        assert!(out.contains("[/Script/Engine.GameUserSettings]\r\nsg.ShadowQuality=2\r\nsg.ReflectionQuality=1\r\n"));
        assert!(out.starts_with("[ScalabilityGroups]\r\nsg.ShadowQuality=3\r\n"), "the other section is left as it is");
        assert!(out.contains("bUseVSync=False"));
        assert!(changes.iter().any(|change| change.key == "sg.ShadowQuality" && change.before == "4" && change.after == "2"));
        assert!(!still_filled(INI));
        assert!(still_filled(&out));
        // Already filled in: nothing to change.
        assert!(plan(&out).is_none());
    }

    #[test]
    fn leaves_a_file_alone_when_it_looks_different() {
        assert!(plan("[/Script/Engine.GameUserSettings]\nbUseVSync=False\n").is_none());
        assert!(plan("[Display]\nWidth=1920\n").is_none());
    }

    #[test]
    fn finds_the_unreal_project_from_the_program() {
        assert_eq!(project_of(Path::new(r"D:\Games\Neon\Neon\Binaries\Win64\Neon-Win64-Shipping.exe")).as_deref(), Some("Neon"));
        assert_eq!(project_of(Path::new(r"D:\Games\Ember\Ember\Binaries\Win64\Game.exe")).as_deref(), Some("Ember"));
        assert_eq!(project_of(Path::new(r"D:\Games\Lantern\Lantern.exe")), None);
    }
}
