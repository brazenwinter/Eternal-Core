//! Around a game session (spec, "Before Play", "Game updates", "Last known good"):
//! before Play the records are checked against the folder and anything missing is put back (and a game update's
//! new files kept as originals, the mods placed again); after a session of 10 minutes or more that ended normally,
//! the profile is saved as the last that worked; a game that closes within a minute brings the offer to go back.

use super::game::{self, GameRef};
use super::places;
use super::store::{self, LastGood};
use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct BeforePlay {
    pub repaired: usize,
    pub updated: bool,
    /// The offline profile is on: Forge starts the game through its own launch without anti-cheat.
    pub offline: bool,
    pub notes: Vec<String>,
}

pub fn before_play(game: &GameRef) -> Result<BeforePlay, String> {
    let _guard = game::ops();
    let Some(mut record) = store::read(|db| db.games.get(&game.id).cloned())? else { return Ok(BeforePlay::default()) };
    let mut answer = BeforePlay { offline: record.profile().is_some_and(|profile| profile.offline), ..Default::default() };
    if record.kind != "pc" || record.placed.is_empty() && !record.waiting { return Ok(answer); }
    let build = super::deploy::steam_build(Path::new(&record.dir), record.appid);
    if build.is_some() && record.build.is_some() && build != record.build {
        // Steam wrote new files over the links: keep them as the originals and place the mods again.
        answer.updated = true;
        record.changed_since_good = true;
        record.build = build;
        crate::log::info(&format!("[core] forge: {} updated; placing its mods again", record.name));
    }
    answer.repaired = super::deploy::verify(&mut record)?;
    if record.waiting || answer.updated { answer.notes = super::deploy::apply(&mut record)?; record.waiting = false; }
    store::change(|db| { db.games.insert(record.id.clone(), record); Ok(()) })?;
    Ok(answer)
}

pub fn started(game_id: &str) {
    let _guard = game::ops();
    let _ = store::change(|db| { if let Some(record) = db.games.get_mut(game_id) { record.session_started = Some(places::now()); } Ok(()) });
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Ended {
    /// Closed within a minute with changes since the last mods that worked: ask whether to go back.
    pub offer_last_good: bool,
    pub saved_last_good: bool,
    pub placed_waiting: bool,
}

/// After the game closes. `seconds`: how long it ran. `normal`: it closed by itself or from Core, not a crash.
pub fn ended(game_id: &str, seconds: u64, normal: bool) -> Result<Ended, String> {
    let mut answer = Ended::default();
    let old: Vec<PathBuf>;
    {
        let _guard = game::ops();
        let Some(mut record) = store::read(|db| db.games.get(game_id).cloned())? else { return Ok(answer) };
        record.session_started = None;
        let mut gone = Vec::new();
        if seconds >= 600 && normal && !record.mods.is_empty() {
            record.last_good = Some(LastGood {
                at: places::now(), profile: record.active.clone(), enabled: record.enabled(),
                versions: record.mods.iter().map(|entry| (entry.id.clone(), entry.version.clone())).collect(),
            });
            record.changed_since_good = false;
            // A clean session: old versions kept for going back are no longer needed.
            let staging = record.staging();
            for entry in record.mods.iter_mut() {
                if let Some(previous) = entry.previous.take() { gone.push(staging.join(previous.staged)); }
            }
            answer.saved_last_good = true;
        } else if seconds < 60 && record.changed_since_good && record.last_good.is_some() {
            answer.offer_last_good = true;
        }
        store::change(|db| { db.games.insert(record.id.clone(), record); Ok(()) })?;
        old = gone;
    }
    if !old.is_empty() { let _ = places::to_recycle_bin(&old); }
    answer.placed_waiting = game::place_waiting(game_id).unwrap_or(false);
    Ok(answer)
}

/// Back to the last mods that worked: that profile with those mods on, and older versions back where kept.
pub fn restore_last_good(game: &GameRef) -> Result<Vec<String>, String> {
    game::change(game, "back to the last mods that worked", |record| {
        let good = record.last_good.clone().ok_or("There's no last known good yet")?;
        if !record.profiles.iter().any(|profile| profile.name == good.profile) { return Err("That profile isn't here any more".into()); }
        record.active = good.profile.clone();
        if let Some(profile) = record.profiles.iter_mut().find(|profile| profile.name == good.profile) {
            profile.enabled = good.enabled.iter().filter(|id| record.mods.iter().any(|entry| &entry.id == *id)).cloned().collect();
        }
        for entry in record.mods.iter_mut() {
            let wanted = good.versions.get(&entry.id);
            if let (Some(wanted), Some(previous)) = (wanted, entry.previous.clone()) {
                if *wanted == previous.version && *wanted != entry.version {
                    let newer = store::Previous { version: entry.version.clone(), staged: entry.staged.clone(), files: entry.files.clone() };
                    entry.version = previous.version;
                    entry.staged = previous.staged;
                    entry.files = previous.files;
                    entry.previous = Some(newer);
                    entry.update = Some(entry.previous.as_ref().map(|p| p.version.clone()).unwrap_or_default());
                }
            }
        }
        record.changed_since_good = false;
        Ok(())
    }).map(|(_, notes)| notes)
}

/// The offline modded profile: the game's own launch without anti-cheat (Halo MCC's, as Steam's launch option starts it).
pub fn offline_launch(game: &GameRef) -> Result<(), String> {
    let record = store::read(|db| db.games.get(&game.id).cloned())?.ok_or("Forge doesn't know this game yet")?;
    if !record.profile().is_some_and(|profile| profile.offline) { return Err("The offline profile isn't on".into()); }
    let exe = super::rules::offline_exe(record.appid).ok_or("This game has no official offline mode")?;
    let path = places::join(Path::new(&record.dir), exe);
    if !path.is_file() { return Err("The game's offline launch isn't where Forge expects it".into()); }
    std::process::Command::new(&path).current_dir(path.parent().unwrap_or(Path::new(&record.dir))).spawn().map_err(|error| error.to_string())?;
    crate::log::info(&format!("[core] forge: started {} through its own offline launch", record.name));
    Ok(())
}
