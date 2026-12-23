//! Core 3.0.0 (Mark III plan, "One check page", board M3Check): Check a controller. The page (src/eternal/control/check/)
//! ticks every part off as he presses it; here are the two things it needs from Rust:
//!
//! - its results, kept on this PC in `%LOCALAPPDATA%\Core\Control\checks.json` (one entry per controller AND connection,
//!   so a cable and wireless keep their own ticks), which the tour report picks up (`report_text`), so he never has to
//!   write them down;
//! - a short rumble on the pad being checked (`take_rumble`, played by Core Control's loop while the page reads the pads).
//!
//! The file is written the Core way: never before it's read, through a temp file, with the previous copy kept.

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use std::sync::Mutex;
use std::time::{Duration, Instant};

const FILE: &str = "checks.json";
const MAX_ENTRIES: usize = 64;

/// One saved check: which controller, how it was connected, when, and each part's result.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// `kind|vendor:product|connection`, the page's key.
    pub key: String,
    pub name: String,
    pub kind: String,
    pub connection: String,
    pub saved_at: i64,
    pub version: String,
    /// Part id → { state: "ok" | "skipped" | "silent" | "later", note }.
    pub parts: Vec<Part>,
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Part { pub id: String, pub label: String, pub state: String, #[serde(default)] pub note: String }

fn path() -> Option<PathBuf> { super::control::store::root().map(|root| root.join(FILE)) }

fn clean(text: &str, limit: usize) -> String { text.chars().filter(|c| !c.is_control()).take(limit).collect() }

/// Reads the kept checks (the previous copy if the file is damaged; nothing if neither reads).
fn read() -> Option<Vec<Entry>> {
    let path = path()?;
    let parse = |path: &PathBuf| std::fs::read_to_string(path).ok().and_then(|text| serde_json::from_str::<Vec<Entry>>(&text).ok());
    if !path.exists() && !path.with_extension("json.prev").exists() { return Some(Vec::new()); }
    parse(&path).or_else(|| parse(&path.with_extension("json.prev")))
}

/// Puts one entry in (replacing the same key), newest first, at most `MAX_ENTRIES`. Pure, tested below.
pub fn merged(mut all: Vec<Entry>, entry: Entry) -> Vec<Entry> {
    all.retain(|kept| kept.key != entry.key);
    all.insert(0, entry);
    all.truncate(MAX_ENTRIES);
    all
}

fn tidy(mut entry: Entry) -> Entry {
    entry.key = clean(&entry.key, 120);
    entry.name = clean(&entry.name, 80);
    entry.kind = clean(&entry.kind, 24);
    entry.connection = clean(&entry.connection, 24);
    entry.version = clean(&entry.version, 24);
    entry.parts.truncate(80);
    for part in &mut entry.parts {
        part.id = clean(&part.id, 32);
        part.label = clean(&part.label, 60);
        if !matches!(part.state.as_str(), "ok" | "skipped" | "silent" | "later" | "info") { part.state = "silent".into(); }
        part.note = clean(&part.note, 200);
    }
    entry
}

#[tauri::command]
pub async fn pad_check_save(app: tauri::AppHandle, entry: Entry) -> Result<usize, String> {
    let mut entry = tidy(entry);
    entry.version = app.package_info().version.to_string();
    entry.saved_at = crate::model::now();
    let Some(path) = path() else { return Err("No place to keep the check".into()) };
    let Some(all) = read() else { return Err("The kept checks can't be read, so nothing was written over them".into()) };
    let all = merged(all, entry.clone());
    let text = serde_json::to_string_pretty(&all).map_err(|error| error.to_string())?;
    if let Some(dir) = path.parent() { std::fs::create_dir_all(dir).map_err(|error| error.to_string())?; }
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, text).map_err(|error| error.to_string())?;
    if path.exists() { let _ = std::fs::copy(&path, path.with_extension("json.prev")); }
    std::fs::rename(&temp, &path).map_err(|error| error.to_string())?;
    let counts = |state: &str| entry.parts.iter().filter(|part| part.state == state).count();
    crate::log::info(&format!("[core:pads] check saved: {} ({}) {} ok, {} silent, {} skipped",
        entry.kind, entry.connection, counts("ok"), counts("silent"), counts("skipped")));
    Ok(all.len())
}

#[tauri::command]
pub async fn pad_check_list() -> Vec<Entry> { read().unwrap_or_default() }

/// The checks as plain text for the tour report (none: a line that says so).
pub fn report_text() -> String {
    let all = read().unwrap_or_default();
    if all.is_empty() { return "No controller checks saved yet (Core Control › Options › Check this controller).\n".into(); }
    let mut out = String::new();
    for entry in &all {
        out.push_str(&format!("{} · {} · {} · saved by Core {}\n", entry.name, entry.kind, entry.connection, entry.version));
        for part in &entry.parts {
            let mark = match part.state.as_str() { "ok" => "✓", "skipped" => "–", "later" => "…", "info" => "·", _ => "✗" };
            out.push_str(&format!("  {mark} {}{}\n", part.label, if part.note.is_empty() { String::new() } else { format!(": {}", part.note) }));
        }
        out.push('\n');
    }
    out
}

// ——— The page's rumble ———

/// The pad to buzz (SDL id), and when the buzz ends.
static RUMBLE: Mutex<Option<(u32, Instant, bool)>> = Mutex::new(None);
const BUZZ: Duration = Duration::from_millis(450);

/// The page asks for a short rumble on one pad (SDL id). Core Control's loop plays it.
#[tauri::command]
pub async fn pad_check_rumble(id: u32) {
    if let Ok(mut slot) = RUMBLE.lock() { *slot = Some((id, Instant::now() + BUZZ, false)); }
    crate::log::info(&format!("[core:pads] check: rumble asked on pad {id}"));
}

/// For Core Control's loop: the rumble to play now (both motors), then (0, 0) once to stop it.
pub fn take_rumble(now: Instant) -> Option<(u32, u16, u16)> {
    let mut slot = RUMBLE.lock().ok()?;
    let (id, until, started) = (*slot)?;
    if now >= until { *slot = None; return Some((id, 0, 0)); }
    if started { return None; }
    *slot = Some((id, until, true));
    Some((id, 0xa000, 0xa000))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(key: &str) -> Entry {
        Entry { key: key.into(), name: "Steam Controller".into(), kind: "steam2026".into(), connection: "puck".into(), saved_at: 0,
            version: String::new(), parts: vec![Part { id: "buttons".into(), label: "Buttons".into(), state: "ok".into(), note: String::new() }] }
    }

    #[test]
    fn one_entry_per_controller_and_connection() {
        let all = merged(Vec::new(), entry("steam2026|28de:1304|puck"));
        let all = merged(all, entry("steam2026|28de:1304|cable"));
        let all = merged(all, entry("steam2026|28de:1304|puck"));
        assert_eq!(all.len(), 2);
        assert_eq!(all[0].key, "steam2026|28de:1304|puck");
        let many = (0..100).fold(Vec::new(), |all, n| merged(all, entry(&format!("k{n}"))));
        assert_eq!(many.len(), MAX_ENTRIES);
    }

    #[test]
    fn odd_states_and_long_text_are_tidied() {
        let mut odd = entry("x");
        odd.parts[0].state = "maybe".into();
        odd.parts[0].note = "a".repeat(500);
        let tidy = tidy(odd);
        assert_eq!(tidy.parts[0].state, "silent");
        assert_eq!(tidy.parts[0].note.len(), 200);
    }

    #[test]
    fn a_rumble_plays_once_then_stops() {
        *RUMBLE.lock().unwrap() = Some((7, Instant::now() + Duration::from_millis(200), false));
        let now = Instant::now();
        assert_eq!(take_rumble(now), Some((7, 0xa000, 0xa000)));
        assert_eq!(take_rumble(now), None);
        assert_eq!(take_rumble(now + Duration::from_millis(300)), Some((7, 0, 0)));
        assert_eq!(take_rumble(now + Duration::from_millis(400)), None);
    }
}
