//! Saturn games Mednafen cannot open. It reads .cue, .ccd, .toc and .m3u discs, never .chd, so those games
//! start in RetroArch's Beetle Saturn. They are imported like every other Saturn game and then moved here:
//! same id, hours, pictures and choices, only the program changes.

use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};

use super::{descriptor_refs, extension, game_emulation_platform, game_profile, has_retroarch_core, saved_profiles, Profile};
use crate::store::{AppState, CustomGame, Settings, UserData};

/// The one profile these games share. It has no folder: new files are still found through Mednafen's, and
/// two profiles on one folder would leave the refresh unable to choose.
pub(super) const PROFILE: &str = "aster-saturn-chd";
static SETTLING: AtomicBool = AtomicBool::new(false);
static FAILED: AtomicBool = AtomicBool::new(false);
/// Core 4.0.0: RetroArch or its Saturn core isn't on this PC, and Core doesn't fetch it by itself.
static NEEDS_RETROARCH: AtomicBool = AtomicBool::new(false);
static AGAIN: tokio::sync::Notify = tokio::sync::Notify::const_new();

/// A .chd disc, or a playlist that names one.
fn compressed(rom: &Path) -> bool {
    match extension(rom).as_str() {
        "chd" => true,
        "m3u" => rom.parent().and_then(|folder| folder.canonicalize().ok()).zip(rom.file_name())
            .and_then(|(folder, name)| descriptor_refs(&folder.join(name), &folder))
            .is_some_and(|discs| discs.iter().any(|disc| extension(Path::new(disc)) == "chd")),
        _ => false,
    }
}

fn needs_core(game: &CustomGame, profiles: &[Profile], settings: &Settings) -> bool {
    let Some(rom) = game.rom_path.as_deref().filter(|_| game.id.starts_with("emu-")) else { return false };
    match game_profile(game, profiles) {
        // Mednafen also plays PlayStation discs, .chd included.
        Some(profile) => profile.preset == "mednafen"
            && game_emulation_platform(game, settings).is_none_or(|console| console == "saturn")
            && compressed(Path::new(rom)),
        // An old settings form saved over the profile: the game asks for it again.
        None => game.emulator_profile.as_deref() == Some(PROFILE),
    }
}

/// The disk is read with nothing locked: the drive can be asleep.
fn waiting(app: &AppHandle) -> Vec<String> {
    let (games, profiles, settings) = {
        let state = app.state::<AppState>();
        let user = state.user.lock().unwrap();
        (user.custom.clone(), saved_profiles(&user.settings), user.settings.clone())
    };
    games.iter().filter(|game| needs_core(game, &profiles, &settings)).map(|game| game.id.clone()).collect()
}

fn assign(user: &mut UserData, ids: &[String], program: &str, core: &str) -> Result<(), String> {
    let before = saved_profiles(&user.settings);
    if !before.iter().any(|profile| profile.id == PROFILE && has_retroarch_core(profile, "saturn")) {
        let list = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut()
            .and_then(|aster| aster.entry("emulatorProfiles").or_insert_with(|| json!([])).as_array_mut())
            .ok_or("the emulator list cannot be read")?;
        list.retain(|entry| entry.get("id").and_then(Value::as_str) != Some(PROFILE));
        list.push(json!({ "id": PROFILE, "name": "RetroArch", "preset": "retroarch", "platform": "saturn",
            "executable": program, "arguments": ["-L", core, "{rom}"], "extensions": ["chd", "m3u"],
            "kind": "files", "autoSystemFiles": true }));
    }
    let profile = saved_profiles(&user.settings).into_iter().find(|profile| profile.id == PROFILE)
        .ok_or("the Saturn profile cannot be read")?;
    for game in user.custom.iter_mut().filter(|game| ids.contains(&game.id)) {
        // The player gave it another emulator in the meantime.
        if game_profile(game, &before).is_some_and(|old| old.preset != "mednafen") { continue; }
        let Some(rom) = game.rom_path.clone() else { continue };
        game.path = crate::library::real_path(&profile.executable);
        game.args = profile.launch_arguments(Path::new(&rom));
        game.emulator_profile = Some(PROFILE.into());
    }
    Ok(())
}

fn move_games(app: &AppHandle) -> Result<(), String> {
    let ids = waiting(app);
    if ids.is_empty() { return Ok(()); }
    let root = crate::emulator_portable::directory().join("retroarch");
    let program = root.join("retroarch.exe");
    let core = crate::emulator_portable::retroarch_cores(&root).remove("saturn").filter(|_| program.is_file())
        .ok_or("RetroArch has no Saturn core")?;
    let state = app.state::<AppState>();
    let mut cache = state.cache.lock().unwrap();
    let mut user = state.user.lock().unwrap();
    let before = (user.settings.clone(), user.custom.clone());
    let saved = assign(&mut user, &ids, &crate::library::real_path(&program.to_string_lossy()), &core)
        .and_then(|()| state.save_user_checked(&user));
    if let Err(error) = saved {
        (user.settings, user.custom) = before;
        return Err(error);
    }
    cache.library.retain(|game| !(game.source == "custom" && ids.contains(&game.source_id)));
    cache.library.extend(user.custom.iter().filter(|game| ids.contains(&game.id)).map(crate::library::custom_game));
    cache.library.sort_by_key(|game| crate::library::sort_key(&game.name));
    state.save_cache(&cache);
    drop(user);
    drop(cache);
    crate::log::info(&format!("saturn: {} games Mednafen cannot open now start in RetroArch", ids.len()));
    let _ = app.emit_to("main", "aster:emulated-games-moved", ids.len());
    Ok(())
}

/// False when trying again would not help.
async fn prepare(app: &AppHandle) -> Result<bool, String> {
    let root = crate::emulator_portable::directory().join("retroarch");
    if !root.join("retroarch.exe").is_file() || !crate::emulator_portable::retroarch_cores(&root).contains_key("saturn") {
        // Core 4.0.0: nothing is downloaded without asking (eternal/aster_guards.rs `SATURN_RETROARCH_BY_ITSELF`).
        if !crate::eternal::aster_guards::SATURN_RETROARCH_BY_ITSELF {
            if !NEEDS_RETROARCH.swap(true, Ordering::AcqRel) {
                crate::log::info("[core:emu] saturn: .chd games wait for RetroArch's Saturn core; Core doesn't download it without asking");
            }
            return Ok(false);
        }
        let package = crate::emulator_portable::package("retroarch").ok_or("no RetroArch package")?;
        crate::emulator_portable::install_in_background(app, package).await?;
        if !crate::emulator_portable::retroarch_cores(&root).contains_key("saturn") {
            // Something on this PC took it away: downloading it again now would not help.
            crate::log::warn("saturn: the core is not there after the installation");
            FAILED.store(true, Ordering::Release);
            return Ok(false);
        }
    }
    let moving = app.clone();
    tauri::async_runtime::spawn_blocking(move || move_games(&moving)).await.map_err(|_| "the move did not finish")??;
    let _ = crate::bios_folder::bios_folder_sweep(app.clone(), Some(vec![PROFILE.into()])).await;
    Ok(true)
}

pub(super) fn settle(app: AppHandle) {
    if SETTLING.swap(true, Ordering::AcqRel) { AGAIN.notify_one(); return; }
    tauri::async_runtime::spawn(async move {
        for wait in [60u64, 300, 900, 1800, 3600, 7200] {
            let looking = app.clone();
            let ids = tauri::async_runtime::spawn_blocking(move || waiting(&looking)).await.unwrap_or_default();
            if ids.is_empty() { break; }
            FAILED.store(false, Ordering::Release);
            let error = match prepare(&app).await {
                // Games imported meanwhile are looked for once more.
                Ok(true) => continue,
                Ok(false) => break,
                Err(error) => error,
            };
            FAILED.store(true, Ordering::Release);
            crate::log::warn(&format!("saturn: .chd games wait for RetroArch, next try in {wait} s ({error})"));
            tokio::select! { _ = tokio::time::sleep(Duration::from_secs(wait)) => {}, _ = AGAIN.notified() => {} }
        }
        SETTLING.store(false, Ordering::Release);
    });
}

pub(crate) fn start(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        // After the library, the window and the store have come up.
        tokio::time::sleep(Duration::from_secs(25)).await;
        settle(app);
    });
}

/// A game not moved yet: moved now when the core is here, otherwise the player is told what is missing.
pub(super) fn before_launch(app: &AppHandle, id: &str) -> Result<(), String> {
    let (game, profiles, settings) = {
        let state = app.state::<AppState>();
        let user = state.user.lock().unwrap();
        (user.custom.iter().find(|game| game.id == id).cloned(), saved_profiles(&user.settings), user.settings.clone())
    };
    if !game.is_some_and(|game| needs_core(&game, &profiles, &settings)) || move_games(app).is_ok() { return Ok(()); }
    let failed = FAILED.load(Ordering::Acquire);
    // Core 4.0.0: he installs RetroArch himself; Core never starts the download from a launch.
    if !crate::eternal::aster_guards::SATURN_RETROARCH_BY_ITSELF {
        let root = crate::emulator_portable::directory().join("retroarch");
        if !root.join("retroarch.exe").is_file() || !crate::emulator_portable::retroarch_cores(&root).contains_key("saturn") {
            crate::log::info(&format!("[core:emu] saturn: {id} needs RetroArch's Saturn core, which isn't installed"));
            return Err("This Saturn game plays in RetroArch. Install RetroArch in Settings › Emulation, then start it again.".into());
        }
    }
    settle(app.clone());
    Err(if failed { "This emulator needs an additional file for this console." }
        else { "An emulator installation is already in progress" }.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn user(folder: &Path) -> UserData {
        let game = |id: &str, rom: &str, profile: &str| CustomGame { id: id.into(), name: id.into(), path: String::new(), args: Vec::new(),
            rom_path: Some(folder.join(rom).to_string_lossy().into_owned()), emulator_profile: Some(profile.into()), target: None };
        let mut user = UserData { custom: vec![game("emu-chd", "a.chd", "saturn"), game("emu-cue", "b.cue", "saturn"),
            game("emu-list", "c.m3u", "saturn"), game("emu-cues", "d.m3u", "saturn"), game("emu-ps1", "a.chd", "ps1")], ..Default::default() };
        user.settings.aster = Some(json!({ "emulatorProfiles": [
            { "id": "saturn", "name": "Mednafen", "preset": "mednafen", "platform": "saturn", "executable": "", "arguments": ["{rom}"], "extensions": ["cue"], "kind": "files" },
            { "id": "ps1", "name": "DuckStation", "preset": "duckstation", "platform": "ps1", "executable": "", "arguments": ["{rom}"], "extensions": ["chd"], "kind": "files" }] }));
        user
    }

    #[test]
    fn only_the_saturn_games_mednafen_cannot_open_move_and_only_once() {
        let folder = std::env::temp_dir().join(format!("aster-saturn-{}", std::process::id()));
        std::fs::create_dir_all(&folder).unwrap();
        for (name, text) in [("a.chd", "x"), ("b.cue", "FILE \"b.bin\" BINARY"), ("b.bin", "x"), ("c.m3u", "a.chd"), ("d.m3u", "b.cue")] {
            std::fs::write(folder.join(name), text).unwrap();
        }
        let mut user = user(&folder);
        let wanted = |user: &UserData| { let profiles = saved_profiles(&user.settings);
            user.custom.iter().filter(|game| needs_core(game, &profiles, &user.settings)).map(|game| game.id.clone()).collect::<Vec<_>>() };
        let ids = wanted(&user);
        assert_eq!(ids, ["emu-chd", "emu-list"]);
        let core = r"C:\cores\mednafen_saturn_libretro.dll";
        for _ in 0..2 { assign(&mut user, &ids, r"C:\retroarch.exe", core).unwrap(); }
        assert!(wanted(&user).is_empty());
        let profiles = saved_profiles(&user.settings);
        assert_eq!(profiles.iter().filter(|profile| profile.id == PROFILE).count(), 1);
        let by = |id: &str| user.custom.iter().find(|game| game.id == id).unwrap();
        assert_eq!(by("emu-chd").args[..2], ["-L".to_owned(), core.to_owned()]);
        assert_eq!((by("emu-cue").emulator_profile.as_deref(), by("emu-ps1").emulator_profile.as_deref()), (Some("saturn"), Some("ps1")));
        std::fs::remove_dir_all(&folder).unwrap();
    }
}
