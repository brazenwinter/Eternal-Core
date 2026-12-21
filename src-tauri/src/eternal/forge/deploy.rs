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
    std::fs::copy(from, to).map(|_| "copy").map_err(|error| format!("{rel}: {error}"))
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

/// Puts the game folder in the state the active profile wants. Errors leave the records matching what's on disk.
pub fn apply(game: &mut GameRec) -> Result<Vec<String>, String> {
    let game_dir = PathBuf::from(&game.dir);
    if !game_dir.is_dir() { return Err("The game's folder isn't there".into()); }
    let staging = game.staging();
    let originals = places::originals(&staging);
    adopt_legacy(game, &staging)?;
    let wanted = wanted(game);
    let mut notes = Vec::new();

    // Take away what's no longer wanted, or now comes from another mod.
    let current: Vec<(String, Placed)> = game.placed.iter().map(|(key, placed)| (key.clone(), placed.clone())).collect();
    for (key, placed) in current {
        let keep = wanted.get(&key).is_some_and(|(mod_id, _)| *mod_id == placed.mod_id);
        if keep { continue; }
        let rel = game.mods.iter().find(|entry| entry.id == placed.mod_id)
            .and_then(|entry| entry.files.iter().find(|file| places::key(&file.rel) == key)).map(|file| file.rel.clone())
            .unwrap_or_else(|| key.clone());
        let target = places::join(&game_dir, &rel);
        if target.exists() { std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?; }
        game.placed.remove(&key);
        // A game file this one replaced comes back when nothing else wants the path.
        if !wanted.contains_key(&key) {
            if let Some(original) = game.originals.iter().position(|o| places::key(o) == key) {
                let stored = places::join(&originals, &game.originals[original]);
                if stored.is_file() {
                    if let Some(parent) = target.parent() { let _ = std::fs::create_dir_all(parent); }
                    std::fs::rename(&stored, &target).map_err(|error| format!("{rel}: {error}"))?;
                }
                game.originals.remove(original);
            } else { remove_empty_parents(&game_dir, &rel); }
        }
    }

    // Place what's wanted and isn't there yet.
    for (key, (mod_id, rel)) in &wanted {
        if game.placed.get(key).is_some_and(|placed| placed.mod_id == *mod_id) { continue; }
        let Some(entry) = game.find(mod_id).cloned() else { continue };
        let staged = places::join(&staging.join(&entry.staged), rel);
        if !staged.is_file() { notes.push(format!("{} is missing {rel} in staging", entry.name)); continue; }
        let target = places::join(&game_dir, rel);
        if target.exists() && !game.placed.contains_key(key) {
            // The game's own file: kept in _originals.
            let stored = places::join(&originals, rel);
            if let Some(parent) = stored.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            if stored.exists() { std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?; }
            else if std::fs::rename(&target, &stored).is_err() {
                std::fs::copy(&target, &stored).map_err(|error| format!("{rel}: {error}"))?;
                std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?;
            }
            if !game.originals.iter().any(|o| places::key(o) == *key) { game.originals.push(rel.clone()); }
        } else if target.exists() {
            std::fs::remove_file(&target).map_err(|error| format!("{rel}: {error}"))?;
        }
        let size = std::fs::metadata(&staged).map(|meta| meta.len()).unwrap_or(0);
        let how = link_or_copy(&staged, &target, rel, size)?;
        game.placed.insert(key.clone(), Placed { mod_id: mod_id.clone(), how: how.into(), size, modified: places::modified(&target) });
    }
    super::loadorder::write(game).unwrap_or_else(|error| notes.push(error));
    Ok(notes)
}

/// Before Play: the records against the folder (size and date), and anything missing or changed put back.
/// A linked file whose size changed was replaced by a game update: the new file becomes the original.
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
        let staged = places::join(&staging.join(&entry.staged), &file.rel);
        let meta = std::fs::metadata(&target).ok();
        let fine = match &meta {
            Some(_) if placed.how == "copy" => true, // the game may write to its copies
            Some(meta) => meta.len() == placed.size,
            None => false,
        };
        if fine { continue; }
        if meta.is_some() {
            // A game update wrote a new file over the link: keep it as the original.
            let stored = places::join(&originals, &file.rel);
            if let Some(parent) = stored.parent() { let _ = std::fs::create_dir_all(parent); }
            let _ = std::fs::remove_file(&stored);
            std::fs::rename(&target, &stored).map_err(|error| format!("{}: {error}", file.rel))?;
            if !game.originals.iter().any(|o| places::key(o) == key) { game.originals.push(file.rel.clone()); }
        }
        if !staged.is_file() { continue; }
        let size = std::fs::metadata(&staged).map(|meta| meta.len()).unwrap_or(0);
        let how = link_or_copy(&staged, &target, &file.rel, size)?;
        game.placed.insert(key.clone(), Placed { mod_id: entry.id.clone(), how: how.into(), size, modified: places::modified(&target) });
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
            if !target.is_file() { continue; }
            if let Some(parent) = staged.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            if std::fs::rename(&target, &staged).is_err() {
                std::fs::copy(&target, &staged).map_err(|error| format!("{}: {error}", file.rel))?;
                std::fs::remove_file(&target).map_err(|error| format!("{}: {error}", file.rel))?;
            }
            let size = std::fs::metadata(&staged).map(|meta| meta.len()).unwrap_or(0);
            kept.push(ModFile { rel: file.rel.clone(), size, hash: places::small_hash(&staged) });
            let backup = PathBuf::from(format!("{}.nexusbak", target.display()));
            if backup.is_file() && !on {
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
