//! What Forge knows about games: install rules for the games Forge Legacy curated (where mods go, the plugin list,
//! the framework most mods need), Vortex's mod folders for about 540 more (Legacy's vortex_rules.json, by Steam app
//! id), the Thunderstore communities, and the engine guess for everything else.

use std::collections::HashMap;
use std::path::Path;
use std::sync::LazyLock;

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Engine {
    /// Data folder, plugins.txt, LOOT (Skyrim, Fallout, Starfield).
    Bethesda,
    /// Cyberpunk 2077: archive\pc\mod, r6, red4ext, bin\x64.
    RedEngine,
    /// Unity games with BepInEx: BepInEx\plugins.
    BepInEx,
    /// Unreal games: Content\Paks\~mods.
    Unreal,
    /// One mods folder (Stardew's Mods, Slay the Spire's mods…).
    Folder,
    /// Files go where they say, from the game's own folder.
    Root,
}

#[derive(Clone, Copy, Debug)]
pub enum FrameworkFrom { Nexus(u64), GitHub(&'static str) }

#[derive(Clone, Copy, Debug)]
pub struct Framework {
    pub id: &'static str,
    pub name: &'static str,
    /// A game-relative file whose presence means it's installed.
    pub detect: &'static str,
    pub from: FrameworkFrom,
    /// Words in the release's file name to pick it (GitHub), or to avoid (Nexus, with a leading '!').
    pub pick: &'static str,
    /// Where its files go (game-relative), "" for the game's own folder.
    pub into: &'static str,
}

#[derive(Clone, Copy, Debug)]
pub struct Curated {
    pub appid: u32,
    pub domain: &'static str,
    pub engine: Engine,
    /// Game-relative folder most mods go in.
    pub mods_dir: &'static str,
    /// Bethesda games: the folder under %LOCALAPPDATA% holding Plugins.txt, and LOOT's masterlist repository.
    pub plugins_folder: Option<&'static str>,
    pub loot: Option<&'static str>,
    /// Plugins the game loads by itself (never written to Plugins.txt).
    pub base_plugins: &'static [&'static str],
    pub frameworks: &'static [Framework],
}

const SKSE: Framework = Framework { id: "skse64", name: "SKSE64", detect: "skse64_loader.exe", from: FrameworkFrom::Nexus(30379), pick: "!GOG", into: "" };
const F4SE: Framework = Framework { id: "f4se", name: "F4SE", detect: "f4se_loader.exe", from: FrameworkFrom::Nexus(42147), pick: "", into: "" };
const SFSE: Framework = Framework { id: "sfse", name: "SFSE", detect: "sfse_loader.exe", from: FrameworkFrom::Nexus(106), pick: "", into: "" };
const XNVSE: Framework = Framework { id: "xnvse", name: "xNVSE", detect: "nvse_loader.exe", from: FrameworkFrom::GitHub("xNVSE/NVSE"), pick: "", into: "" };
const SMAPI: Framework = Framework { id: "smapi", name: "SMAPI", detect: "StardewModdingAPI.exe", from: FrameworkFrom::GitHub("Pathoschild/SMAPI"), pick: "installer", into: "" };
const RED4EXT: Framework = Framework { id: "red4ext", name: "RED4ext", detect: "red4ext/RED4ext.dll", from: FrameworkFrom::GitHub("WopsS/RED4ext"), pick: "red4ext", into: "" };
const CET: Framework = Framework { id: "cet", name: "Cyber Engine Tweaks", detect: "bin/x64/plugins/cyber_engine_tweaks.asi", from: FrameworkFrom::GitHub("maximegmd/CyberEngineTweaks"), pick: "cet", into: "" };
const ARCHIVEXL: Framework = Framework { id: "archivexl", name: "ArchiveXL", detect: "red4ext/plugins/ArchiveXL/ArchiveXL.dll", from: FrameworkFrom::GitHub("psiberx/cp2077-archive-xl"), pick: "", into: "" };
const TWEAKXL: Framework = Framework { id: "tweakxl", name: "TweakXL", detect: "red4ext/plugins/TweakXL/TweakXL.dll", from: FrameworkFrom::GitHub("psiberx/cp2077-tweak-xl"), pick: "", into: "" };
const REDSCRIPT: Framework = Framework { id: "redscript", name: "redscript", detect: "engine/config/base/scripts.ini", from: FrameworkFrom::GitHub("jac3km4/redscript"), pick: "", into: "" };
const REFRAMEWORK: Framework = Framework { id: "reframework", name: "REFramework", detect: "dinput8.dll", from: FrameworkFrom::GitHub("praydog/REFramework"), pick: "RE4", into: "" };
/// Core 3.4.0 (code check notes N0102, N1279): Monster Hunter Wilds has its own REFramework build.
const REFRAMEWORK_WILDS: Framework = Framework { id: "reframework", name: "REFramework", detect: "dinput8.dll", from: FrameworkFrom::GitHub("praydog/REFramework"), pick: "MHWILDS", into: "" };
const BEPINEX: Framework = Framework { id: "bepinex", name: "BepInEx", detect: "BepInEx/core/BepInEx.dll", from: FrameworkFrom::GitHub("BepInEx/BepInEx"), pick: "win_x64", into: "" };
const UE4SS: Framework = Framework { id: "ue4ss", name: "UE4SS", detect: "ue4ss/UE4SS.dll", from: FrameworkFrom::GitHub("UE4SS-RE/RE-UE4SS"), pick: "UE4SS_v", into: "" };

pub static CURATED: &[Curated] = &[
    Curated { appid: 489830, domain: "skyrimspecialedition", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("Skyrim Special Edition"), loot: Some("skyrimse"),
        base_plugins: &["Skyrim.esm", "Update.esm", "Dawnguard.esm", "HearthFires.esm", "Dragonborn.esm", "_ResourcePack.esl"], frameworks: &[SKSE] },
    Curated { appid: 377160, domain: "fallout4", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("Fallout4"), loot: Some("fallout4"),
        base_plugins: &["Fallout4.esm", "DLCRobot.esm", "DLCworkshop01.esm", "DLCCoast.esm", "DLCworkshop02.esm", "DLCworkshop03.esm", "DLCNukaWorld.esm", "DLCUltraHighResolution.esm"], frameworks: &[F4SE] },
    Curated { appid: 1716740, domain: "starfield", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("Starfield"), loot: Some("starfield"),
        base_plugins: &["Starfield.esm", "Constellation.esm", "OldMars.esm", "BlueprintShips-Starfield.esm", "SFBGS003.esm", "SFBGS004.esm", "SFBGS006.esm", "SFBGS007.esm", "SFBGS008.esm"], frameworks: &[SFSE] },
    Curated { appid: 22380, domain: "newvegas", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("FalloutNV"), loot: Some("falloutnv"),
        base_plugins: &["FalloutNV.esm"], frameworks: &[XNVSE] },
    Curated { appid: 22370, domain: "fallout3", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("Fallout3"), loot: Some("fallout3"),
        base_plugins: &["Fallout3.esm"], frameworks: &[] },
    Curated { appid: 72850, domain: "skyrim", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("Skyrim"), loot: Some("skyrim"),
        base_plugins: &["Skyrim.esm", "Update.esm"], frameworks: &[] },
    Curated { appid: 22330, domain: "oblivion", engine: Engine::Bethesda, mods_dir: "Data", plugins_folder: Some("Oblivion"), loot: Some("oblivion"),
        base_plugins: &["Oblivion.esm"], frameworks: &[] },
    Curated { appid: 1091500, domain: "cyberpunk2077", engine: Engine::RedEngine, mods_dir: "archive/pc/mod", plugins_folder: None, loot: None,
        base_plugins: &[], frameworks: &[CET, RED4EXT, ARCHIVEXL, TWEAKXL, REDSCRIPT] },
    Curated { appid: 413150, domain: "stardewvalley", engine: Engine::Folder, mods_dir: "Mods", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[SMAPI] },
    Curated { appid: 2868840, domain: "slaythespire2", engine: Engine::Folder, mods_dir: "mods", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 2050650, domain: "residentevil42023", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[REFRAMEWORK] },
    Curated { appid: 892970, domain: "valheim", engine: Engine::BepInEx, mods_dir: "BepInEx/plugins", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[BEPINEX] },
    Curated { appid: 1030300, domain: "hollowknightsilksong", engine: Engine::BepInEx, mods_dir: "BepInEx/plugins", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[BEPINEX] },
    Curated { appid: 264710, domain: "subnautica", engine: Engine::BepInEx, mods_dir: "BepInEx/plugins", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[BEPINEX] },
    Curated { appid: 848450, domain: "subnauticabelowzero", engine: Engine::BepInEx, mods_dir: "BepInEx/plugins", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[BEPINEX] },
    Curated { appid: 1623730, domain: "palworld", engine: Engine::Unreal, mods_dir: "Pal/Content/Paks/~mods", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[UE4SS] },
    Curated { appid: 292030, domain: "witcher3", engine: Engine::Folder, mods_dir: "mods", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1245620, domain: "eldenring", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1174180, domain: "reddeadredemption2", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 261550, domain: "mountandblade2bannerlord", engine: Engine::Folder, mods_dir: "Modules", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 379430, domain: "kingdomcomedeliverance", engine: Engine::Folder, mods_dir: "Mods", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1771300, domain: "kingdomcomedeliverance2", engine: Engine::Folder, mods_dir: "Mods", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 524220, domain: "nierautomata", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1328670, domain: "masseffectlegendaryedition", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1086940, domain: "baldursgate3", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 553850, domain: "helldivers2", engine: Engine::Root, mods_dir: "data", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1145350, domain: "hades2", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 2420110, domain: "horizonforbiddenwest", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 1888930, domain: "thelastofuspart1", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[] },
    Curated { appid: 2246340, domain: "monsterhunterwilds", engine: Engine::Root, mods_dir: "", plugins_folder: None, loot: None, base_plugins: &[], frameworks: &[REFRAMEWORK_WILDS] },
];

pub fn curated(appid: Option<u32>) -> Option<&'static Curated> {
    let appid = appid?;
    CURATED.iter().find(|game| game.appid == appid)
}

/// Thunderstore's communities by Steam app id (the community's slug on thunderstore.io).
pub static THUNDERSTORE: &[(u32, &str)] = &[
    (1966720, "lethal-company"), (892970, "valheim"), (632360, "riskofrain2"), (450540, "h3vr"), (2881650, "content-warning"),
    (3241660, "repo"), (3527290, "peak"), (1366540, "dyson-sphere-program"), (1092790, "inscryption"), (1592190, "bonelab"),
    (1145350, "hades-ii"), (1062090, "timberborn"), (1623730, "palworld"),
];

pub fn thunderstore(appid: Option<u32>) -> Option<&'static str> {
    let appid = appid?;
    THUNDERSTORE.iter().find(|(id, _)| *id == appid).map(|(_, slug)| *slug)
}

/// Official offline modes a game's own launcher offers (never a bypass): Halo MCC's launch without anti-cheat.
/// The executable Forge starts, as Steam's own "Anti-Cheat Disabled" launch option does.
pub static OFFICIAL_OFFLINE: &[(u32, &str)] = &[(976730, "mcc/binaries/win64/MCC-Win64-Shipping.exe")];

pub fn offline_exe(appid: Option<u32>) -> Option<&'static str> {
    let appid = appid?;
    OFFICIAL_OFFLINE.iter().find(|(id, _)| *id == appid).map(|(_, exe)| *exe)
}

#[derive(serde::Deserialize)]
struct VortexFile { #[serde(rename = "byAppId")] by_app_id: HashMap<String, VortexGame> }
#[derive(serde::Deserialize)]
struct VortexGame { p: String }

static VORTEX: LazyLock<HashMap<u32, String>> = LazyLock::new(|| {
    let parsed: Option<VortexFile> = serde_json::from_str(include_str!("vortex_rules.json")).ok();
    parsed.map(|file| file.by_app_id.into_iter().filter_map(|(id, game)| Some((id.parse().ok()?, game.p))).collect()).unwrap_or_default()
});

/// Vortex's mod folder for a Steam game, game-relative ("" for the game's own folder), when it's a plain one.
pub fn vortex_folder(appid: Option<u32>) -> Option<String> {
    let raw = VORTEX.get(&appid?)?;
    let text = raw.trim().trim_start_matches("C:\\GAME").trim_start_matches(['\\', '/']);
    if text.is_empty() || text == "." { return Some(String::new()); }
    super::places::clean_rel(text)
}

/// What sort of game this is, from its files when Forge has no rule for it.
pub fn guess_engine(dir: &Path) -> Engine {
    if dir.join("BepInEx").is_dir() || dir.join("UnityPlayer.dll").is_file() { return Engine::BepInEx; }
    if dir.join("Data").is_dir() && std::fs::read_dir(dir.join("Data")).into_iter().flatten().flatten()
        .any(|entry| entry.file_name().to_string_lossy().to_lowercase().ends_with(".esm")) { return Engine::Bethesda; }
    if unreal_paks(dir).is_some() { return Engine::Unreal; }
    Engine::Root
}

/// An Unreal game's `<Project>/Content/Paks`, game-relative.
pub fn unreal_paks(dir: &Path) -> Option<String> {
    for entry in std::fs::read_dir(dir).ok()?.flatten().take(64) {
        let name = entry.file_name().to_string_lossy().into_owned();
        if entry.path().join("Content").join("Paks").is_dir() { return Some(format!("{name}/Content/Paks")); }
    }
    None
}

/// The folder most mods go in for this game, game-relative.
pub fn mods_dir(appid: Option<u32>, dir: &Path) -> (Engine, String) {
    if let Some(game) = curated(appid) { return (game.engine, game.mods_dir.to_owned()); }
    let engine = guess_engine(dir);
    if let Some(folder) = vortex_folder(appid) { return (if folder.is_empty() { engine } else { Engine::Folder }, folder); }
    match engine {
        Engine::BepInEx => (engine, "BepInEx/plugins".into()),
        Engine::Bethesda => (engine, "Data".into()),
        Engine::Unreal => (engine, unreal_paks(dir).map(|paks| format!("{paks}/~mods")).unwrap_or_default()),
        _ => (engine, String::new()),
    }
}

/// A Nexus Mods domain guess from a game's name ("Cyberpunk 2077" → "cyberpunk2077"), checked against Nexus later.
pub fn domain_guess(name: &str) -> String {
    name.to_lowercase().chars().filter(|ch| ch.is_ascii_alphanumeric()).collect()
}
