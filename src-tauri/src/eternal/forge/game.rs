//! One game in Forge: its record made or refreshed from the game page, what the Forge page shows, and the changes
//! made there (on or off, order, profiles, clash winners, plugins). Nothing touches the game folder while the game
//! runs: the change is kept and placed when it closes.

use super::anticheat::{self, Verdict};
use super::deploy;
use super::places;
use super::rules;
use super::saves;
use super::store::{self, GameRec, Profile, MODDED, OFFLINE, VANILLA};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// One Forge change at a time (records and files together).
pub static OPS: Mutex<()> = Mutex::new(());
pub fn ops() -> std::sync::MutexGuard<'static, ()> { OPS.lock().unwrap_or_else(|error| error.into_inner()) }

/// The game as the game page knows it.
#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct GameRef {
    pub id: String,
    pub name: String,
    /// The game's folder (PC games).
    pub dir: Option<String>,
    pub appid: Option<u32>,
    /// pc | rom
    pub kind: String,
    pub rom: Option<String>,
    pub platform: Option<String>,
    /// The game page says it's running.
    pub running: bool,
}

impl GameRef {
    pub fn folder(&self) -> Option<PathBuf> {
        if self.kind == "rom" { return self.rom.as_deref().and_then(|rom| Path::new(rom).parent().map(Path::to_path_buf)); }
        self.dir.as_deref().filter(|dir| !dir.trim().is_empty()).map(PathBuf::from)
    }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ModView {
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub category: String,
    pub source: String,
    pub kind: String,
    pub place: String,
    pub on: bool,
    pub clashes: usize,
    pub update: Option<String>,
    pub previous: Option<String>,
    pub warning: Option<String>,
    pub size: u64,
    pub files: usize,
    pub legacy: bool,
    pub page: Option<String>,
    pub patch: Option<store::RomPatch>,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct ProfileView { pub name: String, pub mods: usize, pub offline: bool }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct FrameworkView { pub id: String, pub name: String, pub installed: bool, pub from: String }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct GameView {
    pub id: String,
    pub name: String,
    pub kind: String,
    pub found: bool,
    pub engine: String,
    pub mods_dir: String,
    pub anti_cheat: Verdict,
    pub profiles: Vec<ProfileView>,
    pub active: String,
    pub mods: Vec<ModView>,
    pub clashes: Vec<deploy::Clash>,
    pub bethesda: bool,
    pub plugins: Vec<store::Plugin>,
    pub frameworks: Vec<FrameworkView>,
    pub last_good: Option<i64>,
    pub changed_since_good: bool,
    pub waiting: bool,
    pub running: bool,
    pub saves: Vec<saves::Copy>,
    pub save_places: usize,
    pub rom_choice: Option<String>,
    pub rom_patched: Option<String>,
    pub domain: Option<String>,
    pub thunderstore: bool,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Summary {
    pub id: String,
    pub mods_on: usize,
    pub total: usize,
    pub updates: usize,
    pub anti_cheat: bool,
    pub profile: String,
    pub last_good: Option<i64>,
    pub waiting: bool,
    pub patched: bool,
    pub patched_copy: bool,
}

pub fn summary(game: &GameRec) -> Summary {
    let on = game.enabled();
    Summary {
        id: game.id.clone(),
        mods_on: game.mods.iter().filter(|entry| on.contains(&entry.id)).count(),
        total: game.mods.len(),
        updates: game.mods.iter().filter(|entry| entry.update.is_some()).count(),
        anti_cheat: false,
        profile: game.active.clone(),
        last_good: game.last_good.as_ref().map(|good| good.at),
        waiting: game.waiting,
        patched: game.rom_patched.is_some() && game.rom_choice.as_deref() != Some("original"),
        patched_copy: game.rom_patched.is_some(),
    }
}

fn engine_name(engine: rules::Engine) -> &'static str {
    match engine {
        rules::Engine::Bethesda => "bethesda", rules::Engine::RedEngine => "redengine", rules::Engine::BepInEx => "bepinex",
        rules::Engine::Unreal => "unreal", rules::Engine::Folder => "folder", rules::Engine::Root => "root",
    }
}

/// The record for a game, made from the game page's facts the first time.
pub fn ensure(db: &mut store::Db, game: &GameRef) -> Result<GameRec, String> {
    let folder = game.folder().ok_or("Forge needs the game installed on this PC first")?;
    let verdict = if game.kind == "rom" { Verdict::default() } else { anticheat::check(game.appid, &folder) };
    let entry = db.games.entry(game.id.clone()).or_insert_with(|| GameRec { id: game.id.clone(), ..Default::default() });
    entry.name = if game.name.trim().is_empty() { entry.name.clone() } else { game.name.clone() };
    entry.dir = folder.to_string_lossy().into_owned();
    if game.appid.is_some() { entry.appid = game.appid; }
    entry.kind = if game.kind == "rom" { "rom".into() } else { "pc".into() };
    if game.rom.is_some() { entry.rom = game.rom.clone(); }
    if game.platform.is_some() { entry.platform = game.platform.clone(); }
    entry.ensure_profiles(verdict.protected);
    if verdict.protected && verdict.official_offline && !entry.profiles.iter().any(|profile| profile.offline) {
        entry.profiles.push(Profile { name: OFFLINE.into(), enabled: Vec::new(), offline: true });
    }
    Ok(entry.clone())
}

pub fn view(game: &GameRec, running: bool) -> GameView {
    let folder = PathBuf::from(&game.dir);
    let verdict = if game.kind == "rom" { Verdict::default() } else { anticheat::check(game.appid, &folder) };
    let (engine, mods_dir) = if game.kind == "rom" { (rules::Engine::Root, String::new()) } else { rules::mods_dir(game.appid, &folder) };
    let clashes = deploy::clashes(game);
    let on = game.enabled();
    let curated = rules::curated(game.appid);
    let frameworks = curated.map(|c| c.frameworks.iter().map(|fw| FrameworkView {
        id: fw.id.into(), name: fw.name.into(), installed: places::join(&folder, fw.detect).exists(),
        from: match fw.from { rules::FrameworkFrom::Nexus(_) => "Nexus Mods".into(), rules::FrameworkFrom::GitHub(_) => "GitHub".into() },
    }).collect()).unwrap_or_default();
    let save_list = saves::list(&game.id);
    GameView {
        id: game.id.clone(), name: game.name.clone(), kind: game.kind.clone(), found: folder.is_dir(),
        engine: engine_name(engine).into(), mods_dir,
        anti_cheat: verdict,
        profiles: game.profiles.iter().map(|profile| ProfileView { name: profile.name.clone(), mods: profile.enabled.len(), offline: profile.offline }).collect(),
        active: game.active.clone(),
        mods: game.mods.iter().map(|entry| ModView {
            id: entry.id.clone(), name: entry.name.clone(), version: entry.version.clone(), author: entry.author.clone(), category: entry.category.clone(),
            source: entry.source.clone(), kind: entry.kind.clone(), place: entry.place.clone(), on: on.contains(&entry.id),
            clashes: clashes.iter().filter(|clash| clash.mods.contains(&entry.id)).count(),
            update: entry.update.clone(), previous: entry.previous.as_ref().map(|previous| previous.version.clone()), warning: entry.warning.clone(),
            size: entry.size, files: entry.files.len(), legacy: entry.legacy, page: entry.source_ref.page.clone(), patch: entry.patch.clone(),
        }).collect(),
        clashes,
        bethesda: engine == rules::Engine::Bethesda,
        // Plugins of mods that are off keep their place in the record (notes N0093, N1288) but aren't listed.
        plugins: { let on = super::loadorder::enabled_names(game); game.plugins.iter().filter(|plugin| on.contains(&plugin.name.to_lowercase())).cloned().collect() },
        frameworks,
        last_good: game.last_good.as_ref().map(|good| good.at),
        changed_since_good: game.changed_since_good,
        waiting: game.waiting,
        running,
        save_places: 0,
        saves: save_list,
        rom_choice: game.rom_choice.clone(),
        rom_patched: game.rom_patched.clone(),
        domain: game.domain.clone(),
        thunderstore: rules::thunderstore(game.appid).is_some(),
    }
}

pub fn is_running(game: &GameRec, page_says: bool) -> bool {
    page_says || (game.kind == "pc" && super::running::running_in(Path::new(&game.dir)))
}

/// Places the active profile now, or keeps the change for when the game closes. Copies the saves first.
pub fn place(game: &mut GameRec, running: bool, why: &str) -> Result<Vec<String>, String> {
    if running {
        game.waiting = true;
        return Ok(vec!["waiting".into()]);
    }
    let mut early = Vec::new();
    if game.kind == "pc" {
        // Core 3.4.0 (code check 5): a copy that failed is said, not taken for "no saves to copy".
        if let Err(error) = saves::take_checked(&game.id, game.appid, &game.name, Path::new(&game.dir), why) {
            crate::log::warn(&format!("[core:forge] {}: the save copy before placing failed: {error}", game.name));
            early.push(format!("Forge couldn't copy the saves first: {error}"));
        }
        if let Some(build) = deploy::steam_build(Path::new(&game.dir), game.appid) {
            // Core 3.4.0 (code check 11): the game updated since the mods were placed: its new files are kept as the
            // originals (verify) before anything is taken away, so an update's files never make way for old ones.
            if game.build.is_some() && game.build.as_deref() != Some(build.as_str()) {
                crate::log::info(&format!("[core:forge] {} updated since its mods were placed; checking them first", game.name));
                game.changed_since_good = true;
                deploy::verify(game)?;
            }
            game.build = Some(build);
        }
    }
    let mut notes = if game.kind == "rom" { super::rom::apply(game)? } else { deploy::apply(game)? };
    game.waiting = false;
    early.append(&mut notes);
    Ok(early)
}

/// Runs `change` on the game's record, then places the result. The records are written either way, matching disk.
pub fn change<T>(game: &GameRef, why: &str, change: impl FnOnce(&mut GameRec) -> Result<T, String>) -> Result<(T, Vec<String>), String> {
    let _guard = ops();
    let mut record = store::change(|db| ensure(db, game))?;
    let result = change(&mut record)?;
    let running = is_running(&record, game.running);
    let placed = place(&mut record, running, why);
    let saved = record.clone();
    store::change(|db| { db.games.insert(saved.id.clone(), saved); Ok(()) })?;
    Ok((result, placed?))
}

pub fn set_enabled(game: &GameRef, mod_id: &str, on: bool) -> Result<Vec<String>, String> {
    change(game, "a mod turned on or off", |record| {
        if record.active == VANILLA { return Err("Vanilla places nothing. Switch to Modded or another profile to turn mods on.".into()); }
        let entry = record.find(mod_id).cloned().ok_or("That mod isn't here any more")?;
        if on {
            let verdict = anticheat::check(record.appid, Path::new(&record.dir));
            let offline = record.profile().is_some_and(|profile| profile.offline);
            anticheat::allowed(&verdict, &entry.kind, offline)?;
        }
        let active = record.active.clone();
        let profile = record.profiles.iter_mut().find(|profile| profile.name == active).ok_or("No profile")?;
        profile.enabled.retain(|id| id != mod_id);
        if on { profile.enabled.push(mod_id.to_owned()); }
        record.changed_since_good = true;
        Ok(())
    }).map(|(_, notes)| notes)
}

/// The mod list in a new order (the clash order: lower wins).
pub fn set_order(game: &GameRef, order: &[String]) -> Result<Vec<String>, String> {
    change(game, "the mod order changed", |record| {
        let mut sorted = Vec::new();
        for id in order { if let Some(entry) = record.find(id).cloned() { sorted.push(entry); } }
        for entry in &record.mods { if !sorted.iter().any(|kept| kept.id == entry.id) { sorted.push(entry.clone()); } }
        record.mods = sorted;
        Ok(())
    }).map(|(_, notes)| notes)
}

pub fn set_plugins(game: &GameRef, plugins: Vec<store::Plugin>, sort_with: Option<String>) -> Result<Vec<String>, String> {
    change(game, "the plugin list changed", |record| {
        if let Some(masterlist) = sort_with { super::loadorder::sort(record, Some(&masterlist)); }
        else if !plugins.is_empty() {
            // The page lists only the enabled mods' plugins: the others keep their entries, after these.
            let mut merged = plugins;
            for kept in record.plugins.iter().filter(|old| !merged.iter().any(|new| new.name.eq_ignore_ascii_case(&old.name))).cloned().collect::<Vec<_>>() { merged.push(kept); }
            record.plugins = merged;
        }
        else { super::loadorder::sort(record, None); }
        Ok(())
    }).map(|(_, notes)| notes)
}

pub fn swap_winner(game: &GameRef, rel: &str, winner: &str) -> Result<Vec<String>, String> {
    change(game, "a clash changed hands", |record| {
        let key = places::key(rel);
        if record.find(winner).is_none_or(|entry| !entry.files.iter().any(|file| places::key(&file.rel) == key)) { return Err("That mod doesn't have this file".into()); }
        record.winners.insert(key, winner.to_owned());
        Ok(())
    }).map(|(_, notes)| notes)
}

/// add | rename | copy | switch | remove (never Modded or Vanilla).
pub fn profile(game: &GameRef, action: &str, name: &str, new_name: &str) -> Result<Vec<String>, String> {
    let clean = new_name.trim().chars().filter(|ch| !ch.is_control()).take(40).collect::<String>();
    change(game, "the profile changed", |record| {
        match action {
            "switch" => {
                if !record.profiles.iter().any(|profile| profile.name == name) { return Err("That profile isn't here".into()); }
                record.active = name.to_owned();
            }
            "add" | "copy" => {
                if clean.is_empty() || record.profiles.iter().any(|profile| profile.name.eq_ignore_ascii_case(&clean)) { return Err("Pick a name no other profile has".into()); }
                let enabled = if action == "copy" { record.profiles.iter().find(|profile| profile.name == name).map(|profile| profile.enabled.clone()).unwrap_or_default() } else { Vec::new() };
                let offline = action == "copy" && record.profiles.iter().any(|profile| profile.name == name && profile.offline);
                record.profiles.push(Profile { name: clean.clone(), enabled, offline });
                record.active = clean.clone();
            }
            "rename" => {
                // Core 3.5.0 (N1306): Modded is made again whenever it's missing, so it keeps its name too.
                if name == VANILLA || name == MODDED { return Err("Modded and Vanilla keep their names".into()); }
                if clean.is_empty() || record.profiles.iter().any(|profile| profile.name.eq_ignore_ascii_case(&clean)) { return Err("Pick a name no other profile has".into()); }
                let Some(profile) = record.profiles.iter_mut().find(|profile| profile.name == name) else { return Err("That profile isn't here".into()) };
                profile.name = clean.clone();
                if record.active == name { record.active = clean.clone(); }
                if let Some(good) = record.last_good.as_mut() { if good.profile == name { good.profile = clean.clone(); } }
            }
            "remove" => {
                if name == VANILLA || name == MODDED { return Err("Modded and Vanilla stay".into()); }
                record.profiles.retain(|profile| profile.name != name);
                if record.active == name { record.active = MODDED.into(); }
            }
            _ => return Err("Unknown".into()),
        }
        Ok(())
    }).map(|(_, notes)| notes)
}

/// The next profile, for a quick switch from Game options.
pub fn next_profile(game: &GameRef) -> Result<(String, Vec<String>), String> {
    let record = { let _guard = ops(); store::change(|db| ensure(db, game))? };
    let index = record.profiles.iter().position(|profile| profile.name == record.active).unwrap_or(0);
    let next = record.profiles.get((index + 1) % record.profiles.len().max(1)).map(|profile| profile.name.clone()).unwrap_or_else(|| MODDED.into());
    let notes = profile(game, "switch", &next, "")?;
    Ok((next, notes))
}

/// Removes a mod: off everywhere, its staged files to the Recycle Bin, its record gone.
pub fn remove(game: &GameRef, mod_id: &str) -> Result<Vec<String>, String> {
    let mut staged: Option<PathBuf> = None;
    store::allow_shrink();
    let result = change(game, "a mod removed", |record| {
        let entry = record.find(mod_id).cloned().ok_or("That mod isn't here any more")?;
        for profile in record.profiles.iter_mut() { profile.enabled.retain(|id| id != mod_id); }
        record.winners.retain(|_, winner| winner != mod_id);
        staged = Some(record.staging().join(&entry.staged));
        Ok(())
    });
    let notes = result.map(|(_, notes)| notes)?;
    if notes.iter().any(|note| note == "waiting") {
        // Core 3.4.0 (code check note N1267): finished once the game closes (place_waiting).
        let _guard = ops();
        store::change(|db| {
            if let Some(entry) = db.games.get_mut(&game.id).and_then(|record| record.mods.iter_mut().find(|entry| entry.id == mod_id)) { entry.removing = true; }
            Ok(())
        })?;
        return Ok(notes);
    }
    let _guard = ops();
    store::allow_shrink();
    store::change(|db| {
        if let Some(record) = db.games.get_mut(&game.id) { record.mods.retain(|entry| entry.id != mod_id); }
        Ok(())
    })?;
    if let Some(folder) = staged { let _ = places::to_recycle_bin(&[folder]); }
    Ok(notes)
}

/// After the game closes: anything kept waiting is placed now.
pub fn place_waiting(game_id: &str) -> Result<bool, String> {
    let _guard = ops();
    let Some(mut record) = store::read(|db| db.games.get(game_id).cloned())? else { return Ok(false) };
    if !record.waiting || is_running(&record, false) { return Ok(false); }
    // Core 3.4.0 (code check 2): the record is saved whatever placing did, as `change` does, so it always matches the
    // folder; the error comes after. `waiting` stays on when it failed, so the next close tries again.
    let placed = place(&mut record, false, "changes made while the game ran");
    let mut gone: Vec<PathBuf> = Vec::new();
    if placed.is_ok() {
        // Mods removed while the game ran go now (note N1267): off everywhere already, so nothing of theirs is placed.
        let staging = record.staging();
        let removing: Vec<String> = record.mods.iter().filter(|entry| entry.removing).map(|entry| entry.id.clone()).collect();
        for id in &removing {
            if record.placed.values().any(|placed| &placed.mod_id == id) { continue; }
            if let Some(entry) = record.find(id) { gone.push(staging.join(&entry.staged)); }
            record.mods.retain(|entry| &entry.id != id);
        }
        if !gone.is_empty() { store::allow_shrink(); }
    }
    store::change(|db| { db.games.insert(record.id.clone(), record); Ok(()) })?;
    placed?;
    if !gone.is_empty() { let _ = places::to_recycle_bin(&gone); }
    Ok(true)
}
