//! Placing mods (spec, "How mods are stored and placed"): each mod is staged once beside the game, on its drive;
//! the game folder only ever holds hardlinks (or copies, for small text files a game might write to and for drives
//! that can't hold links) that Forge recorded. A game file a mod replaces moves to `_originals` and comes back
//! when the mod goes. Switching profile takes away only what the new one doesn't use and places what it adds.

use super::places;
use super::store::{GameRec, ModFile, Placed};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

const TEXT: &[&str] = &["ini", "cfg", "json", "xml", "txt", "toml", "yaml", "yml"];

fn copy_instead(rel: &str, size: u64) -> bool {
    let ext = rel.rsplit('.').next().unwrap_or("").to_lowercase();
    size < 1024 * 1024 && TEXT.contains(&ext.as_str())
}

/// What the game folder should hold: lower-case path → (mod id, path as the mod spells it).
pub fn wanted(game: &GameRec) -> BTreeMap<String, (String, String)> {
    let enabled = game.enabled();
    let mut out: BTreeMap<String, (String, String)> = BTreeMap::new();
    for entry in game.mods.iter().filter(|entry| enabled.contains(&entry.id) && entry.place == "files") {
        for file in &entry.files { out.insert(places::key(&file.rel), (entry.id.clone(), file.rel.clone())); }
    }
    // X on a clash: the chosen mod wins that file while it's on and still has it.
    for (key, winner) in &game.winners {
        if !enabled.contains(winner) { continue; }
        if let Some(file) = game.find(winner).and_then(|entry| entry.files.iter().find(|file| places::key(&file.rel) == *key)) {
            out.insert(key.clone(), (winner.clone(), file.rel.clone()));
        }
    }
    out
}

/// Clashes from the records: each path two or more mods carry, the mods in clash order and the winner.
#[derive(serde::Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Clash { pub rel: String, pub mods: Vec<String>, pub winner: String }

pub fn clashes(game: &GameRec) -> Vec<Clash> {
    let mut by_path: BTreeMap<String, (String, Vec<String>)> = BTreeMap::new();
    for entry in game.mods.iter().filter(|entry| entry.place == "files") {
        for file in &entry.files {
            let slot = by_path.entry(places::key(&file.rel)).or_insert_with(|| (file.rel.clone(), Vec::new()));
            if !slot.1.contains(&entry.id) { slot.1.push(entry.id.clone()); }
        }
    }
    by_path.into_iter().filter(|(_, (_, mods))| mods.len() > 1).map(|(key, (rel, mods))| {
        let winner = game.winners.get(&key).filter(|winner| mods.contains(winner)).cloned().unwrap_or_else(|| mods.last().cloned().unwrap_or_default());
        Clash { rel, mods, winner }
    }).collect()
}

fn link_or_copy(from: &Path, to: &Path, rel: &str, size: u64) -> Result<&'static str, String> {
    if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|error| format!("{}: {error}", parent.display()))?; }
    if !copy_instead(rel, size) && std::fs::hard_link(from, to).is_ok() { return Ok("link"); }
    std::fs::copy(from, to).map(|_| "copy").map_err(|error| {
        // Core 3.4.0 (code check 12): a copy that broke off leaves no partial file behind.
        let _ = std::fs::remove_file(to);
        format!("{rel}: {error}")
    })
}

fn remove_empty_parents(game_dir: &Path, rel: &str) {
    let mut parts: Vec<&str> = rel.split('/').collect();
    parts.pop();
    while !parts.is_empty() {
        let dir = places::join(game_dir, &parts.join("/"));
        if std::fs::remove_dir(&dir).is_err() { break; }
        parts.pop();
    }
}

/// Core 3.4.0 (code check 8, 11): whether two paths are the same file on disk (a hardlink and its staged copy), from
/// the volume and file index. None when either can't be opened (the staged copy is gone, or the game holds the file).
#[cfg(windows)]
pub fn same_file(a: &Path, b: &Path) -> Option<bool> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{GetFileInformationByHandle, BY_HANDLE_FILE_INFORMATION};
    fn id(path: &Path) -> Option<(u32, u32, u32)> {
        let file = std::fs::File::open(path).ok()?;
        let mut info: BY_HANDLE_FILE_INFORMATION = unsafe { std::mem::zeroed() };
        let ok = unsafe { GetFileInformationByHandle(file.as_raw_handle() as _, &mut info) };
        (ok != 0).then_some((info.dwVolumeSerialNumber, info.nFileIndexHigh, info.nFileIndexLow))
    }
    Some(id(a)? == id(b)?)
}

#[cfg(unix)]
pub fn same_file(a: &Path, b: &Path) -> Option<bool> {
    use std::os::unix::fs::MetadataExt;
    let (a, b) = (std::fs::metadata(a).ok()?, std::fs::metadata(b).ok()?);
    Some(a.dev() == b.dev() && a.ino() == b.ino())
}

#[cfg(not(any(windows, unix)))]
pub fn same_file(_: &Path, _: &Path) -> Option<bool> { None }

/// The staged file a placed record came from: its own staged folder when known, else the mod's current one.
fn staged_of(game: &GameRec, staging: &Path, placed: &Placed, rel: &str) -> Option<PathBuf> {
    let folder = if placed.staged.is_empty() { game.find(&placed.mod_id)?.staged.clone() } else { placed.staged.clone() };
    Some(places::join(&staging.join(folder), rel))
}

/// Core 3.4.0 (code check 8, 11): a placed link the game has since replaced (a game update, a reinstall): the target is
/// no longer the staged file. Size is the fallback when the staged copy can't be read. Copies are never judged by size
/// or date, because the game may write to them.
fn replaced_by_game(target: &Path, staged: Option<&Path>, placed: &Placed) -> bool {
    if placed.how != "link" { return false; }
    let Ok(meta) = std::fs::metadata(target) else { return false };
    match staged.and_then(|staged| same_file(target, staged)) {
        Some(same) => !same,
        None => meta.len() != placed.size,
    }
}

/// Core 3.4.0 (code check note N0073): where a copied file the game (or he) changed is kept while its mod is off, so
/// turning the mod back on brings his settings back. Per staged folder, so an update starts from its own defaults.
fn settings_copy(staging: &Path, staged: &str, rel: &str) -> PathBuf { places::join(&staging.join("_settings").join(staged), rel) }

fn differs(a: &Path, b: &Path) -> bool {
    let (Ok(left), Ok(right)) = (std::fs::metadata(a), std::fs::metadata(b)) else { return true };
    left.len() != right.len() || places::small_hash(a) != places::small_hash(b)
}

/// A stored original that's out of date (the game replaced the file since): to the Recycle Bin, never deleted outright.
fn retire_original(game: &mut GameRec, originals: &Path, key: &str) {
    if let Some(index) = game.originals.iter().position(|o| places::key(o) == key) {
        let stored = places::join(originals, &game.originals[index]);
        if stored.exists() {
            if let Err(error) = places::to_recycle_bin(&[stored.clone()]) {
                // Kept under another name rather than lost; it never comes back over the game's newer file.
                let aside = PathBuf::from(format!("{}.replaced-{}", stored.display(), places::now()));
                let _ = std::fs::rename(&stored, &aside);
                crate::log::warn(&format!("[core:forge] an outdated original couldn't go to the Recycle Bin ({error}); kept as {}", aside.display()));
            }
        }
        game.originals.remove(index);
    }
}

/// Core 3.4.0 (code check 14): records from before 3.4.0 have no staged folder on their placed files. A link that is
/// still the mod's current staged file, or a copy that still matches it, gets that folder; anything else stays empty,
/// which never matches, so the next placement puts the current version in.
fn fill_staged(game: &mut GameRec, game_dir: &Path, staging: &Path) {
    let keys: Vec<String> = game.placed.iter().filter(|(_, placed)| placed.staged.is_empty() && placed.how != "legacy").map(|(key, _)| key.clone()).collect();
    for key in keys {
        let Some(placed) = game.placed.get(&key).cloned() else { continue };
        let Some(entry) = game.find(&placed.mod_id).cloned() else { continue };
        let Some(file) = entry.files.iter().find(|file| places::key(&file.rel) == key) else { continue };
        let target = places::join(game_dir, &file.rel);
        let staged = places::join(&staging.join(&entry.staged), &file.rel);
        let current = if placed.how == "link" { same_file(&target, &staged) == Some(true) } else { target.is_file() && staged.is_file() && !differs(&target, &staged) };
        if current { if let Some(slot) = game.placed.get_mut(&key) { slot.staged = entry.staged.clone(); } }
    }
}

/// Core 3.4.0 (code check 14): placed files from an older staged folder than their mod's current one (an update that
/// was never placed). `before_play` places again when there are any.
pub fn stale(game: &GameRec) -> bool {
    game.placed.values().any(|placed| placed.how != "legacy" && game.find(&placed.mod_id).is_some_and(|entry| entry.staged != placed.staged))
}

/// Puts the game folder in the state the active profile wants. Errors leave the records matching what's on disk.
pub fn apply(game: &mut GameRec) -> Result<Vec<String>, String> {
    let game_dir = PathBuf::from(&game.dir);
    if !game_dir.is_dir() { return Err("The game's folder isn't there".into()); }
    let staging = game.staging();
    let originals = places::originals(&staging);
    adopt_legacy(game, &staging)?;
    fill_staged(game, &game_dir, &staging);
    let wanted = wanted(game);
    let staged_now = |game: &GameRec, mod_id: &str| game.find(mod_id).map(|entry| entry.staged.clone()).unwrap_or_default();
    let mut notes = Vec::new();

    // Take away what's no longer wanted, now comes from another mod, or came from an older version of the same mod.
    let current: Vec<(String, Placed)> = game.placed.iter().map(|(key, placed)| (key.clone(), placed.clone())).collect();
    for (key, placed) in current {
        let keep = wanted.get(&key).is_some_and(|(mod_id, _)| *mod_id == placed.mod_id && staged_now(game, mod_id) == placed.staged);
        if keep { continue; }
        let rel = game.mods.iter().find(|entry| entry.id == placed.mod_id)
            .and_then(|entry| entry.files.iter().find(|file| places::key(&file.rel) == key)).map(|file| file.rel.clone())
            .unwrap_or_else(|| key.clone());
        let target = places::join(&game_dir, &rel);
        let staged = staged_of(game, &staging, &placed, &rel);
        if target.exists() && replaced_by_game(&target, staged.as_deref(), &placed) {
            // Core 3.4.0 (code check 11): the game replaced this file since Forge placed it. It's the game's own file now:
            // kept (as the original when another mod still wants the path), and the older stored original retired.
            crate::log::info(&format!("[core:forge] {}: {rel} was replaced by the game; keeping the game's file", game.name));
            retire_original(game, &originals, &key);
            if wanted.contains_key(&key) {
                let stored = places::join(&originals, &rel);
                if let Some(parent) = stored.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
                std::fs::rename(&target, &stored).map_err(|error| format!("{rel}: {error}"))?;
                game.originals.push(rel.clone());
            }
            game.placed.remove(&key);
            continue;
        }
        if target.exists() {
            // A copy the game or he changed is kept for when the mod comes back (note N0073).
            if placed.how == "copy" && !placed.staged.is_empty() && staged.as_deref().is_some_and(|staged| differs(&target, staged)) {
                let kept = settings_copy(&staging, &placed.staged, &rel);
                if let Err(error) = crate::eternal::safe_files::copy_replace(&target, &kept) {
                    crate::log::warn(&format!("[core:forge] {}: couldn't keep the changed {rel} ({error})", game.name));
                }
            }
            std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?;
        }
        game.placed.remove(&key);
        if !wanted.contains_key(&key) && !game.originals.iter().any(|o| places::key(o) == key) { remove_empty_parents(&game_dir, &rel); }
    }

    // Core 3.4.0 (code check 12): every stored original nothing wants or holds goes back, including one an earlier try
    // couldn't put back. A file at the path that Forge didn't place stays; the original waits beside it.
    let pending: Vec<String> = game.originals.iter().filter(|o| { let key = places::key(o); !wanted.contains_key(&key) && !game.placed.contains_key(&key) }).cloned().collect();
    for rel in pending {
        let key = places::key(&rel);
        let stored = places::join(&originals, &rel);
        let target = places::join(&game_dir, &rel);
        if stored.is_file() {
            if target.exists() { notes.push(format!("{rel} is in the game folder already, so its original stays kept")); continue; }
            if let Some(parent) = target.parent() { let _ = std::fs::create_dir_all(parent); }
            std::fs::rename(&stored, &target).map_err(|error| format!("{rel}: {error}"))?;
        }
        game.originals.retain(|o| places::key(o) != key);
    }

    // Place what's wanted and isn't there yet.
    for (key, (mod_id, rel)) in &wanted {
        let Some(entry) = game.find(mod_id).cloned() else { continue };
        if game.placed.get(key).is_some_and(|placed| placed.mod_id == *mod_id && placed.staged == entry.staged) { continue; }
        let staged = places::join(&staging.join(&entry.staged), rel);
        if !staged.is_file() { notes.push(format!("{} is missing {rel} in staging", entry.name)); continue; }
        let target = places::join(&game_dir, rel);
        let mut moved_original: Option<PathBuf> = None;
        if target.exists() && !game.placed.contains_key(key) {
            // The game's own file: kept in _originals. An older stored copy of it goes to the Recycle Bin first.
            let stored = places::join(&originals, rel);
            if let Some(parent) = stored.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            if stored.exists() { places::to_recycle_bin(&[stored.clone()]).map_err(|error| format!("{rel}: {error}"))?; }
            if std::fs::rename(&target, &stored).is_err() {
                crate::eternal::safe_files::copy_replace(&target, &stored).map_err(|error| format!("{rel}: {error}"))?;
                std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?;
            }
            if !game.originals.iter().any(|o| places::key(o) == *key) { game.originals.push(rel.clone()); }
            moved_original = Some(stored);
        } else if target.exists() {
            std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?;
            game.placed.remove(key);
        }
        let size = std::fs::metadata(&staged).map(|meta| meta.len()).unwrap_or(0);
        // His changed settings for this version come back with it (note N0073).
        let kept = settings_copy(&staging, &entry.staged, rel);
        let source = if copy_instead(rel, size) && kept.is_file() { kept } else { staged.clone() };
        let how = match link_or_copy(&source, &target, rel, size) {
            Ok(how) => how,
            Err(error) => {
                // Core 3.4.0 (code check 12): the game's file goes straight back rather than staying missing.
                if let Some(stored) = moved_original {
                    if std::fs::rename(&stored, &target).is_ok() { game.originals.retain(|o| places::key(o) != *key); }
                }
                return Err(error);
            }
        };
        game.placed.insert(key.clone(), Placed { mod_id: mod_id.clone(), how: how.into(), size, modified: places::modified(&target), staged: entry.staged.clone() });
    }
    super::loadorder::write(game).unwrap_or_else(|error| notes.push(error));
    Ok(notes)
}

/// Before Play: the records against the folder, and anything missing or changed put back.
/// Core 3.4.0 (code check 8): a link is judged by whether it's still the staged file (volume and file index), not by its
/// size: a game writing through the link changes both, and that file is still the mod's. Only a link the game replaced
/// (an update) makes the new file the original, and only when there's a staged file to put in its place (note N0078).
pub fn verify(game: &mut GameRec) -> Result<usize, String> {
    let game_dir = PathBuf::from(&game.dir);
    let staging = game.staging();
    let originals = places::originals(&staging);
    let mut repaired = 0;
    let keys: Vec<String> = game.placed.keys().cloned().collect();
    for key in keys {
        let Some(placed) = game.placed.get(&key).cloned() else { continue };
        if placed.how == "legacy" { continue; }
        let Some(entry) = game.find(&placed.mod_id).cloned() else { game.placed.remove(&key); continue };
        let Some(file) = entry.files.iter().find(|file| places::key(&file.rel) == key).cloned() else { continue };
        let target = places::join(&game_dir, &file.rel);
        let placed_from = staged_of(game, &staging, &placed, &file.rel);
        let staged = places::join(&staging.join(&entry.staged), &file.rel);
        let exists = target.exists();
        if exists && placed.how == "copy" { continue; } // the game may write to its copies
        if exists && !replaced_by_game(&target, placed_from.as_deref(), &placed) {
            // Still the mod's file; a write through the link may have changed its size.
            let size = std::fs::metadata(&target).map(|meta| meta.len()).unwrap_or(placed.size);
            if size != placed.size { if let Some(slot) = game.placed.get_mut(&key) { slot.size = size; slot.modified = places::modified(&target); } }
            continue;
        }
        if exists {
            if !staged.is_file() {
                // Nothing to put in its place: the game's new file stays, and the outdated original goes.
                retire_original(game, &originals, &key);
                game.placed.remove(&key);
                continue;
            }
            // A game update wrote a new file over the link: keep it as the original.
            retire_original(game, &originals, &key);
            let stored = places::join(&originals, &file.rel);
            if let Some(parent) = stored.parent() { let _ = std::fs::create_dir_all(parent); }
            std::fs::rename(&target, &stored).map_err(|error| format!("{}: {error}", file.rel))?;
            game.originals.push(file.rel.clone());
            game.placed.remove(&key);
        }
        if !staged.is_file() { continue; }
        let size = std::fs::metadata(&staged).map(|meta| meta.len()).unwrap_or(0);
        let how = link_or_copy(&staged, &target, &file.rel, size)?;
        game.placed.insert(key.clone(), Placed { mod_id: entry.id.clone(), how: how.into(), size, modified: places::modified(&target), staged: entry.staged.clone() });
        repaired += 1;
    }
    Ok(repaired)
}

/// Steam's build id for the game, from its appmanifest beside steamapps\common.
pub fn steam_build(game_dir: &Path, appid: Option<u32>) -> Option<String> {
    let appid = appid?;
    let steamapps = game_dir.parent()?.parent()?;
    let text = std::fs::read_to_string(steamapps.join(format!("appmanifest_{appid}.acf"))).ok()?;
    for line in text.lines() {
        let parts: Vec<&str> = line.split('"').filter(|part| !part.trim().is_empty()).collect();
        if parts.len() >= 2 && parts[0].eq_ignore_ascii_case("buildid") { return Some(parts[1].to_owned()); }
    }
    None
}

/// Mods Forge Legacy placed in the game folder as real files: moved into staging and linked back, with Legacy's
/// .nexusbak backups moved to `_originals`, the first time Forge changes that game's mods.
fn adopt_legacy(game: &mut GameRec, staging: &Path) -> Result<(), String> {
    let game_dir = PathBuf::from(&game.dir);
    let originals = places::originals(staging);
    let ids: Vec<String> = game.mods.iter().filter(|entry| entry.legacy).map(|entry| entry.id.clone()).collect();
    for id in ids {
        let on = game.is_on(&id);
        let Some(index) = game.mods.iter().position(|entry| entry.id == id) else { continue };
        let entry = game.mods[index].clone();
        let folder = staging.join(&entry.staged);
        let mut kept: Vec<ModFile> = Vec::new();
        for file in &entry.files {
            let target = places::join(&game_dir, &file.rel);
            let staged = places::join(&folder, &file.rel);
            // Core 3.4.0 (code check notes N0079, N1266): a file an earlier, interrupted try already moved into staging is
            // still the mod's; the target (if any) is left alone, since it may be the game's own file put back.
            let already = staged.is_file();
            if !already {
                if !target.is_file() { continue; }
                if let Some(parent) = staged.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
                if std::fs::rename(&target, &staged).is_err() {
                    crate::eternal::safe_files::copy_replace(&target, &staged).map_err(|error| format!("{}: {error}", file.rel))?;
                    std::fs::remove_file(&target).map_err(|error| format!("{}: {error}", file.rel))?;
                }
            }
            let size = std::fs::metadata(&staged).map(|meta| meta.len()).unwrap_or(0);
            kept.push(ModFile { rel: file.rel.clone(), size, hash: places::small_hash(&staged) });
            let backup = PathBuf::from(format!("{}.nexusbak", target.display()));
            if backup.is_file() && !on && !target.exists() {
                // Off in the active profile: the game's own file goes straight back.
                let _ = std::fs::rename(&backup, &target);
            } else if backup.is_file() {
                let stored = places::join(&originals, &file.rel);
                if let Some(parent) = stored.parent() { let _ = std::fs::create_dir_all(parent); }
                if std::fs::rename(&backup, &stored).is_ok() && !game.originals.iter().any(|o| places::key(o) == places::key(&file.rel)) {
                    game.originals.push(file.rel.clone());
                }
            }
            game.placed.remove(&places::key(&file.rel));
        }
        let entry = &mut game.mods[index];
        entry.files = kept;
        entry.size = entry.files.iter().map(|file| file.size).sum();
        entry.legacy = false;
    }
    Ok(())
}
