//! The last achievement reads of Steam games, kept on disk so a game's page can show them at once
//! while Steam is asked again in the background.
//!
//! Two kinds of file. A game's achievement definitions are the same for every player and rarely
//! change, so one saved copy spares the store read for hours. A player's last confirmed list sits
//! in a folder of that account only: one player never sees another's progress.
//!
//! Names and descriptions are in the language of the interface: each language has files of its own.

use crate::model::Achievement;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// Definitions this young are used without asking Steam. The global unlock percentages come with
/// them, and those move slowly enough for a few hours.
pub(super) const SCHEMA_FRESH: Duration = Duration::from_secs(6 * 3600);
/// Older definitions still stand in when Steam doesn't answer for new ones.
const SCHEMA_KEPT: Duration = Duration::from_secs(30 * 24 * 3600);
/// Far above any real reply; a bigger file is not one of ours.
const LARGEST: u64 = 8 * 1024 * 1024;

fn folder() -> PathBuf {
    crate::paths::get().cache().join("steam-achievements")
}

fn name(appid: u32, language: &str, kind: &str) -> String {
    if language == "english" { format!("{appid}.{kind}") } else { format!("{appid}-{language}.{kind}") }
}

fn schema_path(appid: u32, language: &str) -> PathBuf {
    folder().join("schema").join(name(appid, language, "bin"))
}

fn list_path(account: u64, appid: u32, language: &str) -> PathBuf {
    let account = crate::steam_local_stats::Watch::account_number(account);
    folder().join(account.to_string()).join(name(appid, language, "json"))
}

/// The saved definitions and how old they are.
pub(super) fn schema(appid: u32, language: &str) -> Option<(Vec<u8>, Duration)> {
    let path = schema_path(appid, language);
    let data = std::fs::metadata(&path).ok()?;
    if data.len() == 0 || data.len() > LARGEST { return None; }
    // A file stamped in the future (the clock moved) is used, but never counted as fresh.
    let age = data.modified().ok().and_then(|time| SystemTime::now().duration_since(time).ok()).unwrap_or(SCHEMA_FRESH);
    if age > SCHEMA_KEPT { return None; }
    Some((std::fs::read(&path).ok()?, age))
}

pub(super) fn save_schema(appid: u32, language: &str, bytes: &[u8]) {
    write(&schema_path(appid, language), bytes);
    if language != "english" { let _ = std::fs::remove_file(schema_path(appid, "english")); }
}

/// The saved definitions no longer match what Steam has for the player: read them again next time.
pub(super) fn forget_schema(appid: u32, language: &str) {
    let _ = std::fs::remove_file(schema_path(appid, language));
}

/// The player's last confirmed list for a game.
pub(super) fn list(account: u64, appid: u32, language: &str) -> Option<Vec<Achievement>> {
    let path = list_path(account, appid, language);
    if std::fs::metadata(&path).ok()?.len() > LARGEST { return None; }
    let list: Vec<Achievement> = serde_json::from_slice(&std::fs::read(&path).ok()?).ok()?;
    (!list.is_empty()).then_some(list)
}

pub(super) fn save_list(account: u64, appid: u32, language: &str, list: &[Achievement]) {
    if list.is_empty() { return; }
    if let Ok(bytes) = serde_json::to_vec(list) { write(&list_path(account, appid, language), &bytes); }
    if language != "english" { let _ = std::fs::remove_file(list_path(account, appid, "english")); }
}

/// Written beside the old file and moved over it, so a reader never finds half a file.
fn write(path: &Path, bytes: &[u8]) {
    let Some(dir) = path.parent() else { return };
    if std::fs::create_dir_all(dir).is_err() { return; }
    let temp = path.with_extension(format!("{}.tmp", std::process::id()));
    if std::fs::write(&temp, bytes).is_ok() && std::fs::rename(&temp, path).is_ok() { return; }
    let _ = std::fs::remove_file(&temp);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_players_list_is_kept_under_the_account_number_only() {
        let path = list_path(76_561_197_960_265_729, 42, "english");
        let parent = path.parent().unwrap().file_name().unwrap().to_string_lossy().into_owned();
        assert_eq!(parent, "1");
        assert_eq!(path.file_name().unwrap(), "42.json");
        assert_eq!(list_path(1, 42, "italian").file_name().unwrap(), "42-italian.json");
    }
}
