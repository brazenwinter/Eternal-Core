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
    /// Core 3.4.0 (code check 15): a script extender's loader (skse64_loader.exe and the like) is in the game's folder and
    /// a modded profile is on: Forge starts the game through it, or the mods that need it never load.
    pub loader: bool,
}

/// Core 3.4.0 (code check 15): the script extender loader in a Bethesda game's folder, when a modded profile is on.
pub fn loader_path(record: &store::GameRec) -> Option<PathBuf> {
    if record.kind != "pc" || record.active == store::VANILLA || record.profile().is_some_and(|profile| profile.offline) { return None; }
    let dir = Path::new(&record.dir);
    if super::rules::mods_dir(record.appid, dir).0 != super::rules::Engine::Bethesda { return None; }
    std::fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path())
        .find(|path| path.is_file() && path.file_name().is_some_and(|name| {
            let name = name.to_string_lossy().to_lowercase();
            name.ends_with("_loader.exe") && ["skse", "f4se", "sfse", "nvse", "obse", "fose"].iter().any(|prefix| name.starts_with(prefix))
        }))
}

pub fn before_play(game: &GameRef) -> Result<BeforePlay, String> {
    let _guard = game::ops();
    let Some(mut record) = store::read(|db| db.games.get(&game.id).cloned())? else { return Ok(BeforePlay::default()) };
    let mut answer = BeforePlay { offline: record.profile().is_some_and(|profile| profile.offline), loader: loader_path(&record).is_some(), ..Default::default() };
    if record.kind != "pc" || record.placed.is_empty() && !record.waiting { return Ok(answer); }
    let build = super::deploy::steam_build(Path::new(&record.dir), record.appid);
    if build.is_some() && record.build.is_some() && build != record.build {
        // Steam wrote new files over the links: keep them as the originals and place the mods again.
        answer.updated = true;
        record.changed_since_good = true;
        record.build = build;
        crate::log::info(&format!("[core] forge: {} updated; placing its mods again", record.name));
    }
    // Core 3.4.0 (code check 2): the record is saved whatever verify and apply did (they keep it matching the folder),
    // then any error is returned. Code check 14: files an older version of a mod left in place are put right too.
    let result = (|| -> Result<(), String> {
        answer.repaired = super::deploy::verify(&mut record)?;
        if record.waiting || answer.updated || super::deploy::stale(&record) {
            answer.notes = super::deploy::apply(&mut record)?;
            record.waiting = false;
        }
        Ok(())
    })();
    store::change(|db| { db.games.insert(record.id.clone(), record); Ok(()) })?;
    result?;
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
        // Core 3.4.0 (code check 42): changes kept waiting for this close were never played, so this session says
        // nothing about them: no last known good, and the old versions stay.
        if record.waiting {
            crate::log::info(&format!("[core:forge] {}: changes made during the session aren't saved as last known good", record.name));
        } else if seconds >= 600 && normal && !record.mods.is_empty() {
            record.last_good = Some(LastGood {
                at: places::now(), profile: record.active.clone(), enabled: record.enabled(),
                versions: record.mods.iter().map(|entry| (entry.id.clone(), entry.version.clone())).collect(),
            });
            record.changed_since_good = false;
            // A clean session: old versions kept for going back are no longer needed.
            let staging = record.staging();
            // Core 3.4.0 (code check 13): never a folder a mod still uses (an update to the same version once made a
            // mod its own previous version).
            let live: Vec<String> = record.mods.iter().map(|entry| entry.staged.to_lowercase()).collect();
            for entry in record.mods.iter_mut() {
                if let Some(previous) = entry.previous.take() {
                    if previous.staged.is_empty() || live.contains(&previous.staged.to_lowercase()) { continue; }
                    gone.push(staging.join(previous.staged));
                }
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
        // Core 3.4.0 (code check note N1287): a version that isn't kept any more is said, not passed over.
        let missing: Vec<String> = record.mods.iter().filter(|entry| good.versions.get(&entry.id).is_some_and(|wanted| *wanted != entry.version))
            .map(|entry| format!("{} {}", entry.name, good.versions.get(&entry.id).cloned().unwrap_or_default())).collect();
        Ok(missing)
    }).map(|(missing, mut notes)| {
        if !missing.is_empty() { notes.push(format!("Forge no longer has {}, so the newer version stays.", missing.join(", "))); }
        notes
    })
}

/// Core 3.4.0 (code check 15): starts the game through its script extender's loader.
pub fn loader_launch(game: &GameRef) -> Result<(), String> {
    let record = store::read(|db| db.games.get(&game.id).cloned())?.ok_or("Forge doesn't know this game yet")?;
    let path = loader_path(&record).ok_or("The script extender's loader isn't in the game's folder")?;
    std::process::Command::new(&path).current_dir(path.parent().unwrap_or(Path::new(&record.dir))).spawn().map_err(|error| error.to_string())?;
    crate::log::info(&format!("[core:forge] started {} through {}", record.name, path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default()));
    Ok(())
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
