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
    /// The RetroArch core its emulator is set to, as its file is named ("snes9x_libretro"), 3.3.0.
    pub core: Option<String>,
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
        core: (profile.preset == "retroarch").then(|| profile.arguments.iter().find_map(|arg| core_of(arg))).flatten(),
    })
}

/// Pure: the core an argument names (`cores\snes9x_libretro.dll`, alone or right after `-L`), as its file is named.
fn core_of(argument: &str) -> Option<String> {
    let file = argument.rsplit(['/', '\\', '=']).next()?.to_ascii_lowercase();
    file.strip_suffix(".dll").filter(|name| name.ends_with("_libretro")).map(str::to_owned)
}

/// Core 3.3.0: every emulator set up with the folders its games are in, for a restore point.
pub(crate) fn places(settings: &crate::store::Settings) -> Vec<crate::eternal::backup::EmulatorPlace> {
    settings.aster.as_ref().and_then(|aster| aster.get("emulatorProfiles")).and_then(serde_json::Value::as_array).into_iter().flatten()
        .filter_map(|profile| {
            let text = |key: &str| profile.get(key).and_then(serde_json::Value::as_str).filter(|value| !value.is_empty()).map(str::to_owned);
            Some(crate::eternal::backup::EmulatorPlace { preset: text("preset")?, executable: text("executable")?, folders: text("folder").into_iter().collect() })
        }).collect()
}

/// Every emulator set up, as (profile id, preset, executable): for the restore point before the first sync and the
/// emulator version rows.
pub(crate) fn emulators(settings: &crate::store::Settings) -> Vec<(String, String, String)> {
    saved_profiles(settings).into_iter().filter(|profile| !profile.executable.is_empty())
        .map(|profile| (profile.id.clone(), profile.preset.clone(), profile.executable.clone())).collect()
}
