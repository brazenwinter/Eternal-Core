//! Core 3.3.0: the backups of a store game's saves, and bringing one back (board T25CloudSave, Options › Saves).
//!
//! Aster already copies a save aside before the other one is written over it (`Save backups`, cloud_saves.rs,
//! save_conflict.rs), but kept no note of where a copy came from, so it could only be put back by hand. Each copy is noted
//! here now (`Data\core-save-copies.json`: which game, which side, when, the folder it belongs in). Bringing one back first
//! copies the save it replaces, then writes the backup's files over it; no file is ever deleted from a game's save folder.
//! The store then sees a changed save on this PC and syncs it as usual, or asks again if the cloud changed too.
//!
//! Core keeps the last five for each game; an older one goes to the Recycle Bin. This is for store games (Steam, Epic, GOG).
//! Emulated games' saves are Core's own RomM sync (eternal/saves), which no store game goes through, so the two never meet.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

use crate::cloud_saves_local as local;
use crate::store::AppState;

const FILE: &str = "core-save-copies.json";
const LOG: &str = "[core:saves]";
/// Backups kept for each game.
const KEEP: usize = 5;

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Copy {
    /// The folder of the copy.
    path: String,
    /// The save folder it belongs in. Empty for Steam, whose files each name their own place.
    root: String,
    /// "local" or "cloud": whose save it was.
    side: String,
    at: i64,
}

type Notes = BTreeMap<String, Vec<Copy>>;
static NOTES: Mutex<()> = Mutex::new(());

fn file() -> PathBuf { crate::paths::get().data().join(FILE) }
fn read() -> Notes { std::fs::read(file()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default() }

/// The copies past the last `KEEP`, taken out of a game's list (newest last in it afterwards).
fn past_the_last(copies: &mut Vec<Copy>) -> Vec<Copy> {
    copies.sort_by_key(|copy| copy.at);
    let over = copies.len().saturating_sub(KEEP);
    copies.drain(..over).collect()
}

/// A copy was just made at `path` of the save that belongs in `root`.
pub fn note(game: &str, side: &str, root: &Path, path: Option<&Path>) {
    let Some(path) = path else { return };
    let _one = NOTES.lock().unwrap_or_else(|error| error.into_inner());
    let mut notes = read();
    let copies = notes.entry(game.to_owned()).or_default();
    let path = path.to_string_lossy().into_owned();
    // Aster removes its oldest automatic copies itself.
    copies.retain(|copy| copy.path != path && Path::new(&copy.path).is_dir());
    copies.push(Copy { path, root: root.to_string_lossy().into_owned(), side: side.to_owned(), at: crate::model::now() });
    let old: Vec<PathBuf> = past_the_last(copies).into_iter().map(|copy| PathBuf::from(copy.path)).collect();
    crate::store::write_json(&file(), &notes);
    if !old.is_empty() {
        if let Err(error) = super::rom_files::to_recycle_bin(&old) { crate::log::info(&format!("{LOG} {game}: an older backup stays where it is ({error})")); }
    }
}

/// Games whose cloud saves don't sync because OneDrive holds their folder, already said (`Data\core-saves-onedrive.json`).
const ONEDRIVE: &str = "core-saves-onedrive.json";

/// Core 3.3.0: true the first time it's asked for a game, so its notice comes once and never at every launch.
pub fn first_time_in_onedrive(game: &str) -> bool {
    let _one = NOTES.lock().unwrap_or_else(|error| error.into_inner());
    let path = crate::paths::get().data().join(ONEDRIVE);
    let mut said: Vec<String> = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    if said.iter().any(|id| id == game) { return false; }
    crate::log::info(&format!("{LOG} {game}: its save folder is in OneDrive, so its cloud saves don't sync"));
    said.push(game.to_owned());
    crate::store::write_json(&path, &said);
    true
}

/// Where a file of a Steam copy goes: `root2/My Games/x.sav` as Steam's record numbers its places, or a cloud name
/// (`%WinMyDocuments%My Games/x.sav`, or plain for the game's own cloud folder), as a root number and a path in it.
fn steam_place(name: &str) -> Option<(u32, &str)> {
    let name = name.trim_start_matches('/');
    let (root, rest) = if let Some(tail) = name.strip_prefix('%') {
        let (token, rest) = tail.split_once('%')?;
        (crate::save_conflict::root_number(token)?, rest)
    } else if let Some((number, rest)) = name.strip_prefix("root").and_then(|tail| tail.split_once('/')).and_then(|(number, rest)| Some((number.parse().ok()?, rest))) {
        (number, rest)
    } else { (0, name) };
    let rest = rest.trim_start_matches(['/', '\\']);
    (!rest.is_empty()).then_some((root, rest))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyView { key: String, side: String, at: i64, bytes: u64 }

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Saves {
    /// The save on this PC now; None when Core can't read it.
    in_use: Option<InUse>,
    copies: Vec<CopyView>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InUse { at: Option<i64>, bytes: u64 }

/// Core 3.3.0: the files of `names` that are in `root` now. Never the rest of the folder: some Epic games keep their saves in
/// the game's own folder, and the whole game would be listed and copied as a save.
fn only(root: &Path, names: &[String]) -> std::io::Result<Vec<local::SaveFile>> {
    let mut files = Vec::new();
    for name in names {
        let relative = local::safe_relative(name).ok_or_else(|| std::io::Error::other("unsafe save path"))?;
        let meta = match std::fs::symlink_metadata(root.join(relative)) {
            Err(error) if matches!(error.kind(), std::io::ErrorKind::NotFound | std::io::ErrorKind::NotADirectory) => continue,
            meta => meta?,
        };
        if !meta.is_file() { return Err(std::io::Error::other("something else is in the place of a save file")); }
        let modified = meta.modified().ok().and_then(|time| time.duration_since(std::time::UNIX_EPOCH).ok()).map_or(0, |since| since.as_secs() as i64);
        files.push(local::SaveFile { path: name.clone(), bytes: meta.len(), modified });
    }
    files.sort_by(|a, b| a.path.cmp(&b.path));
    files.dedup_by(|a, b| a.path == b.path);
    Ok(files)
}

/// Whether a save folder is the game's own folder (or in it, or holds it), so not everything there is a save.
fn in_the_game(root: &Path, install: Option<&str>) -> bool {
    let plain = |path: &Path| path.components().map(|part| part.as_os_str().to_string_lossy().to_lowercase()).collect::<Vec<_>>();
    install.filter(|install| !install.trim().is_empty()).is_some_and(|install| {
        let (root, install) = (plain(root), plain(Path::new(install)));
        root.starts_with(&install) || install.starts_with(&root)
    })
}

/// A game's save now and its backups, newest first.
#[tauri::command]
pub async fn store_saves(app: AppHandle, id: String) -> Result<Saves, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let kept = { let _one = NOTES.lock().unwrap_or_else(|error| error.into_inner()); read().remove(&id).unwrap_or_default() };
        let mut names: Vec<String> = Vec::new(); // every file a backup names
        let mut copies: Vec<(CopyView, String)> = kept.into_iter().filter_map(|copy| {
            let files = local::list(Path::new(&copy.path)).ok().filter(|files| !files.is_empty())?;
            let (bytes, changed, _) = local::summary(&files);
            names.extend(files.iter().map(|file| file.path.clone()));
            // When that save was last written, not when it was copied; the copying keeps the files' own dates.
            Some((CopyView { key: copy.path, side: copy.side, at: changed.unwrap_or(copy.at), bytes }, copy.root))
        }).collect();
        copies.sort_by_key(|(copy, _)| std::cmp::Reverse(copy.at));
        let in_use = if id.starts_with("steam:") {
            crate::save_conflict::steam_now(&app.state::<AppState>(), &id).map(|files| local::summary(&files))
        } else {
            let install = crate::find_game(&app.state::<AppState>(), &id).and_then(|game| game.install_dir);
            copies.first().and_then(|(_, root)| {
                let root = Path::new(root);
                if in_the_game(root, install.as_deref()) { only(root, &names).ok() } else { local::list(root).ok() }
            }).map(|files| local::summary(&files))
        };
        Saves { in_use: in_use.map(|(bytes, at, _)| InUse { at, bytes }), copies: copies.into_iter().map(|(copy, _)| copy).collect() }
    }).await.map_err(|error| error.to_string())
}

/// Brings one backup back. The save it replaces is copied first; without that copy nothing is written.
#[tauri::command]
pub async fn store_saves_bring_back(app: AppHandle, id: String, key: String) -> Result<(), String> {
    const BUSY: &str = "This game's saves are being synced. Try again in a moment";
    let Some(_game) = crate::cloud_saves::game_operation(&id) else { return Err(BUSY.into()) };
    if app.state::<AppState>().running.lock().unwrap_or_else(|error| error.into_inner()).iter().any(|run| run.id == id) || super::resume::parked(&id) {
        return Err("Close the game first".into());
    }
    let done = { let (app, id) = (app.clone(), id.clone()); tauri::async_runtime::spawn_blocking(move || bring_back(&app, &id, &key)).await.map_err(|error| error.to_string())? };
    match &done {
        Ok(count) => crate::log::info(&format!("{LOG} {id}: a backup of {count} file(s) brought back; the save it replaced was kept")),
        Err(error) => crate::log::warn(&format!("{LOG} {id}: backup not brought back: {error}")),
    }
    done.map(|_| ())
}

fn bring_back(app: &AppHandle, id: &str, key: &str) -> Result<usize, String> {
    const NOT_KEPT: &str = "The save in use couldn't be copied first, so nothing was changed";
    let copy = { let _one = NOTES.lock().unwrap_or_else(|error| error.into_inner()); read().remove(id).unwrap_or_default().into_iter().find(|copy| copy.path == key) }
        .ok_or("That backup isn't there any more")?;
    let from = PathBuf::from(&copy.path);
    let files = local::list(&from).ok().filter(|files| !files.is_empty()).ok_or("That backup isn't there any more")?;
    let state = app.state::<AppState>();
    // Every file's place first: one Core can't place stops it before anything is written.
    let places: Vec<(PathBuf, PathBuf)> = files.iter().map(|file| {
        let to = if id.starts_with("steam:") {
            let (root, rest) = steam_place(&file.path)?;
            crate::save_conflict::steam_place(&state, id, root)?.join(local::safe_relative(rest)?)
        } else { PathBuf::from(&copy.root).join(local::safe_relative(&file.path)?) };
        Some((from.join(local::safe_relative(&file.path)?), to))
    }).collect::<Option<_>>().ok_or("Core can't tell where this backup belongs")?;
    // Core 3.3.0, his rule: nothing is ever saved to OneDrive.
    if places.iter().any(|(_, to)| super::core_folders::is_onedrive(to)) { return Err("This game keeps its saves in OneDrive, where Core never writes, so nothing was changed".into()); }
    // Held aside while the save in use is copied: that copy is the sixth when there are five, and this one could be the oldest.
    let staged = crate::paths::get().data().join(format!(".core-bring-back-{}", crate::model::now()));
    let _staging = Staging(staged.clone());
    let mut ready = Vec::new();
    for (index, (from, to)) in places.into_iter().enumerate() {
        std::fs::create_dir_all(&staged).and_then(|_| std::fs::copy(&from, staged.join(index.to_string()))).map_err(|_| "That backup couldn't be read")?;
        ready.push((staged.join(index.to_string()), to));
    }
    if id.starts_with("steam:") { crate::save_conflict::keep_before(&state, id).map_err(|_| NOT_KEPT)?; }
    else {
        let root = Path::new(&copy.root);
        // Core 3.3.0: only the files this backup is about to replace; nothing else in that folder is written.
        let now = only(root, &files.iter().map(|file| file.path.clone()).collect::<Vec<_>>()).map_err(|_| NOT_KEPT)?;
        let kept = local::keep_aside(root, &state.dir().join("Save backups"), id, "local", crate::model::now(), &now).map_err(|_| NOT_KEPT)?;
        note(id, "local", root, kept.as_deref());
    }
    for (from, to) in &ready {
        const STOPPED: &str = "Not every file could be written. The save it was replacing is in this list";
        if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|_| STOPPED)?; }
        // Beside the file first, so a stop halfway never leaves half a save file.
        let beside = to.with_file_name(format!("{}.core-new", to.file_name().unwrap_or_default().to_string_lossy()));
        let written = std::fs::copy(from, &beside).and_then(|_| std::fs::rename(&beside, to));
        if written.is_err() { let _ = std::fs::remove_file(&beside); return Err(STOPPED.into()); }
    }
    Ok(ready.len())
}

struct Staging(PathBuf);
impl Drop for Staging {
    fn drop(&mut self) { let _ = std::fs::remove_dir_all(&self.0); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_last_five_stay() {
        let copy = |at: i64| Copy { path: at.to_string(), at, ..Default::default() };
        let mut copies: Vec<Copy> = [7, 1, 3, 2, 6, 5, 4].into_iter().map(copy).collect();
        assert_eq!(past_the_last(&mut copies).iter().map(|copy| copy.at).collect::<Vec<_>>(), [1, 2]);
        assert_eq!(copies.iter().map(|copy| copy.at).collect::<Vec<_>>(), [3, 4, 5, 6, 7]);
        assert!(past_the_last(&mut copies).is_empty());
    }

    #[test]
    fn only_the_files_a_backup_replaces_are_listed() {
        let root = std::env::temp_dir().join(format!("core-store-saves-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(root.join("Saves")).unwrap();
        for name in ["Game.exe", "data.pak", "Saves/slot1.sav"] { std::fs::write(root.join(name), name).unwrap(); }
        let names = ["Saves/slot1.sav".to_owned(), "Saves/slot2.sav".to_owned(), "Saves/slot1.sav".to_owned()];
        let files = only(&root, &names).unwrap();
        assert_eq!(files.iter().map(|file| (file.path.as_str(), file.bytes)).collect::<Vec<_>>(), [("Saves/slot1.sav", 15)]);
        assert!(only(&root, &["Saves".to_owned()]).is_err() && only(&root, &["../x".to_owned()]).is_err());
        assert!(only(&root.join("gone"), &names).unwrap().is_empty());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn a_save_folder_in_the_games_own_folder_is_told_apart() {
        assert!(in_the_game(Path::new("/games/Hades"), Some("/games/Hades")));
        assert!(in_the_game(Path::new("/games/hades/Binaries"), Some("/games/Hades/")));
        assert!(in_the_game(Path::new("/games"), Some("/games/Hades")));
        assert!(!in_the_game(Path::new("/games/Hades II"), Some("/games/Hades")));
        assert!(!in_the_game(Path::new("/users/v/Saved Games/Hades"), Some("/games/Hades")) && !in_the_game(Path::new("/x"), None));
    }

    #[test]
    fn a_steam_copys_files_name_their_own_place() {
        assert_eq!(steam_place("root2/My Games/x.sav"), Some((2, "My Games/x.sav")));
        assert_eq!(steam_place("%WinMyDocuments%My Games/x.sav"), Some((2, "My Games/x.sav")));
        assert_eq!(steam_place("%WinMyDocuments%/My Games/x.sav"), Some((2, "My Games/x.sav")));
        assert_eq!(steam_place("save1.dat"), Some((0, "save1.dat")));
        assert_eq!(steam_place("rootless/x"), Some((0, "rootless/x")));
        assert_eq!(steam_place("%LinuxHome%x"), None);
        assert_eq!(steam_place("root2/"), None);
    }
}
