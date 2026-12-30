//! Core 1.3.0: where a RomM download goes so that Aster's own library refresh finds it.
//!
//! `refresh_emulation_library` (emulators.rs) only reads the game folders of the emulators that are set up
//! (each profile's `folder`), and only lists a file one of those emulators opens. Core 1.2.0 saved RomM games
//! in its own folder (%LOCALAPPDATA%\Core\RomM), which the refresh never reads, so a download ended in
//! "No new emulated games found". This module is declared inside emulators.rs (one `#[path]` line, a Core
//! hotspot) so it can ask the refresh's own private matching where a console's file belongs. The rest of
//! RomM lives in src/eternal/romm.rs.

use super::*;
use crate::emulation_catalog::{console_by_alias, console_by_id};

/// Where a console's game file goes, or why it can't be played yet.
pub(crate) enum Target {
    /// The folder to save the file in; Aster's refresh reads it for this console.
    Ready(PathBuf),
    /// No emulator for the console is set up. The console's usual emulator (preset id).
    NeedsEmulator(&'static str),
    /// The console's emulator is set up but doesn't open this kind of file. (preset, name)
    CantOpen(String, String),
    /// The console's emulator is set up but has no game folder Aster reads. (preset, name)
    NoFolder(String, String),
}

fn usual_folder(console: &str) -> &str { if console == "ps1" { "psx" } else { console } }

/// The folder for `file_name`, a `platform` game, among the folders Aster's library refresh reads.
pub(crate) fn target(settings: &crate::store::Settings, platform: &str, file_name: &str) -> Target {
    let Some(console) = console_by_id(platform) else { return Target::NeedsEmulator("") };
    let bindings = emulation_refresh_bindings(settings);
    let file = file_name.to_lowercase();
    for binding in &bindings {
        let mut base = PathBuf::from(&binding.folder);
        let mut key = binding.key.clone();
        // An EmuDeck-style library root is only read under its roms folder.
        if rom_discovery::emudeck_root(&base) == Some(base.as_path()) {
            base = base.join("roms");
            key.push_str("\\roms");
        }
        let named = base.file_name().and_then(|name| console_by_alias(&name.to_string_lossy())).map(|found| found.id);
        // Another console's folder is never used for this one.
        if named.is_some_and(|id| id != console.id) { continue; }
        let (dir, key) = if named.is_some() { (base, key) } else {
            // A folder of games for many consoles: the console's own subfolder (one already there, by any of
            // its names, else its usual name), which the scan reads as this console's.
            let child = fs::read_dir(&base).ok().into_iter().flatten().flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.file_name().to_string_lossy().into_owned())
                .find(|name| console_by_alias(name).is_some_and(|found| found.id == console.id))
                .unwrap_or_else(|| usual_folder(console.id).to_owned());
            let key = format!("{key}\\{}", child.to_lowercase());
            (base.join(child), key)
        };
        let path = format!("{key}\\{file}");
        if refresh_path_allowed(settings, &path, console.id) && preferred_refresh_binding(&bindings, &path, console.id).is_some() {
            return Target::Ready(dir);
        }
    }
    // Why not: no emulator for the console, one that doesn't open the file, or one without a folder.
    // Core 4.0.0 (his 29 Dec note): asked the same way as the refresh above (listed_format): a file with no extension is an
    // Xbox 360 package, never "." files.
    let extension = listed_format(file_name);
    let set_up = set_up_for(settings, console);
    let named = |profile: &Profile| (profile.preset.clone(), if profile.name.trim().is_empty() { profile.preset.clone() } else { profile.name.clone() });
    let Some(first) = set_up.first() else { return Target::NeedsEmulator(installer_preset(console.default_emulator)) };
    match set_up.iter().find(|profile| profile.kind == "rpcs3" || profile.reads_format(&extension)) {
        Some(profile) => { let (preset, name) = named(profile); Target::NoFolder(preset, name) }
        None => { let (preset, name) = named(first); Target::CantOpen(preset, name) }
    }
}

/// The emulators set up (their program on this PC) that play a console: one chosen for it, else the console's usual
/// emulator or an alternative, else RetroArch with the console's core.
fn set_up_for(settings: &crate::store::Settings, console: &crate::emulation_catalog::Console) -> Vec<Profile> {
    let mut list = settings.aster.as_ref().and_then(|aster| aster.get("emulatorProfiles"))
        .and_then(serde_json::Value::as_array).into_iter().flatten().filter_map(|value| {
            let profile: Profile = serde_json::from_value(value.clone()).ok()?;
            if profile.executable.is_empty() || !Path::new(&profile.executable).is_file() { return None; }
            let preset = profile.preset.as_str();
            let fits = match value.get("platform").and_then(serde_json::Value::as_str) {
                Some(configured) => configured == console.id,
                None => console.default_emulator == preset || console.legacy_preset == Some(preset) || console.alternatives.contains(&preset)
                    || (preset == "retroarch" && has_retroarch_core(&profile, console.id)),
            };
            fits.then_some(profile)
        }).collect::<Vec<_>>();
    // Core 3.2.0 (tour E3/E5): the one that plays first. A RetroArch without this console's core comes after one that has
    // it, and Core's own checked copy before a copy Core doesn't own (EmuDeck's), so setting a console up with Core's
    // copy is what its games use. Otherwise the order he saved them in.
    list.sort_by_key(|profile| (u8::from(profile.preset == "retroarch" && !has_retroarch_core(profile, console.id)), u8::from(!cores_own(profile))));
    list
}

/// Core 3.2.0 (tour E5): Core's own checked copy of an emulator: its program sits directly in Core's
/// `Emulators\<preset>` folder (emulator_portable.rs `directory()`), where Core's installer puts it.
pub(crate) fn cores_own_copy(preset: &str, executable: &str) -> bool {
    let root = crate::emulator_portable::directory().join(preset);
    let (Ok(root), Ok(program)) = (root.canonicalize(), Path::new(executable).canonicalize()) else { return false };
    program.parent() == Some(root.as_path())
}

fn cores_own(profile: &Profile) -> bool { cores_own_copy(&profile.preset, &profile.executable) }

/// Core 3.2.0 (tour E4): a console's usual emulator as Core's installer names it. The catalog says "xenia-canary" for
/// Xbox 360, but Core's checked package is "xenia" (Xenia Canary itself); it says "mupen64plus" for the N64, which has
/// no checked package, while RetroArch's checked cores pack holds mupen64plus_next. Anything else is already a preset.
pub(crate) fn installer_preset(default_emulator: &'static str) -> &'static str {
    match default_emulator {
        "xenia-canary" => "xenia",
        "mupen64plus" => "retroarch",
        other => other,
    }
}

/// Core 3.1.0 (item 3): the emulator set up for a console, as (preset, program), for placing updates and DLC.
pub(crate) fn profile_for(settings: &crate::store::Settings, platform: &str) -> Option<(String, String)> {
    let console = console_by_id(platform)?;
    set_up_for(settings, console).into_iter().next().map(|profile| (profile.preset, profile.executable))
}

/// Core 3.1.0 (item 4): what a console still lacks before its games play, short of its BIOS (readiness.rs checks that
/// with Aster's own BIOS check).
#[derive(Debug, Clone, PartialEq)]
pub(crate) enum Lack {
    /// No emulator set up for it: the console's usual one (preset id).
    Emulator(&'static str),
    /// RetroArch is set up but has no core for this console: the core's file name.
    Core(String),
    /// Set up: the profile's id, preset, program, name, chosen BIOS folder, arguments and its RetroArch core.
    Nothing { id: String, preset: String, executable: String, name: String, bios_folder: Option<String>, arguments: Vec<String>, core: Option<String> },
}

pub(crate) fn lack(settings: &crate::store::Settings, platform: &str) -> Option<Lack> {
    let console = console_by_id(platform)?;
    if let Some(profile) = set_up_for(settings, console).into_iter().next() {
        let core = (profile.preset == "retroarch").then(|| configured_retroarch_core(&profile, console.id)).flatten()
            .map(|path| path.to_string_lossy().into_owned());
        if profile.preset == "retroarch" && core.is_none() {
            return Some(Lack::Core(crate::emulator_portable::retroarch_core_name(console.id).unwrap_or("its core").to_string()));
        }
        let name = if profile.name.trim().is_empty() { profile.preset.clone() } else { profile.name.clone() };
        return Some(Lack::Nothing { id: profile.id, preset: profile.preset, executable: profile.executable, name,
            bios_folder: profile.bios_folder, arguments: profile.arguments, core });
    }
    // RetroArch set up, but without this console's core: the core is what's missing, not an emulator.
    // Core 3.2.0 (tour E4): the usual emulator as Core's installer names it (Xenia Canary, RetroArch's N64 core).
    let usual = installer_preset(console.default_emulator);
    let retroarch = saved_profiles(settings).into_iter().any(|profile| profile.preset == "retroarch" && Path::new(&profile.executable).is_file());
    if retroarch && usual == "retroarch" {
        if let Some(core) = crate::emulator_portable::retroarch_core_name(console.id) { return Some(Lack::Core(core.to_string())); }
    }
    Some(Lack::Emulator(usual))
}

/// Core 3.1.0 (item 4): what one library game launches with, for the game page's Play check: its file, its console and
/// its emulator (preset, program, profile id, chosen BIOS folder, arguments, RetroArch core).
pub(crate) struct GameSetup {
    pub rom: PathBuf,
    pub platform: Option<String>,
    pub preset: String,
    pub executable: String,
    pub profile_id: String,
    pub bios_folder: Option<String>,
    pub arguments: Vec<String>,
    pub core: Option<String>,
    /// The formats the emulator reads (for finding a game's other discs).
    pub formats: HashSet<String>,
}

pub(crate) fn game_setup(user: &crate::store::UserData, game_id: &str) -> Option<GameSetup> {
    let source_id = game_id.strip_prefix("custom:").unwrap_or(game_id);
    let custom = user.custom.iter().find(|entry| entry.id == source_id)?;
    let rom = PathBuf::from(custom.rom_path.as_ref()?);
    let profiles = saved_profiles(&user.settings);
    let profile = game_profile(custom, &profiles)?;
    let platform = game_emulation_platform(custom, &user.settings).map(str::to_owned);
    let core = (profile.preset == "retroarch").then(|| platform.as_deref().and_then(|platform| configured_retroarch_core(profile, platform))).flatten()
        .map(|path| path.to_string_lossy().into_owned());
    Some(GameSetup { rom, platform, preset: profile.preset.clone(), executable: profile.executable.clone(), profile_id: profile.id.clone(),
        bios_folder: profile.bios_folder.clone(), arguments: profile.arguments.clone(), core, formats: disc_formats(profile) })
}

/// Core 3.1.0 (item 10): a game's discs in order: its disc list's entries, else the numbered discs beside it (Aster's own
/// grouping, the one Game settings › Disc uses). Fewer than two: not a multi-disc game.
pub(crate) fn disc_paths(setup: &GameSetup) -> Vec<PathBuf> {
    if matches!(extension(&setup.rom).as_str(), "m3u" | "m3u8") {
        let Some(parent) = setup.rom.parent() else { return Vec::new() };
        let text = fs::read(&setup.rom).ok().and_then(|bytes| disc_text(&bytes).map(|text| text.into_owned())).unwrap_or_default();
        return text.lines().map(str::trim).filter(|line| !line.is_empty() && !line.starts_with('#')).take(32)
            .map(|line| parent.join(line)).collect();
    }
    numbered_discs(&setup.rom, &setup.formats).into_iter().map(|disc| PathBuf::from(disc.path)).collect()
}

#[cfg(test)]
mod xbox360_target_tests {
    use super::{target, Target};

    #[test]
    fn an_xbox_360_package_with_no_extension_goes_to_xenias_folder() {
        // Core 4.0.0 (his 29 Dec "wont install from romm"): Xenia set up by hand with .iso and .xex only.
        let root = std::env::temp_dir().join(format!("core-x360-target-{}-{}", std::process::id(),
            std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap().as_nanos()));
        let folder = root.join("xbox360");
        std::fs::create_dir_all(&folder).unwrap();
        let program = root.join("xenia_canary.exe");
        std::fs::write(&program, []).unwrap();
        let settings = crate::store::Settings {
            aster: Some(serde_json::json!({ "emulatorProfiles": [{
                "id": "x360", "name": "Xenia", "executable": program, "extensions": ["iso", "xex"], "kind": "files",
                "preset": "xenia", "arguments": ["{rom}"], "folder": folder, "platform": "xbox360",
            }] })),
            ..Default::default()
        };
        let ready = |name: &str| matches!(target(&settings, "xbox360", name), Target::Ready(_));
        assert!(ready("ABCDEF0123"), "a package with no extension");
        assert!(ready("Halo 3 (USA).iso"), "an .iso as today");
        assert!(matches!(target(&settings, "xbox360", "Halo 3.zip"), Target::CantOpen(..)), "a zip Xenia doesn't open");
        std::fs::remove_dir_all(&root).unwrap();
    }
}

#[cfg(test)]
mod core_setup_tests {
    use super::installer_preset;

    #[test]
    fn usual_emulators_map_to_core_installer_presets() {
        // Tour E4: Xbox 360 and N64 could not be set up because their catalog names had no package.
        assert_eq!(installer_preset("xenia-canary"), "xenia");
        assert_eq!(installer_preset("mupen64plus"), "retroarch");
        assert_eq!(installer_preset("dolphin"), "dolphin");
        assert_eq!(installer_preset("retroarch"), "retroarch");
        for console in crate::emulation_catalog::CONSOLES.iter().filter(|console| console.id != "fixture-system") {
            let preset = installer_preset(console.default_emulator);
            assert!(matches!(preset, "flycast" | "xbased" | "ppsspp" | "xenia" | "pcsx2" | "rpcs3" | "retroarch" | "dolphin" | "cemu"
                | "azahar" | "eden" | "vita3k" | "duckstation" | "mednafen" | "shadps4" | "mame"), "{} has no checked package: {preset}", console.id);
        }
    }
}
