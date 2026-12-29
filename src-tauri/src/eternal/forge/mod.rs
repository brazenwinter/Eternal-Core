//! Forge, Core Mark II's mod manager (spec "Forge", boards M2ForgeGame, M2ForgeMods, M2Fomod, M2ForgeRom). It lives
//! on each game's page (the Forge tile) with no home of its own; downloads and waiting updates show in Activities
//! and its storage joins the Health page. Commands below are on the `eternal` plugin (listed in eternal/mod.rs and
//! build_support.rs) and called as `plugin:eternal|forge_*`.
//!
//! The parts: store (records, written the safe way), places (where things go), rules and layout (where a mod's
//! files go), fomod (a mod's own installer), deploy (staging and links), loadorder (plugins and LOOT), anticheat
//! (the lock), saves (copies before changes), session (before Play, last known good), jobs (downloads and installs),
//! sources (Nexus Mods, Thunderstore, GameBanana, GitHub), nexus (the page window and nxm links), phone (the QR page
//! on the home network), rom and rompatch (ROM games), storage (the Health row) and legacy (Forge Legacy's list).

pub mod anticheat;
mod anticheat_list;
pub mod archive;
pub mod deploy;
pub mod fomod;
pub mod game;
pub mod jobs;
pub mod layout;
pub mod legacy;
pub mod loadorder;
pub mod nexus;
pub mod phone;
pub mod places;
pub mod rom;
pub mod rompatch;
pub mod rules;
pub mod running;
pub mod saves;
pub mod session;
pub mod sources;
pub mod storage;
pub mod store;

use game::GameRef;
use serde::Serialize;
use std::collections::HashMap;
use tauri::AppHandle;

async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|error| error.to_string())?
}

/// The file Aster's launcher starts for an emulated game (Play patched, Riivolution). One `Core:` line in emulators.rs.
pub fn rom_for_launch(game_id: &str, rom: &str) -> String { rom::for_launch(game_id, rom) }

/// A second start of Core carrying an nxm link. One `Core:` line in lib.rs's single-instance handler.
pub fn nxm_from_args(args: &[String]) -> bool { nexus::from_args(args) }

/// A copy of Forge's records for a settings restore point (backup.rs).
pub fn copy_records_into(dir: &std::path::Path) { store::copy_into(dir) }

#[tauri::command]
pub async fn forge_overview() -> Result<Vec<game::Summary>, String> {
    blocking(|| store::read(|db| db.games.values().map(game::summary).collect())).await
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Tile { pub summary: Option<game::Summary>, pub anti_cheat: bool, pub product: Option<String> }

/// What the Forge tile shows for one game (no record is made just by looking).
#[tauri::command]
pub async fn forge_tile(game: GameRef) -> Result<Tile, String> {
    blocking(move || {
        let summary = store::read(|db| db.games.get(&game.id).map(game::summary))?;
        let verdict = match (game.kind.as_str(), game.folder()) {
            ("rom", _) | (_, None) => anticheat::Verdict::default(),
            (_, Some(folder)) => anticheat::check(game.appid, &folder),
        };
        Ok(Tile { summary, anti_cheat: verdict.protected, product: verdict.product })
    }).await
}

#[tauri::command]
pub async fn forge_game(game: GameRef) -> Result<game::GameView, String> {
    blocking(move || {
        let existing = store::read(|db| db.games.get(&game.id).cloned())?;
        let record = match existing {
            Some(record) => record,
            None => { let mut scratch = store::Db::default(); game::ensure(&mut scratch, &game)? }
        };
        let running = game::is_running(&record, game.running);
        Ok(game::view(&record, running))
    }).await
}

#[tauri::command]
pub async fn forge_set_enabled(game: GameRef, mod_id: String, on: bool) -> Result<Vec<String>, String> {
    blocking(move || game::set_enabled(&game, &mod_id, on)).await
}

#[tauri::command]
pub async fn forge_order(game: GameRef, order: Vec<String>) -> Result<Vec<String>, String> {
    blocking(move || game::set_order(&game, &order)).await
}

/// The plugin list as the player arranged it, or (sort) sorted with LOOT's masterlist.
#[tauri::command]
pub async fn forge_plugins(game: GameRef, plugins: Vec<store::Plugin>, sort: bool) -> Result<Vec<String>, String> {
    let masterlist = if sort {
        match rules::curated(game.appid).and_then(|c| c.loot) { Some(repo) => loadorder::masterlist(repo).await, None => None }
    } else { None };
    let plugins = if sort { Vec::new() } else { plugins };
    blocking(move || game::set_plugins(&game, plugins, masterlist)).await
}

#[tauri::command]
pub async fn forge_swap(game: GameRef, rel: String, winner: String) -> Result<Vec<String>, String> {
    blocking(move || game::swap_winner(&game, &rel, &winner)).await
}

#[tauri::command]
pub async fn forge_profile(game: GameRef, action: String, name: String, new_name: Option<String>) -> Result<Vec<String>, String> {
    blocking(move || game::profile(&game, &action, &name, new_name.as_deref().unwrap_or(""))).await
}

#[tauri::command]
pub async fn forge_next_profile(game: GameRef) -> Result<String, String> {
    blocking(move || game::next_profile(&game).map(|(name, _)| name)).await
}

#[tauri::command]
pub async fn forge_remove(game: GameRef, mod_id: String) -> Result<Vec<String>, String> {
    blocking(move || game::remove(&game, &mod_id)).await
}

#[tauri::command]
pub async fn forge_browse(game: GameRef, query: String, source: Option<String>, page: Option<u32>) -> Result<sources::BrowseAnswer, String> {
    let known = store::read(|db| db.games.get(&game.id).and_then(|record| record.domain.clone())).ok().flatten();
    let info = sources::GameInfo { appid: game.appid, name: &game.name, domain: known.as_deref(), rom: game.kind == "rom" };
    let query: String = query.chars().filter(|ch| !ch.is_control()).take(100).collect();
    Ok(sources::browse(&info, &query, source.as_deref(), page.unwrap_or(1)).await)
}

#[tauri::command]
pub async fn forge_install(request: jobs::Request) -> Result<String, String> { jobs::start(request) }

#[tauri::command]
pub async fn forge_install_framework(game: GameRef, id: String) -> Result<String, String> {
    let curated = rules::curated(game.appid).ok_or("Forge has no framework for this game")?;
    let fw = curated.frameworks.iter().find(|fw| fw.id == id).ok_or("Forge has no such framework for this game")?;
    jobs::start(jobs::Request { game, source: "framework".into(), id: fw.id.into(), name: fw.name.into(), category: "Framework".into(),
        domain: Some(curated.domain.into()), ..Default::default() })
}

#[tauri::command]
pub async fn forge_jobs() -> Vec<jobs::Job> { jobs::jobs() }

#[tauri::command]
pub async fn forge_job_cancel(id: String) { jobs::cancel(&id) }

#[tauri::command]
pub async fn forge_jobs_clear() { jobs::clear_finished() }

#[tauri::command]
pub async fn forge_fomod_finish(id: String, picks: Vec<fomod::Pick>) -> Result<(), String> { jobs::fomod_finish(&id, picks) }

/// Opens the Nexus page a free account's download waits on, in Core's window.
#[tauri::command]
pub async fn forge_nexus_open(app: AppHandle, id: String) -> Result<(), String> {
    let page = jobs::waiting_page(&id).ok_or("That download isn't waiting for Nexus Mods")?;
    nexus::open(&app, &page)
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct NexusStatus { pub key: bool, pub premium: Option<bool>, pub name: Option<String> }

#[tauri::command]
pub async fn forge_nexus_status(check: Option<bool>) -> Result<NexusStatus, String> {
    let key = sources::nexus_key().is_some();
    if key && check == Some(true) {
        if let Ok((premium, name)) = sources::nexus_validate().await {
            let _guard = game::ops();
            let _ = store::change(|db| { db.nexus_premium = Some(premium); db.nexus_name = Some(name).filter(|n| !n.is_empty()); Ok(()) });
        }
    }
    let (premium, name) = store::read(|db| (db.nexus_premium, db.nexus_name.clone())).unwrap_or((None, None));
    Ok(NexusStatus { key, premium: premium.filter(|_| key), name: name.filter(|_| key) })
}

#[tauri::command]
pub async fn forge_requirements(game: GameRef, mod_id: u64) -> Result<Vec<(u64, String)>, String> {
    let domain = sources::nexus_domain(game.appid, &game.name, None).await.ok_or("Nexus Mods doesn't know this game")?;
    Ok(sources::nexus_requirements(&domain, mod_id).await)
}

#[tauri::command]
pub async fn forge_check_updates() -> HashMap<String, usize> { jobs::check_updates().await }

#[tauri::command]
pub async fn forge_update(game: GameRef, mod_id: String) -> Result<String, String> { jobs::update_mod(&game, &mod_id) }

#[tauri::command]
pub async fn forge_saves(game: GameRef) -> Vec<saves::Copy> { saves::list(&game.id) }

#[tauri::command]
pub async fn forge_save_now(game: GameRef) -> Result<Option<saves::Copy>, String> {
    saves::refresh_manifest().await;
    blocking(move || {
        let folder = game.folder().ok_or("Forge needs the game installed on this PC first")?;
        saves::take_checked(&game.id, game.appid, &game.name, &folder, "kept by hand") // Core 3.4.0 (code check 5): a failed copy is said
    }).await
}

#[tauri::command]
pub async fn forge_save_restore(game: GameRef, id: String) -> Result<usize, String> {
    blocking(move || {
        let folder = game.folder().ok_or("Forge needs the game installed on this PC first")?;
        if game::is_running(&store::GameRec { kind: "pc".into(), dir: folder.to_string_lossy().into_owned(), ..Default::default() }, game.running) {
            return Err("Close the game first; Forge never changes files while it runs.".into());
        }
        saves::restore(&game.id, game.appid, &game.name, &folder, &id)
    }).await
}

#[tauri::command]
pub async fn forge_before_play(game: GameRef) -> Result<session::BeforePlay, String> {
    blocking(move || session::before_play(&game)).await
}

/// start | end. `seconds` and `normal` with end.
#[tauri::command]
pub async fn forge_session(game_id: String, event: String, seconds: Option<u64>, normal: Option<bool>) -> Result<session::Ended, String> {
    blocking(move || {
        if event == "start" { session::started(&game_id); return Ok(session::Ended::default()); }
        session::ended(&game_id, seconds.unwrap_or(0), normal.unwrap_or(true))
    }).await
}

#[tauri::command]
pub async fn forge_last_good(game: GameRef) -> Result<Vec<String>, String> { blocking(move || session::restore_last_good(&game)).await }

#[tauri::command]
pub async fn forge_offline_launch(game: GameRef) -> Result<(), String> { blocking(move || session::offline_launch(&game)).await }

/// Core 3.4.0 (code check X11): a game whose mods Forge has placed (or whose files it keeps in `_originals`) isn't moved
/// to another folder: the copy would take the mods' links as plain files and leave the originals behind on the old
/// drive, and the old folder is deleted after. Switching the game to Vanilla first puts its own files back.
pub fn move_refusal(game_id: &str) -> Option<String> {
    let modded = store::read(|db| db.games.get(game_id).is_some_and(|game| game.kind == "pc" && (!game.placed.is_empty() || !game.originals.is_empty()))).unwrap_or(false);
    modded.then(|| "Forge has mods placed in this game. Switch it to Vanilla in Forge first, then move it.".to_owned())
}

/// Core 3.4.0 (code check 15): starts a Bethesda game through its script extender's loader.
#[tauri::command]
pub async fn forge_loader_launch(game: GameRef) -> Result<(), String> { blocking(move || session::loader_launch(&game)).await }

#[tauri::command]
pub async fn forge_storage() -> storage::Space { blocking(|| Ok(storage::space())).await.unwrap_or_default() }

#[tauri::command]
pub async fn forge_free(items: Vec<storage::Spare>) -> Result<u64, String> { blocking(move || storage::free(&items)).await }

#[tauri::command]
pub async fn forge_phone_start(kind: String, game: Option<GameRef>) -> Result<String, String> { phone::start(&kind, game).await }

#[tauri::command]
pub async fn forge_phone_status() -> phone::Phone { phone::status() }

#[tauri::command]
pub async fn forge_phone_stop() { phone::stop() }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LegacyState { pub found: bool, pub done: bool }

#[tauri::command]
pub async fn forge_legacy() -> LegacyState {
    let done = store::read(|db| db.legacy_done).unwrap_or(false);
    LegacyState { found: legacy::find().is_some(), done }
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct LegacyResult { pub games: usize, pub mods: usize, pub unmatched: Vec<String>, pub leftovers: Vec<legacy::Leftover> }

/// After the on-screen yes, or "Bring over Forge Legacy's mods again" in Settings: reads Forge Legacy's list of placed
/// mods (only that) and brings it over. Core 3.0.0: the games it couldn't match come back with their mod counts, for
/// the "pick the game" sheet.
#[tauri::command]
pub async fn forge_legacy_import(library: Vec<legacy::LibraryGame>) -> Result<LegacyResult, String> {
    blocking(move || legacy::import(&library).map(|done| LegacyResult {
        games: done.games, mods: done.mods, unmatched: done.leftovers.iter().map(|left| left.domain.clone()).collect(), leftovers: done.leftovers,
    })).await
}

/// Core 3.0.0 (R3): the game he picked for one of Forge Legacy's games Core couldn't match. Returns the mods taken.
#[tauri::command]
pub async fn forge_legacy_assign(domain: String, game: legacy::LibraryGame) -> Result<usize, String> {
    if domain.is_empty() || domain.len() > 120 { return Err("That game isn't in Forge Legacy's list".into()); }
    blocking(move || legacy::assign(&domain, &game)).await
}

#[tauri::command]
pub async fn forge_legacy_skip() -> Result<(), String> {
    blocking(|| { let _guard = game::ops(); store::change(|db| { db.legacy_done = true; Ok(()) }) }).await
}

/// Play patched or Play original, for a ROM with a patched copy.
#[tauri::command]
pub async fn forge_rom_choice(game: GameRef, choice: String) -> Result<(), String> {
    if choice != "patched" && choice != "original" { return Err("Unknown".into()); }
    blocking(move || {
        let _guard = game::ops();
        store::change(|db| { if let Some(record) = db.games.get_mut(&game.id) { record.rom_choice = Some(choice); } Ok(()) })
    }).await
}
