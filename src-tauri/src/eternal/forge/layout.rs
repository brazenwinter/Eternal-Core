//! Where each file of a mod goes in the game (spec, "Installing a mod", step 3): the game's install rules first,
//! then the engine guess. FOMOD installers are read in fomod.rs before this.

use super::archive;
use super::places;
use super::rules::{self, Engine};
use std::path::{Path, PathBuf};

pub struct Context<'a> {
    pub game_dir: &'a Path,
    pub appid: Option<u32>,
    pub mod_name: &'a str,
    /// Thunderstore package "Owner-Name": BepInEx plugins go in their own folder.
    pub package: Option<&'a str>,
}

/// (file in the unpacked folder, game-relative target), or why Forge can't tell where it goes.
pub type Plan = Vec<(PathBuf, String)>;

const BETHESDA_DATA: &[&str] = &["meshes", "textures", "scripts", "interface", "sound", "music", "seq", "strings", "materials", "skse", "f4se",
    "sfse", "nvse", "lodsettings", "grass", "shadersfx", "video", "facegen", "dialogueviews", "calientetools", "netscriptframework", "mcm", "tools",
    "distantlod", "lsdata", "shaders", "geometries", "particles", "planetdata", "terrain", "vis", "edit scripts"];
const BETHESDA_FILES: &[&str] = &["esp", "esm", "esl", "bsa", "ba2", "ini"];
const BEPINEX_FOLDERS: &[&str] = &["plugins", "patchers", "monomod", "config", "core"];

fn ext(path: &Path) -> String { path.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase() }
fn name_of(path: &Path) -> String { path.file_name().map(|n| n.to_string_lossy().to_lowercase()).unwrap_or_default() }

fn children(dir: &Path) -> Vec<PathBuf> { std::fs::read_dir(dir).into_iter().flatten().flatten().map(|entry| entry.path()).collect() }

/// Every file under `from`, mapped under `prefix` (game-relative), skipping a mod page's own extras.
fn map_all(from: &Path, prefix: &str) -> Plan {
    let mut plan = Vec::new();
    for rel in places::files_under(from) {
        let lower = rel.to_lowercase();
        if lower.starts_with("fomod/") { continue; }
        let target = if prefix.is_empty() { rel.clone() } else { format!("{prefix}/{rel}") };
        if let Some(target) = places::clean_rel(&target) { plan.push((places::join(from, &rel), target)); }
    }
    plan
}

/// The level of the unpacked folder whose names match names already in the game's own folder.
fn level_matching_game(root: &Path, game_dir: &Path) -> Option<PathBuf> {
    let game: std::collections::HashSet<String> = children(game_dir).iter().map(|path| name_of(path)).collect();
    if game.is_empty() { return None; }
    let mut queue = std::collections::VecDeque::from([(root.to_path_buf(), 0)]);
    while let Some((dir, depth)) = queue.pop_front() {
        let here = children(&dir);
        let hits = here.iter().filter(|path| path.is_dir() && game.contains(&name_of(path))).count();
        if hits > 0 { return Some(dir); }
        if depth < 3 { for path in here.into_iter().filter(|path| path.is_dir()) { queue.push_back((path, depth + 1)); } }
    }
    None
}

fn has_child(dir: &Path, names: &[&str]) -> bool { children(dir).iter().any(|path| names.contains(&name_of(path).as_str())) }

fn bethesda(root: &Path) -> Plan {
    // A script extender or other root files (a loader exe beside the game). Core 3.4.0 (code check 15): before the Data
    // check, since SKSE and F4SE archives hold Data beside the loader and its DLLs; the archive's source code (src) stays out.
    if children(root).iter().any(|path| name_of(path).ends_with("_loader.exe")) {
        let mut plan = Vec::new();
        for rel in places::files_under(root) {
            let lower = rel.to_lowercase();
            if lower.ends_with(".txt") && !lower.contains('/') { continue; }
            if lower.starts_with("src/") { continue; }
            let target = if lower.starts_with("data/") { format!("Data/{}", rel.get(5..).unwrap_or("")) } else { rel.clone() };
            if let Some(target) = places::clean_rel(&target) { plan.push((places::join(root, &rel), target)); }
        }
        return plan;
    }
    if let Some(data) = children(root).into_iter().find(|path| path.is_dir() && name_of(path) == "data") { return map_all(&data, "Data"); }
    // The level that holds plugins or data folders.
    let mut queue = std::collections::VecDeque::from([(root.to_path_buf(), 0)]);
    while let Some((dir, depth)) = queue.pop_front() {
        let here = children(&dir);
        if here.iter().any(|path| path.is_file() && BETHESDA_FILES.contains(&ext(path).as_str()))
            || here.iter().any(|path| path.is_dir() && BETHESDA_DATA.contains(&name_of(path).as_str())) {
            return map_all(&dir, "Data");
        }
        if depth < 3 { for path in here.into_iter().filter(|path| path.is_dir()) { queue.push_back((path, depth + 1)); } }
    }
    map_all(root, "Data")
}

fn red_engine(root: &Path) -> Plan {
    let known = ["archive", "bin", "r6", "red4ext", "mods", "engine"];
    if has_child(root, &known) { return map_all(root, ""); }
    let mut plan = Vec::new();
    for rel in places::files_under(root) {
        let file = places::join(root, &rel);
        let target = match ext(&file).as_str() {
            "archive" | "xl" => format!("archive/pc/mod/{}", file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default()),
            "reds" => format!("r6/scripts/{rel}"),
            "lua" => format!("bin/x64/plugins/cyber_engine_tweaks/mods/{rel}"),
            "yaml" | "yml" | "tweak" => format!("r6/tweaks/{rel}"),
            _ => continue,
        };
        if let Some(target) = places::clean_rel(&target) { plan.push((file, target)); }
    }
    plan
}

fn bepinex(root: &Path, context: &Context) -> Plan {
    // Core 3.4.0 (code check 43): Thunderstore's BepInEx pack keeps BepInEx one folder down (BepInExPack_<Game>/BepInEx,
    // beside manifest.json and icon.png): that folder is the root, so BepInEx and winhttp.dll reach the game's folder.
    let has_bepinex = |dir: &Path| children(dir).into_iter().any(|path| path.is_dir() && name_of(&path) == "bepinex");
    let pack = if has_bepinex(root) { None } else { children(root).into_iter().find(|path| path.is_dir() && has_bepinex(path)) };
    let root = pack.as_deref().unwrap_or(root);
    if let Some(folder) = children(root).into_iter().find(|path| path.is_dir() && name_of(path) == "bepinex") {
        let mut plan = map_all(&folder, "BepInEx");
        // Files beside BepInEx (winhttp.dll, doorstop_config.ini) belong in the game's folder.
        for path in children(root).into_iter().filter(|path| path.is_file()) {
            if let Some(name) = path.file_name().map(|n| n.to_string_lossy().into_owned()) { plan.push((path, name)); }
        }
        return plan;
    }
    let own = places::safe_name(context.package.unwrap_or(context.mod_name)).replace(' ', "_");
    if has_child(root, BEPINEX_FOLDERS) {
        let mut plan = Vec::new();
        for path in children(root) {
            let name = name_of(&path);
            if path.is_dir() && BEPINEX_FOLDERS.contains(&name.as_str()) {
                let target = if name == "plugins" || name == "patchers" { format!("BepInEx/{name}/{own}") } else { format!("BepInEx/{name}") };
                plan.extend(map_all(&path, &target));
            } else if path.is_file() && !matches!(name.as_str(), "manifest.json" | "icon.png" | "readme.md" | "changelog.md" | "license" | "license.txt") {
                plan.push((path.clone(), format!("BepInEx/plugins/{own}/{}", path.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default())));
            }
        }
        return plan;
    }
    let mut plan = Vec::new();
    for rel in places::files_under(root) {
        let lower = rel.to_lowercase();
        if matches!(lower.as_str(), "manifest.json" | "icon.png" | "readme.md" | "changelog.md") { continue; }
        if let Some(target) = places::clean_rel(&format!("BepInEx/plugins/{own}/{rel}")) { plan.push((places::join(root, &rel), target)); }
    }
    plan
}

fn unreal(root: &Path, mods_dir: &str) -> Plan {
    let mut plan = Vec::new();
    for rel in places::files_under(root) {
        let file = places::join(root, &rel);
        if matches!(ext(&file).as_str(), "pak" | "utoc" | "ucas" | "sig") {
            let name = file.file_name().map(|n| n.to_string_lossy().into_owned()).unwrap_or_default();
            if let Some(target) = places::clean_rel(&format!("{mods_dir}/{name}")) { plan.push((file, target)); }
        }
    }
    plan
}

/// The plan for an unpacked mod.
pub fn plan(unpacked: &Path, context: &Context) -> Result<Plan, String> {
    let root = archive::unwrap_single(unpacked);
    let (engine, mods_dir) = rules::mods_dir(context.appid, context.game_dir);
    let plan = match engine {
        Engine::Bethesda => bethesda(&root),
        Engine::RedEngine => red_engine(&root),
        Engine::BepInEx => bepinex(&root, context),
        Engine::Unreal if !mods_dir.is_empty() => {
            let paks = unreal(&root, &mods_dir);
            if paks.is_empty() { level_matching_game(&root, context.game_dir).map(|level| map_all(&level, "")).unwrap_or_default() } else { paks }
        }
        Engine::Folder => {
            // A mod that already carries the mods folder (or game folders) goes from the game's root.
            let top = mods_dir.split('/').next().unwrap_or("").to_lowercase();
            if !top.is_empty() && has_child(&root, &[top.as_str()]) { map_all(&root, "") }
            else if let Some(level) = level_matching_game(&root, context.game_dir) { map_all(&level, "") }
            else {
                // One folder per mod inside the mods folder, as these games expect.
                let entries = children(&root);
                let folder_per_mod = entries.iter().all(|path| path.is_dir());
                if folder_per_mod { map_all(&root, &mods_dir) }
                else { map_all(&root, &format!("{mods_dir}/{}", places::safe_name(context.mod_name))) }
            }
        }
        _ => {
            if let Some(level) = level_matching_game(&root, context.game_dir) { map_all(&level, "") }
            else if !mods_dir.is_empty() { map_all(&root, &mods_dir) }
            else { map_all(&root, "") }
        }
    };
    let plan: Plan = plan.into_iter().filter(|(_, rel)| {
        let lower = rel.to_lowercase();
        !lower.starts_with("fomod/") && !lower.ends_with(".url") && !lower.ends_with("thumbs.db") && !lower.ends_with(".ds_store")
    }).collect();
    if plan.is_empty() { return Err("Forge couldn't find anything in that download to put in the game.".into()); }
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("core-forge-layout-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }
    fn touch(path: PathBuf) { std::fs::create_dir_all(path.parent().unwrap()).unwrap(); std::fs::write(path, b"x").unwrap(); }

    #[test]
    fn a_script_extender_brings_its_loader_and_leaves_its_source_out() {
        let root = scratch("skse");
        touch(root.join("skse64_loader.exe"));
        touch(root.join("skse64_1_6_1170.dll"));
        touch(root.join("Data/Scripts/Actor.pex"));
        touch(root.join("src/skse64/main.cpp"));
        touch(root.join("readme.txt"));
        let targets: Vec<String> = bethesda(&root).into_iter().map(|(_, rel)| rel).collect();
        assert!(targets.contains(&"skse64_loader.exe".to_owned()), "{targets:?}");
        assert!(targets.contains(&"skse64_1_6_1170.dll".to_owned()));
        assert!(targets.contains(&"Data/Scripts/Actor.pex".to_owned()));
        assert!(!targets.iter().any(|rel| rel.to_lowercase().starts_with("src/") || rel == "readme.txt"), "{targets:?}");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn thunderstores_bepinex_pack_goes_to_the_games_folder() {
        let root = scratch("pack");
        touch(root.join("manifest.json"));
        touch(root.join("icon.png"));
        touch(root.join("BepInExPack_Valheim/winhttp.dll"));
        touch(root.join("BepInExPack_Valheim/doorstop_config.ini"));
        touch(root.join("BepInExPack_Valheim/BepInEx/core/BepInEx.dll"));
        let game = scratch("pack-game");
        let context = Context { game_dir: &game, appid: None, mod_name: "BepInExPack Valheim", package: Some("denikson-BepInExPack_Valheim") };
        let targets: Vec<String> = bepinex(&root, &context).into_iter().map(|(_, rel)| rel).collect();
        assert!(targets.contains(&"winhttp.dll".to_owned()), "{targets:?}");
        assert!(targets.contains(&"BepInEx/core/BepInEx.dll".to_owned()), "{targets:?}");
        assert!(!targets.iter().any(|rel| rel.contains("plugins")), "{targets:?}");
        let _ = std::fs::remove_dir_all(&root);
        let _ = std::fs::remove_dir_all(&game);
    }
}
