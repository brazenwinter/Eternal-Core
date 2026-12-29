//! Core 3.5.0 (drawing 51, A13System): what Core itself put in the Recycle Bin, so emptying it can name those things
//! ("2 films you stopped halfway, 3 old mod versions, and an old copy of Tide Runner") and nothing he may still want goes
//! by accident. Every move to the bin through rom_files::to_recycle_bin or captures' bin is noted here: the name, a kind
//! read from the path, the size and when. Only names and sizes are kept, never the file itself, in Core's own folder
//! (core_folders::root, never OneDrive). Written by temp file and rename, with the previous copy kept.

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

const FILE: &str = "recycled.json";
/// The newest this many are kept: an old note only feeds the summary.
const MOST: usize = 500;

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    /// The file or folder's own name.
    pub name: String,
    /// "film", "mod", "game", "capture", "save" or "file".
    pub kind: String,
    pub bytes: u64,
    /// Seconds since 1970.
    pub at: u64,
}

static LOCK: Mutex<()> = Mutex::new(());

fn path() -> Option<PathBuf> { super::core_folders::root().map(|root| root.join(FILE)) }

const FILMS: [&str; 8] = ["mkv", "mp4", "avi", "m4v", "mov", "webm", "ts", "part"];
const GAMES: [&str; 16] = ["iso", "chd", "rvz", "wbfs", "nsp", "xci", "cia", "3ds", "nds", "gba", "sfc", "z64", "pkg", "cso", "zip", "7z"];

/// Pure: the kind of a thing Core moved to the bin, from its path.
pub fn kind_of(path: &Path) -> &'static str {
    let lower = path.to_string_lossy().replace('/', "\\").to_lowercase();
    let ext = path.extension().map(|ext| ext.to_string_lossy().to_lowercase()).unwrap_or_default();
    if lower.contains("\\forge\\") { return "mod"; }
    if lower.contains("\\captures\\") || lower.contains("\\core captures\\") { return "capture"; }
    if lower.contains("\\saves\\") || lower.contains("save backup") || lower.contains("\\backups\\") { return "save"; }
    if FILMS.contains(&ext.as_str()) { return "film"; }
    if GAMES.contains(&ext.as_str()) || path.is_dir() { return "game"; }
    "file"
}

fn now() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |time| time.as_secs()) }

fn read(path: &Path) -> Vec<Entry> {
    std::fs::read(path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()
}

fn write(path: &Path, entries: &[Entry]) {
    let Ok(text) = serde_json::to_vec(entries) else { return };
    let temp = path.with_extension("json.tmp");
    if std::fs::write(&temp, text).is_err() { return; }
    if path.is_file() { let _ = std::fs::copy(path, path.with_extension("json.previous")); }
    if std::fs::rename(&temp, path).is_err() { let _ = std::fs::remove_file(&temp); }
}

/// Pure: the list after adding new notes, newest last, at most MOST.
pub fn added(mut entries: Vec<Entry>, new: Vec<Entry>) -> Vec<Entry> {
    entries.extend(new);
    let extra = entries.len().saturating_sub(MOST);
    entries.drain(..extra);
    entries
}

/// Core 3.5.0 review (adult games, his rules of 28 Dec): an adult game's name is never written to this file or named when
/// emptying the bin; the same words stand in for it as in the log (eternal/adult.rs `hide_adult`).
fn kept_name(name: String) -> String { super::adult::hide_adult(std::borrow::Cow::Owned(name)).into_owned() }

/// Called after Windows took these into the bin (sizes read before they moved).
pub fn note(moved: &[(PathBuf, u64)]) {
    if moved.is_empty() { return; }
    let Some(path) = path() else { return };
    let _guard = LOCK.lock().unwrap_or_else(|error| error.into_inner());
    let at = now();
    let new: Vec<Entry> = moved.iter().map(|(file, bytes)| Entry {
        name: kept_name(file.file_name().map_or_else(|| file.to_string_lossy().into_owned(), |name| name.to_string_lossy().into_owned())),
        kind: kind_of(file).to_owned(), bytes: *bytes, at,
    }).collect();
    crate::log::info(&format!("[core:recycled] {} item(s) noted as put in the Recycle Bin by Core", new.len()));
    write(&path, &added(read(&path), new));
}

pub fn list() -> Vec<Entry> { path().map(|path| read(&path)).unwrap_or_default() }

/// After the bin was emptied (here or by Windows itself, when it reads as empty).
pub fn clear() {
    let Some(path) = path() else { return };
    let _guard = LOCK.lock().unwrap_or_else(|error| error.into_inner());
    if path.is_file() { write(&path, &[]); }
}

#[tauri::command]
pub async fn recycled_list() -> Vec<Entry> { tauri::async_runtime::spawn_blocking(list).await.unwrap_or_default() }

#[tauri::command]
pub async fn recycled_clear() { let _ = tauri::async_runtime::spawn_blocking(clear).await; }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn kinds_come_from_the_path() {
        assert_eq!(kind_of(Path::new(r"C:\Core\forge\Skyrim\mods\old")), "mod");
        assert_eq!(kind_of(Path::new(r"D:\Downloads\Stremio\Film.mkv")), "film");
        assert_eq!(kind_of(Path::new(r"E:\Roms\ps2\Tide Runner.chd")), "game");
        assert_eq!(kind_of(Path::new(r"C:\Users\v\AppData\Local\Core\Captures\clip.png")), "capture");
        assert_eq!(kind_of(Path::new(r"C:\notes.txt")), "file");
    }

    #[test]
    fn the_list_keeps_the_newest() {
        let one = |n: u64| Entry { name: n.to_string(), kind: "file".into(), bytes: n, at: n };
        let full: Vec<Entry> = (0..MOST as u64).map(one).collect();
        let after = added(full, vec![one(9999)]);
        assert_eq!(after.len(), MOST);
        assert_eq!(after.last().map(|entry| entry.bytes), Some(9999));
        assert_eq!(after.first().map(|entry| entry.bytes), Some(1));
    }

    #[test]
    fn a_name_passes_through_the_adult_check_before_it_is_kept() {
        // Not an adult game: kept as it is (adult.rs's own tests cover the hiding itself; its list is shared state).
        assert_eq!(kept_name("Qvx Plain Racer 7 (USA).chd".into()), "Qvx Plain Racer 7 (USA).chd");
        let source = include_str!("recycled.rs").replace("\r\n", "\n");
        assert!(source.contains("name: kept_name("), "every noted name goes through kept_name");
    }
}
