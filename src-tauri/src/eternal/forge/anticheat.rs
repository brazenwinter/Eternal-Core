//! The anti-cheat lock (spec, "Safety"): Legacy's list of games, plus anti-cheat folders and files found in the game.
//! On those games Forge refuses DLL, ASI and proxy mods in every profile and warns on file-only mods; when Forge
//! can't tell what a mod is, it refuses. Forge never removes, replaces or gets around anti-cheat.

use super::anticheat_list::LIST;
use serde::Serialize;
use std::path::Path;

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Verdict {
    pub protected: bool,
    /// "Easy Anti-Cheat", "BattlEye"…
    pub product: Option<String>,
    /// list | folder
    pub found_by: Option<String>,
    /// The game's own launcher offers an official way to play offline without anti-cheat.
    pub official_offline: bool,
}

/// Names anti-cheats leave beside the game they protect (Core Legacy's catalogue, AntiCheatProtection.cs).
const MARKERS: &[(&str, &str)] = &[
    ("easyanticheat", "Easy Anti-Cheat"), ("easyanticheat_eos", "Easy Anti-Cheat"), ("easyanticheat_setup.exe", "Easy Anti-Cheat"),
    ("easyanticheat_eos_setup.exe", "Easy Anti-Cheat"), ("start_protected_game.exe", "Easy Anti-Cheat"), ("battleye", "BattlEye"),
    ("beservice.exe", "BattlEye"), ("beservice_x64.exe", "BattlEye"), ("randgrid.sys", "Ricochet"), ("eaanticheat.gameservicelauncher.exe", "EA Javelin"),
    ("eaanticheat.installer.exe", "EA Javelin"), ("gameguard", "nProtect GameGuard"), ("xigncode", "XIGNCODE3"),
];

fn listed(appid: u32) -> Option<&'static str> {
    LIST.binary_search_by_key(&appid, |(id, _)| *id).ok().map(|index| LIST[index].1)
}

/// A marker in the game's folder or one level down (bin\, Binaries\Win64\…).
fn marker_in(dir: &Path) -> Option<&'static str> {
    let mut folders = vec![dir.to_path_buf()];
    for entry in std::fs::read_dir(dir).into_iter().flatten().flatten().take(200) {
        if entry.file_type().is_ok_and(|kind| kind.is_dir()) { folders.push(entry.path()); }
    }
    for folder in folders.iter().take(60) {
        for entry in std::fs::read_dir(folder).into_iter().flatten().flatten().take(400) {
            let name = entry.file_name().to_string_lossy().to_lowercase();
            if let Some((_, product)) = MARKERS.iter().find(|(marker, _)| *marker == name) { return Some(product); }
        }
    }
    None
}

pub fn check(appid: Option<u32>, dir: &Path) -> Verdict {
    let offline = super::rules::offline_exe(appid).is_some();
    if let Some(product) = appid.and_then(listed) {
        return Verdict { protected: true, product: Some(product.into()), found_by: Some("list".into()), official_offline: offline };
    }
    if let Some(product) = marker_in(dir) {
        return Verdict { protected: true, product: Some(product.into()), found_by: Some("folder".into()), official_offline: offline };
    }
    Verdict { official_offline: offline, ..Default::default() }
}

/// Proxy DLL names games load from their own folder: a mod shipping one hooks the game.
const PROXIES: &[&str] = &["dinput8.dll", "version.dll", "winmm.dll", "dxgi.dll", "d3d9.dll", "d3d11.dll", "d3d12.dll", "xinput1_3.dll",
    "xinput1_4.dll", "dsound.dll", "winhttp.dll", "bink2w64.dll", "dwrite.dll", "msvcp140.dll", "steam_api64.dll"];

/// "code" when a mod loads code into the game (DLL, ASI, proxy, script loader, program), "files" for data, and
/// "unsure" when it carries something Forge can't place in either.
pub fn kind_of(files: &[String]) -> &'static str {
    let mut code = false;
    for rel in files {
        let lower = rel.to_lowercase();
        let name = lower.rsplit('/').next().unwrap_or(&lower);
        let ext = name.rsplit('.').next().unwrap_or("");
        if PROXIES.contains(&name) || matches!(ext, "dll" | "asi" | "exe" | "sys" | "so") { code = true; }
        if matches!(ext, "bat" | "cmd" | "ps1" | "vbs" | "msi" | "reg" | "scr" | "com") { return "unsure"; }
        // Script loaders' scripts are code too (UE4SS Lua, CET, redscript, SKSE plugins are DLLs already).
        if (lower.contains("ue4ss/mods/") || lower.contains("cyber_engine_tweaks/mods/")) && matches!(ext, "lua") { code = true; }
        if lower.starts_with("r6/scripts/") && ext == "reds" { code = true; }
    }
    if code { "code" } else { "files" }
}

/// Whether Forge lets this mod into a protected game (spec: refuse code, refuse when unsure, warn on files).
pub fn allowed(verdict: &Verdict, kind: &str, offline_profile: bool) -> Result<Option<String>, String> {
    if !verdict.protected { return Ok(None); }
    let product = verdict.product.clone().unwrap_or_else(|| "anti-cheat".into());
    match kind {
        "files" => Ok(Some(format!("This game runs {product}. File mods are usually fine offline, but play online with them at your own risk."))),
        "code" if offline_profile && verdict.official_offline => Ok(Some(format!("Only in the Offline modded profile, which starts the game through its own launch without {product}."))),
        "code" => Err(format!("This game runs {product}, and this mod loads code into it, so Forge won't place it in any profile.")),
        _ => Err(format!("This game runs {product}, and Forge can't tell what this mod does, so it won't place it.")),
    }
}

/// A mod that replaces or removes an anti-cheat's own files (its launcher or folder) is refused everywhere, on every
/// game, in every profile: Forge never gets around anti-cheat.
pub fn touches_anticheat(files: &[String]) -> bool {
    files.iter().any(|rel| rel.to_lowercase().split('/').any(|part| MARKERS.iter().any(|(marker, _)| *marker == part)))
}
