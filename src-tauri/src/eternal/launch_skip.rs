//! Core 1.4.0: "Skip launchers when possible" (Vonn's 1.3.0 tour, In game).
//!
//! Some games open a launcher that is only a menu (a Play button, news, a settings screen) before the game
//! itself. Where the launcher has its own switch to skip it, Core adds that switch to the game's launch, as a
//! launch option the player could type: on for every game by default (Settings › Library), with a switch per game
//! (Options › Game settings). Only games in this table are touched, and launchers that act as copy protection
//! (EA app, Ubisoft Connect, Rockstar, anti-cheat starters) are never in it: Core keeps hiding those behind the
//! launch animation instead. The switch is only added when the player's own launch options don't have it already.
//!
//! Core 2.0.0 (1.4.0 tour: "Settings to skip all launchers before game start if possible"): one setting skips every
//! launcher that can be skipped, and the table is wider. Where Steam's launch entry only starts a menu launcher with no
//! switch of its own (Bethesda's, Paradox's, Creative Assembly's, Private Division's), Core starts the game's own
//! program instead, checked game by game: the program must be in the game's folder where the table says, and Steam
//! must be running (the program still talks to Steam, with Steam's own SteamAppId in its environment so it doesn't
//! hand itself back to Steam's entry). Otherwise the game starts through Steam as before.
//!
//! Core 2.1.0 (2.0.0 tour: "a Settings to skip all launchers before game start if possible"): the one setting is now
//! "Skip launchers before the game starts (when possible)" and the table is wider again (Cities: Skylines, Crusader
//! Kings II, more of Creative Assembly's). The launchers a game needs to prove it's yours (EA, Ubisoft, Rockstar,
//! Battle.net, anti-cheat starters) are still never skipped: Warp keeps those under its cover until the game has
//! drawn (warp_launchers.rs, first_frame.rs).

use std::ffi::OsString;
use crate::model::Game;

/// Steam app id → the launcher's own skip switch.
const MENU_LAUNCHERS: [(u32, &str, &str); 3] = [
    // CD PROJEKT RED's REDprelauncher.
    (1_091_500, "--launcher-skip", "Cyberpunk 2077"),
    (292_030, "--launcher-skip", "The Witcher 3: Wild Hunt"),
    // Larian's launcher.
    (1_086_940, "--skip-launcher", "Baldur's Gate 3"),
];

/// Core 2.0.0: Steam app id → the game's own program, relative to its folder, where Steam's entry only opens a menu
/// launcher with no skip switch. Only games known to run straight from their program while Steam runs.
const DIRECT_PROGRAMS: [(u32, &str, &str); 22] = [
    // Bethesda's launchers (a Play button and the graphics settings).
    (377_160, "Fallout4.exe", "Fallout 4"),
    (489_830, "SkyrimSE.exe", "The Elder Scrolls V: Skyrim Special Edition"),
    (72_850, "TESV.exe", "The Elder Scrolls V: Skyrim"),
    (22_380, "FalloutNV.exe", "Fallout: New Vegas"),
    (22_300, "Fallout3.exe", "Fallout 3"),
    (22_370, "Fallout3.exe", "Fallout 3: Game of the Year Edition"),
    (22_330, "Oblivion.exe", "The Elder Scrolls IV: Oblivion"),
    (22_320, "Morrowind.exe", "The Elder Scrolls III: Morrowind"),
    // Paradox's launcher.
    (281_990, "stellaris.exe", "Stellaris"),
    (394_360, "hoi4.exe", "Hearts of Iron IV"),
    (236_850, "eu4.exe", "Europa Universalis IV"),
    (1_158_310, "binaries/ck3.exe", "Crusader Kings III"),
    (529_340, "binaries/victoria3.exe", "Victoria 3"),
    (859_580, "binaries/imperator.exe", "Imperator: Rome"),
    (203_770, "CK2game.exe", "Crusader Kings II"), // 2.1.0
    (255_710, "Cities.exe", "Cities: Skylines"), // 2.1.0
    // Private Division's launcher.
    (220_200, "KSP_x64.exe", "Kerbal Space Program"),
    // Creative Assembly's launcher.
    (1_142_710, "Warhammer3.exe", "Total War: WARHAMMER III"),
    (594_570, "Warhammer2.exe", "Total War: WARHAMMER II"),
    (364_360, "Warhammer.exe", "Total War: WARHAMMER"), // 2.1.0
    (779_340, "Three_Kingdoms.exe", "Total War: THREE KINGDOMS"), // 2.1.0
    (325_610, "Attila.exe", "Total War: ATTILA"), // 2.1.0
];

/// Launchers Core never skips, whatever a table says: they're how the game proves it's yours.
const PROTECTED_SOURCES: [&str; 4] = ["ea", "ubisoft", "rockstar", "battlenet"];

fn steam_appid(game: &Game) -> Option<u32> {
    if game.source != "steam" || PROTECTED_SOURCES.contains(&game.source.as_str()) { return None; }
    game.source_id.parse().ok()
}

/// The skip switch Core knows for this game, if any.
fn switch(game: &Game) -> Option<&'static str> {
    let appid = steam_appid(game)?;
    MENU_LAUNCHERS.iter().find(|(id, ..)| *id == appid).map(|(_, flag, _)| *flag)
}

/// The game's own program Core can start in place of its launcher (2.0.0), relative to its folder.
fn program(game: &Game) -> Option<&'static str> {
    let appid = steam_appid(game)?;
    DIRECT_PROGRAMS.iter().find(|(id, ..)| *id == appid).map(|(_, exe, _)| *exe)
}

/// How Core skips this game's launcher, if it can: its switch, or "its own program" (Game settings shows the row then).
/// Core 3.5.0: also Aster 1.3's GOG and Epic copies of the same games (launch_arguments.rs `launcher_skip`).
pub fn known(game: &Game) -> Option<&'static str> {
    switch(game).or_else(|| program(game).map(|_| "its own program"))
        .or_else(|| crate::launch_arguments::launcher_skip(game).map(|(_, argument)| argument))
}

/// 2.0.0: the game's own program when Core starts it instead of Steam's entry. Checked each launch: the setting (all
/// games and this one), Steam's entry being the game's own `steam://rungameid/<id>`, the program in the game's folder,
/// and Steam running.
pub fn direct_program(settings: &crate::store::Settings, game: &Game, uri: &str) -> Option<std::path::PathBuf> {
    let exe = program(game)?;
    let appid = steam_appid(game)?;
    if crate::launch_arguments::steam_id(game, uri) != Some(appid) || !on(settings, &game.id) { return None; }
    let folder = std::path::PathBuf::from(game.install_dir.as_deref()?);
    let path = exe.split('/').fold(folder.clone(), |path, part| path.join(part));
    if !path.is_file() || !path.starts_with(&folder) { return None; }
    if super::procs::pids_named("steam.exe").is_empty() {
        crate::log::info(&format!("[core] launch {}: Steam isn't running, its launcher stays", game.id));
        return None;
    }
    Some(path)
}

/// The command for `direct_program`: the program in its own folder, with the player's launch options and Steam's ids.
pub fn direct_command(game: &Game, path: &std::path::Path, extra: &[OsString]) -> std::process::Command {
    let mut command = std::process::Command::new(path);
    if let Some(folder) = path.parent() { command.current_dir(folder); }
    command.args(extra);
    if let Some(appid) = steam_appid(game) {
        command.env("SteamAppId", appid.to_string()).env("SteamGameId", appid.to_string());
    }
    crate::log::info(&format!("[core] launch {}: skipping its launcher (its own program)", game.id));
    command
}

fn on(settings: &crate::store::Settings, id: &str) -> bool {
    let eternal = settings.aster.as_ref().and_then(|aster| aster.get("eternal"));
    let all = eternal.and_then(|core| core.get("skipLaunchers")).and_then(serde_json::Value::as_bool).unwrap_or(true);
    let this = eternal.and_then(|core| core.get("gameSettings")?.get(id)?.get("skipLauncher")).and_then(serde_json::Value::as_bool).unwrap_or(true);
    all && this
}

/// Core 3.5.0: the same setting, for Aster 1.3's GOG and Epic copies (launch_arguments.rs).
pub fn wanted(settings: &crate::store::Settings, id: &str) -> bool { on(settings, id) }

/// What to add to the game's launch (launch_arguments.rs): the skip switch when it's on and not typed already.
pub fn extra(settings: &crate::store::Settings, game: &Game, typed: &[OsString]) -> Vec<OsString> {
    let Some(flag) = switch(game) else { return Vec::new() };
    if !on(settings, &game.id) || typed.iter().any(|arg| arg.to_string_lossy().eq_ignore_ascii_case(flag)) { return Vec::new(); }
    crate::log::info(&format!("[core] launch {}: skipping its launcher ({flag})", game.id));
    vec![OsString::from(flag)]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_table_holds_menus_only() {
        for (id, flag, _) in MENU_LAUNCHERS {
            assert!(id > 0 && flag.starts_with("--"));
        }
        // No copy-protection launcher's game: Red Dead Redemption 2 (Rockstar), Elden Ring (anti-cheat starter).
        assert!(!MENU_LAUNCHERS.iter().any(|(id, ..)| [1_174_180, 1_245_620].contains(id)));
    }

    #[test]
    fn direct_programs_stay_inside_the_game_folder_and_leave_protected_launchers_alone() {
        for (id, exe, _) in DIRECT_PROGRAMS {
            assert!(id > 0 && exe.ends_with(".exe") && !exe.contains("..") && !exe.starts_with('/') && !exe.contains(':'));
            assert!(!MENU_LAUNCHERS.iter().any(|(other, ..)| *other == id), "one way per game");
        }
        // Rockstar (GTA V, RDR2), EA (Mass Effect LE), Ubisoft (AC Valhalla), anti-cheat starters (Elden Ring) are never here.
        for protected in [271_590, 1_174_180, 1_328_670, 2_208_920, 1_245_620] {
            assert!(!DIRECT_PROGRAMS.iter().any(|(id, ..)| *id == protected));
        }
    }
}
