//! Forge's row on Health (spec, "Storage"): how much space Forge uses, by game, and what can go: staged copies of
//! mods that are off in every profile, old versions kept for going back, and save copies past the newest three.
//! Nothing goes without the player's yes on that screen, and what goes is moved to the Recycle Bin.

use super::places;
use super::saves;
use super::store;
use serde::{Deserialize, Serialize};
use std::path::PathBuf;

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameSpace { pub id: String, pub name: String, pub staged: u64, pub saves: u64 }

#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Spare {
    /// off-mod | old-version | save-copy
    pub kind: String,
    pub game_id: String,
    pub mod_id: Option<String>,
    pub label: String,
    pub bytes: u64,
    pub path: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Space { pub games: Vec<GameSpace>, pub patched: u64, pub spare: Vec<Spare>, pub total: u64 }

pub fn space() -> Space {
    let games = store::read(|db| db.games.values().cloned().collect::<Vec<_>>()).unwrap_or_default();
    let mut answer = Space { patched: places::folder_bytes(&places::patched()), ..Default::default() };
    for game in &games {
        let staging = game.staging();
        let saves_folder = places::saves().join(places::safe_name(&game.id.replace(':', "-")));
        let entry = GameSpace { id: game.id.clone(), name: game.name.clone(), staged: places::folder_bytes(&staging), saves: places::folder_bytes(&saves_folder) };
        let on_somewhere: Vec<&String> = game.profiles.iter().flat_map(|profile| profile.enabled.iter()).collect();
        for record in &game.mods {
            if !on_somewhere.contains(&&record.id) && record.place == "files" {
                let path = staging.join(&record.staged);
                answer.spare.push(Spare { kind: "off-mod".into(), game_id: game.id.clone(), mod_id: Some(record.id.clone()),
                    label: format!("{} · {}", game.name, record.name), bytes: places::folder_bytes(&path), path: path.to_string_lossy().into_owned() });
            }
            if let Some(previous) = &record.previous {
                let path = staging.join(&previous.staged);
                answer.spare.push(Spare { kind: "old-version".into(), game_id: game.id.clone(), mod_id: Some(record.id.clone()),
                    label: format!("{} · {} {}", game.name, record.name, previous.version), bytes: places::folder_bytes(&path), path: path.to_string_lossy().into_owned() });
            }
        }
        for (path, bytes) in saves::spare(&game.id) {
            answer.spare.push(Spare { kind: "save-copy".into(), game_id: game.id.clone(), mod_id: None, label: format!("{} · save copy", game.name),
                bytes, path: path.to_string_lossy().into_owned() });
        }
        answer.total += entry.staged + entry.saves;
        answer.games.push(entry);
    }
    answer.total += answer.patched;
    answer.games.sort_by(|a, b| (b.staged + b.saves).cmp(&(a.staged + a.saves)));
    answer
}

/// Frees what the player said yes to: only items `space()` lists right now; moved to the Recycle Bin.
/// Core 3.4.0 (code check notes N0091, N1299): the records change only for items still listed, and they change first
/// (a full disk can refuse the records write, so nothing moves then); a folder the Recycle Bin didn't take gets its
/// record back.
pub fn free(chosen: &[Spare]) -> Result<u64, String> {
    let _guard = super::game::ops();
    let now = space();
    let mut listed: Vec<Spare> = Vec::new();
    for item in chosen {
        if let Some(found) = now.spare.iter().find(|spare| spare.path == item.path && spare.kind == item.kind) {
            if !listed.iter().any(|kept| kept.path == found.path) { listed.push(found.clone()); }
        }
    }
    if listed.is_empty() { return Ok(0); }
    let before = store::read(|db| db.games.clone())?;
    store::allow_shrink();
    store::change(|db| {
        for item in &listed {
            let (Some(game), Some(mod_id)) = (db.games.get_mut(&item.game_id), item.mod_id.as_ref()) else { continue };
            if item.kind == "off-mod" { game.mods.retain(|entry| &entry.id != mod_id); }
            if item.kind == "old-version" { if let Some(entry) = game.mods.iter_mut().find(|entry| &entry.id == mod_id) { entry.previous = None; } }
        }
        Ok(())
    })?;
    let paths: Vec<PathBuf> = listed.iter().map(|item| PathBuf::from(&item.path)).collect();
    let moved = places::to_recycle_bin(&paths);
    let left: Vec<&Spare> = listed.iter().filter(|item| PathBuf::from(&item.path).exists() && item.mod_id.is_some()).collect();
    if !left.is_empty() {
        let _ = store::change(|db| {
            for item in &left {
                let (Some(old), Some(mod_id)) = (before.get(&item.game_id), item.mod_id.as_ref()) else { continue };
                let Some(game) = db.games.get_mut(&item.game_id) else { continue };
                let Some(was) = old.mods.iter().find(|entry| &entry.id == mod_id) else { continue };
                if item.kind == "off-mod" && !game.mods.iter().any(|entry| &entry.id == mod_id) { game.mods.push(was.clone()); }
                if item.kind == "old-version" { if let Some(entry) = game.mods.iter_mut().find(|entry| &entry.id == mod_id) { entry.previous = was.previous.clone(); } }
            }
            Ok(())
        });
    }
    moved?;
    Ok(listed.iter().filter(|item| !PathBuf::from(&item.path).exists()).map(|item| item.bytes).sum())
}
