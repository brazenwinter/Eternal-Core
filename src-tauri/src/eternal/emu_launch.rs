//! Core 3.0.0, the small emulation fixes beside the controllers (Vonn's emulation review, signed off 23 Dec 2026):
//! what Core decides for one emulator launch, kept apart from Aster's launcher so emulators.rs needs only a few calls.
//!
//! - Item 17 and the Nunchuk: his LEGO Wii Remote through the Mayflash DolphinBar (mode 4) plays Wii games as a real Wii
//!   Remote. Dolphin is told, for this launch only (`--config`, never his saved settings), to use the real remote and to
//!   keep looking for it, so a remote turned on late is picked up. A real remote passes its Nunchuk to the game itself,
//!   plugged in before or during the game. A controller plays as the emulated remote only when no remote is on, or for a
//!   game that needs a Nunchuk when none is plugged in (his correction, 23 Dec).
//! - Item 6: hardcore achievements, a switch for each game (`eternal.hardcoreGames`), off by default.
//! - Core 3.3.0: while a game has a cheat on (`eternal.cheatGames`), its hardcore stays off, and game patches come by
//!   themselves only with his switch (`eternal.emuPatches`, off at first).
//! - Item 9: console startup screens. PS2's comes back (PCSX2 `-slowboot` for this launch), GameCube's plays when his own
//!   IPL.bin is in Dolphin's folder (`Dolphin.Core.SkipIPL=False` for this launch). One switch (`eternal.consoleIntros`)
//!   turns both off.
use std::path::{Path, PathBuf};

use crate::eternal::wiimote::RemoteInfo;

/// Core's own settings (the frontend writes them under `aster.eternal`).
fn eternal(settings: &crate::store::Settings, key: &str) -> Option<serde_json::Value> {
    settings.aster.as_ref()?.get("eternal")?.get(key).cloned()
}

fn eternal_bool(settings: &crate::store::Settings, key: &str, default: bool) -> bool {
    eternal(settings, key).and_then(|value| value.as_bool()).unwrap_or(default)
}

// ——— Item 6: hardcore achievements, one switch per game ———

/// Whether this game's hardcore switch is on (Game settings › Emulator). Off for every game unless switched on, and off
/// while one of its cheats is on (Core 3.3.0: hardcore and cheats exclude each other).
pub fn hardcore_wanted(settings: &crate::store::Settings, game_id: &str) -> bool {
    listed(settings, "hardcoreGames", game_id) && !listed(settings, "cheatGames", game_id)
}

/// Whether a list of games in Core's settings has this one.
fn listed(settings: &crate::store::Settings, key: &str, game_id: &str) -> bool {
    eternal(settings, key).and_then(|value| value.as_array().cloned()).unwrap_or_default()
        .iter().any(|entry| entry.as_str() == Some(game_id))
}

// ——— Core 3.3.0: game patches that come by themselves ———

/// Settings › Emulation › Game patches: whether Core gets new patch lists (PCSX2, RPCS3, Xenia) and picks xbased's patches for
/// each game (aster_guards.rs `xbox_patches_by_themselves`) without a press. Off at first.
pub fn patches_on(settings: &crate::store::Settings) -> bool { eternal_bool(settings, "emuPatches", false) }

pub fn patches_by_themselves(app: &tauri::AppHandle) -> bool {
    use tauri::Manager;
    app.state::<crate::store::AppState>().user.lock().map(|user| patches_on(&user.settings)).unwrap_or(false)
}

/// The same where no app handle is at hand (an emulator being installed). Without Core running: no.
pub fn patches_by_themselves_here() -> bool { crate::eternal::resume::app().is_some_and(patches_by_themselves) }

// ——— Item 9: console startup screens ———

/// Settings › Emulation › Console startup screens (on unless switched off).
pub fn intros_on(settings: &crate::store::Settings) -> bool { eternal_bool(settings, "consoleIntros", true) }

/// Dolphin's folder for a GameCube region, from the disc id's fourth letter (E USA, J Japan, everything else PAL).
fn gc_region_folder(id: &str) -> Option<&'static str> {
    match id.chars().nth(3)? {
        'E' | 'N' => Some("USA"),
        'J' | 'K' | 'W' | 'Q' | 'T' => Some("JAP"),
        _ => Some("EUR"),
    }
}

/// His own GameCube system file for this game's region, where Dolphin looks: `User/GC/<region>/IPL.bin`, then
/// `Sys/GC/<region>/IPL.bin`, beside Core's portable Dolphin. Without a disc id, any region's.
pub fn gc_ipl(dolphin_root: &Path, disc_id: Option<&str>) -> Option<PathBuf> {
    let regions: Vec<&str> = match disc_id.and_then(gc_region_folder) { Some(region) => vec![region], None => vec!["USA", "EUR", "JAP"] };
    regions.into_iter().flat_map(|region| ["User/GC", "Sys/GC"].map(|base| dolphin_root.join(base).join(region).join("IPL.bin")))
        // A real IPL is 2 MB; anything much smaller is not one.
        .find(|path| std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() >= 1024 * 1024))
}

/// The `--config` pair that plays the GameCube startup screen for this launch, or why not.
pub fn gc_intro_args(intros: bool, skip_ipl_chosen: bool, ipl: Option<&Path>) -> Result<[String; 2], &'static str> {
    if !intros { return Err("startup screens are off in Settings"); }
    if skip_ipl_chosen { return Err("Skip GameCube boot animation is set in Dolphin's settings for Core, so it stays as chosen"); }
    if ipl.is_none() { return Err("no IPL.bin for this region in Dolphin's User/GC or Sys/GC folder"); }
    Ok(["--config".to_owned(), "Dolphin.Core.SkipIPL=False".to_owned()])
}

/// PCSX2's startup screen for this launch: `-slowboot` boots the BIOS first. Fast boot stays Aster's saved default, so
/// with the switch off nothing is added. A boot option in the game's own launch options, or Fast boot chosen in PCSX2's
/// settings for Core, wins.
pub fn ps2_intro_arg(intros: bool, fast_boot_chosen: bool, args: &[String]) -> Option<&'static str> {
    let supplied = args.iter().take_while(|arg| *arg != "--").any(|arg| arg == "-fastboot" || arg == "-slowboot");
    (intros && !fast_boot_chosen && !supplied).then_some("-slowboot")
}

// ——— Item 17 and the Nunchuk: the real Wii Remote in Wii games ———

/// Games that can't be played without a Nunchuk, by the first three letters of the disc id (any region): Super Mario
/// Galaxy, Super Mario Galaxy 2, Metroid Prime Trilogy, Metroid Prime 3, Twilight Princess (Wii) and Skyward Sword.
/// For these, a remote with no Nunchuk plugged in leaves the game to a controller, when one is connected.
const NEEDS_NUNCHUK: [&str; 6] = ["RMG", "SB4", "R3M", "RM3", "RZD", "SOU"];

pub fn needs_nunchuk(disc_id: Option<&str>) -> bool {
    disc_id.and_then(|id| id.get(..3)).is_some_and(|prefix| NEEDS_NUNCHUK.contains(&prefix))
}

/// Settings › Controllers › Wii Remote in Wii games (on unless switched off).
pub fn real_remote_on(settings: &crate::store::Settings) -> bool { eternal_bool(settings, "wiiRealRemote", true) }

/// What a Wii game gets at this launch: how many of Dolphin's remotes (from Remote 1) are real ones, and why, for the log.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct WiiPlan { pub real: usize, pub why: &'static str }

/// The rule (his words via the plan, and his 23 Dec correction): a remote that's on plays the game, with its Nunchuk when
/// one is plugged in. A controller stays the fallback only when no remote is on, or when the game needs a Nunchuk and none
/// is plugged in. With neither, Dolphin waits for the remote (it keeps looking).
pub fn wii_plan(enabled: bool, remotes: &[RemoteInfo], pads: usize, needs_nunchuk: bool) -> WiiPlan {
    if !enabled { return WiiPlan { real: 0, why: "Wii Remote in Wii games is off in Settings" }; }
    let on = remotes.len().min(4);
    if on > 0 {
        if needs_nunchuk && pads > 0 && !remotes.iter().any(|remote| remote.nunchuk) {
            return WiiPlan { real: 0, why: "this game needs a Nunchuk and none is plugged in, so the controller plays it" };
        }
        let why = if remotes.iter().any(|remote| remote.nunchuk) { "a Wii Remote with its Nunchuk is on" } else { "a Wii Remote is on" };
        return WiiPlan { real: on, why };
    }
    if pads > 0 { return WiiPlan { real: 0, why: "no Wii Remote is on, so the controller plays it" }; }
    WiiPlan { real: 1, why: "no controller or Wii Remote yet, so Dolphin keeps looking for the remote" }
}

/// Dolphin's options for this launch: Remote 1 to `real` use the real remote, and Dolphin keeps looking for one (so a
/// remote turned on late, or after a battery change, comes back). Nothing is saved in his Dolphin settings.
pub fn wii_args(plan: &WiiPlan) -> Vec<String> {
    if plan.real == 0 { return Vec::new(); }
    let mut args = Vec::new();
    for remote in 1..=plan.real.min(4) {
        args.push("--config".to_owned());
        args.push(format!("Wiimote.Wiimote{remote}.Source=2"));
    }
    args.push("--config".to_owned());
    args.push("Dolphin.Core.WiimoteContinuousScanning=True".to_owned());
    args
}

/// Puts `extra` before the `--` that ends Dolphin's options (or at the end), unless the launch already names the same key.
pub fn add_dolphin_options(args: &mut Vec<String>, extra: &[String]) {
    let end = args.iter().position(|arg| arg == "--").unwrap_or(args.len());
    let supplied: Vec<String> = args[..end].iter().filter_map(|arg| arg.split_once('=').map(|(key, _)| key.to_ascii_lowercase())).collect();
    let mut add = Vec::new();
    for pair in extra.chunks(2) {
        let [flag, value] = pair else { continue };
        let key = value.split_once('=').map(|(key, _)| key.to_ascii_lowercase()).unwrap_or_default();
        if supplied.iter().any(|existing| *existing == key) { continue; }
        add.push(flag.clone());
        add.push(value.clone());
    }
    args.splice(end..end, add);
}

/// Before a Wii game: the remotes that are on (asking the bar when Core isn't reading it), the decision, and Core's
/// reader letting go of every remote before Dolphin looks for them. Returns the options to add and the plan.
pub fn prepare_wii(settings: &crate::store::Settings, disc_id: Option<&str>, pads: usize) -> (Vec<String>, WiiPlan) {
    let enabled = real_remote_on(settings);
    let remotes = if enabled { crate::eternal::wiimote::remotes_now() } else { Vec::new() };
    let plan = wii_plan(enabled, &remotes, pads, needs_nunchuk(disc_id));
    if plan.real > 0 { crate::eternal::wiimote::hand_over_to_dolphin(); }
    crate::log::info(&format!(
        "[core:wii] launch: {} real remote(s), remotes on {:?}, nunchuk {:?}, pads {pads}, needs nunchuk {}: {}",
        plan.real, remotes.iter().map(|remote| remote.slot).collect::<Vec<_>>(),
        remotes.iter().map(|remote| remote.nunchuk).collect::<Vec<_>>(), needs_nunchuk(disc_id), plan.why));
    (wii_args(&plan), plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hardcore_and_cheats_exclude_each_other_and_patches_wait_for_his_switch() {
        let settings = |eternal: serde_json::Value| crate::store::Settings { aster: Some(serde_json::json!({ "eternal": eternal })), ..Default::default() };
        let on = settings(serde_json::json!({ "hardcoreGames": ["custom:a", "custom:b"], "cheatGames": ["custom:b"] }));
        assert!(hardcore_wanted(&on, "custom:a"));
        assert!(!hardcore_wanted(&on, "custom:b"), "a cheat is on for it");
        assert!(!hardcore_wanted(&on, "custom:c"));
        assert!(!patches_on(&on), "nothing downloads by itself at first");
        assert!(patches_on(&settings(serde_json::json!({ "emuPatches": true }))));
    }

    fn remote(slot: u8, nunchuk: bool) -> RemoteInfo { RemoteInfo { slot, battery: Some(80), nunchuk } }

    #[test]
    fn a_remote_that_is_on_plays_the_game() {
        assert_eq!(wii_plan(true, &[remote(1, false)], 1, false).real, 1);
        assert_eq!(wii_plan(true, &[remote(1, true)], 2, true).real, 1);
        assert_eq!(wii_plan(true, &[remote(1, true), remote(2, false)], 0, false).real, 2);
        // Off in Settings: the controller as before.
        assert_eq!(wii_plan(false, &[remote(1, true)], 1, false).real, 0);
    }

    #[test]
    fn a_controller_is_the_fallback_only_without_a_remote_or_a_needed_nunchuk() {
        // Galaxy with the remote but no Nunchuk, a pad connected: the pad plays it.
        assert_eq!(wii_plan(true, &[remote(1, false)], 1, true).real, 0);
        // ... and with no pad, the remote plays it anyway (the Nunchuk can still go in during the game).
        assert_eq!(wii_plan(true, &[remote(1, false)], 0, true).real, 1);
        // No remote on: the pad plays; with nothing at all Dolphin keeps looking for the remote.
        assert_eq!(wii_plan(true, &[], 1, false).real, 0);
        assert_eq!(wii_plan(true, &[], 0, true).real, 1);
    }

    #[test]
    fn knows_the_games_that_need_a_nunchuk() {
        for id in ["RMGE01", "RMGP01", "SB4E01", "R3ME01", "RM3E01", "RZDE01", "SOUE01"] { assert!(needs_nunchuk(Some(id)), "{id}"); }
        for id in ["RMCE01", "SMNE01", "RSBE01"] { assert!(!needs_nunchuk(Some(id)), "{id}"); }
        assert!(!needs_nunchuk(None));
    }

    #[test]
    fn real_remote_options_are_for_this_launch_only() {
        let args = wii_args(&WiiPlan { real: 1, why: "" });
        assert_eq!(args, ["--config", "Wiimote.Wiimote1.Source=2", "--config", "Dolphin.Core.WiimoteContinuousScanning=True"]);
        assert!(wii_args(&WiiPlan { real: 0, why: "" }).is_empty());
        assert_eq!(wii_args(&WiiPlan { real: 6, why: "" }).iter().filter(|arg| arg.ends_with("Source=2")).count(), 4);
        // Before the game's `--`, and never over an option the launch already names.
        let mut launch = vec!["--batch".to_owned(), "--config".to_owned(), "wiimote.wiimote1.source=1".to_owned(), "--".to_owned(), "game.rvz".to_owned()];
        add_dolphin_options(&mut launch, &args);
        assert_eq!(launch, ["--batch", "--config", "wiimote.wiimote1.source=1", "--config", "Dolphin.Core.WiimoteContinuousScanning=True", "--", "game.rvz"]);
    }

    #[test]
    fn startup_screens() {
        // PS2: -slowboot unless switched off, chosen in PCSX2's settings, or given in the launch options.
        assert_eq!(ps2_intro_arg(true, false, &[]), Some("-slowboot"));
        assert_eq!(ps2_intro_arg(false, false, &[]), None);
        assert_eq!(ps2_intro_arg(true, true, &[]), None);
        assert_eq!(ps2_intro_arg(true, false, &["-fastboot".to_owned()]), None);
        // GameCube: only with his IPL.bin.
        let ipl = PathBuf::from("IPL.bin");
        assert!(gc_intro_args(true, false, Some(&ipl)).is_ok());
        assert!(gc_intro_args(true, false, None).is_err());
        assert!(gc_intro_args(false, false, Some(&ipl)).is_err());
        assert!(gc_intro_args(true, true, Some(&ipl)).is_err());
        assert_eq!(gc_region_folder("GMSE01"), Some("USA"));
        assert_eq!(gc_region_folder("GMSJ01"), Some("JAP"));
        assert_eq!(gc_region_folder("GMSP01"), Some("EUR"));
    }

    #[test]
    fn finds_his_ipl_for_the_region() {
        let root = std::env::temp_dir().join(format!("core-ipl-{}", std::process::id()));
        let usa = root.join("User/GC/USA");
        std::fs::create_dir_all(&usa).unwrap();
        std::fs::write(usa.join("IPL.bin"), vec![0u8; 2 * 1024 * 1024]).unwrap();
        assert!(gc_ipl(&root, Some("GMSE01")).is_some());
        assert!(gc_ipl(&root, Some("GMSP01")).is_none());
        assert!(gc_ipl(&root, None).is_some());
        // A small file is not an IPL.
        let eur = root.join("Sys/GC/EUR");
        std::fs::create_dir_all(&eur).unwrap();
        std::fs::write(eur.join("IPL.bin"), b"x").unwrap();
        assert!(gc_ipl(&root, Some("GMSP01")).is_none());
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn per_game_switches_read_from_cores_settings() {
        let mut settings = crate::store::Settings::default();
        assert!(!hardcore_wanted(&settings, "g1"));
        assert!(intros_on(&settings));
        assert!(real_remote_on(&settings));
        settings.aster = Some(serde_json::json!({"eternal": {"hardcoreGames": ["g1"], "consoleIntros": false, "wiiRealRemote": false}}));
        assert!(hardcore_wanted(&settings, "g1"));
        assert!(!hardcore_wanted(&settings, "g2"));
        assert!(!intros_on(&settings));
        assert!(!real_remote_on(&settings));
    }
}
