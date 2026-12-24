//! Core 3.1.0 (emulation item 1): which ROM and which emulator a library game plays with, for save syncing
//! (src/eternal/saves/). Declared inside emulators.rs (one `#[path]` line, a Core hotspot, as romm_target.rs is) so it
//! can ask the launcher's own private matching (`game_profile`, `saved_profiles`) instead of guessing it again.

use super::*;

/// A game Core may sync: its title, ROM, console, and the emulator that plays it.
pub(crate) struct Played {
    pub title: String,
    pub rom: PathBuf,
    pub platform: Option<String>,
    pub preset: String,
    pub executable: PathBuf,
}

/// The emulated game behind a library id ("custom:emu-…"), as the launcher would start it.
pub(crate) fn played(user: &crate::store::UserData, id: &str) -> Option<Played> {
    let game = emulated_title(user, id)?;
    let profiles = saved_profiles(&user.settings);
    let profile = game_profile(game, &profiles)?;
    Some(Played {
        title: game.name.clone(),
        rom: PathBuf::from(game.rom_path.as_ref()?),
        platform: game_emulation_platform(game, &user.settings).map(str::to_owned),
        preset: profile.preset.clone(),
        executable: PathBuf::from(crate::library::real_path(&profile.executable)),
    })
}

/// Every emulator set up, as (profile id, preset, executable): for the restore point before the first sync and the
/// emulator version rows.
pub(crate) fn emulators(settings: &crate::store::Settings) -> Vec<(String, String, String)> {
    saved_profiles(settings).into_iter().filter(|profile| !profile.executable.is_empty())
        .map(|profile| (profile.id.clone(), profile.preset.clone(), profile.executable.clone())).collect()
}
