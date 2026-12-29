//! Core 3.4.0 (build notes, "Core's dated log", his 25 Dec yes): a quiet log of what he plays and hears, with dates, for
//! Core Wrapped later. Kept on this PC in Core's own folder (never OneDrive: core_folders picks a root outside it), one file
//! per month, lines added and never rewritten; copied into each settings restore point. What Jarvis is asked is never kept,
//! only how many times a day. The front end decides what goes in (a switch per kind in Settings) and sends finished lines.

use serde::{Deserialize, Serialize};
use std::io::Write;
use std::path::{Path, PathBuf};

/// The kinds a line may be: anything else is refused.
/// 3.4.0 second round: "watched" (a show or film Core played, finished or not) and "sports" (a game watched on Live TV, by team).
pub const KINDS: [&str; 7] = ["game", "achievement", "song", "song-history", "jarvis-asks", "watched", "sports"];

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub kind: String,
    /// "2027-01-09": always there. YouTube Music's history gives days only.
    pub day: String,
    /// Exact time (ms since 1970) when Core saw it itself; None for history copied in.
    pub at: Option<i64>,
    pub minutes: Option<f64>,
    pub name: String,
    pub detail: Option<String>,
    /// Where it came from: "core", "steam", "youtube-music", a console, a controller…
    pub source: Option<String>,
    /// A stable id (a game's, a song's video id) so one thing isn't counted twice.
    pub id: Option<String>,
}

fn folder() -> Option<PathBuf> { super::core_folders::root().map(|root| root.join("dated-log")) }

/// Pure: whether a line may be kept, and its file name ("2027-01.jsonl").
pub fn check(entry: &Entry) -> Result<String, &'static str> {
    if !KINDS.contains(&entry.kind.as_str()) { return Err("unknown kind"); }
    let day = entry.day.as_bytes();
    let shaped = day.len() == 10 && day[4] == b'-' && day[7] == b'-' && day.iter().enumerate().all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !shaped { return Err("bad day"); }
    if entry.name.trim().is_empty() || entry.name.len() > 300 { return Err("bad name"); }
    if entry.detail.as_deref().is_some_and(|text| text.len() > 300) || entry.id.as_deref().is_some_and(|text| text.len() > 200) { return Err("too long"); }
    Ok(format!("{}.jsonl", &entry.day[..7]))
}

/// Adds lines to their month's file. Returns how many were kept.
pub fn add(entries: &[Entry]) -> Result<usize, String> {
    let dir = folder().ok_or("Core's folder couldn't be found")?;
    std::fs::create_dir_all(&dir).map_err(|_| "The dated log's folder couldn't be made".to_owned())?;
    let mut kept = 0;
    for entry in entries.iter().take(500) {
        let Ok(file) = check(entry) else { continue };
        let Ok(line) = serde_json::to_string(entry) else { continue };
        let mut out = std::fs::OpenOptions::new().create(true).append(true).open(dir.join(file)).map_err(|_| "The dated log couldn't be written".to_owned())?;
        out.write_all(format!("{line}\n").as_bytes()).map_err(|_| "The dated log couldn't be written".to_owned())?;
        kept += 1;
    }
    if kept > 0 { crate::log::info(&format!("[core:log] {kept} line(s) added to the dated log")); }
    Ok(kept)
}

/// The starting totals per game, written once (the first run), so 2027's hours can be told from older ones. Never
/// overwritten; written through a temp file and a rename.
pub fn starts(totals: &serde_json::Value) -> Result<bool, String> {
    let dir = folder().ok_or("Core's folder couldn't be found")?;
    std::fs::create_dir_all(&dir).map_err(|_| "The dated log's folder couldn't be made".to_owned())?;
    let path = dir.join("starting-totals.json");
    if path.exists() { return Ok(false); }
    let empty = totals.as_array().is_none_or(|list| list.is_empty());
    if empty { return Ok(false); }
    let temp = dir.join("starting-totals.json.new");
    std::fs::write(&temp, serde_json::to_vec_pretty(totals).unwrap_or_default()).map_err(|_| "The starting totals couldn't be saved".to_owned())?;
    std::fs::rename(&temp, &path).map_err(|_| "The starting totals couldn't be saved".to_owned())?;
    crate::log::info("[core:log] starting totals kept for the dated log");
    Ok(true)
}

/// Copied into a restore point beside the settings (backup.rs).
pub fn copy_into(point_dir: &Path) {
    let Some(dir) = folder().filter(|dir| dir.is_dir()) else { return };
    let into = point_dir.join("dated-log");
    if std::fs::create_dir_all(&into).is_err() { return; }
    for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
        let path = entry.path();
        let wanted = path.extension().is_some_and(|ext| ext == "jsonl" || ext == "json");
        if wanted && path.is_file() && path.metadata().is_ok_and(|meta| meta.len() < 64 * 1024 * 1024) {
            if let Some(name) = path.file_name() { let _ = std::fs::copy(&path, into.join(name)); }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(kind: &str, day: &str) -> Entry {
        Entry { kind: kind.into(), day: day.into(), at: None, minutes: None, name: "Okami".into(), detail: None, source: None, id: None }
    }

    #[test]
    fn only_known_kinds_and_real_days_are_kept() {
        assert_eq!(check(&entry("game", "2027-01-09")), Ok("2027-01.jsonl".into()));
        assert!(check(&entry("what-he-said", "2027-01-09")).is_err());
        assert!(check(&entry("game", "2027/01/09")).is_err());
        assert!(check(&entry("song-history", "27-1-9")).is_err());
        assert!(check(&entry("watched", "2027-01-09")).is_ok());
        assert!(check(&entry("sports", "2027-01-09")).is_ok());
    }
}
